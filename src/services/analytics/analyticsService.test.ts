import test from 'node:test';
import assert from 'node:assert/strict';
import {
  compileWorkspaceAnalytics,
  fetchWorkspaceAnalytics,
  type AiRelationshipMetricRecord,
} from './analyticsService';
import { paginateWithCursor } from '../firebase/pagination';
import type { TransactionRecord } from '../../types/transaction';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord } from '../../types/intelligence';
import { exportAnalyticsSummaryToCsv } from '../../utils/csvExport';

function makeTx(overrides: Partial<TransactionRecord> & { id: string }): TransactionRecord {
  return {
    id: overrides.id,
    workspaceId: overrides.workspaceId ?? 'ws_1',
    transactionReference: overrides.transactionReference ?? `REF-${overrides.id}`,
    transactionCategory: overrides.transactionCategory ?? 'physical_goods',
    customerName: overrides.customerName ?? `Customer ${overrides.id}`,
    customerEmail: overrides.customerEmail ?? `${overrides.id}@example.com`,
    customerPhone: overrides.customerPhone,
    productOrService: overrides.productOrService ?? `Product ${overrides.id}`,
    quantity: overrides.quantity ?? 1,
    unitPriceMinor: overrides.unitPriceMinor ?? 10000,
    totalAmountMinor: overrides.totalAmountMinor ?? 10000,
    currency: overrides.currency ?? 'USD',
    orderDate: overrides.orderDate ?? '2026-03-05',
    paymentStatus: overrides.paymentStatus ?? 'paid',
    deliveryStatus: overrides.deliveryStatus ?? 'delivered',
    transactionStatus: overrides.transactionStatus ?? 'completed',
    evidenceCount: overrides.evidenceCount ?? 0,
    unresolvedComplaintCount: overrides.unresolvedComplaintCount ?? 0,
    isArchived: false,
    createdAt: overrides.createdAt ?? '2026-03-05T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-05T10:00:00.000Z',
    createdBy: 'user_1',
    updatedBy: 'user_1',
    archivedAt: null,
    archivedBy: null,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> & { id: string }): EvidenceRecord {
  return {
    id: overrides.id,
    workspaceId: overrides.workspaceId ?? 'ws_1',
    originalFileName: overrides.originalFileName ?? `${overrides.id}.pdf`,
    safeFileName: overrides.safeFileName ?? `${overrides.id}.pdf`,
    storagePath: overrides.storagePath ?? `workspaces/ws_1/evidence/${overrides.id}.pdf`,
    fileSizeBytes: overrides.fileSizeBytes ?? 1024,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: overrides.category ?? 'invoice',
    description: overrides.description ?? '',
    uploadedBy: 'user_1',
    uploadedByName: 'Alice Auditor',
    uploadedAt: overrides.uploadedAt ?? '2026-03-05T11:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-05T11:00:00.000Z',
    updatedBy: 'user_1',
    transactionIds: overrides.transactionIds ?? [],
    primaryTransactionId: overrides.primaryTransactionId ?? null,
    reviewStatus: overrides.reviewStatus ?? 'verified',
    extractionStatus: overrides.extractionStatus ?? 'completed',
    integrityStatus: overrides.integrityStatus ?? 'hash_matches',
    sha256: overrides.sha256 ?? `${overrides.id}_sha256`,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-03-05T11:00:00.000Z',
    lastIntegrityCheckAt: '2026-03-06T12:00:00.000Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
  };
}

function makeComplaint(overrides: Partial<ComplaintRecord> & { id: string }): ComplaintRecord {
  return {
    id: overrides.id,
    workspaceId: overrides.workspaceId ?? 'ws_1',
    complaintId: overrides.complaintId ?? `CMP-${overrides.id}`,
    transactionId: overrides.transactionId ?? null,
    transactionReference: overrides.transactionReference,
    title: overrides.title ?? `Complaint ${overrides.id}`,
    description: overrides.description ?? `Details for ${overrides.id}`,
    category: overrides.category ?? 'order_dispute',
    priority: overrides.priority ?? 'high',
    status: overrides.status ?? 'open',
    reportedAt: overrides.reportedAt ?? '2026-03-06T09:00:00.000Z',
    recordedAt: overrides.recordedAt ?? '2026-03-06T09:00:00.000Z',
    assignedTo: null,
    assignedToName: null,
    linkedEvidenceIds: [],
    createdAt: overrides.createdAt ?? '2026-03-06T09:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-06T09:00:00.000Z',
    resolvedAt: null,
    createdBy: 'user_1',
    updatedBy: 'user_1',
  };
}

function makeChecklistItem(
  overrides: Partial<ChecklistItemRecord> & { id: string; transactionId: string }
): ChecklistItemRecord {
  return {
    id: overrides.id,
    workspaceId: overrides.workspaceId ?? 'ws_1',
    transactionId: overrides.transactionId,
    title: overrides.title ?? `Checklist ${overrides.id}`,
    description: overrides.description ?? 'Required document',
    required: overrides.required ?? true,
    category: overrides.category ?? 'delivery_confirmation',
    status: overrides.status ?? 'missing',
    linkedEvidenceIds: [],
    createdAt: '2026-03-05T10:00:00.000Z',
    updatedAt: '2026-03-05T10:00:00.000Z',
    createdBy: 'user_1',
    completedAt: null,
    completedBy: null,
  };
}

function paginateFixtureArray<T extends { id: string }>(items: T[], pageSize = 250) {
  return paginateWithCursor<T, number>({
    pageSize,
    getId: (item) => item.id,
    fetchPage: async (cursor, limitCount) => {
      const start = cursor ?? 0;
      const slice = items.slice(start, start + limitCount);
      return {
        items: slice,
        lastCursor: slice.length > 0 ? start + slice.length : null,
        rawCount: slice.length,
      };
    },
  });
}

test('paginateWithCursor reads all pages across boundaries with deduplication and safety-cap detection', async () => {
  const allItems = Array.from({ length: 525 }, (_, i) => ({ id: `item_${i}` }));

  // Normal multi-page walk with boundary overlap between pages
  const result = await paginateWithCursor<{ id: string }, number>({
    pageSize: 200,
    getId: (x) => x.id,
    fetchPage: async (cursor, pageSize) => {
      const start = cursor ?? 0;
      if (start === 0) {
        return { items: allItems.slice(0, 200), lastCursor: 199, rawCount: 200 };
      }
      if (start === 199) {
        // Overlapping boundary duplicates item_199
        return { items: allItems.slice(199, 399), lastCursor: 399, rawCount: 200 };
      }
      const tail = allItems.slice(399);
      return {
        items: tail,
        lastCursor: tail.length > 0 ? 525 : null,
        rawCount: tail.length,
      };
    },
  });

  assert.equal(result.isPartial, false);
  assert.equal(result.pagesFetched, 3);
  assert.equal(result.items.length, 525);
  assert.equal(new Set(result.items.map((i) => i.id)).size, 525);

  // maxPages cap flags partial data explicitly
  const capped = await paginateWithCursor<{ id: string }, number>({
    pageSize: 100,
    maxPages: 2,
    resourceLabel: 'transactions',
    getId: (x) => x.id,
    fetchPage: async (cursor, pageSize) => {
      const start = cursor ?? 0;
      const slice = allItems.slice(start, start + pageSize);
      return { items: slice, lastCursor: start + slice.length, rawCount: slice.length };
    },
  });
  assert.equal(capped.isPartial, true);
  assert.equal(capped.items.length, 200);
  assert.match(capped.warning ?? '', /transactions/);

  // Stalled cursor flags partial data explicitly
  const stalled = await paginateWithCursor<{ id: string }, number>({
    pageSize: 100,
    getId: (x) => x.id,
    fetchPage: async () => ({
      items: allItems.slice(0, 100),
      lastCursor: 50,
      rawCount: 100,
    }),
  });
  assert.equal(stalled.isPartial, true);
  assert.match(stalled.warning ?? '', /stalled/i);
});

test('fetchWorkspaceAnalytics processes >400 transactions, >500 evidence, >200 complaints, and >50 transaction checklists without silent truncation', async () => {
  const txList: TransactionRecord[] = [];
  const evList: EvidenceRecord[] = [];
  const compList: ComplaintRecord[] = [];
  const checklistMap = new Map<string, ChecklistItemRecord[]>();

  // 460 workspace transactions + 10 foreign workspace transactions split across pages
  for (let i = 0; i < 460; i++) {
    const id = `tx_${String(i).padStart(3, '0')}`;
    txList.push(
      makeTx({
        id,
        orderDate: '2026-03-08',
        totalAmountMinor: 1000,
        transactionStatus: i % 10 === 0 ? 'disputed' : 'completed',
      })
    );
    if (i < 75) {
      checklistMap.set(id, [
        makeChecklistItem({
          id: `chk_${id}`,
          transactionId: id,
          status: 'missing',
          required: true,
        }),
      ]);
    }
  }
  for (let i = 0; i < 10; i++) {
    txList.push(
      makeTx({
        id: `tx_foreign_${i}`,
        workspaceId: 'ws_other',
        orderDate: '2026-03-08',
        totalAmountMinor: 999999,
      })
    );
  }

  // 540 workspace evidence items + 5 foreign workspace items
  for (let i = 0; i < 540; i++) {
    evList.push(
      makeEvidence({
        id: `ev_${String(i).padStart(3, '0')}`,
        uploadedAt: '2026-03-08T12:00:00.000Z',
        transactionIds: [`tx_${String(i % 460).padStart(3, '0')}`],
        integrityStatus: i % 20 === 0 ? 'hash_mismatch' : 'hash_matches',
        extractionStatus: i < 120 ? 'completed' : 'not_requested',
      })
    );
  }
  evList.push(
    makeEvidence({
      id: 'ev_foreign_page2',
      workspaceId: 'ws_other',
      uploadedAt: '2026-03-08T12:00:00.000Z',
      transactionIds: ['tx_001'],
    })
  );

  // 230 workspace complaints + 3 foreign workspace complaints
  for (let i = 0; i < 230; i++) {
    compList.push(
      makeComplaint({
        id: `comp_${String(i).padStart(3, '0')}`,
        transactionId: `tx_${String(i).padStart(3, '0')}`,
        reportedAt: '2026-03-09T10:00:00.000Z',
        status: i % 2 === 0 ? 'open' : 'resolved',
      })
    );
  }
  compList.push(
    makeComplaint({
      id: 'comp_foreign_page2',
      workspaceId: 'ws_other',
      transactionId: 'tx_001',
      reportedAt: '2026-03-09T10:00:00.000Z',
    })
  );

  const analytics = await fetchWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: { preset: '30d' },
    now: new Date('2026-03-10T12:00:00.000Z'),
    loaders: {
      fetchTransactions: () => paginateFixtureArray(txList, 150),
      fetchEvidence: () => paginateFixtureArray(evList, 180),
      fetchComplaints: () => paginateFixtureArray(compList, 100),
      fetchTransactionChecklists: async (_wsId, txId) =>
        checklistMap.get(txId) ?? [],
    },
  });

  assert.equal(analytics.overview.totalTransactions, 460);
  assert.equal(analytics.overview.totalVolumeMinor, 460_000);
  assert.equal(analytics.evidenceCoverage.totalEvidenceFiles, 540);
  assert.equal(analytics.evidenceCoverage.transactionsWithEvidence, 460);
  assert.equal(analytics.complaints.totalComplaints, 230);
  assert.equal(analytics.complaints.openCount, 115);
  assert.equal(analytics.complaints.resolvedCount, 115);
  assert.equal(analytics.complaints.totalDisputedAmountMinor, 230_000);
  assert.equal(analytics.missingEvidence.totalMissingItems, 75);
  assert.equal(analytics.integrity.mismatches, 27);
  assert.equal(analytics.integrity.matches, 513);
  assert.equal(analytics.aiActivity.extractionsProcessed, 120);
  assert.equal(analytics.aiActivity.relationshipMetricsStatus, 'unavailable');
  assert.equal(analytics.aiActivity.relationshipsSuggested, null);
  assert.equal(analytics.completeness?.isComplete, true);
  assert.equal(analytics.completeness?.isPartial, false);
});

test('date filtering handles UTC boundaries consistently and does not pull out-of-window evidence or complaints into period metrics', () => {
  const txInPeriod = makeTx({
    id: 'tx_in',
    orderDate: '2026-03-05',
    totalAmountMinor: 50000,
    transactionStatus: 'completed',
  });
  const txOutPeriod = makeTx({
    id: 'tx_out',
    orderDate: '2026-02-15',
    totalAmountMinor: 80000,
    transactionStatus: 'disputed',
  });

  // In-window exact UTC boundary start + end, plus timezone shift crossing boundary
  const evBoundaryStart = makeEvidence({
    id: 'ev_start',
    uploadedAt: '2026-03-01T00:00:00.000Z',
    transactionIds: ['tx_in'],
  });
  const evBoundaryEnd = makeEvidence({
    id: 'ev_end',
    uploadedAt: '2026-03-10T23:59:59.999Z',
    transactionIds: ['tx_in'],
  });
  const evTimezoneNextUtcDay = makeEvidence({
    id: 'ev_tz_outside',
    // 2026-03-10T20:30:00-05:00 equals 2026-03-11T01:30:00Z (outside 2026-03-01..2026-03-10 UTC)
    uploadedAt: '2026-03-10T20:30:00-05:00',
    transactionIds: ['tx_in'],
  });
  const evOldLinkedToInTx = makeEvidence({
    id: 'ev_old_linked',
    uploadedAt: '2026-01-10T10:00:00.000Z',
    transactionIds: ['tx_in'],
    integrityStatus: 'hash_mismatch',
    extractionStatus: 'completed',
  });

  // Complaint from Feb linked to tx_in must NOT enter March period metrics
  const compOldLinked = makeComplaint({
    id: 'comp_old',
    transactionId: 'tx_in',
    reportedAt: '2026-02-20T12:00:00.000Z',
    createdAt: '2026-03-05T12:00:00.000Z', // reportedAt takes precedence over createdAt
  });
  // Complaint filed in March against earlier Feb transaction IS in March complaints & timeSeries
  const compInPeriodForOldTx = makeComplaint({
    id: 'comp_in',
    transactionId: 'tx_out',
    reportedAt: '2026-03-08T15:00:00.000Z',
    status: 'open',
  });

  const periodAnalytics = compileWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: {
      preset: 'custom',
      startDate: '2026-03-01',
      endDate: '2026-03-10',
    },
    transactions: [txInPeriod, txOutPeriod],
    evidence: [
      evBoundaryStart,
      evBoundaryEnd,
      evTimezoneNextUtcDay,
      evOldLinkedToInTx,
    ],
    complaints: [compOldLinked, compInPeriodForOldTx],
    now: new Date('2026-03-10T23:59:59.000Z'),
  });

  assert.equal(periodAnalytics.overview.totalTransactions, 1);
  assert.equal(periodAnalytics.overview.totalVolumeMinor, 50000);
  // Only ev_start and ev_end belong to 2026-03-01..2026-03-10 UTC
  assert.equal(periodAnalytics.evidenceCoverage.totalEvidenceFiles, 2);
  assert.equal(periodAnalytics.integrity.mismatches, 0);
  assert.equal(periodAnalytics.aiActivity.extractionsProcessed, 2);
  // Only comp_in belongs to 2026-03-01..2026-03-10 UTC; disputed tx amount resolves from workspace tx map
  assert.equal(periodAnalytics.complaints.totalComplaints, 1);
  assert.equal(periodAnalytics.complaints.totalDisputedAmountMinor, 80000);

  // Summary metrics match timeSeries sums across identical scoped datasets
  const seriesTxSum = periodAnalytics.timeSeries.reduce(
    (sum, p) => sum + p.transactionCount,
    0
  );
  const seriesEvSum = periodAnalytics.timeSeries.reduce(
    (sum, p) => sum + p.evidenceCount,
    0
  );
  const seriesCompSum = periodAnalytics.timeSeries.reduce(
    (sum, p) => sum + p.complaintCount,
    0
  );
  assert.equal(seriesTxSum, periodAnalytics.overview.totalTransactions);
  assert.equal(seriesEvSum, periodAnalytics.evidenceCoverage.totalEvidenceFiles);
  assert.equal(seriesCompSum, periodAnalytics.complaints.totalComplaints);

  // 'all' preset retains all workspace records
  const allTime = compileWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: { preset: 'all' },
    transactions: [txInPeriod, txOutPeriod],
    evidence: [
      evBoundaryStart,
      evBoundaryEnd,
      evTimezoneNextUtcDay,
      evOldLinkedToInTx,
    ],
    complaints: [compOldLinked, compInPeriodForOldTx],
  });
  assert.equal(allTime.overview.totalTransactions, 2);
  assert.equal(allTime.evidenceCoverage.totalEvidenceFiles, 4);
  assert.equal(allTime.complaints.totalComplaints, 2);
});

test('AI relationship metrics return unavailable when unpersisted and compute real counts when AI-originated records exist', () => {
  const unavailable = compileWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: { preset: 'all' },
    transactions: [makeTx({ id: 'tx_1' })],
    evidence: [],
    complaints: [],
    aiRelationships: null,
  });

  assert.equal(unavailable.aiActivity.relationshipMetricsStatus, 'unavailable');
  assert.equal(unavailable.aiActivity.relationshipsSuggested, null);
  assert.equal(unavailable.aiActivity.relationshipsConfirmed, null);
  assert.equal(unavailable.aiActivity.relationshipsRejected, null);
  assert.equal(unavailable.aiActivity.confirmationRate, null);
  assert.ok(unavailable.aiActivity.relationshipMetricsReason);

  const records: AiRelationshipMetricRecord[] = [
    {
      id: 'rel_1',
      workspaceId: 'ws_1',
      origin: 'ai',
      status: 'confirmed',
      createdAt: '2026-03-04T10:00:00.000Z',
    },
    {
      id: 'rel_2',
      workspaceId: 'ws_1',
      origin: 'ai',
      status: 'rejected',
      createdAt: '2026-03-05T10:00:00.000Z',
    },
    {
      id: 'rel_3',
      workspaceId: 'ws_1',
      origin: 'ai',
      status: 'suggested',
      createdAt: '2026-03-06T10:00:00.000Z',
    },
    // Must NOT be counted: manual/deterministic/archived/foreign/out-of-window
    {
      id: 'rel_manual',
      workspaceId: 'ws_1',
      origin: 'manual',
      status: 'confirmed',
      createdAt: '2026-03-05T10:00:00.000Z',
    },
    {
      id: 'rel_det',
      workspaceId: 'ws_1',
      origin: 'deterministic',
      status: 'suggested',
      createdAt: '2026-03-05T10:00:00.000Z',
    },
    {
      id: 'rel_arch',
      workspaceId: 'ws_1',
      origin: 'ai',
      status: 'archived',
      createdAt: '2026-03-05T10:00:00.000Z',
    },
    {
      id: 'rel_foreign',
      workspaceId: 'ws_other',
      origin: 'ai',
      status: 'confirmed',
      createdAt: '2026-03-05T10:00:00.000Z',
    },
    {
      id: 'rel_old',
      workspaceId: 'ws_1',
      origin: 'ai',
      status: 'confirmed',
      createdAt: '2026-02-01T10:00:00.000Z',
    },
  ];

  const available = compileWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: {
      preset: 'custom',
      startDate: '2026-03-01',
      endDate: '2026-03-10',
    },
    transactions: [makeTx({ id: 'tx_1' })],
    evidence: [],
    complaints: [],
    aiRelationships: records,
  });

  assert.equal(available.aiActivity.relationshipMetricsStatus, 'available');
  assert.equal(available.aiActivity.relationshipsSuggested, 3);
  assert.equal(available.aiActivity.relationshipsConfirmed, 1);
  assert.equal(available.aiActivity.relationshipsRejected, 1);
  assert.equal(available.aiActivity.confirmationRate, 33.3);
});

test('fetchWorkspaceAnalytics propagates query/checklist errors cleanly and CSV marks partial datasets explicitly', async () => {
  await assert.rejects(
    () =>
      fetchWorkspaceAnalytics({
        workspaceId: 'ws_1',
        currency: 'USD',
        filter: { preset: 'all' },
        loaders: {
          fetchTransactions: async () => ({
            items: [makeTx({ id: 'tx_1' })],
            pagesFetched: 1,
            isPartial: false,
          }),
          fetchEvidence: async () => {
            throw new Error('Permission denied on evidence');
          },
          fetchComplaints: async () => ({
            items: [],
            pagesFetched: 1,
            isPartial: false,
          }),
          fetchTransactionChecklists: async () => [],
        },
      }),
    /Permission denied on evidence/
  );

  // Checklist failure must never be swallowed silently
  await assert.rejects(
    () =>
      fetchWorkspaceAnalytics({
        workspaceId: 'ws_1',
        currency: 'USD',
        filter: { preset: 'all' },
        loaders: {
          fetchTransactions: async () => ({
            items: [makeTx({ id: 'tx_1' }), makeTx({ id: 'tx_2' })],
            pagesFetched: 1,
            isPartial: false,
          }),
          fetchEvidence: async () => ({
            items: [],
            pagesFetched: 1,
            isPartial: false,
          }),
          fetchComplaints: async () => ({
            items: [],
            pagesFetched: 1,
            isPartial: false,
          }),
          fetchTransactionChecklists: async (_wsId, txId) => {
            if (txId === 'tx_2') {
              throw new Error('Checklist subcollection unavailable');
            }
            return [];
          },
        },
      }),
    /Checklist subcollection unavailable/
  );

  // Partial pagination ceiling sets completeness.isPartial = true and marks CSV output
  const partialAnalytics = await fetchWorkspaceAnalytics({
    workspaceId: 'ws_1',
    currency: 'USD',
    filter: { preset: 'all' },
    loaders: {
      fetchTransactions: async () => ({
        items: [makeTx({ id: 'tx_1' })],
        pagesFetched: 200,
        isPartial: true,
        warning: 'Reached maximum pagination limit (200 pages) while reading transactions.',
      }),
      fetchEvidence: async () => ({
        items: [],
        pagesFetched: 1,
        isPartial: false,
      }),
      fetchComplaints: async () => ({
        items: [],
        pagesFetched: 1,
        isPartial: false,
      }),
      fetchTransactionChecklists: async () => [],
    },
  });

  assert.equal(partialAnalytics.completeness?.isComplete, false);
  assert.equal(partialAnalytics.completeness?.isPartial, true);
  assert.match(partialAnalytics.completeness?.warnings[0] ?? '', /200 pages/);

  const csv = exportAnalyticsSummaryToCsv(partialAnalytics);
  assert.ok(csv.includes('Completeness,partial_data'));
  assert.ok(csv.includes('Reached maximum pagination limit (200 pages)'));
});
