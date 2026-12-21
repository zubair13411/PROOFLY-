import type {
  DashboardCountsInput,
  DashboardDateRangePreset,
  DashboardMetrics,
  TransactionRecord,
  WorkspaceActivityEvent,
} from '../types/transaction';

export interface DateRangeBounds {
  dateFrom: string | null;
  dateTo: string | null;
}

export function resolveDateRangeBounds(
  preset: DashboardDateRangePreset,
  customFrom?: string,
  customTo?: string,
  now: Date = new Date()
): DateRangeBounds {
  if (preset === 'all') {
    return { dateFrom: null, dateTo: null };
  }

  if (preset === 'custom') {
    return {
      dateFrom: customFrom && /^\d{4}-\d{2}-\d{2}$/.test(customFrom) ? customFrom : null,
      dateTo: customTo && /^\d{4}-\d{2}-\d{2}$/.test(customTo) ? customTo : null,
    };
  }

  const daysMap: Record<'7d' | '30d' | '90d', number> = {
    '7d': 7,
    '30d': 30,
    '90d': 90,
  };
  const endIso = now.toISOString().slice(0, 10);
  const start = new Date(now.getTime() - daysMap[preset] * 24 * 60 * 60 * 1000);
  const startIso = start.toISOString().slice(0, 10);

  return { dateFrom: startIso, dateTo: endIso };
}

export interface DashboardEvidenceSummaryInput {
  totalActiveEvidence: number;
  unlinkedEvidence: number;
  pendingReviewEvidence: number;
}

export interface DashboardChecklistSummaryInput {
  completenessPercent: number | null;
  missingRequiredCount: number;
}

export interface DashboardComplaintsSummaryInput {
  unresolvedComplaintsCount: number;
}

export function computeWorkspaceDashboardMetrics(params: {
  counts: DashboardCountsInput;
  recentTransactions: TransactionRecord[];
  recentActivity: WorkspaceActivityEvent[];
  evidenceSummary?: DashboardEvidenceSummaryInput | null;
  checklistSummary?: DashboardChecklistSummaryInput | null;
  complaintsSummary?: DashboardComplaintsSummaryInput | null;
  evidenceModuleReady?: boolean;
  checklistModuleReady?: boolean;
  complaintsModuleReady?: boolean;
}): DashboardMetrics {
  const evidenceModuleReady = Boolean(params.evidenceModuleReady || params.evidenceSummary);
  const checklistModuleReady = Boolean(params.checklistModuleReady || params.checklistSummary);
  const complaintsModuleReady = Boolean(params.complaintsModuleReady || params.complaintsSummary);

  return {
    counts: params.counts,
    evidenceModuleReady,
    evidenceCount: params.evidenceSummary
      ? params.evidenceSummary.totalActiveEvidence
      : evidenceModuleReady
        ? params.recentTransactions.reduce((acc, tx) => acc + (tx.evidenceCount || 0), 0)
        : null,
    checklistModuleReady,
    evidenceCompletenessPercent: params.checklistSummary
      ? params.checklistSummary.completenessPercent
      : null,
    missingEvidenceIndicatorsCount: params.checklistSummary
      ? params.checklistSummary.missingRequiredCount
      : null,
    complaintsModuleReady,
    unresolvedComplaintsCount: params.complaintsSummary
      ? params.complaintsSummary.unresolvedComplaintsCount
      : complaintsModuleReady
        ? params.recentTransactions.reduce(
            (acc, tx) => acc + (tx.unresolvedComplaintCount || 0),
            0
          )
        : null,
    recentTransactions: params.recentTransactions,
    recentActivity: params.recentActivity,
    isEmptyWorkspace:
      params.counts.totalTransactions === 0 && params.counts.archivedTransactions === 0,
  };
}
