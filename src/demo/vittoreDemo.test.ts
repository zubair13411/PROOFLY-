import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { demoRepository } from './DemoRepository';
import { setDemoBridgeState, DEMO_WORKSPACE_ID } from './demoRuntimeGuard';
import { VITTORE_COMPANY_PROFILE } from './fixtures/company';
import {
  GENERATED_EVIDENCE_ASSETS,
  GENERATED_IMPORT_ASSETS,
  GENERATED_REDACTED_ASSETS,
  GENERATED_TAMPERED_ASSETS,
} from './fixtures/generatedAssetManifest';
import {
  createVittoreIntegrityChainAdapter,
  createVittoreOfflineAdapters,
  createVittoreRedactionAdapter,
  createVittoreRiskRadarAdapter,
} from './demoAdapters';
import { generateReportPayload } from '../services/reports/reportGenerator';
import { generateReportPdf } from '../utils/pdfExport';
import { exportAnalyticsSummaryToCsv, exportReportToCsv } from '../utils/csvExport';
import { fetchWorkspaceAnalytics } from '../services/analytics/analyticsService';
import { demoAssetRepository } from './DemoAssetRepository';
import { resolveDemoAssetUrl, validateBinaryAssetResponse } from '../utils/demoAssetUrl';
import { validateEvidenceMagicBytes } from '../utils/evidenceValidation';

function sha256File(relativePublicUrl: string): { sha256: string; bytes: Buffer } {
  const fullPath = path.join(process.cwd(), 'public', relativePublicUrl.replace(/^\//, ''));
  assert.ok(fs.existsSync(fullPath), `Missing public demo asset: ${fullPath}`);
  const bytes = fs.readFileSync(fullPath);
  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  return { sha256, bytes };
}

test.beforeEach(() => {
  setDemoBridgeState({ isActive: true, activeRole: 'owner' });
  demoRepository.resetSession();
});

test('VITTORE canonical profile and 14-module seed dataset counts & referential integrity', () => {
  const snap = demoRepository.getSnapshot();

  assert.equal(VITTORE_COMPANY_PROFILE.name, 'VITTORE');
  assert.equal(VITTORE_COMPANY_PROFILE.founder, 'Zubair');
  assert.equal(VITTORE_COMPANY_PROFILE.currency, 'BDT');
  assert.equal(VITTORE_COMPANY_PROFILE.categories.length, 13);

  assert.equal(snap.workspace.id, DEMO_WORKSPACE_ID);
  assert.equal(snap.workspace.currency, 'BDT');
  assert.equal(snap.transactions.length, 12);

  // 38 PDFs + 4 photo proofs (.jpg/.png/.webp/.jpeg) + 4 pre-generated redacted derivatives = 46 active evidence items
  assert.equal(snap.evidence.length, 46);
  const originals = snap.evidence.filter((e) => !e.isRedactedDerivative);
  const redacted = snap.evidence.filter((e) => e.isRedactedDerivative);
  assert.equal(originals.length, 42);
  assert.equal(redacted.length, 4);

  // Checklists across all 12 transactions
  const txSet = new Set(snap.transactions.map((t) => t.id));
  const evSet = new Set(snap.evidence.map((e) => e.id));
  const checklistTxSet = new Set(snap.checklists.map((c) => c.transactionId));
  assert.equal(checklistTxSet.size, 12);

  // Complaints
  assert.equal(snap.complaints.length, 12);
  for (const c of snap.complaints) {
    if (c.transactionId) {
      assert.ok(txSet.has(c.transactionId), `Complaint ${c.id} references unknown tx ${c.transactionId}`);
    }
    for (const evId of c.linkedEvidenceIds) {
      assert.ok(evSet.has(evId), `Complaint ${c.id} references unknown evidence ${evId}`);
    }
  }

  // Matches & relationships
  assert.equal(snap.matches.length, 12);
  assert.ok(snap.relationships.length >= 9);

  // Risk Radar, Integrity, Offline Sync, Redaction, Reports, Timeline, Shares
  assert.equal(snap.riskFindings.length, 12);
  assert.equal(snap.integrityChecks.length, 46);
  assert.equal(snap.offlineDrafts.length, 12);
  assert.equal(snap.offlineTxSnapshots.length, 12);
  assert.equal(snap.redactionJobs.length, 12);
  assert.equal(snap.reports.length, 12);
  assert.ok(snap.activity.length >= 36);
  assert.equal(snap.shares.length, 2);
  assert.ok(snap.members.length >= 5);

  // Evidence Graph connectivity: >= 75 nodes, > 100 edges, zero dangling edges
  const graph = demoRepository.getEvidenceGraphData();
  assert.ok(graph.nodes.length >= 75, `Expected >= 75 graph nodes, got ${graph.nodes.length}`);
  assert.ok(graph.edges.length > 100, `Expected > 100 graph edges, got ${graph.edges.length}`);
  const nodeIds = new Set(graph.nodes.map((n) => n.id));
  for (const edge of graph.edges) {
    assert.ok(nodeIds.has(edge.source), `Dangling graph source ${edge.source}`);
    assert.ok(nodeIds.has(edge.target), `Dangling graph target ${edge.target}`);
  }
});

test('Generated static VITTORE PDF/image/CSV/TXT assets match manifest SHA-256 hashes, magic bytes & redacted copies scrub PII', () => {
  const originalEntries = Object.values(GENERATED_EVIDENCE_ASSETS);
  assert.equal(originalEntries.length, 42);
  const seenExts = new Set<string>();
  for (const meta of originalEntries) {
    const { sha256, bytes } = sha256File(meta.publicUrl);
    assert.equal(bytes.byteLength, meta.fileSizeBytes, `Byte length mismatch for ${meta.id}`);
    assert.equal(sha256, meta.sha256, `SHA-256 mismatch for ${meta.id}`);
    const ext = path.extname(meta.fileName).slice(1).toLowerCase();
    seenExts.add(ext);
    const magic = validateEvidenceMagicBytes({ bytes: new Uint8Array(bytes), extension: ext });
    assert.equal(magic.valid, true, `Magic byte check failed on ${meta.id}: ${magic.error}`);
  }
  for (const reqExt of ['pdf', 'jpg', 'jpeg', 'png', 'webp']) {
    assert.ok(seenExts.has(reqExt), `Missing required demo evidence format .${reqExt}`);
  }

  // Tampered EVD-019 copy must exist and differ from sealed EVD-019 hash
  const orig019 = GENERATED_EVIDENCE_ASSETS['EVD-019'];
  const tampered019 = GENERATED_TAMPERED_ASSETS['EVD-019'];
  assert.ok(orig019 && tampered019);
  const tamperedFile = sha256File(tampered019.publicUrl);
  assert.equal(tamperedFile.sha256, tampered019.sha256);
  assert.notEqual(tamperedFile.sha256, orig019.sha256);

  // Redacted PDFs must match manifest hashes and must NOT leak raw NID/card/email/phone strings
  const forbiddenPiiTokens = [
    'farhan.ahmed@example.com',
    '+8801711223301',
    '4111 2222 3333 1111',
    'samira.chowdhury@example.com',
    '+8801812334402',
    'procurement@dhakanorth-example.com',
    'accounts@crestline-example.com',
  ];
  const redactedEntries = Object.values(GENERATED_REDACTED_ASSETS);
  assert.equal(redactedEntries.length, 4);
  for (const meta of redactedEntries) {
    const { sha256, bytes } = sha256File(meta.publicUrl);
    assert.equal(sha256, meta.sha256, `SHA-256 mismatch for redacted ${meta.id}`);
    const ascii = bytes.toString('latin1');
    for (const token of forbiddenPiiTokens) {
      assert.equal(ascii.includes(token), false, `Found raw PII token "${token}" inside ${meta.fileName}`);
    }
  }

  // CSV & TXT batch import assets
  const importEntries = Object.values(GENERATED_IMPORT_ASSETS);
  assert.equal(importEntries.length, 2);
  for (const meta of importEntries) {
    const { sha256, bytes } = sha256File(meta.publicUrl);
    assert.equal(bytes.byteLength, meta.fileSizeBytes);
    assert.equal(sha256, meta.sha256);
  }
});

test('BDT revenue recognition & settlement math excludes failed payments and captures VIT-TXN-003 shortfall', async () => {
  const breakdown = demoRepository.getVittoreRevenueBreakdown();
  assert.equal(breakdown.grossOrderInvoicedMinor, 56370000); // BDT 563,700.00
  assert.equal(breakdown.excludedFailedPaymentsMinor, 5280000); // VIT-TXN-004 + VIT-TXN-010
  assert.equal(breakdown.validInvoicedRevenueMinor, 51090000); // BDT 510,900.00
  assert.equal(breakdown.collectedCashMinor, 51070000); // BDT 510,700.00
  assert.equal(breakdown.refundedMinor, 870000); // VIT-TXN-009
  assert.equal(breakdown.netCollectedMinor, 50200000); // BDT 502,000.00
  assert.equal(breakdown.uncollectedPartialMinor, 20000); // BDT 200.00
  assert.equal(breakdown.partialSettlementCases.length, 1);
  assert.equal(breakdown.partialSettlementCases[0].transactionId, 'VIT-TXN-003');
  assert.equal(breakdown.partialSettlementCases[0].shortfallMinor, 20000);

  const analytics = await fetchWorkspaceAnalytics({
    workspaceId: DEMO_WORKSPACE_ID,
    currency: 'BDT',
    filter: { preset: 'all' },
  });
  assert.equal(analytics.currency, 'BDT');
  assert.equal(analytics.overview.totalTransactions, 12);
  assert.equal(analytics.integrity.mismatches, 1);
});

test('Integrity states distinguish EVD-019 MISMATCH and EVD-035 UNAVAILABLE; Merkle chain verifies cleanly', async () => {
  const ledger = demoRepository.fetchIntegrityLedger();
  const evd019 = ledger.find((i) => i.evidenceId === 'EVD-019');
  const evd035 = ledger.find((i) => i.evidenceId === 'EVD-035');
  const evd001 = ledger.find((i) => i.evidenceId === 'EVD-001');
  assert.equal(evd019?.currentStatus, 'MISMATCH');
  assert.equal(evd035?.currentStatus, 'UNAVAILABLE');
  assert.equal(evd001?.currentStatus, 'MATCH');
  assert.equal(await demoAssetRepository.readEvidenceBytes('EVD-035'), null);

  const recheck019 = await demoRepository.recheckEvidenceIntegrity('EVD-019');
  assert.equal(recheck019.comparisonStatus, 'MISMATCH');
  assert.equal(recheck019.matched, false);

  const recheck035 = await demoRepository.recheckEvidenceIntegrity('EVD-035');
  assert.equal(recheck035.comparisonStatus, 'UNAVAILABLE');
  assert.equal(recheck035.matched, false);

  const chain = createVittoreIntegrityChainAdapter({
    role: 'owner',
    actorUid: 'demo_uid_zubair',
    actorName: 'Zubair',
  });
  const listRes = await chain.listManifests(10);
  assert.equal(listRes.manifests.length, 2);
  assert.ok(listRes.head?.latestManifestId);
  const verRes = await chain.verifyManifest(listRes.head.latestManifestId);
  assert.equal(verRes.verification.overallStatus, 'VERIFIED_COMPLETE');
  assert.equal(verRes.verification.merkleRootValid, true);
  assert.equal(verRes.verification.manifestHashValid, true);
});

test('RBAC role preview enforces viewer restrictions while owner/manager can mutate & Reset restores seed', async () => {
  const sampleTxForm = {
    transactionReference: '',
    transactionCategory: 'physical_goods' as const,
    customerName: 'Unauthorized Viewer Test',
    customerEmail: 'viewer.test@example.com',
    customerPhone: '+8801700000000',
    productOrService: 'Blocked Item',
    description: 'RBAC test transaction',
    quantity: '1',
    unitPriceMajor: '100',
    currency: 'BDT',
    orderDate: '2026-12-20',
    paymentMethod: 'bKash',
    paymentStatus: 'paid' as const,
    deliveryStatus: 'pending' as const,
    transactionStatus: 'open' as const,
    notes: '',
  };

  setDemoBridgeState({ isActive: true, activeRole: 'viewer' });
  assert.throws(() => {
    demoRepository.createTransaction(sampleTxForm);
  }, /permission/i);

  const viewerRedaction = createVittoreRedactionAdapter({
    role: 'viewer',
    actorUid: 'demo_uid_imran',
    actorName: 'Imran',
  });
  assert.equal(viewerRedaction.canScan, false);
  await assert.rejects(
    () => viewerRedaction.scanEvidence({ evidenceId: 'EVD-001', enabledCategories: ['personal'] }),
    /role preview cannot scan/i
  );

  // Switch back to owner, mutate transaction + review risk radar finding, then reset
  setDemoBridgeState({ isActive: true, activeRole: 'owner' });
  const createdTx = demoRepository.createTransaction({
    ...sampleTxForm,
    customerName: 'Session Isolation Test Buyer',
    productOrService: 'Demo Gadget',
    quantity: '2',
    unitPriceMajor: '1500',
  });
  assert.equal(demoRepository.getSnapshot().transactions.length, 13);
  assert.equal(createdTx.totalAmountMinor, 300000);

  const radarAdapter = createVittoreRiskRadarAdapter();
  const updatedFinding = await radarAdapter.applyReviewTransaction({
    workspaceId: DEMO_WORKSPACE_ID,
    findingId: 'RR-VIT-002',
    user: { uid: 'demo_uid_zubair', displayName: 'Zubair', role: 'owner' },
    action: 'mark_under_review',
    notes: 'Testing review in demo session',
    validateTransition: () => 'under_review',
    buildReviewEntry: () => ({
      id: 'tmp',
      action: 'mark_under_review',
      reviewerUid: 'demo_uid_zubair',
      reviewerName: 'Zubair',
      previousStatus: 'open',
      nextStatus: 'under_review',
      findingVersion: 2,
      timestamp: new Date().toISOString(),
    }),
  });
  assert.equal(updatedFinding.status, 'under_review');

  demoRepository.resetSession();
  assert.equal(demoRepository.getSnapshot().transactions.length, 12);
  const resetFinding = demoRepository.listRiskFindings().find((f) => f.id === 'RR-VIT-002');
  assert.equal(resetFinding?.status, 'open');
});

test('Public share verification, offline network simulator, and watermarked PDF/CSV exports', async () => {
  const share1 = demoRepository.verifyPublicShare({
    shareId: 'SHARE-001',
    token: 'vittore-dispute-packet-demo-token',
  });
  assert.equal(share1.ok, true);
  if (share1.ok) {
    assert.equal(share1.share.redactedOnly, true);
    assert.equal(share1.share.allowDownload, false);
    assert.ok(share1.evidence.some((e) => e.id === 'EVD-005-RED'));
  }

  const badShare = demoRepository.verifyPublicShare({
    shareId: 'SHARE-001',
    token: 'wrong-token',
  });
  assert.equal(badShare.ok, false);

  const offline = createVittoreOfflineAdapters();
  assert.equal(offline.isSimulatedOnline(), true);
  offline.setSimulatedOnline(false);
  assert.equal(offline.gateway.isOnline(), false);
  await offline.resetOfflineQueue();
  assert.equal(offline.isSimulatedOnline(), true);

  const payload = await generateReportPayload({
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: 'VITTORE',
    workspaceSlug: 'vittore-demo',
    currency: 'BDT',
    actorUid: 'demo_uid_zubair',
    actorName: 'Zubair (Founder & Owner)',
    reportType: 'transaction_dossier',
    filterCriteria: {
      datePreset: 'all',
      includeAiSuggestions: true,
      includeTimeline: true,
      includeChecklists: true,
      includeComplaints: true,
      includeIntegrityHistory: true,
    },
    customTitle: 'Unit Test Dossier',
  });
  const csv = exportReportToCsv(payload);
  assert.ok(csv.includes('VITTORE DEMO — DEMONSTRATION DATA'));
  const analytics = await fetchWorkspaceAnalytics({
    workspaceId: DEMO_WORKSPACE_ID,
    currency: 'BDT',
    filter: { preset: 'all' },
  });
  assert.ok(exportAnalyticsSummaryToCsv(analytics).includes('VITTORE DEMO — DEMONSTRATION DATA'));

  const pdfDoc = await generateReportPdf(payload);
  const pdfRaw = Buffer.from(pdfDoc.output('arraybuffer')).toString('latin1');
  assert.ok(pdfRaw.includes('VITTORE DEMO'));
});

test('Safe asset URL resolver and binary response validator reject HTML fallbacks and corrupted media', async () => {
  assert.equal(
    resolveDemoAssetUrl('/demo-assets/vittore/evidence/test.png', '/'),
    '/demo-assets/vittore/evidence/test.png'
  );
  assert.equal(
    resolveDemoAssetUrl('/demo-assets/vittore/evidence/test.png', '/subpath/'),
    '/subpath/demo-assets/vittore/evidence/test.png'
  );
  assert.equal(resolveDemoAssetUrl('https://evil.example/a.png'), null);
  assert.equal(resolveDemoAssetUrl('//evil.example/a.png'), null);

  const htmlBytes = new TextEncoder().encode('<!doctype html><html><body>SPA</body></html>');
  const htmlRejected = validateBinaryAssetResponse({
    contentType: 'text/html; charset=UTF-8',
    bytes: htmlBytes,
    expectedExtension: 'png',
    expectedContentType: 'image/png',
  });
  assert.equal(htmlRejected.valid, false);

  const htmlDisguisedAsImage = validateBinaryAssetResponse({
    contentType: 'image/png',
    bytes: htmlBytes,
    expectedExtension: 'png',
    expectedContentType: 'image/png',
  });
  assert.equal(htmlDisguisedAsImage.valid, false);

  const emptyRejected = validateBinaryAssetResponse({
    contentType: 'image/jpeg',
    bytes: new Uint8Array(0),
    expectedExtension: 'jpg',
  });
  assert.equal(emptyRejected.valid, false);

  // Real demo image assets load and verify cleanly through DemoAssetRepository
  for (const id of ['EVD-039', 'EVD-040', 'EVD-041', 'EVD-042']) {
    const res = await demoAssetRepository.readEvidenceBytes(id);
    assert.ok(res && res.bytes.byteLength > 0, `Expected bytes for ${id}`);
    assert.ok(res.contentType.startsWith('image/'), `Expected image MIME for ${id}, got ${res.contentType}`);
  }
});
