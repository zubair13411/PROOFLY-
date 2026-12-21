export type RiskCategory =
  | 'duplicate_payment'
  | 'unusual_refund'
  | 'delivery_failure'
  | 'amount_inconsistency'
  | 'lifecycle_anomaly'
  | 'complaint_pattern'
  | 'operational_inconsistency'
  | 'historical_baseline';

export type RiskSeverity = 'critical' | 'high' | 'medium' | 'low';

export type RiskConfidence =
  | 'strong_evidence'
  | 'moderate_evidence'
  | 'weak_evidence'
  | 'insufficient_information';

export type RiskFindingStatus =
  | 'open'
  | 'acknowledged'
  | 'under_review'
  | 'confirmed_anomaly'
  | 'false_positive'
  | 'resolved';

export interface SupportingRecordRef {
  type: 'transaction' | 'evidence' | 'complaint' | 'payment';
  id: string;
  reference: string;
  label: string;
  fieldMatches?: Record<string, string | number | boolean | null | undefined>;
}

export interface RiskFindingReviewAction {
  id: string;
  action: 'acknowledge' | 'mark_under_review' | 'confirm_anomaly' | 'mark_false_positive' | 'resolve' | 'reopen';
  reviewerUid: string;
  reviewerName: string;
  previousStatus?: RiskFindingStatus;
  nextStatus?: RiskFindingStatus;
  notes?: string;
  findingVersion?: number;
  legacyEntryId?: string;
  migratedFromLegacy?: boolean;
  timestamp: string;
}

export interface RiskRadarFinding {
  id: string;
  workspaceId: string;
  fingerprint: string;
  category: RiskCategory;
  ruleId: string;
  ruleVersion: string;
  severity: RiskSeverity;
  confidence: RiskConfidence;
  status: RiskFindingStatus;
  title: string;
  explanation: string;
  triggerCondition: string;
  investigationGuidance: string;
  supportingRecords: SupportingRecordRef[];
  transactionIds: string[];
  evidenceIds: string[];
  complaintIds: string[];
  detectedAt: string;
  firstObservedAt: string;
  lastObservedAt: string;
  // Baseline context if applicable
  baselineInfo?: {
    metricName: string;
    currency?: string;
    sampleSize: number;
    comparisonWindow: string;
    baselineValue: number;
    observedValue: number;
    standardDeviation?: number;
    thresholdValue?: number;
    exclusionApplied?: boolean;
    explanation: string;
  };
  // Feature B Attribution if referenced
  featureBAttribution?: {
    disputeReadinessStatus?: string;
    evidenceGapCount?: number;
    disclaimer: string;
  };
  // Review information & optimistic concurrency control
  version?: number;
  reviewedBy?: string | null;
  reviewerName?: string | null;
  reviewedAt?: string | null;
  reviewNotes?: string | null;
  lastReviewEventId?: string | null;
  reviewHistory: RiskFindingReviewAction[];
}

export interface RiskRadarCursorState {
  transactionsCursor: string | null;
  evidenceCursor: string | null;
  complaintsCursor: string | null;
  findingsCursor: string | null;
  hasMore: boolean;
}

export interface RiskRadarScanResult {
  scanId: string;
  workspaceId: string;
  scannedAt: string;
  transactionsScanned: number;
  evidenceScanned: number;
  complaintsScanned: number;
  findingsDetected: number;
  activeFindingsCount: number;
  criticalHighCount: number;
  underReviewCount: number;
  resolvedCount: number;
  scanDurationMs: number;
  status: 'complete' | 'partial' | 'failed';
  partialReason?: string;
  errorMessage?: string;
  pagesFetched?: number;
  cursorState?: RiskRadarCursorState;
  findings: RiskRadarFinding[];
}

export interface RiskRadarFilterState {
  searchQuery: string;
  selectedCategories: RiskCategory[];
  selectedSeverities: RiskSeverity[];
  selectedStatuses: RiskFindingStatus[];
  sortBy: 'detectedAt' | 'severity' | 'confidence';
  sortDirection: 'asc' | 'desc';
}
