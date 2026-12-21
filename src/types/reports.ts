export type ReportType =
  | 'transaction_dossier'
  | 'evidence_inventory'
  | 'dispute_packet'
  | 'complaints_summary'
  | 'integrity_audit'
  | 'analytics_summary';

export type ReportFormat = 'pdf' | 'csv' | 'both';

export type DatePreset = '7d' | '30d' | '90d' | '1y' | 'all' | 'custom';

export interface ReportFilterCriteria {
  datePreset: DatePreset;
  startDate?: string;
  endDate?: string;
  transactionIds?: string[];
  counterpartyName?: string;
  transactionStatus?: string;
  paymentStatus?: string;
  deliveryStatus?: string;
  evidenceCategory?: string;
  reviewStatus?: string;
  artifactOriginFilter?: 'all' | 'redacted_only' | 'originals_only';
  includeAiSuggestions: boolean;
  includeTimeline: boolean;
  includeChecklists: boolean;
  includeComplaints: boolean;
  includeIntegrityHistory: boolean;
}

export interface ReportTransactionSummary {
  id: string;
  reference: string;
  category: string;
  customerName: string;
  customerEmail?: string;
  customerPhone?: string;
  productOrService: string;
  totalAmountMinor: number;
  currency: string;
  orderDate: string;
  paymentStatus: string;
  deliveryStatus: string;
  transactionStatus: string;
  evidenceCount: number;
  complaintCount: number;
  evidenceItems: Array<{
    id: string;
    fileName: string;
    category: string;
    reviewStatus: string;
    integrityStatus: string;
    sha256: string;
    uploadedAt: string;
    isRedactedDerivative?: boolean;
    originalEvidenceId?: string | null;
    redactionVersion?: number | null;
    redactionVerificationStatus?: string | null;
  }>;
  complaints: Array<{
    id: string;
    reference: string;
    reason: string;
    status: string;
    severity: string;
    disputedAmountMinor: number;
  }>;
  missingProof: string[];
  aiSuggestions: string[];
}

export interface ReportEvidenceItem {
  id: string;
  fileName: string;
  category: string;
  fileSizeBytes: number;
  reviewStatus: string;
  extractionStatus: string;
  integrityStatus: string;
  sha256: string;
  uploadedAt: string;
  uploadedByName: string;
  linkedTransactionRefs: string[];
  isRedactedDerivative?: boolean;
  originalEvidenceId?: string | null;
  redactionVersion?: number | null;
  redactionVerificationStatus?: string | null;
}

export interface ReportComplaintItem {
  id: string;
  reference: string;
  transactionRef: string;
  customerName: string;
  reason: string;
  severity: string;
  status: string;
  disputedAmountMinor: number;
  filedDate: string;
  resolutionNotes?: string;
}

export interface ReportIntegrityItem {
  evidenceId: string;
  fileName: string;
  category: string;
  storagePath: string;
  recordedSha256: string;
  recomputedSha256?: string;
  status: 'MATCH' | 'MISMATCH' | 'NOT_YET_CHECKED' | 'UNAVAILABLE';
  lastCheckedAt?: string;
  hashCalculatedAt?: string;
}

export interface ReportDataPayload {
  reportId: string;
  reportNumber: string;
  title: string;
  reportType: ReportType;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  currency: string;
  generatedAt: string;
  generatedByUid: string;
  generatedByName: string;
  filterSummary: string;
  executiveSummary: string;
  counts: {
    transactions: number;
    evidenceFiles: number;
    complaints: number;
    missingChecklistItems: number;
    aiFindings: number;
    integrityMatches: number;
    integrityMismatches: number;
  };
  financials: {
    totalVolumeMinor: number;
    paidVolumeMinor: number;
    disputedVolumeMinor: number;
    refundedVolumeMinor: number;
  };
  transactions: ReportTransactionSummary[];
  evidenceInventory: ReportEvidenceItem[];
  complaints: ReportComplaintItem[];
  integrityRecords: ReportIntegrityItem[];
  limitations: string[];
  completeness?: {
    isComplete: boolean;
    isPartial: boolean;
    warnings: string[];
  };
}

export interface GeneratedReportRecord {
  id: string;
  workspaceId: string;
  reportNumber: string;
  title: string;
  reportType: ReportType;
  description: string;
  format: ReportFormat;
  summary: string;
  status: 'completed' | 'generating' | 'failed';
  isArchived: boolean;
  filterCriteria?: Partial<ReportFilterCriteria>;
  recordCounts: {
    transactions: number;
    evidence: number;
    complaints: number;
    missingItems: number;
  };
  createdBy: string;
  createdByName: string;
  createdAt: string;
  updatedAt: string;
}
