import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { serverTimestamp } from 'firebase/firestore';
import {
  ALL_RISK_FINDING_STATUSES,
  ALLOWED_STATUS_TRANSITIONS,
  executeRiskRadarScan,
  getRiskRadarFindings,
  getFindingReviewHistory,
  applyRiskFindingReviewAction,
  clearRiskRadarCache,
  getAllowedActionsForStatus,
  isValidRiskStatusTransition,
  mergeReviewHistory,
  stripUndefined,
  type RiskRadarPersistenceAdapter
} from './riskRadarService';
import {
  buildLegacyReviewEventId,
  planLegacyReviewHistoryMigration,
  runLegacyReviewHistoryMigration
} from './riskRadarMigration';
import {
  buildSyntheticRiskRadarPreviewFixtures,
  createPreviewMemoryPersistenceAdapter
} from '../../utils/riskRadarPreviewFixtures';
import type { WorkspaceRole } from '../../types/auth';
import type { TransactionRecord } from '../../types/transaction';
import type {
  RiskFindingReviewAction,
  RiskFindingStatus,
  RiskRadarFinding,
  RiskRadarScanResult
} from '../../types/riskRadar';

function makeTx(id: string, overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id,
    workspaceId: 'ws_paginated',
    transactionReference: `TX-${id.toUpperCase()}`,
    transactionCategory: 'physical_goods',
    customerName: `Customer ${id}`,
    productOrService: 'Widget',
    quantity: 1,
    unitPriceMinor: 10000,
    totalAmountMinor: 10000,
    currency: 'USD',
    orderDate: '2026-03-01',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'completed',
    isArchived: false,
    evidenceCount: 0,
    unresolvedComplaintCount: 0,
    createdBy: 'usr_1',
    updatedBy: 'usr_1',
    createdAt: '2026-03-01T00:00:00Z',
    updatedAt: '2026-03-01T00:00:00Z',
    archivedAt: null,
    archivedBy: null,
    ...overrides
  };
}

function createMockWorkspaceAdapter(params: {
  transactions?: TransactionRecord[];
  initialFindings?: RiskRadarFinding[];
  failOnCollection?: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
}): {
  adapter: RiskRadarPersistenceAdapter;
  findingsStore: Map<string, RiskRadarFinding>;
  reviewEventsStore: Map<string, RiskFindingReviewAction[]>;
  scanLogs: RiskRadarScanResult[];
} {
  const txList = params.transactions || [];
  const findingsStore = new Map<string, RiskRadarFinding>(
    (params.initialFindings || []).map((f) => [f.id, structuredClone(f)])
  );
  const reviewEventsStore = new Map<string, RiskFindingReviewAction[]>();
  const scanLogs: RiskRadarScanResult[] = [];

  const adapter: RiskRadarPersistenceAdapter = {
    isAuthenticated: () => true,
    fetchCollectionPage: async <T extends { id: string }>({
      collectionName,
      cursor,
      pageSize
    }: {
      workspaceId: string;
      collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
      cursor: string | null;
      pageSize: number;
    }) => {
      if (params.failOnCollection === collectionName) {
        throw new Error(`Simulated Firestore read error on ${collectionName}`);
      }
      const raw =
        collectionName === 'transactions'
          ? (txList as unknown as T[])
          : collectionName === 'riskFindings'
            ? (Array.from(findingsStore.values()) as unknown as T[])
            : ([] as T[]);

      const sorted = [...raw].sort((a, b) => a.id.localeCompare(b.id));
      const startIndex = cursor ? sorted.findIndex((item) => item.id > cursor) : 0;
      const start = startIndex === -1 ? sorted.length : startIndex;
      const page = sorted.slice(start, start + pageSize);
      const hasMore = start + pageSize < sorted.length;

      return {
        items: page.map((item) => structuredClone(item)),
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
        hasMore
      };
    },
    fetchFindingReviewEvents: async ({ findingId }) =>
      structuredClone(reviewEventsStore.get(findingId) || []),
    fetchLastScan: async () => (scanLogs.length > 0 ? structuredClone(scanLogs[scanLogs.length - 1]) : null),
    saveScanFindings: async ({ findings }) => {
      for (const f of findings) {
        findingsStore.set(
          f.id,
          structuredClone({
            ...f,
            lastReviewEventId: f.lastReviewEventId ?? null
          })
        );
      }
    },
    saveScanRecord: async ({ scanResult }) => {
      scanLogs.push(structuredClone(scanResult));
    },
    applyReviewTransaction: async ({
      findingId,
      user,
      action,
      notes,
      expectedStatus,
      expectedVersion,
      validateTransition,
      buildReviewEntry
    }) => {
      const existing = findingsStore.get(findingId);
      if (!existing) {
        throw new Error(`Finding with ID "${findingId}" was not found.`);
      }
      if (expectedStatus && existing.status !== expectedStatus) {
        throw new Error(
          `Concurrent modification detected: status is "${existing.status}", expected "${expectedStatus}".`
        );
      }
      if (typeof expectedVersion === 'number' && (existing.version ?? 0) !== expectedVersion) {
        throw new Error('Concurrent modification detected: version mismatch.');
      }

      const nextStatus = validateTransition(existing.status, action);
      const nextVersion = (existing.version ?? 0) + 1;
      const entry = buildReviewEntry(existing.status, nextStatus, nextVersion);
      const currentEvents = reviewEventsStore.get(findingId) || [];
      if (currentEvents.some((ev) => ev.id === entry.id)) {
        throw new Error(`Duplicate reviewEvent ID "${entry.id}" rejected.`);
      }
      reviewEventsStore.set(findingId, [...currentEvents, structuredClone(entry)]);

      const updated: RiskRadarFinding = {
        ...existing,
        status: nextStatus,
        version: nextVersion,
        reviewedBy: user.uid,
        reviewerName: user.displayName || 'Reviewer',
        reviewedAt: entry.timestamp,
        reviewNotes: notes?.trim() || existing.reviewNotes || null,
        lastReviewEventId: entry.id,
        // Freeze parent reviewHistory array on stored doc
        reviewHistory: existing.reviewHistory || []
      };
      findingsStore.set(findingId, updated);
      return structuredClone(updated);
    }
  };

  return { adapter, findingsStore, reviewEventsStore, scanLogs };
}

test('RiskRadarService: empty real workspace stays authentically empty (never seeds synthetic data)', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_empty_prod_check';
  const { adapter } = createMockWorkspaceAdapter({ transactions: [] });

  const retrieved = await getRiskRadarFindings(wsId, undefined, { userUid: 'usr_prod_1', persistence: adapter });
  assert.equal(retrieved.findings.length, 0);
  assert.equal(retrieved.lastScan, null);

  const scan = await executeRiskRadarScan(
    wsId,
    { uid: 'usr_prod_1', displayName: 'Owner', role: 'owner' },
    { persistence: adapter }
  );
  assert.equal(scan.status, 'complete');
  assert.equal(scan.transactionsScanned, 0);
  assert.equal(scan.findings.length, 0);
});

test('RiskRadarService: complete cursor pagination across 0, 1, 100, 101, and 255 records including cross-page anomalies', async () => {
  clearRiskRadarCache();
  const analyst = { uid: 'usr_pg', displayName: 'Analyst', role: 'analyst' as WorkspaceRole };

  for (const count of [0, 1, 100, 101, 255]) {
    clearRiskRadarCache();
    const wsId = `ws_page_${count}`;
    const txs = Array.from({ length: count }, (_, i) => {
      const idx = String(i).padStart(4, '0');
      // Place colliding paymentReference on first (0) and last (count - 1) record when count >= 101
      const payRef =
        count >= 101 && (i === 0 || i === count - 1) ? 'PAY-CROSS-PAGE-999' : `PAY-UNIQ-${idx}`;
      return makeTx(`tx_${idx}`, {
        workspaceId: wsId,
        paymentReference: payRef,
        totalAmountMinor: 10000 + i // distinct amounts avoid baseline outlier
      });
    });

    const { adapter } = createMockWorkspaceAdapter({ transactions: txs });
    const scan = await executeRiskRadarScan(wsId, analyst, { pageSize: 100, persistence: adapter });

    assert.equal(scan.status, 'complete');
    assert.equal(scan.transactionsScanned, count);
    if (count >= 101) {
      const dup = scan.findings.find((f) => f.ruleId === 'RULE-DUP-PAY-01');
      assert.ok(dup, `Expected cross-page duplicate payment detection for ${count} records`);
      assert.equal(dup.transactionIds.length, 2);
    }

    // Verify findings pagination also reads all pages
    const fetched = await getRiskRadarFindings(wsId, undefined, {
      userUid: analyst.uid,
      forceRefresh: true,
      pageSize: 1,
      persistence: adapter
    });
    assert.equal(fetched.findings.length, scan.findings.length);
  }
});

test('RiskRadarService: budget-capped scan reports status partial with cursorState and resumes to completion', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_resumable';
  const txs = Array.from({ length: 230 }, (_, i) =>
    makeTx(`tx_${String(i).padStart(4, '0')}`, {
      workspaceId: wsId,
      paymentReference: i === 5 || i === 220 ? 'PAY-SPLIT-CROSS' : `PAY-${i}`,
      totalAmountMinor: 10000 + i
    })
  );
  const { adapter } = createMockWorkspaceAdapter({ transactions: txs });
  const manager = { uid: 'usr_mgr', displayName: 'Manager', role: 'manager' as WorkspaceRole };

  // First pass: budget of 1 page of 100 -> must return 'partial', not 'complete'
  const partialScan = await executeRiskRadarScan(wsId, manager, {
    pageSize: 100,
    maxPagesPerCollection: 1,
    persistence: adapter
  });
  assert.equal(partialScan.status, 'partial');
  assert.equal(partialScan.transactionsScanned, 100);
  assert.ok(partialScan.partialReason);
  assert.equal(partialScan.cursorState?.hasMore, true);
  assert.ok(partialScan.cursorState?.transactionsCursor);

  // Resume pass: loads remaining 130 transactions and detects cross-page duplicate #5 & #220
  const completedScan = await executeRiskRadarScan(wsId, manager, {
    pageSize: 100,
    maxPagesPerCollection: 5,
    resumeFrom: {
      transactions: txs.slice(0, 100), // simulates accumulated records from pass 1
      cursorState: partialScan.cursorState
    },
    persistence: adapter
  });
  assert.equal(completedScan.status, 'complete');
  assert.equal(completedScan.transactionsScanned, 230);
  assert.equal(completedScan.cursorState?.hasMore, false);
  assert.ok(completedScan.findings.some((f) => f.ruleId === 'RULE-DUP-PAY-01'));
});

test('RiskRadarService: read failure marks scan failed and replaces stale complete cache', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_fail_check';
  const manager = { uid: 'usr_mgr', displayName: 'Manager', role: 'manager' as WorkspaceRole };

  const healthy = createMockWorkspaceAdapter({ transactions: [makeTx('tx_1', { workspaceId: wsId })] });
  const okScan = await executeRiskRadarScan(wsId, manager, { persistence: healthy.adapter });
  assert.equal(okScan.status, 'complete');

  const failing = createMockWorkspaceAdapter({ failOnCollection: 'transactions' });
  const failScan = await executeRiskRadarScan(wsId, manager, { persistence: failing.adapter });
  assert.equal(failScan.status, 'failed');
  assert.ok(failScan.errorMessage);

  const afterFail = await getRiskRadarFindings(wsId, undefined, { userUid: manager.uid, persistence: failing.adapter });
  assert.equal(afterFail.lastScan?.status, 'failed');
});

test('RiskRadarService: isolated preview fixtures support filtering and sorting cleanly', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_dev_preview_feature_i';
  const previewAdapter = createPreviewMemoryPersistenceAdapter(wsId);
  const { findings } = buildSyntheticRiskRadarPreviewFixtures(wsId);
  assert.equal(findings.length, 7);

  const searchRes = await getRiskRadarFindings(
    wsId,
    {
      searchQuery: 'TX-2026-0881',
      selectedCategories: [],
      selectedSeverities: [],
      selectedStatuses: [],
      sortBy: 'detectedAt',
      sortDirection: 'desc'
    },
    { userUid: 'preview_user', persistence: previewAdapter }
  );
  assert.equal(searchRes.findings.length, 1);
  assert.equal(searchRes.findings[0].category, 'duplicate_payment');

  const critRes = await getRiskRadarFindings(
    wsId,
    {
      searchQuery: '',
      selectedCategories: [],
      selectedSeverities: ['critical'],
      selectedStatuses: [],
      sortBy: 'severity',
      sortDirection: 'desc'
    },
    { userUid: 'preview_user', persistence: previewAdapter }
  );
  assert.ok(critRes.findings.length >= 2);
  critRes.findings.forEach((f) => assert.equal(f.severity, 'critical'));
});

test('RiskRadarService: RBAC enforces intelligence:review (blocks viewer and contributor)', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_unit_test_rbac';
  const previewAdapter = createPreviewMemoryPersistenceAdapter(wsId);
  const { findings } = await getRiskRadarFindings(wsId, undefined, {
    userUid: 'usr_analyst',
    persistence: previewAdapter
  });
  const target = findings[0];

  for (const blockedRole of ['viewer', 'contributor'] as WorkspaceRole[]) {
    await assert.rejects(
      async () => {
        await applyRiskFindingReviewAction(
          wsId,
          target.id,
          'acknowledge',
          { uid: `usr_${blockedRole}`, displayName: blockedRole, role: blockedRole },
          'Unauthorized attempt',
          { persistence: previewAdapter }
        );
      },
      { message: /permission/i }
    );
  }

  const analystUser = { uid: 'usr_analyst', displayName: 'Risk Analyst', role: 'analyst' as WorkspaceRole };
  const updated = await applyRiskFindingReviewAction(
    wsId,
    target.id,
    'acknowledge',
    analystUser,
    'Reviewed and verified duplicate payment.',
    { persistence: previewAdapter }
  );

  assert.equal(updated.status, 'acknowledged');
  assert.equal(updated.reviewedBy, 'usr_analyst');
  assert.equal(updated.reviewHistory.length, 1);
  assert.equal(updated.reviewHistory[0].previousStatus, 'open');
  assert.equal(updated.reviewHistory[0].nextStatus, 'acknowledged');
});

test('RiskRadarService: enforces strict review state machine, append-only history, and optimistic concurrency', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_unit_test_transitions';
  const previewAdapter = createPreviewMemoryPersistenceAdapter(wsId);
  const { findings } = await getRiskRadarFindings(wsId, undefined, {
    userUid: 'usr_mgr',
    persistence: previewAdapter
  });
  const target = findings[0]; // status: 'open'
  const managerUser = { uid: 'usr_mgr', displayName: 'Finance Manager', role: 'manager' as WorkspaceRole };

  // Cannot reopen an already open finding
  await assert.rejects(
    async () => {
      await applyRiskFindingReviewAction(wsId, target.id, 'reopen', managerUser, 'Invalid', {
        persistence: previewAdapter
      });
    },
    { message: /Invalid review transition/i }
  );

  const step1 = await applyRiskFindingReviewAction(wsId, target.id, 'mark_under_review', managerUser, 'Investigating', {
    persistence: previewAdapter,
    expectedStatus: 'open',
    expectedVersion: 0
  });
  assert.equal(step1.status, 'under_review');
  assert.equal(step1.version, 1);

  // Stale concurrent reviewer expecting version 0 must be rejected
  await assert.rejects(
    async () => {
      await applyRiskFindingReviewAction(wsId, target.id, 'resolve', managerUser, 'Stale write', {
        persistence: previewAdapter,
        expectedStatus: 'open',
        expectedVersion: 0
      });
    },
    { message: /Concurrent modification detected/i }
  );

  const step2 = await applyRiskFindingReviewAction(wsId, target.id, 'confirm_anomaly', managerUser, 'Confirmed issue', {
    persistence: previewAdapter
  });
  const step3 = await applyRiskFindingReviewAction(wsId, target.id, 'resolve', managerUser, 'Credited customer', {
    persistence: previewAdapter
  });
  assert.equal(step3.status, 'resolved');

  // Cannot resolve an already-resolved finding without reopening first
  assert.deepEqual(getAllowedActionsForStatus('resolved'), ['reopen']);
  await assert.rejects(
    async () => {
      await applyRiskFindingReviewAction(wsId, target.id, 'resolve', managerUser, 'Duplicate resolve', {
        persistence: previewAdapter
      });
    },
    { message: /Invalid review transition/i }
  );

  const step4 = await applyRiskFindingReviewAction(wsId, target.id, 'reopen', managerUser, 'New dispute evidence', {
    persistence: previewAdapter
  });
  assert.equal(step4.status, 'open');
  assert.equal(step4.reviewHistory.length, 4);
  assert.deepEqual(
    step4.reviewHistory.map((h) => h.action),
    ['mark_under_review', 'confirm_anomaly', 'resolve', 'reopen']
  );
});

test('RiskRadarService: session and workspace cache isolation prevents cross-user or stale leakage', async () => {
  clearRiskRadarCache();
  const txA = makeTx('tx_a1', { workspaceId: 'ws_shared', paymentReference: 'PAY-DUP-1' });
  const txA2 = makeTx('tx_a2', { workspaceId: 'ws_shared', paymentReference: 'PAY-DUP-1' });
  const adapterUserA = createMockWorkspaceAdapter({ transactions: [txA, txA2] }).adapter;
  const adapterUserB = createMockWorkspaceAdapter({ transactions: [] }).adapter;

  // User A populates cache for ws_shared
  await executeRiskRadarScan(
    'ws_shared',
    { uid: 'uid_alice', displayName: 'Alice', role: 'analyst' },
    { persistence: adapterUserA }
  );

  // User B querying the same workspaceId under their own session key must NOT receive Alice's cached findings
  const userBResult = await getRiskRadarFindings('ws_shared', undefined, {
    userUid: 'uid_bob',
    persistence: adapterUserB
  });
  assert.equal(userBResult.findings.length, 0);

  // Explicit clearRiskRadarCache clears Alice's cache as well
  clearRiskRadarCache({ uid: 'uid_alice' });
  const aliceAfterLogout = await getRiskRadarFindings('ws_shared', undefined, {
    userUid: 'uid_alice',
    persistence: adapterUserB
  });
  assert.equal(aliceAfterLogout.findings.length, 0);
});

test('RiskRadarService: executeRiskRadarScan rejects empty/default workspace honestly as failed', async () => {
  const scan = await executeRiskRadarScan('');
  assert.equal(scan.findings.length, 0);
  assert.equal(scan.findingsDetected, 0);
  assert.equal(scan.status, 'failed');
  assert.ok(scan.errorMessage);
});

test('RiskRadarService: 36-pair review state transition matrix matches firestore.rules & DRAFT_firestore.rules 1-to-1', () => {
  const expectedGraph: Record<RiskFindingStatus, RiskFindingStatus[]> = {
    open: ['acknowledged', 'under_review', 'confirmed_anomaly', 'false_positive', 'resolved'],
    acknowledged: ['under_review', 'confirmed_anomaly', 'false_positive', 'resolved'],
    under_review: ['confirmed_anomaly', 'false_positive', 'resolved'],
    confirmed_anomaly: ['under_review', 'resolved', 'false_positive'],
    false_positive: ['open'],
    resolved: ['open']
  };

  for (const fromStatus of ALL_RISK_FINDING_STATUSES) {
    assert.deepEqual([...ALLOWED_STATUS_TRANSITIONS[fromStatus]], expectedGraph[fromStatus]);
    for (const toStatus of ALL_RISK_FINDING_STATUSES) {
      const shouldAllow = expectedGraph[fromStatus].includes(toStatus);
      assert.equal(
        isValidRiskStatusTransition(fromStatus, toStatus),
        shouldAllow,
        `Mismatch for transition ${fromStatus} -> ${toStatus}`
      );
    }
  }

  // Explicitly assert previously inconsistent transitions
  assert.equal(isValidRiskStatusTransition('confirmed_anomaly', 'false_positive'), true);
  assert.equal(isValidRiskStatusTransition('acknowledged', 'open'), false);
  assert.equal(isValidRiskStatusTransition('under_review', 'open'), false);
  assert.equal(isValidRiskStatusTransition('confirmed_anomaly', 'open'), false);
  assert.equal(isValidRiskStatusTransition('resolved', 'false_positive'), false);

  // Verify firestore.rules & DRAFT_firestore.rules encode the exact same transition clauses
  for (const rulesFile of ['firestore.rules', 'DRAFT_firestore.rules']) {
    const content = fs.readFileSync(path.resolve(process.cwd(), rulesFile), 'utf8');
    const fnMatch = content.match(/function isValidRiskStatusTransition\(fromStatus, toStatus\)\s*\{([\s\S]*?)\n\s*\}/);
    assert.ok(fnMatch, `Missing isValidRiskStatusTransition in ${rulesFile}`);
    const fnBody = fnMatch[1];

    const listMatches = [...fnBody.matchAll(/fromStatus == '([a-z_]+)' && \(toStatus in \[([^\]]+)\]\)/g)];
    const eqMatches = [...fnBody.matchAll(/fromStatus == '([a-z_]+)' && toStatus == '([a-z_]+)'/g)];

    const rulesGraph: Record<string, string[]> = {};
    for (const m of listMatches) {
      rulesGraph[m[1]] = m[2].split(',').map((s) => s.trim().replace(/^'|'$/g, ''));
    }
    for (const m of eqMatches) {
      rulesGraph[m[1]] = [m[2]];
    }

    assert.deepEqual(
      Object.keys(rulesGraph).sort(),
      [...ALL_RISK_FINDING_STATUSES].sort(),
      `Status coverage mismatch in ${rulesFile}`
    );
    for (const status of ALL_RISK_FINDING_STATUSES) {
      assert.deepEqual(
        [...rulesGraph[status]].sort(),
        [...expectedGraph[status]].sort(),
        `Transition targets for ${status} in ${rulesFile} do not match app logic`
      );
    }
  }
});

test('RiskRadarService: atomic reviewEvents persistence keeps parent reviewHistory frozen across 4, 10, and 100 reviews', async () => {
  clearRiskRadarCache();
  const wsId = 'ws_long_history';
  const analyst = { uid: 'usr_analyst', displayName: 'Risk Analyst', role: 'analyst' as WorkspaceRole };

  const baseFinding: RiskRadarFinding = {
    id: 'risk_long_history_01',
    workspaceId: wsId,
    fingerprint: 'long-history:01',
    category: 'duplicate_payment',
    ruleId: 'RULE-DUP-PAY-01',
    ruleVersion: '1.1.0',
    severity: 'high',
    confidence: 'strong_evidence',
    status: 'open',
    title: 'Long History Test Finding',
    explanation: 'Synthetic test finding for multi-event review verification.',
    triggerCondition: 'Normalized paymentReference matches.',
    investigationGuidance: 'Inspect gateway ledger.',
    supportingRecords: [],
    transactionIds: ['tx_1'],
    evidenceIds: [],
    complaintIds: [],
    detectedAt: '2026-04-01T10:00:00.000Z',
    firstObservedAt: '2026-04-01T10:00:00.000Z',
    lastObservedAt: '2026-04-01T10:00:00.000Z',
    version: 0,
    reviewedBy: null,
    reviewerName: null,
    reviewedAt: null,
    reviewNotes: null,
    lastReviewEventId: null,
    reviewHistory: []
  };

  const { adapter, findingsStore, reviewEventsStore } = createMockWorkspaceAdapter({
    initialFindings: [baseFinding]
  });

  // 100 sequential valid reviews alternating resolve <-> reopen (length checkpoints: 1, 3, 4, 10, 100)
  let current = baseFinding;
  for (let i = 1; i <= 100; i += 1) {
    const action = current.status === 'open' ? 'resolve' : 'reopen';
    current = await applyRiskFindingReviewAction(
      wsId,
      baseFinding.id,
      action,
      analyst,
      `Audit review step #${i}`,
      {
        expectedStatus: current.status,
        expectedVersion: current.version,
        persistence: adapter
      }
    );
    if (i === 1 || i === 3 || i === 4 || i === 10 || i === 100) {
      assert.equal(current.version, i);
      assert.equal(current.reviewHistory.length, i);
      assert.equal(reviewEventsStore.get(baseFinding.id)?.length, i);
      // Legacy parent array remains frozen at length 0
      assert.equal(findingsStore.get(baseFinding.id)?.reviewHistory.length, 0);
      assert.equal(findingsStore.get(baseFinding.id)?.lastReviewEventId, current.lastReviewEventId);
    }
  }

  // Test confirmed_anomaly -> false_positive explicitly via applyRiskFindingReviewAction
  if (current.status === 'resolved') {
    await applyRiskFindingReviewAction(wsId, baseFinding.id, 'reopen', analyst, 'Reopen for confirm->fp check', {
      persistence: adapter
    });
  }
  const confirmed = await applyRiskFindingReviewAction(wsId, baseFinding.id, 'confirm_anomaly', analyst, 'Confirmed', {
    persistence: adapter
  });
  assert.equal(confirmed.status, 'confirmed_anomaly');
  const downgraded = await applyRiskFindingReviewAction(
    wsId,
    baseFinding.id,
    'mark_false_positive',
    analyst,
    'Reclassified as false positive after vendor confirmation',
    { persistence: adapter }
  );
  assert.equal(downgraded.status, 'false_positive');

  const loadedHistory = await getFindingReviewHistory(wsId, findingsStore.get(baseFinding.id)!, {
    persistence: adapter
  });
  assert.equal(loadedHistory.length, downgraded.reviewHistory.length);
  assert.equal(loadedHistory[loadedHistory.length - 1].nextStatus, 'false_positive');
});

test('RiskRadarService & Migration: mergeReviewHistory and idempotent migration across 0, 1, 3, 4, 10, and 100 legacy entries', async () => {
  const wsId = 'ws_mig_test';
  for (const length of [0, 1, 3, 4, 10, 100]) {
    const legacyEntries: RiskFindingReviewAction[] = Array.from({ length }, (_, idx) => {
      const isResolve = idx % 2 === 0;
      return {
        id: `legacy_rev_${idx + 1}`,
        action: isResolve ? 'resolve' : 'reopen',
        reviewerUid: 'usr_legacy',
        reviewerName: 'Legacy Analyst',
        previousStatus: isResolve ? 'open' : 'resolved',
        nextStatus: isResolve ? 'resolved' : 'open',
        notes: `Legacy review #${idx + 1}`,
        timestamp: new Date(Date.UTC(2026, 2, 1, 0, idx, 0)).toISOString()
      };
    });

    const finding: RiskRadarFinding = {
      id: `risk_mig_${length}`,
      workspaceId: wsId,
      fingerprint: `mig:${length}`,
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: length % 2 === 1 ? 'resolved' : 'open',
      title: `Migration Finding (${length})`,
      explanation: 'Legacy finding with inline reviewHistory.',
      triggerCondition: 'Normalized check.',
      investigationGuidance: 'Verify audit history.',
      supportingRecords: [],
      transactionIds: ['tx_1'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: '2026-03-01T00:00:00.000Z',
      firstObservedAt: '2026-03-01T00:00:00.000Z',
      lastObservedAt: '2026-03-01T00:00:00.000Z',
      version: length,
      reviewHistory: structuredClone(legacyEntries)
    };

    // Dry run default: plans exact events without mutating or writing
    const dryResult = await runLegacyReviewHistoryMigration({
      workspaceId: wsId,
      findings: [finding]
    });
    assert.equal(dryResult.dryRun, true);
    assert.equal(dryResult.legacyEntriesScanned, length);
    assert.equal(dryResult.eventsToCreate.length, length);
    assert.equal(dryResult.eventsWritten, 0);
    assert.equal(dryResult.legacyArraysUntouched, true);
    assert.equal(finding.reviewHistory.length, length);

    // Execute migration into simulated subcollection map and verify idempotency on second run
    const migratedSubcollection: RiskFindingReviewAction[] = [];
    const execResult = await runLegacyReviewHistoryMigration({
      workspaceId: wsId,
      findings: [finding],
      dryRun: false,
      writeMigratedEvents: async (events) => {
        for (const ev of events) {
          assert.equal(ev.id, buildLegacyReviewEventId(finding.id, ev.findingVersion - 1, ev.legacyEntryId));
          migratedSubcollection.push({
            id: ev.id,
            action: ev.action,
            reviewerUid: ev.reviewerUid,
            reviewerName: ev.reviewerName,
            previousStatus: ev.previousStatus,
            nextStatus: ev.nextStatus,
            ...(ev.notes ? { notes: ev.notes } : {}),
            findingVersion: ev.findingVersion,
            legacyEntryId: ev.legacyEntryId,
            migratedFromLegacy: true,
            timestamp: ev.timestamp
          });
        }
        return events.length;
      }
    });
    assert.equal(execResult.dryRun, false);
    assert.equal(execResult.eventsWritten, length);
    assert.equal(finding.reviewHistory.length, length, 'Legacy array must remain untouched');

    // Second plan pass must skip 100% of already-migrated events (idempotent)
    const secondPlan = planLegacyReviewHistoryMigration({
      workspaceId: wsId,
      findings: [finding],
      existingEventsByFinding: new Map([[finding.id, migratedSubcollection]])
    });
    assert.equal(secondPlan.eventsToCreate.length, 0);
    assert.equal(secondPlan.skippedAlreadyMigrated, length);

    // Merged view deduplicates legacy entries against migrated subcollection events + newer live events
    const liveNewEvent: RiskFindingReviewAction = {
      id: `rev_v${length + 1}_live`,
      action: finding.status === 'resolved' ? 'reopen' : 'acknowledge',
      reviewerUid: 'usr_live',
      reviewerName: 'Live Reviewer',
      previousStatus: finding.status,
      nextStatus: finding.status === 'resolved' ? 'open' : 'acknowledged',
      findingVersion: length + 1,
      timestamp: new Date(Date.UTC(2026, 3, 1, 0, 0, 0)).toISOString()
    };
    const merged = mergeReviewHistory(finding.reviewHistory, [...migratedSubcollection, liveNewEvent]);
    assert.equal(merged.length, length + 1);
    assert.equal(merged[merged.length - 1].id, liveNewEvent.id);
  }
});

test('RiskRadarService: stripUndefined preserves Firestore serverTimestamp() sentinels while stripping nested undefined fields', () => {
  const createdAt = serverTimestamp();
  const updatedAt = serverTimestamp();
  const dateObj = new Date('2026-12-19T12:00:00.000Z');

  const cleaned = stripUndefined({
    id: 'risk_test_01',
    optionalGone: undefined,
    createdAt,
    updatedAt,
    dateObj,
    nested: {
      keep: 'ok',
      drop: undefined,
      arr: [{ a: 1, b: undefined }]
    }
  });

  assert.strictEqual(cleaned.createdAt, createdAt);
  assert.strictEqual(cleaned.updatedAt, updatedAt);
  assert.strictEqual(cleaned.dateObj, dateObj);
  assert.equal('optionalGone' in cleaned, false);
  assert.deepEqual(cleaned.nested, { keep: 'ok', arr: [{ a: 1 }] });
});
