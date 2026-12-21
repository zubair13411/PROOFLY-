import type { DatePreset } from './reports';

export interface AnalyticsTimeFilter {
  preset: DatePreset;
  startDate?: string;
  endDate?: string;
}

export interface StatusDistributionItem {
  key: string;
  label: string;
  count: number;
  volumeMinor?: number;
  percentage: number;
}

export interface AnalyticsTimeSeriesPoint {
  date: string;
  label: string;
  transactionCount: number;
  volumeMinor: number;
  evidenceCount: number;
  complaintCount: number;
}

export interface WorkspaceAnalyticsData {
  workspaceId: string;
  currency: string;
  filter: AnalyticsTimeFilter;
  filterDescription: string;
  calculatedAt: string;
  hasData: boolean;

  overview: {
    totalTransactions: number;
    totalVolumeMinor: number;
    averageTransactionValueMinor: number;
    completedTransactions: number;
    disputedTransactions: number;
  };

  distributions: {
    payment: StatusDistributionItem[];
    delivery: StatusDistributionItem[];
    transaction: StatusDistributionItem[];
    category: StatusDistributionItem[];
  };

  evidenceCoverage: {
    totalEvidenceFiles: number;
    transactionsWithEvidence: number;
    coveragePercentage: number;
    averageEvidencePerTransaction: number;
    verifiedPercentage: number;
  };

  missingEvidence: {
    totalMissingItems: number;
    criticalCount: number;
    highCount: number;
    mediumCount: number;
    lowCount: number;
  };

  complaints: {
    totalComplaints: number;
    openCount: number;
    underReviewCount: number;
    resolvedCount: number;
    rejectedCount: number;
    totalDisputedAmountMinor: number;
    resolutionRate: number;
  };

  reviewStatus: {
    verified: number;
    pendingReview: number;
    rejected: number;
  };

  aiActivity: {
    extractionsProcessed: number;
    relationshipsSuggested: number | null;
    relationshipsConfirmed: number | null;
    relationshipsRejected: number | null;
    confirmationRate: number | null;
    relationshipMetricsStatus: 'available' | 'unavailable';
    relationshipMetricsReason?: string;
  };

  integrity: {
    matches: number;
    mismatches: number;
    notYetChecked: number;
    unavailable: number;
    mismatchCount: number;
  };

  completeness?: {
    isComplete: boolean;
    isPartial: boolean;
    warnings: string[];
  };

  timeSeries: AnalyticsTimeSeriesPoint[];
}
