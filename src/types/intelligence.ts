import type { EvidenceCategory } from './evidence';
import type { TransactionStatus } from './transaction';

// ---------------------------------------------------------------------------
// A. Deterministic Evidence Matching Engine
// ---------------------------------------------------------------------------

export type MatchingStatus =
  | 'suggested'
  | 'needs_review'
  | 'conflict'
  | 'confirmed'
  | 'rejected';

export type MatchingSignalType =
  | 'exact_transaction_id'
  | 'exact_transaction_reference'
  | 'exact_order_reference'
  | 'exact_invoice_number'
  | 'exact_payment_reference'
  | 'exact_courier_tracking_number'
  | 'exact_customer_reference'
  | 'exact_seller_reference'
  | 'customer_amount_date_match';

export interface EvidenceMatchResult {
  id: string;
  candidateTransactionId: string;
  candidateTransactionReference?: string;
  workspaceId: string;
  evidenceId: string;
  matchingStatus: MatchingStatus;
  /** Deterministic ranking score (0-100); not a statistical probability. */
  deterministicScore: number;
  matchingSignals: string[];
  conflictingSignals: string[];
  explanation: string;
  evidenceUpdatedAtSnapshot: string;
  reviewedBy: string | null;
  reviewedAt: string | null;
  createdBy: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// B. Missing Evidence Intelligence Engine
// ---------------------------------------------------------------------------

export type MissingEvidenceSeverity = 'critical' | 'high' | 'medium' | 'low';

export type MissingEvidenceFindingType =
  | 'missing_required'
  | 'completed_without_evidence'
  | 'evidence_awaiting_linkage'
  | 'archived_linked_evidence'
  | 'unrelated_transaction_link'
  | 'conflicting_records'
  | 'incomplete_documentation'
  | 'recently_resolved';

export interface MissingEvidenceAlert {
  id: string;
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  transactionStatus: TransactionStatus;
  orderDate: string;
  checklistItemId?: string;
  evidenceId?: string;
  findingType: MissingEvidenceFindingType;
  category?: EvidenceCategory;
  severity: MissingEvidenceSeverity;
  severityReason: string;
  title: string;
  explanation: string;
  recommendedAction: string;
  resolvedAt?: string | null;
}

// ---------------------------------------------------------------------------
// C. Evidence Relationship Engine
// ---------------------------------------------------------------------------

export type EvidenceRelationshipType =
  | 'supports'
  | 'payment_for'
  | 'delivery_for'
  | 'invoice_for'
  | 'communication_about'
  | 'disputes'
  | 'resolves'
  | 'references';

export type RelationshipTargetType = 'transaction' | 'evidence' | 'complaint';

export type RelationshipStatus = 'suggested' | 'confirmed' | 'rejected' | 'archived';

export interface EvidenceRelationshipRecord {
  id: string;
  relationshipId: string;
  workspaceId: string;
  sourceEvidenceId: string;
  targetType: RelationshipTargetType;
  targetId: string;
  relationshipType: EvidenceRelationshipType;
  relationshipStatus: RelationshipStatus;
  notes?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// D. Transaction Timeline Engine
// ---------------------------------------------------------------------------

export type TimelineCategory =
  | 'transaction'
  | 'payment'
  | 'delivery'
  | 'evidence'
  | 'checklist'
  | 'complaint'
  | 'activity';

export type TimelineSourceType =
  | 'transaction'
  | 'evidence'
  | 'checklist'
  | 'complaint'
  | 'relationship'
  | 'activity';

export interface TimelineEvent {
  eventId: string;
  workspaceId: string;
  transactionId: string;
  eventType: string;
  category: TimelineCategory;
  title: string;
  description: string;
  /** Event occurrence timestamp or date, ONLY when explicitly recorded in source data. */
  occurredAt: string | null;
  /** Timestamp when the underlying record or event was recorded in Firestore. */
  recordedAt: string;
  /** Timestamp when the source record was last modified, when distinct from recordedAt. */
  modifiedAt: string | null;
  actorId: string | null;
  actorName: string | null;
  sourceType: TimelineSourceType;
  sourceId: string;
  visibility: 'workspace';
  metadata?: Record<string, string | number | boolean | null>;
}

// ---------------------------------------------------------------------------
// E. Complaint Intelligence Foundation
// ---------------------------------------------------------------------------

export type ComplaintCategory =
  | 'payment_issue'
  | 'delivery_issue'
  | 'product_issue'
  | 'refund_request'
  | 'order_dispute'
  | 'communication_issue'
  | 'other';

export type ComplaintStatus =
  | 'open'
  | 'under_review'
  | 'awaiting_customer'
  | 'awaiting_business'
  | 'resolved'
  | 'closed';

export type ComplaintPriority = 'low' | 'medium' | 'high' | 'critical';

export interface ComplaintRecord {
  id: string;
  complaintId: string;
  workspaceId: string;
  transactionId: string | null;
  transactionReference?: string;
  title: string;
  description: string;
  category: ComplaintCategory;
  status: ComplaintStatus;
  priority: ComplaintPriority;
  reportedAt: string;
  recordedAt: string;
  customerReference?: string;
  assignedTo: string | null;
  assignedToName?: string | null;
  linkedEvidenceIds: string[];
  resolutionSummary?: string;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  resolvedAt: string | null;
}

export interface ComplaintFormInput {
  transactionId: string;
  title: string;
  description: string;
  category: ComplaintCategory;
  status: ComplaintStatus;
  priority: ComplaintPriority;
  reportedAt: string;
  customerReference: string;
  assignedTo: string;
  resolutionSummary: string;
}

export type ComplaintIndicatorCode =
  | 'no_supporting_evidence'
  | 'unlinked_transaction'
  | 'payment_complaint_missing_payment_proof'
  | 'delivery_complaint_missing_delivery_proof'
  | 'unresolved_checklist_requirements'
  | 'conflicting_associated_records';

export interface ComplaintIntelligenceIndicator {
  code: ComplaintIndicatorCode;
  severity: MissingEvidenceSeverity;
  title: string;
  explanation: string;
  recommendedNextStep: string;
}

// ---------------------------------------------------------------------------
// F. Evidence Intelligence Overview
// ---------------------------------------------------------------------------

export interface IntelligenceOverviewMetrics {
  pendingMatchingSuggestionsCount: number;
  conflictSuggestionsCount: number;
  confirmedRelationshipsCount: number;
  evidenceAwaitingReviewCount: number;
  evidenceHashMismatchCount: number;
  openComplaintsCount: number;
  /** Bounded assessment count from the inspected recent transactions page. */
  inspectedTransactionsCount: number;
  transactionsWithIncompleteEvidenceCount: number;
}
