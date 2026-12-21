export type SensitiveCategory =
  | 'personal'
  | 'financial'
  | 'business'
  | 'custom';

export type SensitiveSubType =
  | 'person_name'
  | 'email'
  | 'phone'
  | 'address'
  | 'national_id'
  | 'passport'
  | 'date_of_birth'
  | 'card_number'
  | 'bank_account'
  | 'mfs_wallet'
  | 'transaction_ref'
  | 'business_contact'
  | 'confidential_id'
  | 'custom_pattern'
  | 'manual_region';

export type DetectionMethod =
  | 'pattern'
  | 'checksum_luhn'
  | 'context_pattern'
  | 'custom_literal'
  | 'custom_regex'
  | 'manual_box'
  | 'manual_text';

export type ValidationStatus =
  | 'luhn_valid'
  | 'bd_nid_format_valid'
  | 'bd_phone_valid'
  | 'intl_phone_valid'
  | 'context_matched'
  | 'regex_matched'
  | 'manual'
  | 'heuristic';

export type SuggestedAction = 'redact_recommended' | 'review_optional' | 'manual_redact';

export type DetectionReviewStatus =
  | 'pending_review'
  | 'approved'
  | 'rejected'
  | 'manually_added';

export interface NormalizedBBox {
  /** Normalized 0..1 from left edge of page/image */
  x: number;
  /** Normalized 0..1 from top edge of page/image */
  y: number;
  /** Normalized 0..1 width */
  width: number;
  /** Normalized 0..1 height */
  height: number;
}

export interface RedactionDetectionRecord {
  id: string;
  jobId: string;
  workspaceId: string;
  evidenceId: string;
  category: SensitiveCategory;
  subType: SensitiveSubType;
  ruleId: string;
  ruleLabel: string;
  detectionMethod: DetectionMethod;
  /** Safe masked representation only — never full plaintext PII */
  maskedPreview: string;
  /** SHA-256 hex digest of exact normalized matched substring for verifiable removal without storing plaintext */
  matchSha256: string;
  pageNumber: number;
  bbox?: NormalizedBBox | null;
  startOffset?: number | null;
  endOffset?: number | null;
  lineNumber?: number | null;
  confidence: number;
  validationStatus: ValidationStatus;
  suggestedAction: SuggestedAction;
  explanation: string;
  reviewStatus: DetectionReviewStatus;
  reviewedBy?: string | null;
  reviewedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CustomRedactionRule {
  id: string;
  label: string;
  mode: 'literal' | 'regex';
  pattern: string;
  category: SensitiveCategory;
  enabled: boolean;
}

export interface PageExtractionInfo {
  pageNumber: number;
  width: number;
  height: number;
  extractionMethod: 'native_text' | 'pdf_text_layer' | 'ocr_tesseract' | 'unreadable';
  textCharCount: number;
  hasRasterImages: boolean;
  isScannedImageOnly: boolean;
  ocrConfidence?: number | null;
  warning?: string | null;
}

export type RedactionScanCompleteness = 'complete' | 'partial' | 'unsupported' | 'failed';

export type RedactionVerificationStatus =
  | 'pending'
  | 'verified_redacted'
  | 'partial_warning'
  | 'unverified'
  | 'failed';

export type RedactionJobStatus =
  | 'scanned'
  | 'in_review'
  | 'generating'
  | 'completed'
  | 'failed';

export interface RedactionCategoryCounts {
  personal: number;
  financial: number;
  business: number;
  custom: number;
  total: number;
}

export interface RedactionReviewCounts {
  pending: number;
  approved: number;
  rejected: number;
  manual: number;
}

export interface RedactionJobRecord {
  id: string;
  workspaceId: string;
  evidenceId: string;
  originalFileName: string;
  originalContentType: string;
  originalFileExtension: string;
  originalFileSizeBytes: number;
  originalSha256: string;
  status: RedactionJobStatus;
  scanCompleteness: RedactionScanCompleteness;
  ocrStatus: 'not_needed' | 'completed' | 'partial' | 'unavailable' | 'failed';
  pageCount: number;
  pages: PageExtractionInfo[];
  warnings: string[];
  limitations: string[];
  categoryCounts: RedactionCategoryCounts;
  reviewCounts: RedactionReviewCounts;
  enabledCategories: SensitiveCategory[];
  customRulesCount: number;
  confirmedBy?: string | null;
  confirmedByName?: string | null;
  confirmedAt?: string | null;
  derivedEvidenceId?: string | null;
  derivedStoragePath?: string | null;
  derivedFileName?: string | null;
  derivedFileSizeBytes?: number | null;
  derivedSha256?: string | null;
  redactionVersion?: number | null;
  verificationStatus: RedactionVerificationStatus;
  verificationSummary?: string | null;
  strippedMetadataFields: string[];
  failureReason?: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}

export type RedactionAuditAction =
  | 'scan_started'
  | 'scan_completed'
  | 'scan_failed'
  | 'detection_approved'
  | 'detection_rejected'
  | 'detections_bulk_updated'
  | 'manual_box_added'
  | 'manual_text_added'
  | 'manual_detection_removed'
  | 'derivative_generation_started'
  | 'derivative_generated'
  | 'derivative_verification_failed';

export interface RedactionAuditRecord {
  id: string;
  workspaceId: string;
  jobId: string;
  evidenceId: string;
  derivedEvidenceId?: string | null;
  action: RedactionAuditAction;
  actorUid: string;
  actorName: string;
  actorRole: string;
  summary: string;
  counts?: {
    totalDetections?: number;
    approvedCount?: number;
    rejectedCount?: number;
    manualCount?: number;
  };
  verificationStatus?: RedactionVerificationStatus | null;
  originalSha256?: string | null;
  derivedSha256?: string | null;
  createdAt: string;
}

export interface RedactionPlanSummary {
  jobId: string;
  evidenceId: string;
  totalDetections: number;
  willRedactCount: number;
  rejectedCount: number;
  pendingCount: number;
  manualCount: number;
  categoryBreakdown: RedactionCategoryCounts;
  hasPartialCoverageWarning: boolean;
  warnings: string[];
}

export interface ScanRedactionInput {
  workspaceId: string;
  evidenceId: string;
  enabledCategories?: SensitiveCategory[];
  customRules?: CustomRedactionRule[];
}

export interface ReviewRedactionInput {
  workspaceId: string;
  jobId: string;
  operation:
    | 'approve_detection'
    | 'reject_detection'
    | 'reset_detection'
    | 'bulk_approve'
    | 'bulk_reject'
    | 'add_manual_box'
    | 'add_manual_text'
    | 'remove_manual';
  detectionIds?: string[];
  categoryFilter?: SensitiveCategory;
  manualBox?: {
    pageNumber: number;
    bbox: NormalizedBBox;
    label?: string;
    category?: SensitiveCategory;
  };
  manualText?: {
    targetText: string;
    label?: string;
    category?: SensitiveCategory;
  };
}

export interface GenerateRedactedInput {
  workspaceId: string;
  jobId: string;
  confirmed: boolean;
  clientRequestId?: string;
  description?: string;
  linkSameTransactions?: boolean;
}
