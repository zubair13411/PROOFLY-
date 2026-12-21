import type { ChecklistItemRecord, EvidenceRecord } from '../types/evidence';
import type {
  ComplaintCategory,
  ComplaintFormInput,
  ComplaintIntelligenceIndicator,
  ComplaintPriority,
  ComplaintRecord,
  ComplaintStatus,
  EvidenceMatchResult,
} from '../types/intelligence';
import type { TransactionRecord } from '../types/transaction';

export const COMPLAINT_CATEGORY_LABELS: Record<ComplaintCategory, string> = {
  payment_issue: 'Payment Issue',
  delivery_issue: 'Delivery Issue',
  product_issue: 'Product Issue',
  refund_request: 'Refund Request',
  order_dispute: 'Order Dispute',
  communication_issue: 'Communication Issue',
  other: 'Other',
};

export const COMPLAINT_STATUS_LABELS: Record<ComplaintStatus, string> = {
  open: 'Open',
  under_review: 'Under Review',
  awaiting_customer: 'Awaiting Customer',
  awaiting_business: 'Awaiting Business',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const COMPLAINT_PRIORITY_LABELS: Record<ComplaintPriority, string> = {
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  critical: 'Critical',
};

export const UNRESOLVED_COMPLAINT_STATUSES: ReadonlySet<ComplaintStatus> = new Set([
  'open',
  'under_review',
  'awaiting_customer',
  'awaiting_business',
]);

export function isComplaintUnresolved(status: ComplaintStatus): boolean {
  return UNRESOLVED_COMPLAINT_STATUSES.has(status);
}

export function validateComplaintInput(input: ComplaintFormInput): {
  valid: boolean;
  errors: Partial<Record<keyof ComplaintFormInput, string>>;
} {
  const errors: Partial<Record<keyof ComplaintFormInput, string>> = {};

  if (!input.title || input.title.trim().length < 3 || input.title.trim().length > 160) {
    errors.title = 'Complaint title must be between 3 and 160 characters.';
  }
  if (!input.description || input.description.trim().length < 5 || input.description.trim().length > 2000) {
    errors.description = 'Description must be between 5 and 2,000 characters.';
  }
  if (!(input.category in COMPLAINT_CATEGORY_LABELS)) {
    errors.category = 'Select a valid complaint category.';
  }
  if (!(input.status in COMPLAINT_STATUS_LABELS)) {
    errors.status = 'Select a valid complaint status.';
  }
  if (!(input.priority in COMPLAINT_PRIORITY_LABELS)) {
    errors.priority = 'Select a valid complaint priority.';
  }
  if (!input.reportedAt || !/^\d{4}-\d{2}-\d{2}$/.test(input.reportedAt.trim())) {
    errors.reportedAt = 'Reported date must use YYYY-MM-DD format.';
  }
  if (input.customerReference && input.customerReference.trim().length > 80) {
    errors.customerReference = 'Customer reference cannot exceed 80 characters.';
  }
  if (input.resolutionSummary && input.resolutionSummary.trim().length > 1500) {
    errors.resolutionSummary = 'Resolution summary cannot exceed 1,500 characters.';
  }
  if (
    (input.status === 'resolved' || input.status === 'closed') &&
    (!input.resolutionSummary || input.resolutionSummary.trim().length < 5)
  ) {
    errors.resolutionSummary =
      'Provide a brief resolution summary (at least 5 characters) when resolving or closing a complaint.';
  }

  return { valid: Object.keys(errors).length === 0, errors };
}

/**
 * Deterministic Complaint Intelligence indicators.
 * Strictly workflow readiness indicators — never legal fault or liability conclusions.
 */
export function evaluateComplaintIntelligence(params: {
  complaint: ComplaintRecord;
  linkedTransaction: TransactionRecord | null;
  complaintEvidence: EvidenceRecord[];
  transactionEvidence: EvidenceRecord[];
  transactionChecklist: ChecklistItemRecord[];
  conflictSuggestions?: EvidenceMatchResult[];
}): ComplaintIntelligenceIndicator[] {
  const {
    complaint,
    linkedTransaction,
    complaintEvidence,
    transactionEvidence,
    transactionChecklist,
    conflictSuggestions = [],
  } = params;

  const indicators: ComplaintIntelligenceIndicator[] = [];
  const activeComplaintEvidence = complaintEvidence.filter((e) => !e.isArchived);
  const combinedEvidence = new Map<string, EvidenceRecord>();
  for (const ev of activeComplaintEvidence) combinedEvidence.set(ev.id, ev);
  for (const ev of transactionEvidence) {
    if (!ev.isArchived) combinedEvidence.set(ev.id, ev);
  }
  const allActiveEvidence = Array.from(combinedEvidence.values());

  // 1. Complaint has no linked transaction
  if (!complaint.transactionId || !linkedTransaction) {
    indicators.push({
      code: 'unlinked_transaction',
      severity: 'high',
      title: 'Complaint has no linked transaction',
      explanation:
        'This complaint is recorded as unlinked. Connecting it to a workspace transaction enables checklist and timeline correlation.',
      recommendedNextStep: 'Link this complaint to the corresponding transaction record.',
    });
  }

  // 2. Complaint has no supporting evidence attached directly
  if (complaint.linkedEvidenceIds.length === 0 && activeComplaintEvidence.length === 0) {
    indicators.push({
      code: 'no_supporting_evidence',
      severity: 'high',
      title: 'No supporting evidence attached to complaint',
      explanation:
        'No Evidence Vault files are directly linked to this complaint record yet.',
      recommendedNextStep:
        'Attach customer communication, receipts, or fulfillment proof to document this workflow.',
    });
  }

  // 3. Payment-related complaint lacks payment documentation
  if (
    (complaint.category === 'payment_issue' || complaint.category === 'refund_request') &&
    !allActiveEvidence.some(
      (ev) =>
        ev.category === 'payment_proof' ||
        ev.category === 'receipt' ||
        ev.category === 'refund_proof'
    )
  ) {
    indicators.push({
      code: 'payment_complaint_missing_payment_proof',
      severity: 'critical',
      title: 'Payment-related complaint lacks payment documentation',
      explanation:
        'No payment proof, settlement receipt, or refund proof is associated with this complaint or its linked transaction.',
      recommendedNextStep:
        'Upload or link gateway capture logs, transfer receipts, or refund records.',
    });
  }

  // 4. Delivery-related complaint lacks delivery documentation
  if (
    complaint.category === 'delivery_issue' &&
    !allActiveEvidence.some(
      (ev) => ev.category === 'waybill' || ev.category === 'delivery_confirmation'
    )
  ) {
    indicators.push({
      code: 'delivery_complaint_missing_delivery_proof',
      severity: 'critical',
      title: 'Delivery-related complaint lacks delivery documentation',
      explanation:
        'No courier waybill or delivery confirmation (POD) is associated with this delivery complaint.',
      recommendedNextStep:
        'Upload or link the carrier waybill and signed delivery confirmation.',
    });
  }

  // 5. Unresolved checklist requirements on linked transaction
  if (linkedTransaction) {
    const unresolvedReq = transactionChecklist.filter(
      (c) => c.required && c.status !== 'completed' && c.status !== 'not_applicable'
    );
    if (unresolvedReq.length > 0) {
      indicators.push({
        code: 'unresolved_checklist_requirements',
        severity: 'medium',
        title: `${unresolvedReq.length} unresolved required checklist item(s)`,
        explanation: `Linked transaction ${linkedTransaction.transactionReference} still has incomplete required evidence checklist items.`,
        recommendedNextStep:
          'Complete the remaining required checklist items on the linked transaction.',
      });
    }
  }

  // 6. Conflicting associated records (SHA-256 mismatch or active conflict suggestions)
  const hasMismatch = allActiveEvidence.some((ev) => ev.integrityStatus === 'hash_mismatch');
  const hasConflictSuggestion = conflictSuggestions.some(
    (s) =>
      s.matchingStatus === 'conflict' &&
      (linkedTransaction
        ? s.candidateTransactionId === linkedTransaction.id
        : allActiveEvidence.some((ev) => ev.id === s.evidenceId))
  );
  if (hasMismatch || hasConflictSuggestion) {
    indicators.push({
      code: 'conflicting_associated_records',
      severity: 'critical',
      title: 'Conflicting associated records detected',
      explanation: hasMismatch
        ? 'An associated Evidence Vault file shows a SHA-256 byte mismatch against its recorded upload digest.'
        : 'An associated matching candidate has conflicting identifiers requiring human review.',
      recommendedNextStep:
        'Review the flagged evidence integrity or matching conflicts before closing this complaint.',
    });
  }

  return indicators;
}
