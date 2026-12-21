import {
  collection,
  documentId,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { handleFirestoreError, OperationType } from '../firebase/firestore';
import {
  DEFAULT_CHECKLIST_CONCURRENCY,
  fetchAllFirestoreCollectionDocs,
  mapWithConcurrency,
  type PaginateCursorResult,
} from '../firebase/pagination';
import type {
  AnalyticsTimeFilter,
  AnalyticsTimeSeriesPoint,
  StatusDistributionItem,
  WorkspaceAnalyticsData,
} from '../../types/analytics';
import type { TransactionRecord } from '../../types/transaction';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord } from '../../types/intelligence';
import { mapTransactionDoc } from '../transactions/transactionService';
import { mapEvidenceDoc } from '../evidence/evidenceService';
import { mapComplaintDoc } from '../intelligence/complaintService';
import { mapChecklistDoc } from '../checklists/checklistService';
import {
  calculateDateRange,
  isDateKeyInRange,
  normalizeDateKey,
} from '../reports/reportGenerator';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export interface AiRelationshipMetricRecord {
  id: string;
  workspaceId: string;
  origin: 'ai' | 'manual' | 'deterministic';
  status: 'suggested' | 'confirmed' | 'rejected' | 'archived';
  createdAt: string;
}

export interface AnalyticsDataLoaders {
  fetchTransactions?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<TransactionRecord>>;
  fetchEvidence?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<EvidenceRecord>>;
  fetchComplaints?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<ComplaintRecord>>;
  fetchTransactionChecklists?: (
    workspaceId: string,
    transactionId: string
  ) => Promise<ChecklistItemRecord[]>;
  fetchAiRelationships?: (
    workspaceId: string
  ) => Promise<AiRelationshipMetricRecord[] | null>;
}

export interface CompileWorkspaceAnalyticsParams {
  workspaceId: string;
  currency: string;
  filter: AnalyticsTimeFilter;
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  complaints: ComplaintRecord[];
  checklistsByTransactionId?:
    | Map<string, ChecklistItemRecord[]>
    | Record<string, ChecklistItemRecord[]>;
  aiRelationships?: AiRelationshipMetricRecord[] | null;
  now?: Date;
  isPartial?: boolean;
  completenessWarnings?: string[];
}

export function selectAnalyticsDateRange(
  filter: AnalyticsTimeFilter,
  now: Date = new Date()
) {
  return calculateDateRange(filter.preset, filter.startDate, filter.endDate, now);
}

export function compileWorkspaceAnalytics(
  params: CompileWorkspaceAnalyticsParams
): WorkspaceAnalyticsData {
  const {
    workspaceId,
    currency,
    filter,
    transactions: rawTransactions,
    evidence: rawEvidence,
    complaints: rawComplaints,
    checklistsByTransactionId,
    aiRelationships = null,
    now = new Date(),
  } = params;

  const dateRange = selectAnalyticsDateRange(filter, now);

  // Defense-in-depth: workspace isolation across all resources
  const workspaceTransactions = rawTransactions.filter(
    (tx) => tx.workspaceId === workspaceId
  );
  const workspaceEvidence = rawEvidence.filter(
    (ev) => ev.workspaceId === workspaceId
  );
  const workspaceComplaints = rawComplaints.filter(
    (comp) => comp.workspaceId === workspaceId
  );

  // Event-date filtering applied consistently using each resource's authoritative timestamp
  const scopedTransactions = workspaceTransactions.filter((tx) => {
    const txDate =
      normalizeDateKey(tx.orderDate) ?? normalizeDateKey(tx.createdAt);
    return isDateKeyInRange(txDate, dateRange);
  });

  const scopedEvidence = workspaceEvidence.filter((ev) =>
    isDateKeyInRange(normalizeDateKey(ev.uploadedAt), dateRange)
  );

  const scopedComplaints = workspaceComplaints.filter((comp) => {
    const compDate =
      normalizeDateKey(comp.reportedAt) ?? normalizeDateKey(comp.createdAt);
    return isDateKeyInRange(compDate, dateRange);
  });

  const txIdSet = new Set(scopedTransactions.map((t) => t.id));
  const allWorkspaceTxById = new Map(
    workspaceTransactions.map((t) => [t.id, t])
  );

  // Checklists across ALL scoped transactions (no 50-transaction cap)
  let totalMissingItems = 0;
  let criticalCount = 0;
  let highCount = 0;
  let mediumCount = 0;
  let lowCount = 0;

  const getChecklists = (txId: string): ChecklistItemRecord[] => {
    if (!checklistsByTransactionId) return [];
    const list =
      checklistsByTransactionId instanceof Map
        ? checklistsByTransactionId.get(txId)
        : checklistsByTransactionId[txId];
    if (!Array.isArray(list)) return [];
    return list.filter(
      (item) =>
        item.workspaceId === workspaceId && item.transactionId === txId
    );
  };

  for (const tx of scopedTransactions) {
    const items = getChecklists(tx.id);
    for (const item of items) {
      if (item.status === 'missing') {
        totalMissingItems++;
        if (item.required && tx.transactionStatus === 'disputed') {
          criticalCount++;
        } else if (item.required) {
          highCount++;
        } else if (
          item.category === 'payment_proof' ||
          item.category === 'delivery_confirmation'
        ) {
          mediumCount++;
        } else {
          lowCount++;
        }
      }
    }
  }

  // --- OVERVIEW CALCULATIONS ---
  const totalTransactions = scopedTransactions.length;
  let totalVolumeMinor = 0;
  let completedTransactions = 0;
  let disputedTransactions = 0;

  for (const tx of scopedTransactions) {
    totalVolumeMinor += tx.totalAmountMinor;
    if (tx.transactionStatus === 'completed') {
      completedTransactions++;
    }
    if (tx.transactionStatus === 'disputed') {
      disputedTransactions++;
    }
  }

  const averageTransactionValueMinor =
    totalTransactions > 0 ? Math.round(totalVolumeMinor / totalTransactions) : 0;

  // --- DISTRIBUTIONS ---
  const buildDistribution = (
    items: string[],
    labelMap: Record<string, string>,
    volumeMap?: Record<string, number>
  ): StatusDistributionItem[] => {
    const counts: Record<string, number> = {};
    for (const item of items) {
      counts[item] = (counts[item] || 0) + 1;
    }
    const total = items.length;
    return Object.entries(counts).map(([key, count]) => ({
      key,
      label: labelMap[key] || key.replace(/_/g, ' '),
      count,
      volumeMinor: volumeMap ? volumeMap[key] || 0 : undefined,
      percentage: total > 0 ? Math.round((count / total) * 1000) / 10 : 0,
    }));
  };

  const paymentVolumeMap: Record<string, number> = {};
  for (const tx of scopedTransactions) {
    paymentVolumeMap[tx.paymentStatus] =
      (paymentVolumeMap[tx.paymentStatus] || 0) + tx.totalAmountMinor;
  }

  const paymentDist = buildDistribution(
    scopedTransactions.map((t) => t.paymentStatus),
    {
      paid: 'Fully Paid',
      unpaid: 'Unpaid / Invoiced',
      partially_paid: 'Partially Paid',
      failed: 'Payment Failed',
      refunded: 'Refunded',
      partially_refunded: 'Partially Refunded',
    },
    paymentVolumeMap
  );

  const deliveryDist = buildDistribution(
    scopedTransactions.map((t) => t.deliveryStatus),
    {
      delivered: 'Delivered / Completed',
      shipped: 'Shipped / In Transit',
      processing: 'Processing',
      pending: 'Pending Dispatch',
      failed: 'Delivery Failed',
      returned: 'Returned',
      not_applicable: 'Not Applicable',
    }
  );

  const transactionDist = buildDistribution(
    scopedTransactions.map((t) => t.transactionStatus),
    {
      open: 'Open',
      completed: 'Completed',
      disputed: 'Disputed',
      cancelled: 'Cancelled',
      draft: 'Draft',
    }
  );

  const categoryDist = buildDistribution(
    scopedTransactions.map((t) => t.transactionCategory),
    {}
  );

  // --- EVIDENCE COVERAGE & INTEGRITY (consistent scopedEvidence dataset) ---
  const txWithEvidenceSet = new Set<string>();
  let verifiedEvidenceCount = 0;
  let pendingEvidenceCount = 0;
  let rejectedEvidenceCount = 0;
  let matchCount = 0;
  let mismatchCount = 0;
  let notCheckedCount = 0;
  let unavailableCount = 0;

  for (const ev of scopedEvidence) {
    for (const tid of ev.transactionIds) {
      if (txIdSet.has(tid)) {
        txWithEvidenceSet.add(tid);
      }
    }
    if (ev.reviewStatus === 'verified') verifiedEvidenceCount++;
    else if (ev.reviewStatus === 'rejected') rejectedEvidenceCount++;
    else pendingEvidenceCount++;

    if (ev.integrityStatus === 'hash_matches') {
      matchCount++;
    } else if (ev.integrityStatus === 'hash_mismatch') {
      mismatchCount++;
    } else if (!ev.sha256 || ev.integrityStatus === 'unavailable') {
      unavailableCount++;
    } else {
      notCheckedCount++;
    }
  }

  const coveragePercentage =
    totalTransactions > 0
      ? Math.round((txWithEvidenceSet.size / totalTransactions) * 1000) / 10
      : 0;

  const averageEvidencePerTransaction =
    totalTransactions > 0
      ? Math.round((scopedEvidence.length / totalTransactions) * 10) / 10
      : 0;

  const verifiedPercentage =
    scopedEvidence.length > 0
      ? Math.round((verifiedEvidenceCount / scopedEvidence.length) * 1000) / 10
      : 0;

  // --- COMPLAINTS STATS ---
  const countedDisputedTxIds = new Set<string>();
  let openComplaints = 0;
  let underReviewComplaints = 0;
  let resolvedComplaints = 0;
  let closedComplaints = 0;
  let totalDisputedAmountMinor = 0;

  for (const c of scopedComplaints) {
    if (c.transactionId && !countedDisputedTxIds.has(c.transactionId)) {
      countedDisputedTxIds.add(c.transactionId);
      totalDisputedAmountMinor +=
        allWorkspaceTxById.get(c.transactionId)?.totalAmountMinor ?? 0;
    }
    if (c.status === 'open') openComplaints++;
    else if (c.status === 'under_review') underReviewComplaints++;
    else if (c.status === 'resolved') resolvedComplaints++;
    else if (c.status === 'closed') closedComplaints++;
  }

  const totalComplaints = scopedComplaints.length;
  const resolutionRate =
    totalComplaints > 0
      ? Math.round(
          ((resolvedComplaints + closedComplaints) / totalComplaints) * 1000
        ) / 10
      : 0;

  // --- AI ACTIVITY ---
  let extractionsProcessed = 0;
  for (const ev of scopedEvidence) {
    if (ev.extractionStatus === 'completed') extractionsProcessed++;
  }

  let relationshipsSuggested: number | null = null;
  let relationshipsConfirmed: number | null = null;
  let relationshipsRejected: number | null = null;
  let confirmationRate: number | null = null;
  let relationshipMetricsStatus: 'available' | 'unavailable' = 'unavailable';
  let relationshipMetricsReason: string | undefined =
    'No persisted AI-generated relationship records exist in the workspace schema; matching suggestions are deterministic and typed relationships do not record AI provenance.';

  if (Array.isArray(aiRelationships)) {
    const scopedAiRels = aiRelationships.filter(
      (rel) =>
        rel.workspaceId === workspaceId &&
        rel.origin === 'ai' &&
        rel.status !== 'archived' &&
        isDateKeyInRange(normalizeDateKey(rel.createdAt), dateRange)
    );
    const confirmed = scopedAiRels.filter((r) => r.status === 'confirmed').length;
    const rejected = scopedAiRels.filter((r) => r.status === 'rejected').length;
    const total = scopedAiRels.length;

    relationshipsSuggested = total;
    relationshipsConfirmed = confirmed;
    relationshipsRejected = rejected;
    confirmationRate =
      total > 0 ? Math.round((confirmed / total) * 1000) / 10 : 0;
    relationshipMetricsStatus = 'available';
    relationshipMetricsReason = undefined;
  }

  // --- TIME SERIES AGGREGATIONS (same scoped datasets & event timestamps) ---
  const timeMap = new Map<
    string,
    { count: number; volume: number; evCount: number; compCount: number }
  >();

  for (const tx of scopedTransactions) {
    const d =
      normalizeDateKey(tx.orderDate) ??
      normalizeDateKey(tx.createdAt) ??
      tx.createdAt.slice(0, 10);
    const existing = timeMap.get(d) ?? {
      count: 0,
      volume: 0,
      evCount: 0,
      compCount: 0,
    };
    existing.count += 1;
    existing.volume += tx.totalAmountMinor;
    timeMap.set(d, existing);
  }

  for (const ev of scopedEvidence) {
    const d = normalizeDateKey(ev.uploadedAt) ?? ev.uploadedAt.slice(0, 10);
    const existing = timeMap.get(d) ?? {
      count: 0,
      volume: 0,
      evCount: 0,
      compCount: 0,
    };
    existing.evCount += 1;
    timeMap.set(d, existing);
  }

  for (const c of scopedComplaints) {
    const d =
      normalizeDateKey(c.reportedAt) ??
      normalizeDateKey(c.createdAt) ??
      c.createdAt.slice(0, 10);
    const existing = timeMap.get(d) ?? {
      count: 0,
      volume: 0,
      evCount: 0,
      compCount: 0,
    };
    existing.compCount += 1;
    timeMap.set(d, existing);
  }

  const sortedDates = Array.from(timeMap.keys()).sort();
  const timeSeries: AnalyticsTimeSeriesPoint[] = sortedDates
    .slice(-30)
    .map((date) => {
      const entry = timeMap.get(date)!;
      return {
        date,
        label: date.slice(5),
        transactionCount: entry.count,
        volumeMinor: entry.volume,
        evidenceCount: entry.evCount,
        complaintCount: entry.compCount,
      };
    });

  const hasData =
    totalTransactions > 0 || scopedEvidence.length > 0 || totalComplaints > 0;

  const warnings = (params.completenessWarnings ?? []).filter(
    (w) => typeof w === 'string' && w.trim().length > 0
  );
  const isPartial = Boolean(params.isPartial) || warnings.length > 0;

  return {
    workspaceId,
    currency,
    filter,
    filterDescription: dateRange.label,
    calculatedAt: now.toISOString(),
    hasData,
    overview: {
      totalTransactions,
      totalVolumeMinor,
      averageTransactionValueMinor,
      completedTransactions,
      disputedTransactions,
    },
    distributions: {
      payment: paymentDist,
      delivery: deliveryDist,
      transaction: transactionDist,
      category: categoryDist,
    },
    evidenceCoverage: {
      totalEvidenceFiles: scopedEvidence.length,
      transactionsWithEvidence: txWithEvidenceSet.size,
      coveragePercentage,
      averageEvidencePerTransaction,
      verifiedPercentage,
    },
    missingEvidence: {
      totalMissingItems,
      criticalCount,
      highCount,
      mediumCount,
      lowCount,
    },
    complaints: {
      totalComplaints,
      openCount: openComplaints,
      underReviewCount: underReviewComplaints,
      resolvedCount: resolvedComplaints,
      rejectedCount: closedComplaints,
      totalDisputedAmountMinor,
      resolutionRate,
    },
    reviewStatus: {
      verified: verifiedEvidenceCount,
      pendingReview: pendingEvidenceCount,
      rejected: rejectedEvidenceCount,
    },
    aiActivity: {
      extractionsProcessed,
      relationshipsSuggested,
      relationshipsConfirmed,
      relationshipsRejected,
      confirmationRate,
      relationshipMetricsStatus,
      relationshipMetricsReason,
    },
    integrity: {
      matches: matchCount,
      mismatches: mismatchCount,
      notYetChecked: notCheckedCount,
      unavailable: unavailableCount,
      mismatchCount,
    },
    completeness: {
      isComplete: !isPartial,
      isPartial,
      warnings,
    },
    timeSeries,
  };
}

export async function fetchWorkspaceAnalytics(params: {
  workspaceId: string;
  currency: string;
  filter: AnalyticsTimeFilter;
  loaders?: AnalyticsDataLoaders;
  now?: Date;
}): Promise<WorkspaceAnalyticsData> {
  const { workspaceId, currency, filter, loaders, now = new Date() } = params;

  if (isDemoWorkspace(workspaceId)) {
    const snap = demoRepository.getSnapshot();
    const checklistsMap = new Map<string, ChecklistItemRecord[]>();
    for (const tx of snap.transactions) {
      checklistsMap.set(tx.id, demoRepository.listTransactionChecklists(tx.id));
    }
    const aiRelationships: AiRelationshipMetricRecord[] = [
      ...snap.matches.map((m) => ({
        id: m.id,
        workspaceId,
        origin: 'deterministic' as const,
        status: (m.matchingStatus === 'confirmed'
          ? 'confirmed'
          : m.matchingStatus === 'rejected'
          ? 'rejected'
          : 'suggested') as AiRelationshipMetricRecord['status'],
        createdAt: m.createdAt,
      })),
      ...snap.relationships.map((r) => ({
        id: r.id,
        workspaceId,
        origin: 'manual' as const,
        status: (r.relationshipStatus === 'confirmed'
          ? 'confirmed'
          : r.relationshipStatus === 'rejected'
          ? 'rejected'
          : 'suggested') as AiRelationshipMetricRecord['status'],
        createdAt: r.createdAt,
      })),
    ];

    return compileWorkspaceAnalytics({
      workspaceId,
      currency,
      filter,
      transactions: demoRepository.queryTransactions({ archivedScope: 'all' }).items,
      evidence: demoRepository.queryEvidence({ archivedScope: 'all' }).items,
      complaints: demoRepository.listComplaints(),
      checklistsByTransactionId: checklistsMap,
      aiRelationships,
      now,
      isPartial: false,
      completenessWarnings: [],
    });
  }

  try {
    const dateRange = selectAnalyticsDateRange(filter, now);

    // 1. Fetch ALL transactions via cursor pagination
    const txResult = loaders?.fetchTransactions
      ? await loaders.fetchTransactions(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'transactions'),
          orderByField: 'orderDate',
          direction: 'desc',
          mapDoc: (id, data) => mapTransactionDoc(workspaceId, id, data),
          getId: (t) => t.id,
          resourceLabel: 'transactions',
        });

    // 2. Fetch ALL evidence via cursor pagination
    const evResult = loaders?.fetchEvidence
      ? await loaders.fetchEvidence(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'evidence'),
          orderByField: 'uploadedAt',
          direction: 'desc',
          mapDoc: (id, data) => mapEvidenceDoc(workspaceId, id, data),
          getId: (e) => e.id,
          resourceLabel: 'evidence',
        });

    // 3. Fetch ALL complaints via cursor pagination
    const compResult = loaders?.fetchComplaints
      ? await loaders.fetchComplaints(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'complaints'),
          orderByField: 'createdAt',
          direction: 'desc',
          mapDoc: (id, data) => mapComplaintDoc(workspaceId, id, data),
          getId: (c) => c.id,
          resourceLabel: 'complaints',
        });

    const completenessWarnings: string[] = [];
    if (txResult.isPartial && txResult.warning) {
      completenessWarnings.push(txResult.warning);
    }
    if (evResult.isPartial && evResult.warning) {
      completenessWarnings.push(evResult.warning);
    }
    if (compResult.isPartial && compResult.warning) {
      completenessWarnings.push(compResult.warning);
    }

    // Determine scoped transactions for checklist fetching (no 50-tx cap)
    const scopedTransactions = txResult.items
      .filter((tx) => tx.workspaceId === workspaceId)
      .filter((tx) => {
        const txDate =
          normalizeDateKey(tx.orderDate) ?? normalizeDateKey(tx.createdAt);
        return isDateKeyInRange(txDate, dateRange);
      });

    // 4. Fetch checklists for ALL scoped transactions with controlled concurrency; never swallow failures
    const checklistsMap = new Map<string, ChecklistItemRecord[]>();
    const fetchChecklistsForTx =
      loaders?.fetchTransactionChecklists ??
      (async (wsId: string, txId: string): Promise<ChecklistItemRecord[]> => {
        const chkResult = await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(
            db,
            'workspaces',
            wsId,
            'transactions',
            txId,
            'checklists'
          ),
          orderByField: documentId(),
          direction: 'asc',
          pageSize: 100,
          mapDoc: (id, data) => mapChecklistDoc(wsId, txId, id, data),
          getId: (item) => item.id,
          resourceLabel: `checklists(${txId})`,
        });
        if (chkResult.isPartial && chkResult.warning) {
          completenessWarnings.push(chkResult.warning);
        }
        return chkResult.items;
      });

    const checklistPairs = await mapWithConcurrency(
      scopedTransactions,
      DEFAULT_CHECKLIST_CONCURRENCY,
      async (tx) => {
        const items = await fetchChecklistsForTx(workspaceId, tx.id);
        return [tx.id, items] as const;
      }
    );
    for (const [txId, items] of checklistPairs) {
      checklistsMap.set(txId, items);
    }

    const aiRelationships = loaders?.fetchAiRelationships
      ? await loaders.fetchAiRelationships(workspaceId)
      : null;

    return compileWorkspaceAnalytics({
      workspaceId,
      currency,
      filter,
      transactions: txResult.items,
      evidence: evResult.items,
      complaints: compResult.items,
      checklistsByTransactionId: checklistsMap,
      aiRelationships,
      now,
      isPartial: completenessWarnings.length > 0,
      completenessWarnings,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/analytics`
    );
    throw error;
  }
}
