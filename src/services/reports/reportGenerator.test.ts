import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  calculateDateRange,
  compileReportPayload,
  generateReportNumber,
  generateReportPayload,
  getDefaultReportTitle,
  type ReportChecklistEntry,
} from './reportGenerator';
import type { ReportFilterCriteria, ReportType } from '../../types/reports';
import type { TransactionRecord } from '../../types/transaction';
import type { EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord } from '../../types/intelligence';
import { exportReportToCsv } from '../../utils/csvExport';
import { generateReportPdf } from '../../utils/pdfExport';
import { paginateWithCursor } from '../firebase/pagination';
import { saveGeneratedReportSnapshot } from './reportService';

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
    orderDate: overrides.orderDate ?? '2026-03-10',
    paymentStatus: overrides.paymentStatus ?? 'paid',
    deliveryStatus: overrides.deliveryStatus ?? 'delivered',
    transactionStatus: overrides.transactionStatus ?? 'completed',
    evidenceCount: overrides.evidenceCount ?? 0,
    unresolvedComplaintCount: overrides.unresolvedComplaintCount ?? 0,
    isArchived: false,
    createdAt: '2026-03-10T10:00:00.000Z',
    updatedAt: '2026-03-10T10:00:00.000Z',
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
    fileSizeBytes: overrides.fileSizeBytes ?? 2048,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: overrides.category ?? 'invoice',
    description: overrides.description ?? '',
    uploadedBy: 'user_1',
    uploadedByName: 'Alice Auditor',
    uploadedAt: overrides.uploadedAt ?? '2026-03-10T11:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-03-10T11:00:00.000Z',
    updatedBy: 'user_1',
    transactionIds: overrides.transactionIds ?? [],
    primaryTransactionId: overrides.primaryTransactionId ?? null,
    reviewStatus: overrides.reviewStatus ?? 'verified',
    extractionStatus: 'completed',
    integrityStatus: overrides.integrityStatus ?? 'hash_matches',
    sha256: overrides.sha256 ?? `${overrides.id}_sha256_digest`,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-03-10T11:00:00.000Z',
    lastIntegrityCheckAt: '2026-03-11T12:00:00.000Z',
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
    reportedAt: overrides.reportedAt ?? '2026-03-12T09:00:00.000Z',
    recordedAt: overrides.recordedAt ?? '2026-03-12T09:00:00.000Z',
    assignedTo: overrides.assignedTo ?? null,
    assignedToName: overrides.assignedToName ?? null,
    linkedEvidenceIds: overrides.linkedEvidenceIds ?? [],
    createdAt: '2026-03-12T09:00:00.000Z',
    updatedAt: '2026-03-12T09:00:00.000Z',
    resolvedAt: overrides.resolvedAt ?? null,
    createdBy: 'user_1',
    updatedBy: 'user_1',
  };
}

function buildFixtureDataset() {
  const txA = makeTx({
    id: 'tx_a',
    transactionReference: 'ORD-A-100',
    customerName: 'Alpha Buyer',
    totalAmountMinor: 25000,
    transactionStatus: 'disputed',
  });
  const txB = makeTx({
    id: 'tx_b',
    transactionReference: 'ORD-B-200',
    customerName: 'Beta Buyer',
    totalAmountMinor: 50000,
    transactionStatus: 'completed',
  });
  const txC = makeTx({
    id: 'tx_c',
    transactionReference: 'ORD-C-300',
    customerName: 'Gamma Buyer',
    totalAmountMinor: 15000,
  });
  const txForeign = makeTx({
    id: 'tx_foreign',
    workspaceId: 'ws_other',
    transactionReference: 'ORD-FOREIGN-999',
    customerName: 'Foreign Tenant',
    totalAmountMinor: 99900,
  });

  const evA = makeEvidence({
    id: 'ev_a',
    originalFileName: 'alpha_invoice.pdf',
    transactionIds: ['tx_a'],
    primaryTransactionId: 'tx_a',
    integrityStatus: 'hash_matches',
    sha256: 'aaaa1111aaaa1111',
  });
  const evSharedAB = makeEvidence({
    id: 'ev_shared_ab',
    originalFileName: 'shared_carrier_manifest.pdf',
    category: 'delivery_confirmation',
    transactionIds: ['tx_a', 'tx_b'],
    primaryTransactionId: 'tx_a',
    integrityStatus: 'hash_mismatch',
    sha256: 'abab2222abab2222',
  });
  const evB = makeEvidence({
    id: 'ev_b',
    originalFileName: 'beta_secret_receipt.pdf',
    transactionIds: ['tx_b'],
    primaryTransactionId: 'tx_b',
    integrityStatus: 'hash_matches',
    sha256: 'bbbb3333bbbb3333',
  });
  const evUnlinked = makeEvidence({
    id: 'ev_unlinked',
    originalFileName: 'workspace_compliance_policy.pdf',
    transactionIds: [],
    primaryTransactionId: null,
    integrityStatus: 'hash_matches',
    sha256: 'uuuu4444uuuu4444',
  });
  const evForeign = makeEvidence({
    id: 'ev_foreign',
    workspaceId: 'ws_other',
    originalFileName: 'foreign_leak.pdf',
    transactionIds: ['tx_a'],
    primaryTransactionId: 'tx_a',
    integrityStatus: 'hash_matches',
    sha256: 'ffff5555ffff5555',
  });

  const compA = makeComplaint({
    id: 'comp_a',
    complaintId: 'CMP-A-01',
    transactionId: 'tx_a',
    transactionReference: 'ORD-A-100',
    title: 'Alpha short shipment',
  });
  const compB = makeComplaint({
    id: 'comp_b',
    complaintId: 'CMP-B-02',
    transactionId: 'tx_b',
    transactionReference: 'ORD-B-200',
    title: 'Beta damaged crate',
  });
  const compUnlinked = makeComplaint({
    id: 'comp_unlinked',
    complaintId: 'CMP-WS-03',
    transactionId: null,
    title: 'General workspace billing inquiry',
  });
  const compForeign = makeComplaint({
    id: 'comp_foreign',
    workspaceId: 'ws_other',
    complaintId: 'CMP-FOREIGN-04',
    transactionId: 'tx_a',
    title: 'Foreign workspace complaint',
  });

  const checklists = new Map<string, ReportChecklistEntry[]>([
    [
      'tx_a',
      [
        {
          title: 'Signed POD for Alpha',
          status: 'missing',
          required: true,
          workspaceId: 'ws_1',
          transactionId: 'tx_a',
        },
        {
          title: 'Spoofed cross-tx item',
          status: 'missing',
          required: true,
          workspaceId: 'ws_1',
          transactionId: 'tx_b',
        },
      ],
    ],
    [
      'tx_b',
      [
        {
          title: 'Customs declaration for Beta',
          status: 'missing',
          required: true,
          workspaceId: 'ws_1',
          transactionId: 'tx_b',
        },
      ],
    ],
  ]);

  return {
    transactions: [txA, txB, txC, txForeign],
    evidence: [evA, evSharedAB, evB, evUnlinked, evForeign],
    complaints: [compA, compB, compUnlinked, compForeign],
    checklists,
  };
}

const baseFilter: ReportFilterCriteria = {
  datePreset: 'all',
  includeAiSuggestions: true,
  includeTimeline: true,
  includeChecklists: true,
  includeComplaints: true,
  includeIntegrityHistory: true,
};

test('calculateDateRange handles presets accurately', () => {
  const allRange = calculateDateRange('all');
  assert.equal(allRange.startDate, undefined);
  assert.equal(allRange.endDate, undefined);
  assert.equal(allRange.label, 'All Recorded Time');

  const customRange = calculateDateRange('custom', '2026-01-01', '2026-01-31');
  assert.equal(customRange.startDate, '2026-01-01');
  assert.equal(customRange.endDate, '2026-01-31');
  assert.equal(customRange.label, '2026-01-01 to 2026-01-31');

  const range7d = calculateDateRange('7d');
  assert.ok(range7d.startDate);
  assert.ok(range7d.endDate);
  assert.equal(range7d.label, 'Last 7 Days');

  const range30d = calculateDateRange('30d');
  assert.equal(range30d.label, 'Last 30 Days');
});

test('generateReportNumber outputs standard REP-YYYY-XXXX format', () => {
  const num = generateReportNumber();
  const currentYear = new Date().getFullYear();
  assert.match(num, new RegExp(`^REP-${currentYear}-\\d{4}$`));
});

test('getDefaultReportTitle returns specific titles for all 6 report types', () => {
  const types: ReportType[] = [
    'transaction_dossier',
    'evidence_inventory',
    'dispute_packet',
    'complaints_summary',
    'integrity_audit',
    'analytics_summary',
  ];

  for (const t of types) {
    const title = getDefaultReportTitle(t);
    assert.ok(title.length > 5, `Title for ${t} should be descriptive`);
  }
});

test('single transaction report includes only transaction A resources and excludes B, unlinked, and foreign records', () => {
  const dataset = buildFixtureDataset();
  const payload = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'dispute_packet',
    filterCriteria: {
      ...baseFilter,
      transactionIds: ['tx_a'],
    },
    transactions: dataset.transactions,
    evidence: dataset.evidence,
    complaints: dataset.complaints,
    checklistsByTransactionId: dataset.checklists,
    now: new Date('2026-03-15T10:00:00.000Z'),
    reportId: 'rep_tx_a',
    reportNumber: 'REP-2026-1001',
  });

  // Transactions
  assert.deepEqual(
    payload.transactions.map((t) => t.id),
    ['tx_a']
  );
  assert.deepEqual(payload.transactions[0].missingProof, ['Signed POD for Alpha']);

  // Evidence inventory and integrity ledger contain only ev_a and ev_shared_ab
  assert.deepEqual(
    payload.evidenceInventory.map((e) => e.id).sort(),
    ['ev_a', 'ev_shared_ab']
  );
  assert.deepEqual(
    payload.integrityRecords.map((r) => r.evidenceId).sort(),
    ['ev_a', 'ev_shared_ab']
  );

  // Shared evidence must NOT leak excluded transaction B's reference
  const sharedInventoryItem = payload.evidenceInventory.find(
    (e) => e.id === 'ev_shared_ab'
  );
  assert.deepEqual(sharedInventoryItem?.linkedTransactionRefs, ['ORD-A-100']);

  // Complaints strictly isolated to tx_a
  assert.deepEqual(
    payload.complaints.map((c) => c.id),
    ['comp_a']
  );

  // Counts and financials reflect only scoped resources
  assert.deepEqual(payload.counts, {
    transactions: 1,
    evidenceFiles: 2,
    complaints: 1,
    missingChecklistItems: 1,
    aiFindings: 0,
    integrityMatches: 1,
    integrityMismatches: 1,
  });
  assert.deepEqual(payload.financials, {
    totalVolumeMinor: 25000,
    paidVolumeMinor: 25000,
    disputedVolumeMinor: 25000,
    refundedVolumeMinor: 0,
  });
});

test('multi-transaction selection includes the union of selected transactions and excludes unselected ones', () => {
  const dataset = buildFixtureDataset();
  const payload = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'transaction_dossier',
    filterCriteria: {
      ...baseFilter,
      transactionIds: ['tx_a', 'tx_b'],
    },
    transactions: dataset.transactions,
    evidence: dataset.evidence,
    complaints: dataset.complaints,
    checklistsByTransactionId: dataset.checklists,
    now: new Date('2026-03-15T10:00:00.000Z'),
  });

  assert.deepEqual(
    payload.transactions.map((t) => t.id).sort(),
    ['tx_a', 'tx_b']
  );
  assert.deepEqual(
    payload.evidenceInventory.map((e) => e.id).sort(),
    ['ev_a', 'ev_b', 'ev_shared_ab']
  );
  const sharedInventoryItem = payload.evidenceInventory.find(
    (e) => e.id === 'ev_shared_ab'
  );
  assert.deepEqual(sharedInventoryItem?.linkedTransactionRefs.sort(), [
    'ORD-A-100',
    'ORD-B-200',
  ]);
  assert.deepEqual(
    payload.complaints.map((c) => c.id).sort(),
    ['comp_a', 'comp_b']
  );
  assert.equal(payload.counts.transactions, 2);
  assert.equal(payload.counts.evidenceFiles, 3);
  assert.equal(payload.counts.complaints, 2);
  assert.equal(payload.financials.totalVolumeMinor, 75000);
});

test('unknown or foreign transaction IDs match zero records and never broaden scope', () => {
  const dataset = buildFixtureDataset();

  const unknownOnly = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'dispute_packet',
    filterCriteria: {
      ...baseFilter,
      transactionIds: ['tx_does_not_exist', 'tx_foreign'],
    },
    transactions: dataset.transactions,
    evidence: dataset.evidence,
    complaints: dataset.complaints,
    checklistsByTransactionId: dataset.checklists,
  });

  assert.equal(unknownOnly.transactions.length, 0);
  assert.equal(unknownOnly.evidenceInventory.length, 0);
  assert.equal(unknownOnly.complaints.length, 0);
  assert.equal(unknownOnly.integrityRecords.length, 0);
  assert.equal(unknownOnly.counts.integrityMatches, 0);
  assert.equal(unknownOnly.counts.integrityMismatches, 0);
  assert.equal(unknownOnly.financials.totalVolumeMinor, 0);
});

test('empty or blank transactionIds throws explicit validation error and never falls back to workspace-wide', async () => {
  const dataset = buildFixtureDataset();

  assert.throws(
    () =>
      compileReportPayload({
        workspaceId: 'ws_1',
        workspaceName: 'Acme Imports',
        workspaceSlug: 'acme-imports',
        currency: 'USD',
        actorUid: 'user_1',
        actorName: 'Alice Auditor',
        reportType: 'dispute_packet',
        filterCriteria: {
          ...baseFilter,
          transactionIds: [],
        },
        transactions: dataset.transactions,
        evidence: dataset.evidence,
        complaints: dataset.complaints,
      }),
    /At least one valid transaction ID is required/
  );

  assert.throws(
    () =>
      compileReportPayload({
        workspaceId: 'ws_1',
        workspaceName: 'Acme Imports',
        workspaceSlug: 'acme-imports',
        currency: 'USD',
        actorUid: 'user_1',
        actorName: 'Alice Auditor',
        reportType: 'dispute_packet',
        filterCriteria: {
          ...baseFilter,
          transactionIds: ['   ', ''],
        },
        transactions: dataset.transactions,
        evidence: dataset.evidence,
        complaints: dataset.complaints,
      }),
    /At least one valid transaction ID is required/
  );

  await assert.rejects(
    () =>
      generateReportPayload({
        workspaceId: 'ws_1',
        workspaceName: 'Acme Imports',
        workspaceSlug: 'acme-imports',
        currency: 'USD',
        actorUid: 'user_1',
        actorName: 'Alice Auditor',
        reportType: 'dispute_packet',
        filterCriteria: {
          ...baseFilter,
          transactionIds: [],
        },
      }),
    /At least one valid transaction ID is required/
  );
});

test('omitting transactionIds preserves workspace-wide reports including legitimate unlinked records while rejecting cross-workspace docs', () => {
  const dataset = buildFixtureDataset();
  const payload = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'evidence_inventory',
    filterCriteria: {
      ...baseFilter,
      transactionIds: undefined,
    },
    transactions: dataset.transactions,
    evidence: dataset.evidence,
    complaints: dataset.complaints,
    checklistsByTransactionId: dataset.checklists,
  });

  // Includes all 3 workspace transactions, excludes tx_foreign
  assert.deepEqual(
    payload.transactions.map((t) => t.id).sort(),
    ['tx_a', 'tx_b', 'tx_c']
  );
  // Includes unlinked workspace evidence (ev_unlinked), excludes ev_foreign
  assert.deepEqual(
    payload.evidenceInventory.map((e) => e.id).sort(),
    ['ev_a', 'ev_b', 'ev_shared_ab', 'ev_unlinked']
  );
  // Includes unlinked workspace complaint (comp_unlinked), excludes comp_foreign
  assert.deepEqual(
    payload.complaints.map((c) => c.id).sort(),
    ['comp_a', 'comp_b', 'comp_unlinked']
  );
});

test('CSV and PDF exports generated from transaction-scoped payload contain no unrelated transaction data', async () => {
  const dataset = buildFixtureDataset();
  const scopedPayload = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'dispute_packet',
    filterCriteria: {
      ...baseFilter,
      transactionIds: ['tx_a'],
    },
    transactions: dataset.transactions,
    evidence: dataset.evidence,
    complaints: dataset.complaints,
    checklistsByTransactionId: dataset.checklists,
    now: new Date('2026-03-15T10:00:00.000Z'),
    reportId: 'rep_export_a',
    reportNumber: 'REP-2026-2002',
  });

  const csv = exportReportToCsv(scopedPayload);
  // Included transaction A artifacts
  assert.ok(csv.includes('ORD-A-100'));
  assert.ok(csv.includes('alpha_invoice.pdf'));
  assert.ok(csv.includes('shared_carrier_manifest.pdf'));
  assert.ok(csv.includes('CMP-A-01'));
  assert.ok(csv.includes('Signed POD for Alpha'));

  // Excluded transaction B, unlinked, and foreign artifacts must never appear
  assert.equal(csv.includes('ORD-B-200'), false);
  assert.equal(csv.includes('beta_secret_receipt.pdf'), false);
  assert.equal(csv.includes('bbbb3333bbbb3333'), false);
  assert.equal(csv.includes('CMP-B-02'), false);
  assert.equal(csv.includes('workspace_compliance_policy.pdf'), false);
  assert.equal(csv.includes('CMP-WS-03'), false);
  assert.equal(csv.includes('foreign_leak.pdf'), false);
  assert.equal(csv.includes('ORD-FOREIGN-999'), false);

  const pdfDoc = await generateReportPdf(scopedPayload);
  const pdfOutput = pdfDoc.output('arraybuffer');
  assert.ok(pdfOutput.byteLength > 500, 'PDF output should be generated');
  const pdfAscii = Buffer.from(pdfOutput).toString('latin1');
  assert.ok(pdfAscii.includes('ORD-A-100'));
  assert.ok(pdfAscii.includes('alpha_invoice.pdf'));
  assert.equal(pdfAscii.includes('ORD-B-200'), false);
  assert.equal(pdfAscii.includes('beta_secret_receipt.pdf'), false);
  assert.equal(pdfAscii.includes('CMP-B-02'), false);
  assert.equal(pdfAscii.includes('foreign_leak.pdf'), false);
});

test('calculateDateRange uses deterministic UTC calendar arithmetic across month/leap-year boundaries', () => {
  const marchOne = new Date('2026-03-01T23:30:00.000Z');
  const r7 = calculateDateRange('7d', undefined, undefined, marchOne);
  assert.equal(r7.startDate, '2026-02-22');
  assert.equal(r7.endDate, '2026-03-01');

  const r30 = calculateDateRange('30d', undefined, undefined, marchOne);
  assert.equal(r30.startDate, '2026-01-30');
  assert.equal(r30.endDate, '2026-03-01');

  const r1y = calculateDateRange('1y', undefined, undefined, new Date('2026-03-15T00:00:00.000Z'));
  assert.equal(r1y.startDate, '2025-03-15');
  assert.equal(r1y.endDate, '2026-03-15');
});

test('workspace-wide period reports filter transactions, evidence, and complaints consistently by timestamp', () => {
  const txMarch = makeTx({ id: 'tx_mar', orderDate: '2026-03-05', totalAmountMinor: 40000 });
  const txJan = makeTx({ id: 'tx_jan', orderDate: '2026-01-10', totalAmountMinor: 20000 });

  const evMarch = makeEvidence({
    id: 'ev_mar',
    uploadedAt: '2026-03-06T23:59:59.999Z',
    transactionIds: ['tx_mar'],
  });
  const evJanLinkedToMarch = makeEvidence({
    id: 'ev_jan_linked',
    uploadedAt: '2026-01-15T10:00:00.000Z',
    transactionIds: ['tx_mar'],
  });
  const evTzCross = makeEvidence({
    id: 'ev_tz_cross',
    // 2026-03-10T21:00:00-05:00 -> 2026-03-11T02:00:00Z (outside 2026-03-01..2026-03-10 UTC)
    uploadedAt: '2026-03-10T21:00:00-05:00',
    transactionIds: ['tx_mar'],
  });

  const compMarch = makeComplaint({
    id: 'comp_mar',
    transactionId: 'tx_mar',
    reportedAt: '2026-03-07T08:00:00.000Z',
  });
  const compFeb = makeComplaint({
    id: 'comp_feb',
    transactionId: 'tx_mar',
    reportedAt: '2026-02-12T08:00:00.000Z',
  });

  const payload = compileReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'transaction_dossier',
    filterCriteria: {
      ...baseFilter,
      datePreset: 'custom',
      startDate: '2026-03-01',
      endDate: '2026-03-10',
    },
    transactions: [txMarch, txJan],
    evidence: [evMarch, evJanLinkedToMarch, evTzCross],
    complaints: [compMarch, compFeb],
  });

  assert.deepEqual(payload.transactions.map((t) => t.id), ['tx_mar']);
  assert.deepEqual(payload.evidenceInventory.map((e) => e.id), ['ev_mar']);
  assert.deepEqual(payload.complaints.map((c) => c.id), ['comp_mar']);
  assert.equal(payload.completeness?.isComplete, true);
});

test('generateReportPayload paginates >300 tx, >500 evidence, >200 complaints, >50 checklists and preserves Step 04 isolation', async () => {
  const paginate = <T extends { id: string }>(items: T[], pageSize: number) =>
    paginateWithCursor<T, number>({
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

  const txList: TransactionRecord[] = Array.from({ length: 360 }, (_, i) =>
    makeTx({
      id: `tx_${String(i).padStart(3, '0')}`,
      transactionReference: `ORD-${String(i).padStart(3, '0')}`,
      orderDate: '2026-03-05',
      totalAmountMinor: 1000,
    })
  );
  const evList: EvidenceRecord[] = Array.from({ length: 540 }, (_, i) =>
    makeEvidence({
      id: `ev_${String(i).padStart(3, '0')}`,
      uploadedAt: '2026-03-05T10:00:00.000Z',
      transactionIds: [`tx_${String(i % 360).padStart(3, '0')}`],
    })
  );
  const compList: ComplaintRecord[] = Array.from({ length: 220 }, (_, i) =>
    makeComplaint({
      id: `comp_${String(i).padStart(3, '0')}`,
      transactionId: `tx_${String(i).padStart(3, '0')}`,
      reportedAt: '2026-03-05T12:00:00.000Z',
    })
  );

  // Workspace-wide report includes all 360 tx, 540 evidence, 220 complaints, and 75 missing checklists (>50 cap removed)
  const fullReport = await generateReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'transaction_dossier',
    filterCriteria: baseFilter,
    loaders: {
      fetchTransactions: () => paginate(txList, 100),
      fetchEvidence: () => paginate(evList, 150),
      fetchComplaints: () => paginate(compList, 80),
      fetchTransactionChecklists: async (_wsId, txId) => {
        const num = Number(txId.replace('tx_', ''));
        if (num < 75) {
          return [
            {
              id: `chk_${txId}`,
              title: `Missing POD ${txId}`,
              status: 'missing',
              required: true,
              workspaceId: 'ws_1',
              transactionId: txId,
            },
          ];
        }
        return [];
      },
    },
  });

  assert.equal(fullReport.counts.transactions, 360);
  assert.equal(fullReport.counts.evidenceFiles, 540);
  assert.equal(fullReport.counts.complaints, 220);
  assert.equal(fullReport.counts.missingChecklistItems, 75);
  assert.equal(fullReport.completeness?.isComplete, true);

  // Step 04 transaction-level isolation holds across later pages (e.g. tx_349)
  const scopedSingle = await generateReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'dispute_packet',
    filterCriteria: {
      ...baseFilter,
      transactionIds: ['tx_349'],
    },
    loaders: {
      fetchTransactions: () => paginate(txList, 100),
      fetchEvidence: () => paginate(evList, 150),
      fetchComplaints: () => paginate(compList, 80),
      fetchTransactionChecklists: async () => [],
    },
  });

  assert.deepEqual(scopedSingle.transactions.map((t) => t.id), ['tx_349']);
  assert.deepEqual(scopedSingle.evidenceInventory.map((e) => e.id), ['ev_349']);
  assert.equal(scopedSingle.complaints.length, 0);
});

test('generateReportPayload propagates checklist and query failures and flags incomplete exports consistently', async () => {
  await assert.rejects(
    () =>
      generateReportPayload({
        workspaceId: 'ws_1',
        workspaceName: 'Acme Imports',
        workspaceSlug: 'acme-imports',
        currency: 'USD',
        actorUid: 'user_1',
        actorName: 'Alice Auditor',
        reportType: 'dispute_packet',
        filterCriteria: baseFilter,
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
              throw new Error('Checklist read failed');
            }
            return [];
          },
        },
      }),
    /Checklist read failed/
  );

  // Partial dataset marks completeness.isPartial = true, emits explicit warnings in CSV/PDF, and blocks snapshot archive
  const partialPayload = await generateReportPayload({
    workspaceId: 'ws_1',
    workspaceName: 'Acme Imports',
    workspaceSlug: 'acme-imports',
    currency: 'USD',
    actorUid: 'user_1',
    actorName: 'Alice Auditor',
    reportType: 'evidence_inventory',
    filterCriteria: baseFilter,
    now: new Date('2026-03-15T10:00:00.000Z'),
    loaders: {
      fetchTransactions: async () => ({
        items: [makeTx({ id: 'tx_1' })],
        pagesFetched: 1,
        isPartial: false,
      }),
      fetchEvidence: async () => ({
        items: [makeEvidence({ id: 'ev_1' })],
        pagesFetched: 200,
        isPartial: true,
        warning: 'Reached maximum pagination limit (200 pages) while reading evidence.',
      }),
      fetchComplaints: async () => ({
        items: [],
        pagesFetched: 1,
        isPartial: false,
      }),
      fetchTransactionChecklists: async () => [],
    },
  });

  assert.equal(partialPayload.completeness?.isComplete, false);
  assert.equal(partialPayload.completeness?.isPartial, true);

  const partialCsv = exportReportToCsv(partialPayload);
  assert.ok(partialCsv.includes('INCOMPLETE_PARTIAL'));
  assert.ok(partialCsv.includes('COMPLETENESS_WARNING'));
  assert.equal(partialCsv.includes(',COMPLETED,'), false);

  const partialPdf = await generateReportPdf(partialPayload);
  const pdfAscii = Buffer.from(partialPdf.output('arraybuffer')).toString('latin1');
  assert.ok(pdfAscii.includes('INCOMPLETE REPORT DATA WARNING'));

  await assert.rejects(
    () =>
      saveGeneratedReportSnapshot({
        workspaceId: 'ws_1',
        payload: partialPayload,
        format: 'both',
        actorUid: 'user_1',
        actorName: 'Alice Auditor',
      }),
    /Cannot archive an incomplete or partial report snapshot/
  );
});

test('firestore.indexes.json is valid JSON without duplicates and includes reports composite index for listWorkspaceReports', () => {
  const indexesPath = path.resolve(process.cwd(), 'firestore.indexes.json');
  const parsed = JSON.parse(fs.readFileSync(indexesPath, 'utf-8')) as {
    indexes: Array<{
      collectionGroup: string;
      queryScope: string;
      fields: Array<{ fieldPath: string; order?: string; arrayConfig?: string }>;
    }>;
  };

  assert.ok(Array.isArray(parsed.indexes) && parsed.indexes.length > 0);

  const signatures = parsed.indexes.map((idx) =>
    JSON.stringify({
      collectionGroup: idx.collectionGroup,
      queryScope: idx.queryScope,
      fields: idx.fields,
    })
  );
  assert.equal(
    new Set(signatures).size,
    signatures.length,
    'firestore.indexes.json should not contain duplicate composite indexes'
  );

  const reportsIndex = parsed.indexes.find(
    (idx) =>
      idx.collectionGroup === 'reports' &&
      idx.queryScope === 'COLLECTION' &&
      idx.fields.length === 2 &&
      idx.fields[0]?.fieldPath === 'isArchived' &&
      idx.fields[0]?.order === 'ASCENDING' &&
      idx.fields[1]?.fieldPath === 'createdAt' &&
      idx.fields[1]?.order === 'DESCENDING'
  );
  assert.ok(reportsIndex, 'Expected reports (isArchived ASC, createdAt DESC) composite index');
});


