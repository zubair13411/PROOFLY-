export type EvidenceCategory =
  | 'invoice'
  | 'receipt'
  | 'payment_proof'
  | 'waybill'
  | 'delivery_confirmation'
  | 'customer_message'
  | 'refund_proof'
  | 'contract'
  | 'photo_proof'
  | 'other';

export type EvidenceReviewStatus = 'pending_review' | 'verified' | 'rejected' | 'archived';

export type EvidenceExtractionStatus = 'not_requested' | 'pending' | 'completed' | 'failed';

export type EvidenceIntegrityStatus =
  | 'pending'
  | 'hash_recorded'
  | 'hash_matches'
  | 'hash_mismatch'
  | 'unavailable';

export interface EvidenceReferenceIdentifiers {
  transactionId?: string;
  transactionReference?: string;
  orderReference?: string;
  invoiceNumber?: string;
  paymentReference?: string;
  courierTrackingNumber?: string;
  customerReference?: string;
  sellerReference?: string;
  customerName?: string;
  customerEmail?: string;
  customerPhone?: string;
  amountMinor?: number;
  currency?: string;
}

export interface EvidenceRecord {
  id: string;
  workspaceId: string;
  originalFileName: string;
  safeFileName: string;
  storagePath: string;
  fileSizeBytes: number;
  contentType: string;
  fileExtension: string;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  updatedAt: string;
  updatedBy: string;
  transactionIds: string[];
  primaryTransactionId: string | null;
  reviewStatus: EvidenceReviewStatus;
  extractionStatus: EvidenceExtractionStatus;
  integrityStatus: EvidenceIntegrityStatus;
  sha256: string;
  hashAlgorithm: 'SHA-256';
  hashCalculatedAt: string | null;
  lastIntegrityCheckAt: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  archivedBy: string | null;
  // Feature D — Optional Redacted Derivative Provenance Fields
  isRedactedDerivative?: boolean;
  originalEvidenceId?: string | null;
  redactionJobId?: string | null;
  redactionVersion?: number | null;
  redactionVerificationStatus?: 'verified_redacted' | 'partial_warning' | 'unverified' | 'failed' | null;
  approvedDetectionCount?: number | null;
  redactedAt?: string | null;
  redactedBy?: string | null;
}

export interface EvidenceUploadInput {
  file: File;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  transactionIds?: string[];
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  clientRequestId?: string;
  localSha256?: string;
  capturedOfflineAt?: string;
}

export type EvidenceArchivedScope = 'active' | 'archived' | 'all';

export type EvidenceSortField =
  | 'uploadedAt'
  | 'fileSizeBytes'
  | 'originalFileName'
  | 'category';

export interface EvidenceQueryFilters {
  search: string;
  category: EvidenceCategory | 'all';
  reviewStatus: EvidenceReviewStatus | 'all';
  integrityStatus: EvidenceIntegrityStatus | 'all';
  linkedScope: 'all' | 'linked' | 'unlinked';
  transactionId: string;
  archivedScope: EvidenceArchivedScope;
  sortField: EvidenceSortField;
  sortDirection: 'asc' | 'desc';
}

export type ChecklistItemStatus =
  | 'missing'
  | 'linked_pending_review'
  | 'completed'
  | 'not_applicable';

export interface ChecklistItemRecord {
  id: string;
  workspaceId: string;
  transactionId: string;
  title: string;
  description: string;
  required: boolean;
  category: EvidenceCategory;
  status: ChecklistItemStatus;
  linkedEvidenceIds: string[];
  createdAt: string;
  updatedAt: string;
  createdBy: string;
  completedAt: string | null;
  completedBy: string | null;
}

export interface ChecklistTemplateItem {
  key: string;
  title: string;
  description: string;
  required: boolean;
  category: EvidenceCategory;
}

export interface ChecklistProgressSummary {
  totalItems: number;
  totalRequired: number;
  completedRequired: number;
  missingRequiredCount: number;
  linkedPendingReviewCount: number;
  notApplicableCount: number;
  completenessPercent: number | null;
}
