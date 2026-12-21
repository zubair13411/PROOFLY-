import type { TransactionRecord } from '../types/transaction';
import type { EvidenceRecord } from '../types/evidence';
import type { ComplaintRecord } from '../types/intelligence';
import type {
  RiskRadarFinding,
  SupportingRecordRef
} from '../types/riskRadar';
import { isComplaintUnresolved } from './complaintIntelligence';

const PLACEHOLDER_PAYMENT_REFS = new Set([
  'N/A',
  'NA',
  'NONE',
  'NULL',
  'UNKNOWN',
  'PENDING',
  'CASH',
  'TEST',
  '----',
  '0000'
]);

function generateFingerprint(ruleId: string, txIds: string[], evIds: string[], cmpIds: string[]): string {
  const normTx = [...txIds].sort().join(',');
  const normEv = [...evIds].sort().join(',');
  const normCmp = [...cmpIds].sort().join(',');
  return `${ruleId}:${normTx}:${normEv}:${normCmp}`;
}

/**
 * Generates a compact, deterministic Firestore-safe document ID (<= 64 chars, matches ^[a-zA-Z0-9_-]+$)
 * from a finding fingerprint using dual 32-bit FNV-1a hashing so multi-record fingerprints never
 * exceed Firestore rule ID length limits (128 chars).
 */
export function buildDeterministicFindingId(ruleId: string, fingerprint: string): string {
  let h1 = 0x811c9dc5;
  let h2 = 0x811c9dc5 ^ 0x9e3779b9;
  for (let i = 0; i < fingerprint.length; i++) {
    const c = fingerprint.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= (c + i) & 0xff;
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  const slugRule = ruleId.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  const hashHex = h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
  return `risk_${slugRule}_${hashHex}`;
}

function normalizePaymentReference(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim().toUpperCase();
  if (trimmed.length < 4 || PLACEHOLDER_PAYMENT_REFS.has(trimmed)) {
    return null;
  }
  return trimmed;
}

function normalizeCurrencyCode(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const upper = raw.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(upper) ? upper : null;
}

function formatMoneyDisplay(amountMinor: number, currency?: string | null): string {
  const code = normalizeCurrencyCode(currency) || 'USD';
  const major = (amountMinor / 100).toFixed(2);
  return code === 'USD' ? `$${major} USD` : `${major} ${code}`;
}

export function detectDuplicatePaymentAnomalies(
  transactions: TransactionRecord[],
  _evidenceList: EvidenceRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);

  // 1. Strong Evidence: Authoritative payment/gateway reference collision across distinct transactions
  const refMap = new Map<string, TransactionRecord[]>();
  activeTx.forEach((tx) => {
    const norm = normalizePaymentReference(tx.paymentReference);
    if (norm) {
      const existing = refMap.get(norm) || [];
      existing.push(tx);
      refMap.set(norm, existing);
    }
  });

  refMap.forEach((txGroup, ref) => {
    if (txGroup.length > 1) {
      const txIds = txGroup.map((t) => t.id);
      const fingerprint = generateFingerprint('RULE-DUP-PAY-01', txIds, [], []);
      const currencies = new Set(txGroup.map((t) => normalizeCurrencyCode(t.currency) || 'UNKNOWN'));
      const amountsMatch = new Set(txGroup.map((t) => t.totalAmountMinor)).size === 1 && currencies.size === 1;
      const supportingRecords: SupportingRecordRef[] = txGroup.map((t) => ({
        type: 'transaction',
        id: t.id,
        reference: t.transactionReference,
        label: `Transaction ${t.transactionReference}`,
        fieldMatches: {
          paymentReference: t.paymentReference,
          customerName: t.customerName,
          amountMinor: t.totalAmountMinor,
          currency: t.currency
        }
      }));

      findings.push({
        id: buildDeterministicFindingId('RULE-DUP-PAY-01', fingerprint),
        workspaceId: txGroup[0].workspaceId,
        fingerprint,
        category: 'duplicate_payment',
        ruleId: 'RULE-DUP-PAY-01',
        ruleVersion: '1.1.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Reused Payment Reference across ${txGroup.length} Transactions`,
        explanation: `Multiple active transactions (${txGroup.map((t) => t.transactionReference).join(', ')}) share the identical payment reference "${ref}" (${amountsMatch ? 'matching amounts and currency' : 'differing amounts or currencies'}). Verify settlement logs to rule out double-billing or duplicate reference entry.`,
        triggerCondition: `paymentReference "${ref}" appears on ${txGroup.length} distinct transaction records.`,
        investigationGuidance: 'Verify payment gateway settlement logs to confirm whether funds were settled once or multiple times, and ensure separate orders carry unique payment identifiers.',
        supportingRecords,
        transactionIds: txIds,
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }
  });

  // 2. Weak Circumstantial Signal: Same customer, amount, currency, and order date WITHOUT distinct payment references
  const custOrderMap = new Map<string, TransactionRecord[]>();
  activeTx.forEach((tx) => {
    const currency = normalizeCurrencyCode(tx.currency);
    if (
      tx.customerName &&
      tx.customerName.trim().length > 0 &&
      typeof tx.totalAmountMinor === 'number' &&
      tx.totalAmountMinor > 0 &&
      currency &&
      tx.orderDate
    ) {
      const key = `${tx.customerName.trim().toLowerCase()}_${tx.totalAmountMinor}_${currency}_${tx.orderDate.trim()}`;
      const existing = custOrderMap.get(key) || [];
      existing.push(tx);
      custOrderMap.set(key, existing);
    }
  });

  custOrderMap.forEach((txGroup) => {
    if (txGroup.length <= 1) return;

    const normalizedRefs = txGroup.map((t) => normalizePaymentReference(t.paymentReference));
    const nonNullRefs = normalizedRefs.filter((r): r is string => r !== null);
    const uniqueNonNullRefs = new Set(nonNullRefs);

    // If every transaction shares the exact same non-null payment reference, RULE-DUP-PAY-01 already reported it cleanly.
    if (nonNullRefs.length === txGroup.length && uniqueNonNullRefs.size === 1) {
      return;
    }

    // If every transaction has a distinct non-null authoritative payment reference, they represent
    // verified separate settlements (legitimate repeat orders on the same day) — do NOT flag as duplicate.
    if (nonNullRefs.length === txGroup.length && uniqueNonNullRefs.size === txGroup.length) {
      return;
    }

    // Otherwise, at least one transaction lacks an authoritative payment reference (weak circumstantial overlap only).
    // Filter out pairs where distinct payment references are already proven among all members; examine unverified candidates.
    const unverifiedOrColliding = txGroup.filter((t) => normalizePaymentReference(t.paymentReference) === null);
    const candidates = unverifiedOrColliding.length >= 2 ? unverifiedOrColliding : txGroup;
    if (candidates.length <= 1) return;

    const txIds = candidates.map((t) => t.id);
    const fingerprint = generateFingerprint('RULE-DUP-PAY-02', txIds, [], []);
    const currency = normalizeCurrencyCode(candidates[0].currency) || 'USD';
    const supportingRecords: SupportingRecordRef[] = candidates.map((t) => ({
      type: 'transaction',
      id: t.id,
      reference: t.transactionReference,
      label: `Transaction ${t.transactionReference}`,
      fieldMatches: {
        customerName: t.customerName,
        totalAmountMinor: t.totalAmountMinor,
        currency,
        orderDate: t.orderDate,
        paymentReference: t.paymentReference || 'missing'
      }
    }));

    findings.push({
      id: buildDeterministicFindingId('RULE-DUP-PAY-02', fingerprint),
      workspaceId: candidates[0].workspaceId,
      fingerprint,
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-02',
      ruleVersion: '1.1.0',
      severity: 'low',
      confidence: 'weak_evidence',
      status: 'open',
      title: `Potential Repeat or Duplicate Order Pattern for "${candidates[0].customerName}" (Verification Needed)`,
      explanation: `${candidates.length} transactions match on customer (${candidates[0].customerName}), amount (${formatMoneyDisplay(candidates[0].totalAmountMinor, currency)}), and date (${candidates[0].orderDate}), without matching payment gateway references to confirm a double charge. This may be a legitimate same-day repeat purchase or an accidental duplicate entry.`,
      triggerCondition: `Circumstantial match on customer, amount, currency (${currency}), and orderDate across ${candidates.length} records without distinct payment references on all entries.`,
      investigationGuidance: 'Confirm with payment gateway records and customer order history whether two separate intentional orders occurred before voiding or refunding.',
      supportingRecords,
      transactionIds: txIds,
      evidenceIds: [],
      complaintIds: [],
      detectedAt: new Date().toISOString(),
      firstObservedAt: new Date().toISOString(),
      lastObservedAt: new Date().toISOString(),
      reviewHistory: []
    });
  });

  return findings;
}

export function detectUnusualRefundAnomalies(
  transactions: TransactionRecord[],
  evidenceList: EvidenceRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);

  activeTx.forEach((tx) => {
    const txCurrency = normalizeCurrencyCode(tx.currency) || 'USD';

    // 1. Transaction marked refunded with zero recorded amount
    if ((tx.paymentStatus === 'refunded' || tx.paymentStatus === 'partially_refunded') && tx.totalAmountMinor === 0) {
      const fingerprint = generateFingerprint('RULE-REF-01', [tx.id], [], []);
      findings.push({
        id: buildDeterministicFindingId('RULE-REF-01', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'unusual_refund',
        ruleId: 'RULE-REF-01',
        ruleVersion: '1.0.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Refund Status on Zero-Value Transaction (${tx.transactionReference})`,
        explanation: `Transaction ${tx.transactionReference} has payment status "${tx.paymentStatus}", but its total amount is ${formatMoneyDisplay(0, txCurrency)}. Refund records require recorded payment funds.`,
        triggerCondition: `paymentStatus == "${tx.paymentStatus}" && totalAmountMinor == 0`,
        investigationGuidance: 'Review transaction ledger to verify whether the original transaction amount was omitted or mistakenly recorded.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: {
              paymentStatus: tx.paymentStatus,
              totalAmountMinor: tx.totalAmountMinor,
              currency: txCurrency
            }
          }
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }

    // 2. Refund proof evidence amount exceeds transaction total (strictly same currency or unspecified evidence currency)
    const refundEvidence = evidenceList.filter(
      (ev) =>
        ev.category === 'refund_proof' &&
        (ev.primaryTransactionId === tx.id || ev.transactionIds.includes(tx.id)) &&
        !ev.isArchived
    );

    refundEvidence.forEach((ev) => {
      const evAmountMinor = ev.referenceIdentifiers?.amountMinor;
      const evCurrency = normalizeCurrencyCode(ev.referenceIdentifiers?.currency);
      const currenciesCompatible = !evCurrency || evCurrency === txCurrency;

      if (
        currenciesCompatible &&
        typeof evAmountMinor === 'number' &&
        Number.isFinite(evAmountMinor) &&
        evAmountMinor > tx.totalAmountMinor &&
        tx.totalAmountMinor > 0
      ) {
        const fingerprint = generateFingerprint('RULE-REF-02', [tx.id], [ev.id], []);
        findings.push({
          id: buildDeterministicFindingId('RULE-REF-02', fingerprint),
          workspaceId: tx.workspaceId,
          fingerprint,
          category: 'unusual_refund',
          ruleId: 'RULE-REF-02',
          ruleVersion: '1.1.0',
          severity: 'critical',
          confidence: 'strong_evidence',
          status: 'open',
          title: `Refund Proof Amount Exceeds Order Total (${tx.transactionReference})`,
          explanation: `Refund proof document "${ev.originalFileName}" records a refund amount of ${formatMoneyDisplay(evAmountMinor, evCurrency || txCurrency)}, which exceeds the total transaction value of ${formatMoneyDisplay(tx.totalAmountMinor, txCurrency)}.`,
          triggerCondition: `refundEvidence.amountMinor (${evAmountMinor}) > transaction.totalAmountMinor (${tx.totalAmountMinor}) [${txCurrency}]`,
          investigationGuidance: 'Verify whether multiple orders were refunded in a single credit, or if an over-refund occurred.',
          supportingRecords: [
            {
              type: 'transaction',
              id: tx.id,
              reference: tx.transactionReference,
              label: `Transaction ${tx.transactionReference}`,
              fieldMatches: { totalAmountMinor: tx.totalAmountMinor, currency: txCurrency }
            },
            {
              type: 'evidence',
              id: ev.id,
              reference: ev.safeFileName,
              label: `Refund Proof: ${ev.originalFileName}`,
              fieldMatches: {
                recordedAmountMinor: evAmountMinor,
                recordedCurrency: evCurrency || txCurrency
              }
            }
          ],
          transactionIds: [tx.id],
          evidenceIds: [ev.id],
          complaintIds: [],
          detectedAt: new Date().toISOString(),
          firstObservedAt: new Date().toISOString(),
          lastObservedAt: new Date().toISOString(),
          reviewHistory: []
        });
      }
    });
  });

  return findings;
}

export function detectDeliveryFailureAnomalies(
  transactions: TransactionRecord[],
  _evidenceList: EvidenceRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);

  // 1. Transaction marked completed while delivery status is failed
  activeTx.forEach((tx) => {
    if (tx.deliveryStatus === 'failed') {
      const fingerprint = generateFingerprint('RULE-DELIV-01', [tx.id], [], []);
      const isCompleted = tx.transactionStatus === 'completed';

      findings.push({
        id: buildDeterministicFindingId('RULE-DELIV-01', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'delivery_failure',
        ruleId: 'RULE-DELIV-01',
        ruleVersion: '1.0.0',
        severity: isCompleted ? 'high' : 'medium',
        confidence: 'strong_evidence',
        status: 'open',
        title: `${isCompleted ? 'Contradictory' : 'Unresolved'} Delivery Failure on ${tx.transactionReference}`,
        explanation: `Transaction ${tx.transactionReference} has delivery status "failed"${isCompleted ? ' while marked Completed' : ''}. Courier tracking shows fulfillment attempt was unsuccessful.`,
        triggerCondition: `deliveryStatus == "failed"${isCompleted ? ' && transactionStatus == "completed"' : ''}`,
        investigationGuidance: 'Check tracking details with courier to confirm recipient address, reason for failure, or reschedule delivery.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: {
              deliveryStatus: tx.deliveryStatus,
              transactionStatus: tx.transactionStatus,
              courierTrackingNumber: tx.courierTrackingNumber
            }
          }
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }
  });

  // 2. Same courier tracking number across multiple active orders
  const courierMap = new Map<string, TransactionRecord[]>();
  activeTx.forEach((tx) => {
    if (tx.courierTrackingNumber && tx.courierTrackingNumber.trim().length >= 4) {
      const norm = tx.courierTrackingNumber.trim().toUpperCase();
      if (!PLACEHOLDER_PAYMENT_REFS.has(norm)) {
        const existing = courierMap.get(norm) || [];
        existing.push(tx);
        courierMap.set(norm, existing);
      }
    }
  });

  courierMap.forEach((txGroup, trackingNum) => {
    if (txGroup.length > 1) {
      const txIds = txGroup.map((t) => t.id);
      const fingerprint = generateFingerprint('RULE-DELIV-02', txIds, [], []);
      findings.push({
        id: buildDeterministicFindingId('RULE-DELIV-02', fingerprint),
        workspaceId: txGroup[0].workspaceId,
        fingerprint,
        category: 'delivery_failure',
        ruleId: 'RULE-DELIV-02',
        ruleVersion: '1.0.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Reused Courier Tracking Number across ${txGroup.length} Orders`,
        explanation: `Tracking number "${trackingNum}" is assigned to ${txGroup.length} distinct transactions (${txGroup.map((t) => t.transactionReference).join(', ')}). A single tracking number should uniquely track a single parcel dispatch.`,
        triggerCondition: `courierTrackingNumber "${trackingNum}" appears on ${txGroup.length} transactions.`,
        investigationGuidance: 'Inspect carrier receipts to ensure separate packages did not receive duplicate labels, or consolidate into a single shipment.',
        supportingRecords: txGroup.map((t) => ({
          type: 'transaction',
          id: t.id,
          reference: t.transactionReference,
          label: `Transaction ${t.transactionReference}`,
          fieldMatches: {
            courierTrackingNumber: t.courierTrackingNumber,
            customerName: t.customerName,
            deliveryStatus: t.deliveryStatus
          }
        })),
        transactionIds: txIds,
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }
  });

  return findings;
}

export function detectAmountInconsistencyAnomalies(
  transactions: TransactionRecord[],
  evidenceList: EvidenceRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);

  activeTx.forEach((tx) => {
    const txCurrency = normalizeCurrencyCode(tx.currency) || 'USD';

    // Linked invoice or receipt evidence
    const linkedInvoices = evidenceList.filter(
      (ev) =>
        (ev.category === 'invoice' || ev.category === 'receipt') &&
        (ev.primaryTransactionId === tx.id || ev.transactionIds.includes(tx.id)) &&
        !ev.isArchived
    );

    linkedInvoices.forEach((ev) => {
      const evAmountMinor = ev.referenceIdentifiers?.amountMinor;
      const evCurrency = normalizeCurrencyCode(ev.referenceIdentifiers?.currency);

      // Currency mismatch check
      if (evCurrency && evCurrency !== txCurrency) {
        const fingerprint = generateFingerprint('RULE-AMT-02', [tx.id], [ev.id], []);
        findings.push({
          id: buildDeterministicFindingId('RULE-AMT-02', fingerprint),
          workspaceId: tx.workspaceId,
          fingerprint,
          category: 'amount_inconsistency',
          ruleId: 'RULE-AMT-02',
          ruleVersion: '1.1.0',
          severity: 'medium',
          confidence: 'strong_evidence',
          status: 'open',
          title: `Currency Mismatch on ${tx.transactionReference}`,
          explanation: `Transaction ${tx.transactionReference} is denominated in ${txCurrency}, but linked ${ev.category} document "${ev.originalFileName}" specifies ${evCurrency}.`,
          triggerCondition: `transaction.currency (${txCurrency}) != evidence.currency (${evCurrency})`,
          investigationGuidance: 'Check foreign exchange conversion documentation or correct the recorded currency.',
          supportingRecords: [
            {
              type: 'transaction',
              id: tx.id,
              reference: tx.transactionReference,
              label: `Transaction ${tx.transactionReference}`,
              fieldMatches: { currency: txCurrency, totalAmountMinor: tx.totalAmountMinor }
            },
            {
              type: 'evidence',
              id: ev.id,
              reference: ev.safeFileName,
              label: `Evidence: ${ev.originalFileName}`,
              fieldMatches: { currency: evCurrency }
            }
          ],
          transactionIds: [tx.id],
          evidenceIds: [ev.id],
          complaintIds: [],
          detectedAt: new Date().toISOString(),
          firstObservedAt: new Date().toISOString(),
          lastObservedAt: new Date().toISOString(),
          reviewHistory: []
        });
        return; // Do not numerically compare minor units across differing currencies
      }

      // Exact amount mismatch when not partial and currency matches
      if (
        typeof evAmountMinor === 'number' &&
        Number.isFinite(evAmountMinor) &&
        evAmountMinor !== tx.totalAmountMinor &&
        tx.paymentStatus !== 'partially_paid' &&
        tx.paymentStatus !== 'partially_refunded' &&
        tx.totalAmountMinor > 0
      ) {
        const diffMinor = Math.abs(evAmountMinor - tx.totalAmountMinor);
        // Only flag if difference is material (> 100 minor units)
        if (diffMinor > 100) {
          const fingerprint = generateFingerprint('RULE-AMT-01', [tx.id], [ev.id], []);
          findings.push({
            id: buildDeterministicFindingId('RULE-AMT-01', fingerprint),
            workspaceId: tx.workspaceId,
            fingerprint,
            category: 'amount_inconsistency',
            ruleId: 'RULE-AMT-01',
            ruleVersion: '1.1.0',
            severity: 'medium',
            confidence: 'strong_evidence',
            status: 'open',
            title: `Amount Mismatch between Order & ${ev.category} (${tx.transactionReference})`,
            explanation: `Transaction ${tx.transactionReference} total is ${formatMoneyDisplay(tx.totalAmountMinor, txCurrency)}, but linked ${ev.category} "${ev.originalFileName}" indicates ${formatMoneyDisplay(evAmountMinor, evCurrency || txCurrency)} (difference of ${formatMoneyDisplay(diffMinor, txCurrency)}).`,
            triggerCondition: `evidence.amountMinor (${evAmountMinor}) != transaction.totalAmountMinor (${tx.totalAmountMinor}) [${txCurrency}]`,
            investigationGuidance: 'Verify whether shipping fees, tax adjustments, or item modifications account for the variance.',
            supportingRecords: [
              {
                type: 'transaction',
                id: tx.id,
                reference: tx.transactionReference,
                label: `Transaction ${tx.transactionReference}`,
                fieldMatches: { totalAmountMinor: tx.totalAmountMinor, currency: txCurrency }
              },
              {
                type: 'evidence',
                id: ev.id,
                reference: ev.safeFileName,
                label: `${ev.category}: ${ev.originalFileName}`,
                fieldMatches: { amountMinor: evAmountMinor, currency: evCurrency || txCurrency }
              }
            ],
            transactionIds: [tx.id],
            evidenceIds: [ev.id],
            complaintIds: [],
            detectedAt: new Date().toISOString(),
            firstObservedAt: new Date().toISOString(),
            lastObservedAt: new Date().toISOString(),
            reviewHistory: []
          });
        }
      }
    });
  });

  return findings;
}

export function detectLifecycleAnomalies(
  transactions: TransactionRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);

  activeTx.forEach((tx) => {
    // 1. Completed while payment is failed
    if (tx.transactionStatus === 'completed' && tx.paymentStatus === 'failed') {
      const fingerprint = generateFingerprint('RULE-LIFE-01', [tx.id], [], []);
      findings.push({
        id: buildDeterministicFindingId('RULE-LIFE-01', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'lifecycle_anomaly',
        ruleId: 'RULE-LIFE-01',
        ruleVersion: '1.0.0',
        severity: 'critical',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Completed Transaction with Failed Payment (${tx.transactionReference})`,
        explanation: `Transaction ${tx.transactionReference} has been closed as Completed, but its Payment Status is explicitly marked "Failed". Delivering or closing uncollected orders represents revenue leakage risk.`,
        triggerCondition: `transactionStatus == "completed" && paymentStatus == "failed"`,
        investigationGuidance: 'Ensure payment was settled via an alternative channel before keeping the order marked Completed, or adjust status to Open/Disputed.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: {
              transactionStatus: tx.transactionStatus,
              paymentStatus: tx.paymentStatus
            }
          }
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }

    // 2. Completed while payment is unpaid
    if (tx.transactionStatus === 'completed' && tx.paymentStatus === 'unpaid') {
      const fingerprint = generateFingerprint('RULE-LIFE-02', [tx.id], [], []);
      findings.push({
        id: buildDeterministicFindingId('RULE-LIFE-02', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'lifecycle_anomaly',
        ruleId: 'RULE-LIFE-02',
        ruleVersion: '1.0.0',
        severity: 'medium',
        confidence: 'moderate_evidence',
        status: 'open',
        title: `Completed Transaction with Unpaid Status (${tx.transactionReference})`,
        explanation: `Transaction ${tx.transactionReference} is marked Completed while Payment Status is still Unpaid. Verify that payment was collected.`,
        triggerCondition: `transactionStatus == "completed" && paymentStatus == "unpaid"`,
        investigationGuidance: 'Confirm whether bank transfer or cash-on-delivery settlement occurred and update the payment status.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: {
              transactionStatus: tx.transactionStatus,
              paymentStatus: tx.paymentStatus
            }
          }
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: [],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }
  });

  return findings;
}

export function detectComplaintPatternAnomalies(
  transactions: TransactionRecord[],
  complaints: ComplaintRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];
  const activeTx = transactions.filter((t) => !t.isArchived);
  const txById = new Map(activeTx.map((t) => [t.id, t]));

  // Group complaints by transaction
  const txComplaintsMap = new Map<string, ComplaintRecord[]>();
  complaints.forEach((cmp) => {
    if (cmp.transactionId && isComplaintUnresolved(cmp.status)) {
      const existing = txComplaintsMap.get(cmp.transactionId) || [];
      existing.push(cmp);
      txComplaintsMap.set(cmp.transactionId, existing);
    }
  });

  txComplaintsMap.forEach((cmpList, txId) => {
    const tx = txById.get(txId);
    if (!tx) return;

    // Multiple unresolved complaints on single transaction
    if (cmpList.length >= 2) {
      const cmpIds = cmpList.map((c) => c.id);
      const fingerprint = generateFingerprint('RULE-CMP-01', [tx.id], [], cmpIds);
      findings.push({
        id: buildDeterministicFindingId('RULE-CMP-01', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'complaint_pattern',
        ruleId: 'RULE-CMP-01',
        ruleVersion: '1.0.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Repeated Customer Complaints (${cmpList.length}) on ${tx.transactionReference}`,
        explanation: `Transaction ${tx.transactionReference} has accumulated ${cmpList.length} unresolved complaints (${cmpList.map((c) => c.title).join('; ')}). Multiple unresolved disputes on a single order elevate dispute and chargeback risk.`,
        triggerCondition: `unresolvedComplaints.length (${cmpList.length}) >= 2`,
        investigationGuidance: 'Contact the customer proactively to consolidate and address their grievances before chargeback escalation.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: { unresolvedComplaintCount: cmpList.length }
          },
          ...cmpList.map((c) => ({
            type: 'complaint' as const,
            id: c.id,
            reference: c.complaintId || c.id,
            label: `Complaint: ${c.title}`,
            fieldMatches: {
              category: c.category,
              status: c.status,
              priority: c.priority
            }
          }))
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: cmpIds,
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }

    // High priority delivery issue on delivered order
    const deliveryIssue = cmpList.find(
      (c) =>
        c.category === 'delivery_issue' &&
        (c.priority === 'critical' || c.priority === 'high')
    );

    if (deliveryIssue && tx.deliveryStatus === 'delivered') {
      const fingerprint = generateFingerprint('RULE-CMP-02', [tx.id], [], [deliveryIssue.id]);
      findings.push({
        id: buildDeterministicFindingId('RULE-CMP-02', fingerprint),
        workspaceId: tx.workspaceId,
        fingerprint,
        category: 'complaint_pattern',
        ruleId: 'RULE-CMP-02',
        ruleVersion: '1.0.0',
        severity: 'high',
        confidence: 'strong_evidence',
        status: 'open',
        title: `Customer Non-Delivery Claim on Marked "Delivered" Order (${tx.transactionReference})`,
        explanation: `Transaction ${tx.transactionReference} is recorded as Delivered, but an open ${deliveryIssue.priority} priority complaint ("${deliveryIssue.title}") asserts the parcel was not received.`,
        triggerCondition: `transaction.deliveryStatus == "delivered" && openComplaint.category == "${deliveryIssue.category}"`,
        investigationGuidance: 'Retrieve carrier signed proof of delivery (POD) or GPS coordinates to verify physical arrival.',
        supportingRecords: [
          {
            type: 'transaction',
            id: tx.id,
            reference: tx.transactionReference,
            label: `Transaction ${tx.transactionReference}`,
            fieldMatches: {
              deliveryStatus: tx.deliveryStatus,
              courierTrackingNumber: tx.courierTrackingNumber
            }
          },
          {
            type: 'complaint',
            id: deliveryIssue.id,
            reference: deliveryIssue.complaintId || deliveryIssue.id,
            label: `Complaint: ${deliveryIssue.title}`,
            fieldMatches: {
              category: deliveryIssue.category,
              priority: deliveryIssue.priority,
              status: deliveryIssue.status
            }
          }
        ],
        transactionIds: [tx.id],
        evidenceIds: [],
        complaintIds: [deliveryIssue.id],
        detectedAt: new Date().toISOString(),
        firstObservedAt: new Date().toISOString(),
        lastObservedAt: new Date().toISOString(),
        reviewHistory: []
      });
    }
  });

  return findings;
}

/**
 * Historical Baseline Order-Value Outlier Detection (RULE-BASE-01)
 *
 * Statistical Methodology:
 * 1. Exclusions: Archived records (`isArchived`), missing/invalid ISO currencies, and non-finite or
 *    non-positive amounts (`totalAmountMinor <= 0`) are excluded before analysis.
 * 2. Currency Isolation: Transactions are partitioned strictly by 3-letter uppercase ISO currency so
 *    incompatible currencies (e.g., USD vs EUR vs JPY) are never pooled into the same baseline.
 * 3. Minimum Sample Size: Each currency cohort requires at least 10 valid active transactions
 *    (providing n >= 9 comparison peers under leave-one-out). Smaller cohorts return no baseline findings.
 * 4. Leave-One-Out Baseline: For each candidate transaction x_i, the baseline sample consists of all
 *    other n = N - 1 transactions in that currency cohort (preventing an extreme outlier from inflating
 *    its own baseline mean and standard deviation).
 * 5. Unbiased Sample Variance: Computes peer mean μ_{-i} and Bessel-corrected sample standard deviation
 *    s_{-i} = sqrt( sum((x_j - μ_{-i})^2) / (n - 1) ).
 * 6. Outlier Threshold & Zero-Variance Guard:
 *    - When s_{-i} > 0: Flag iff x_i > μ_{-i} + 2.5 * s_{-i} AND x_i > 3 * μ_{-i}.
 *    - When s_{-i} === 0 (uniform peer baseline): Never divide by zero; flag iff x_i > 3 * μ_{-i}.
 *      Uniform identical datasets (x_i === μ_{-i}) never produce false positives.
 */
export function detectHistoricalBaselineAnomalies(
  transactions: TransactionRecord[]
): RiskRadarFinding[] {
  const findings: RiskRadarFinding[] = [];

  // Partition strictly by normalized currency; exclude archived, non-finite, and non-positive records
  const cohortsByCurrency = new Map<string, TransactionRecord[]>();
  for (const tx of transactions) {
    if (tx.isArchived) continue;
    const currency = normalizeCurrencyCode(tx.currency);
    if (!currency) continue;
    if (typeof tx.totalAmountMinor !== 'number' || !Number.isFinite(tx.totalAmountMinor) || tx.totalAmountMinor <= 0) {
      continue;
    }
    const list = cohortsByCurrency.get(currency) || [];
    list.push(tx);
    cohortsByCurrency.set(currency, list);
  }

  cohortsByCurrency.forEach((cohort, currency) => {
    // Require minimum 10 valid active transactions in the same currency
    if (cohort.length < 10) {
      return;
    }

    const totalMinorAll = cohort.reduce((acc, t) => acc + t.totalAmountMinor, 0);
    const peerCount = cohort.length - 1; // guaranteed >= 9

    cohort.forEach((tx) => {
      const observedMinor = tx.totalAmountMinor;
      const peerMeanMinor = (totalMinorAll - observedMinor) / peerCount;

      let sumSquaredDiff = 0;
      for (const peer of cohort) {
        if (peer === tx) continue;
        const diff = peer.totalAmountMinor - peerMeanMinor;
        sumSquaredDiff += diff * diff;
      }

      // Bessel-corrected sample standard deviation (n - 1 denominator; peerCount >= 9)
      const peerSampleVarianceMinor = sumSquaredDiff / (peerCount - 1);
      const peerSampleStdDevMinor = Math.sqrt(peerSampleVarianceMinor);

      const threeXThresholdMinor = 3 * peerMeanMinor;
      const sigmaThresholdMinor = peerMeanMinor + 2.5 * peerSampleStdDevMinor;
      const effectiveThresholdMinor =
        peerSampleStdDevMinor > 0
          ? Math.max(sigmaThresholdMinor, threeXThresholdMinor)
          : threeXThresholdMinor;

      const isOutlier =
        peerSampleStdDevMinor > 0
          ? observedMinor > sigmaThresholdMinor && observedMinor > threeXThresholdMinor
          : observedMinor > threeXThresholdMinor;

      if (isOutlier) {
        const observedMajor = observedMinor / 100;
        const meanMajor = peerMeanMinor / 100;
        const stdDevMajor = peerSampleStdDevMinor / 100;
        const thresholdMajor = effectiveThresholdMinor / 100;
        const fingerprint = generateFingerprint('RULE-BASE-01', [tx.id], [], []);

        const methodologyDetail =
          peerSampleStdDevMinor > 0
            ? `amount (${formatMoneyDisplay(observedMinor, currency)}) > max(leave-one-out mean + 2.5s = ${thresholdMajor.toFixed(2)} ${currency}, 3x mean = ${(3 * meanMajor).toFixed(2)} ${currency})`
            : `amount (${formatMoneyDisplay(observedMinor, currency)}) > 3x uniform peer baseline (${(3 * meanMajor).toFixed(2)} ${currency}; zero peer variance)`;

        findings.push({
          id: buildDeterministicFindingId('RULE-BASE-01', fingerprint),
          workspaceId: tx.workspaceId,
          fingerprint,
          category: 'historical_baseline',
          ruleId: 'RULE-BASE-01',
          ruleVersion: '1.1.0',
          severity: 'medium',
          confidence: 'moderate_evidence',
          status: 'open',
          title: `Unusual Order Value Spike (${tx.transactionReference})`,
          explanation: `Transaction ${tx.transactionReference} value of ${formatMoneyDisplay(observedMinor, currency)} substantially exceeds the leave-one-out ${currency} baseline (peer mean: ${meanMajor.toFixed(2)} ${currency}, sample std dev: ${stdDevMajor.toFixed(2)} ${currency} across ${peerCount} other ${currency} orders).`,
          triggerCondition: methodologyDetail,
          investigationGuidance: 'Confirm order contract and verify payment authorization for this outsized order value.',
          supportingRecords: [
            {
              type: 'transaction',
              id: tx.id,
              reference: tx.transactionReference,
              label: `Transaction ${tx.transactionReference}`,
              fieldMatches: {
                totalAmount: observedMajor,
                currency,
                historicalPeerMean: Number(meanMajor.toFixed(2)),
                sampleStdDev: Number(stdDevMajor.toFixed(2)),
                peerSampleSize: peerCount
              }
            }
          ],
          transactionIds: [tx.id],
          evidenceIds: [],
          complaintIds: [],
          detectedAt: new Date().toISOString(),
          firstObservedAt: new Date().toISOString(),
          lastObservedAt: new Date().toISOString(),
          baselineInfo: {
            metricName: 'Average Order Value (Leave-One-Out)',
            currency,
            sampleSize: peerCount,
            comparisonWindow: `${peerCount} peer ${currency} orders (${cohort.length} total)`,
            baselineValue: Number(meanMajor.toFixed(2)),
            observedValue: Number(observedMajor.toFixed(2)),
            standardDeviation: Number(stdDevMajor.toFixed(2)),
            thresholdValue: Number(thresholdMajor.toFixed(2)),
            exclusionApplied: true,
            explanation: `Observed ${observedMajor.toFixed(2)} ${currency} is ${(observedMajor / meanMajor).toFixed(1)}x the leave-one-out ${currency} mean (${meanMajor.toFixed(2)} ${currency}, s=${stdDevMajor.toFixed(2)} ${currency}, threshold=${thresholdMajor.toFixed(2)} ${currency}).`
          },
          reviewHistory: []
        });
      }
    });
  });

  return findings;
}

/**
 * Runs the complete deterministic anomaly detection suite across all supported modules.
 */
export function runAllRiskDetectionRules(params: {
  transactions: TransactionRecord[];
  evidenceList: EvidenceRecord[];
  complaints: ComplaintRecord[];
}): RiskRadarFinding[] {
  const { transactions, evidenceList, complaints } = params;

  return [
    ...detectDuplicatePaymentAnomalies(transactions, evidenceList),
    ...detectUnusualRefundAnomalies(transactions, evidenceList),
    ...detectDeliveryFailureAnomalies(transactions, evidenceList),
    ...detectAmountInconsistencyAnomalies(transactions, evidenceList),
    ...detectLifecycleAnomalies(transactions),
    ...detectComplaintPatternAnomalies(transactions, complaints),
    ...detectHistoricalBaselineAnomalies(transactions)
  ];
}
