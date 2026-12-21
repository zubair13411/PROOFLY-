import type { EvidenceRecord, EvidenceReferenceIdentifiers } from '../types/evidence';
import type { EvidenceMatchResult, MatchingStatus } from '../types/intelligence';
import type { TransactionRecord } from '../types/transaction';

export interface MatchingRuleWeights {
  exactTransactionId: number;
  exactTransactionReference: number;
  exactOrderReference: number;
  exactInvoiceNumber: number;
  exactPaymentReference: number;
  exactCourierTrackingNumber: number;
  exactCustomerReference: number;
  exactSellerReference: number;
  customerAmountDateMatch: number;
  multiIdentifierBonus: number;
  conflictPenalty: number;
}

export const DEFAULT_MATCHING_WEIGHTS: MatchingRuleWeights = {
  exactTransactionId: 60,
  exactTransactionReference: 55,
  exactOrderReference: 45,
  exactInvoiceNumber: 45,
  exactPaymentReference: 45,
  exactCourierTrackingNumber: 45,
  exactCustomerReference: 20,
  exactSellerReference: 20,
  customerAmountDateMatch: 35,
  multiIdentifierBonus: 15,
  conflictPenalty: 30,
};

function normToken(value: string | undefined | null): string {
  return (value ?? '').trim().toUpperCase();
}

function normEmail(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase();
}

function normPhone(value: string | undefined | null): string {
  return (value ?? '').replace(/[^0-9+]/g, '');
}

function normName(value: string | undefined | null): string {
  return (value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

function dateDiffDays(a: string | undefined, b: string | undefined): number | null {
  if (!a || !b || !/^\d{4}-\d{2}-\d{2}$/.test(a) || !/^\d{4}-\d{2}-\d{2}$/.test(b)) {
    return null;
  }
  const ta = Date.parse(`${a}T00:00:00Z`);
  const tb = Date.parse(`${b}T00:00:00Z`);
  if (Number.isNaN(ta) || Number.isNaN(tb)) return null;
  return Math.abs(Math.round((ta - tb) / 86_400_000));
}

/**
 * Extracts explicit tokens from filename/description ONLY when formatted as structured references,
 * supplementing explicit EvidenceReferenceIdentifiers without fabricating missing fields.
 */
export function extractExplicitEvidenceIdentifiers(
  evidence: Pick<EvidenceRecord, 'originalFileName' | 'description' | 'documentDate' | 'referenceIdentifiers'>
): EvidenceReferenceIdentifiers {
  const base: EvidenceReferenceIdentifiers = { ...(evidence.referenceIdentifiers ?? {}) };
  const combinedText = `${evidence.originalFileName} ${evidence.description}`;

  if (!base.invoiceNumber) {
    const invMatch = combinedText.match(/(?:^|[^A-Z0-9-])(INV[-_]?[A-Z0-9]+(?:-[A-Z0-9]+)*)(?=$|[^A-Z0-9-])/i);
    if (invMatch) {
      base.invoiceNumber = invMatch[1].toUpperCase();
    }
  }

  if (!base.transactionReference) {
    const txRefMatch = combinedText.match(/(?:^|[^A-Z0-9-])([A-Z]{2,8}-\d{4}-[A-Z0-9]{3,12})(?=$|[^A-Z0-9-])/i);
    if (txRefMatch && !/^(INV|ORD|PAY)-/i.test(txRefMatch[1])) {
      base.transactionReference = txRefMatch[1].toUpperCase();
    }
  }

  return base;
}

export function buildMatchingSuggestionId(evidenceId: string, transactionId: string): string {
  const cleanEv = evidenceId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  const cleanTx = transactionId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 56);
  return `sug_${cleanEv}_${cleanTx}`.slice(0, 128);
}

export function shouldSkipRejectedSuggestion(
  existing: Pick<EvidenceMatchResult, 'matchingStatus' | 'evidenceUpdatedAtSnapshot'> | undefined,
  evidence: Pick<EvidenceRecord, 'updatedAt'>
): boolean {
  if (!existing) return false;
  if (existing.matchingStatus !== 'rejected') return false;
  return existing.evidenceUpdatedAtSnapshot === evidence.updatedAt;
}

export interface EvaluatedMatchCandidate {
  candidateTransactionId: string;
  candidateTransactionReference: string;
  deterministicScore: number;
  matchingSignals: string[];
  conflictingSignals: string[];
  matchingStatus: Extract<MatchingStatus, 'suggested' | 'needs_review' | 'conflict'>;
  explanation: string;
}

export function evaluateEvidenceAgainstTransaction(
  evidence: EvidenceRecord,
  transaction: TransactionRecord,
  weights: MatchingRuleWeights = DEFAULT_MATCHING_WEIGHTS
): EvaluatedMatchCandidate | null {
  // Enforce workspace isolation strictly
  if (evidence.workspaceId !== transaction.workspaceId) {
    return null;
  }
  if (evidence.isArchived || transaction.isArchived) {
    return null;
  }

  const ids = extractExplicitEvidenceIdentifiers(evidence);
  const matchingSignals: string[] = [];
  const conflictingSignals: string[] = [];
  let score = 0;

  // 1. Exact Transaction ID
  if (ids.transactionId) {
    if (ids.transactionId.trim() === transaction.id) {
      matchingSignals.push(`Exact transaction ID match (${transaction.id})`);
      score += weights.exactTransactionId;
    } else {
      conflictingSignals.push(
        `Evidence references transaction ID '${ids.transactionId.trim()}', which differs from '${transaction.id}'.`
      );
    }
  }

  // 2a. Exact Transaction Reference
  const evTxRef = normToken(ids.transactionReference);
  const txRef = normToken(transaction.transactionReference);
  if (evTxRef && txRef) {
    if (evTxRef === txRef) {
      matchingSignals.push(`Exact transaction reference match (${transaction.transactionReference})`);
      score += weights.exactTransactionReference;
    } else {
      conflictingSignals.push(
        `Evidence references '${evTxRef}' instead of '${transaction.transactionReference}'.`
      );
    }
  }

  // 2b. Exact Order Reference
  const evOrderRef = normToken(ids.orderReference);
  const txOrderRef = normToken(transaction.orderReference);
  if (evOrderRef && txOrderRef) {
    if (evOrderRef === txOrderRef) {
      matchingSignals.push(`Exact order reference match (${transaction.orderReference})`);
      score += weights.exactOrderReference;
    } else {
      conflictingSignals.push(
        `Order reference '${evOrderRef}' conflicts with '${transaction.orderReference}'.`
      );
    }
  }

  // 2c. Exact Invoice Number
  const evInv = normToken(ids.invoiceNumber);
  const txInv = normToken(transaction.invoiceNumber);
  if (evInv && txInv) {
    if (evInv === txInv) {
      matchingSignals.push(`Exact invoice number match (${transaction.invoiceNumber})`);
      score += weights.exactInvoiceNumber;
    } else {
      conflictingSignals.push(
        `Invoice number '${evInv}' conflicts with '${transaction.invoiceNumber}'.`
      );
    }
  }

  // 3. Exact Payment Reference
  const evPayRef = normToken(ids.paymentReference);
  const txPayRef = normToken(transaction.paymentReference);
  if (evPayRef && txPayRef) {
    if (evPayRef === txPayRef) {
      matchingSignals.push(`Exact payment reference match (${transaction.paymentReference})`);
      score += weights.exactPaymentReference;
    } else {
      conflictingSignals.push(
        `Payment reference '${evPayRef}' conflicts with '${transaction.paymentReference}'.`
      );
    }
  }

  // 4. Exact Courier Tracking Number
  const evTrack = normToken(ids.courierTrackingNumber);
  const txTrack = normToken(transaction.courierTrackingNumber);
  if (evTrack && txTrack) {
    if (evTrack === txTrack) {
      matchingSignals.push(
        `Exact courier tracking number match (${transaction.courierTrackingNumber})`
      );
      score += weights.exactCourierTrackingNumber;
    } else {
      conflictingSignals.push(
        `Courier tracking '${evTrack}' conflicts with '${transaction.courierTrackingNumber}'.`
      );
    }
  }

  // 5. Additional explicit references (customer / seller)
  const evCustRef = normToken(ids.customerReference);
  const txCustRef = normToken(transaction.customerReference);
  if (evCustRef && txCustRef) {
    if (evCustRef === txCustRef) {
      matchingSignals.push(`Customer reference match (${transaction.customerReference})`);
      score += weights.exactCustomerReference;
    } else {
      conflictingSignals.push(
        `Customer reference '${evCustRef}' conflicts with '${transaction.customerReference}'.`
      );
    }
  }

  const evSellerRef = normToken(ids.sellerReference);
  const txSellerRef = normToken(transaction.sellerReference);
  if (evSellerRef && txSellerRef) {
    if (evSellerRef === txSellerRef) {
      matchingSignals.push(`Seller reference match (${transaction.sellerReference})`);
      score += weights.exactSellerReference;
    } else {
      conflictingSignals.push(
        `Seller reference '${evSellerRef}' conflicts with '${transaction.sellerReference}'.`
      );
    }
  }

  // 6. Customer identifier + amount/currency + date correlation (requires non-missing signals)
  const emailMatched =
    Boolean(ids.customerEmail && transaction.customerEmail) &&
    normEmail(ids.customerEmail) === normEmail(transaction.customerEmail);
  const phoneMatched =
    Boolean(ids.customerPhone && transaction.customerPhone) &&
    normPhone(ids.customerPhone).length >= 6 &&
    normPhone(ids.customerPhone) === normPhone(transaction.customerPhone);
  const nameMatched =
    Boolean(ids.customerName && transaction.customerName) &&
    normName(ids.customerName) === normName(transaction.customerName);

  const customerMatched = emailMatched || phoneMatched || nameMatched;
  const amountMatched =
    typeof ids.amountMinor === 'number' &&
    Number.isFinite(ids.amountMinor) &&
    ids.amountMinor === transaction.totalAmountMinor;
  const currencyMatched =
    Boolean(ids.currency) && normToken(ids.currency) === normToken(transaction.currency);
  const diffDays = dateDiffDays(evidence.documentDate, transaction.orderDate);
  const dateClose = diffDays !== null && diffDays <= 14;

  if (ids.currency && !currencyMatched) {
    conflictingSignals.push(
      `Evidence currency '${normToken(ids.currency)}' differs from transaction currency '${transaction.currency}'.`
    );
  }
  if (typeof ids.amountMinor === 'number' && !amountMatched) {
    conflictingSignals.push(
      `Evidence amount (${ids.amountMinor} minor) differs from transaction total (${transaction.totalAmountMinor} minor).`
    );
  }

  if (customerMatched && amountMatched && currencyMatched && (dateClose || !evidence.documentDate)) {
    const customerTag = emailMatched ? 'email' : phoneMatched ? 'phone' : 'name';
    matchingSignals.push(
      `Customer ${customerTag}, total amount, and currency match${dateClose ? ` within ${diffDays}d of order date` : ''}`
    );
    score += weights.customerAmountDateMatch;
  }

  if (matchingSignals.length === 0) {
    return null;
  }

  if (matchingSignals.length >= 2) {
    score += weights.multiIdentifierBonus;
  }

  if (conflictingSignals.length > 0) {
    score = Math.max(10, score - weights.conflictPenalty);
  }

  const clampedScore = Math.min(100, Math.max(0, score));

  let matchingStatus: EvaluatedMatchCandidate['matchingStatus'] = 'needs_review';
  if (conflictingSignals.length > 0) {
    matchingStatus = 'conflict';
  } else if (clampedScore >= 50) {
    matchingStatus = 'suggested';
  }

  const explanationParts = [
    `Matched ${matchingSignals.length} deterministic signal${matchingSignals.length === 1 ? '' : 's'}: ${matchingSignals.join('; ')}.`,
  ];
  if (conflictingSignals.length > 0) {
    explanationParts.push(
      `Conflict detected requiring human review: ${conflictingSignals.join('; ')}.`
    );
  } else {
    explanationParts.push(
      'Score is a deterministic ranking signal only; explicit human confirmation is required before linking.'
    );
  }

  return {
    candidateTransactionId: transaction.id,
    candidateTransactionReference: transaction.transactionReference,
    deterministicScore: clampedScore,
    matchingSignals,
    conflictingSignals,
    matchingStatus,
    explanation: explanationParts.join(' ').slice(0, 600),
  };
}

/**
 * Evaluates an evidence record across bounded workspace candidate transactions and flags
 * cross-transaction conflicts if multiple distinct transactions match conflicting identifiers.
 */
export function generateDeterministicMatches(params: {
  evidence: EvidenceRecord;
  candidateTransactions: TransactionRecord[];
  existingSuggestionsByTxId?: ReadonlyMap<
    string,
    Pick<EvidenceMatchResult, 'matchingStatus' | 'evidenceUpdatedAtSnapshot'>
  >;
  weights?: MatchingRuleWeights;
}): EvaluatedMatchCandidate[] {
  const { evidence, candidateTransactions, existingSuggestionsByTxId, weights } = params;
  const rawResults: EvaluatedMatchCandidate[] = [];

  for (const tx of candidateTransactions) {
    if (evidence.transactionIds.includes(tx.id)) continue;
    const existing = existingSuggestionsByTxId?.get(tx.id);
    if (shouldSkipRejectedSuggestion(existing, evidence)) continue;
    if (existing?.matchingStatus === 'confirmed') continue;

    const evaluated = evaluateEvidenceAgainstTransaction(evidence, tx, weights);
    if (evaluated) {
      rawResults.push(evaluated);
    }
  }

  // If multiple distinct transactions produced strong deterministic matches, mark conflict
  if (rawResults.length > 1) {
    const competingRefs = rawResults.map((r) => r.candidateTransactionReference).join(', ');
    for (const item of rawResults) {
      item.matchingStatus = 'conflict';
      if (!item.conflictingSignals.some((c) => c.includes('Multiple candidate transactions'))) {
        item.conflictingSignals.push(
          `Multiple candidate transactions share identifiers from this evidence (${competingRefs}).`
        );
      }
      item.deterministicScore = Math.max(15, item.deterministicScore - 20);
      item.explanation =
        `${item.explanation} Competing matches detected across ${competingRefs}; human review required before linking.`.slice(
          0,
          600
        );
    }
  }

  return rawResults.sort((a, b) => b.deterministicScore - a.deterministicScore);
}
