import type { EvidenceRecord } from '../../types/evidence';
import type {
  ComplaintRecord,
  EvidenceMatchResult,
  EvidenceRelationshipRecord,
  IntelligenceOverviewMetrics,
  MissingEvidenceAlert,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import { evaluateTransactionMissingEvidence } from '../../utils/missingEvidenceIntelligence';
import { fetchWorkspaceChecklistOverview } from '../checklists/checklistService';
import {
  fetchEvidenceOverviewCounts,
  fetchLinkableWorkspaceEvidence,
  fetchUnlinkedWorkspaceEvidence,
} from '../evidence/evidenceService';
import { fetchOpenComplaintsCount, queryComplaintsPage } from './complaintService';
import { fetchMatchingSuggestions, fetchPendingMatchingCounts } from './matchingService';
import {
  fetchConfirmedRelationshipsCount,
  fetchWorkspaceRelationships,
} from './relationshipService';

export interface WorkspaceIntelligenceSnapshot {
  metrics: IntelligenceOverviewMetrics;
  pendingSuggestions: EvidenceMatchResult[];
  missingEvidenceAlerts: MissingEvidenceAlert[];
  confirmedRelationships: EvidenceRelationshipRecord[];
  recentComplaints: ComplaintRecord[];
  evidenceById: Record<string, EvidenceRecord>;
  transactionById: Record<string, TransactionRecord>;
}

export async function fetchWorkspaceIntelligenceOverview(
  workspaceId: string
): Promise<WorkspaceIntelligenceSnapshot> {
  const [
    matchingCounts,
    confirmedRelationshipsCount,
    evidenceCounts,
    openComplaintsCount,
    checklistOverview,
    unlinkedEvidence,
    linkableEvidence,
    pendingSuggestions,
    confirmedRelationships,
    complaintsPage,
  ] = await Promise.all([
    fetchPendingMatchingCounts(workspaceId).catch(() => ({ pendingCount: 0, conflictCount: 0 })),
    fetchConfirmedRelationshipsCount(workspaceId).catch(() => 0),
    fetchEvidenceOverviewCounts(workspaceId).catch(() => ({
      totalActiveEvidence: 0,
      pendingReviewEvidence: 0,
      unlinkedEvidence: 0,
      mismatchEvidence: 0,
      recentUploads: [],
    })),
    fetchOpenComplaintsCount(workspaceId).catch(() => 0),
    fetchWorkspaceChecklistOverview(workspaceId).catch(() => ({
      hasInitializedChecklists: false,
      overallProgress: {
        totalItems: 0,
        totalRequired: 0,
        completedRequired: 0,
        missingRequiredCount: 0,
        linkedPendingReviewCount: 0,
        notApplicableCount: 0,
        completenessPercent: null,
      },
      transactionsWithMissingRequired: [],
      recentTransactionsChecked: [],
    })),
    fetchUnlinkedWorkspaceEvidence(workspaceId, 20).catch(() => []),
    fetchLinkableWorkspaceEvidence(workspaceId).catch(() => []),
    fetchMatchingSuggestions({ workspaceId, statusFilter: 'pending', maxItems: 25 }).catch(() => []),
    fetchWorkspaceRelationships({ workspaceId, statusFilter: 'confirmed', maxItems: 30 }).catch(
      () => []
    ),
    queryComplaintsPage({
      workspaceId,
      filters: { search: '', status: 'unresolved', priority: 'all', linkage: 'all' },
      pageSize: 12,
    }).catch(() => ({ items: [], lastDocSnapshot: null, hasMore: false })),
  ]);

  const evidenceMap = new Map<string, EvidenceRecord>();
  const evidenceById: Record<string, EvidenceRecord> = {};
  for (const ev of [...linkableEvidence, ...unlinkedEvidence]) {
    evidenceMap.set(ev.id, ev);
    evidenceById[ev.id] = ev;
  }

  const transactionById: Record<string, TransactionRecord> = {};
  const missingEvidenceAlerts: MissingEvidenceAlert[] = [];
  let incompleteTransactionsCount = 0;

  for (const entry of checklistOverview.recentTransactionsChecked) {
    transactionById[entry.transaction.id] = entry.transaction;
    const txEvidence = linkableEvidence.filter((ev) =>
      ev.transactionIds.includes(entry.transaction.id)
    );
    const txConflicts = pendingSuggestions.filter(
      (s) => s.candidateTransactionId === entry.transaction.id && s.matchingStatus === 'conflict'
    );
    const alerts = evaluateTransactionMissingEvidence({
      transaction: entry.transaction,
      checklistItems: entry.items,
      linkedEvidence: txEvidence,
      knownEvidenceById: evidenceMap,
      workspaceUnlinkedEvidence: unlinkedEvidence,
      conflictSuggestions: txConflicts,
    });
    const actionable = alerts.filter((a) => a.findingType !== 'recently_resolved');
    if (actionable.length > 0) {
      incompleteTransactionsCount += 1;
    }
    missingEvidenceAlerts.push(...alerts);
  }

  const severityOrder = { critical: 0, high: 1, medium: 2, low: 3 };
  missingEvidenceAlerts.sort(
    (a, b) => severityOrder[a.severity] - severityOrder[b.severity]
  );

  return {
    metrics: {
      pendingMatchingSuggestionsCount: matchingCounts.pendingCount,
      conflictSuggestionsCount: matchingCounts.conflictCount,
      confirmedRelationshipsCount,
      evidenceAwaitingReviewCount: evidenceCounts.pendingReviewEvidence,
      evidenceHashMismatchCount: evidenceCounts.mismatchEvidence,
      openComplaintsCount,
      inspectedTransactionsCount: checklistOverview.recentTransactionsChecked.length,
      transactionsWithIncompleteEvidenceCount: incompleteTransactionsCount,
    },
    pendingSuggestions,
    missingEvidenceAlerts,
    confirmedRelationships,
    recentComplaints: complaintsPage.items,
    evidenceById,
    transactionById,
  };
}
