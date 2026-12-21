import type { TransactionCategory } from './workspace';

export type PaymentStatus =
  | 'unpaid'
  | 'pending'
  | 'partially_paid'
  | 'paid'
  | 'refunded'
  | 'partially_refunded'
  | 'failed';

export type DeliveryStatus =
  | 'not_applicable'
  | 'pending'
  | 'processing'
  | 'shipped'
  | 'delivered'
  | 'failed'
  | 'returned';

export type TransactionStatus =
  | 'draft'
  | 'open'
  | 'completed'
  | 'disputed'
  | 'cancelled';

export type ActivityEventType =
  | 'workspace.created'
  | 'workspace.updated'
  | 'transaction.created'
  | 'transaction.updated'
  | 'transaction.status_changed'
  | 'transaction.archived'
  | 'transaction.restored'
  | 'evidence_upload_started'
  | 'evidence_uploaded'
  | 'evidence_linked'
  | 'evidence_unlinked'
  | 'evidence_archived'
  | 'evidence_restored'
  | 'evidence_hash_recorded'
  | 'evidence_hash_rechecked'
  | 'evidence_hash_mismatch'
  | 'checklist_created'
  | 'checklist_updated'
  | 'checklist_completed'
  | 'matching_suggested'
  | 'matching_confirmed'
  | 'matching_rejected'
  | 'relationship_created'
  | 'relationship_archived'
  | 'complaint_created'
  | 'complaint_updated'
  | 'complaint_assigned'
  | 'complaint_status_changed'
  | 'complaint_evidence_linked'
  | 'complaint_evidence_unlinked'
  | 'complaint_resolved'
  | 'redaction_scanned'
  | 'redaction_reviewed'
  | 'redaction_generated'
  | 'redaction_failed';

export interface TransactionRecord {
  id: string;
  workspaceId: string;
  transactionReference: string;
  transactionCategory: TransactionCategory;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  orderReference?: string;
  invoiceNumber?: string;
  paymentReference?: string;
  courierTrackingNumber?: string;
  customerReference?: string;
  sellerReference?: string;
  productOrService: string;
  description?: string;
  quantity: number;
  unitPriceMinor: number;
  totalAmountMinor: number;
  currency: string;
  orderDate: string;
  paymentMethod?: string;
  paymentStatus: PaymentStatus;
  deliveryStatus: DeliveryStatus;
  transactionStatus: TransactionStatus;
  notes?: string;
  isArchived: boolean;
  evidenceCount: number;
  unresolvedComplaintCount: number;
  createdBy: string;
  updatedBy: string;
  createdAt: string;
  updatedAt: string;
  archivedAt: string | null;
  archivedBy: string | null;
}

export interface TransactionFormInput {
  transactionReference: string;
  transactionCategory: TransactionCategory;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
  orderReference?: string;
  invoiceNumber?: string;
  paymentReference?: string;
  courierTrackingNumber?: string;
  customerReference?: string;
  sellerReference?: string;
  productOrService: string;
  description: string;
  quantity: string;
  unitPriceMajor: string;
  currency: string;
  orderDate: string;
  paymentMethod: string;
  paymentStatus: PaymentStatus;
  deliveryStatus: DeliveryStatus;
  transactionStatus: TransactionStatus;
  notes: string;
}

export type ArchivedScope = 'active' | 'archived' | 'all';

export type TransactionSortField =
  | 'orderDate'
  | 'createdAt'
  | 'totalAmountMinor'
  | 'customerName'
  | 'transactionStatus';

export type TransactionSortDirection = 'asc' | 'desc';

export interface TransactionQueryFilters {
  search: string;
  transactionStatus: TransactionStatus | 'all';
  paymentStatus: PaymentStatus | 'all';
  deliveryStatus: DeliveryStatus | 'all';
  archivedScope: ArchivedScope;
  dateFrom: string;
  dateTo: string;
  sortField: TransactionSortField;
  sortDirection: TransactionSortDirection;
}

export interface WorkspaceActivityEvent {
  id: string;
  workspaceId: string;
  transactionId?: string;
  transactionReference?: string;
  entityType?: 'workspace' | 'transaction' | 'evidence' | 'checklist' | 'matching' | 'relationship' | 'complaint' | 'redaction';
  entityId?: string;
  eventType: ActivityEventType;
  summary: string;
  actorUid: string;
  actorName: string;
  createdAt: string;
}

export interface DuplicateWarningSignal {
  transactionId: string;
  transactionReference: string;
  customerName: string;
  orderDate: string;
  totalAmountMinor: number;
  currency: string;
  reason: string;
}

export type DashboardDateRangePreset = 'all' | '7d' | '30d' | '90d' | 'custom';

export interface DashboardCountsInput {
  totalTransactions: number;
  completedTransactions: number;
  pendingTransactions: number;
  disputedTransactions: number;
  archivedTransactions: number;
}

export interface DashboardMetrics {
  counts: DashboardCountsInput;
  evidenceModuleReady: boolean;
  evidenceCount: number | null;
  checklistModuleReady: boolean;
  evidenceCompletenessPercent: number | null;
  missingEvidenceIndicatorsCount: number | null;
  complaintsModuleReady: boolean;
  unresolvedComplaintsCount: number | null;
  recentTransactions: TransactionRecord[];
  recentActivity: WorkspaceActivityEvent[];
  isEmptyWorkspace: boolean;
}
