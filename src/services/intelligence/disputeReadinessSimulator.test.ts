import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence.ts';
import type { ComplaintRecord, EvidenceMatchResult } from '../../types/intelligence.ts';
import type { TransactionRecord } from '../../types/transaction.ts';
import {
  DISPUTE_READINESS_DISCLAIMER,
  DISPUTE_READINESS_RULESET_VERSION,
  buildDisputeInputFromDataset,
  createEmptyScenario,
  evaluateDisputeReadiness,
  loadDisputeReadinessWorkspaceDataset,
  simulateDisputeReadinessScenario,
  type WorkspaceSimulatorDataset,
} from './disputeReadinessSimulator.ts';

function makeTx(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: 'tx_1',
    workspaceId: 'ws_alpha',
    transactionReference: 'PRF-2026-100',
    transactionCategory: 'physical_goods',
    customerName: 'Nadia Rahman',
    customerEmail: 'nadia@example.com',
    orderReference: 'ORD-100',
    invoiceNumber: 'INV-100',
    paymentReference: 'PAY-100',
    courierTrackingNumber: 'TRK-100',
    productOrService: 'Espresso Machine',
    quantity: 1,
    unitPriceMinor: 45000,
    totalAmountMinor: 45000,
    currency: 'USD',
    orderDate: '2026-11-01',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'open',
    isArchived: false,
    evidenceCount: 2,
    unresolvedComplaintCount: 0,
    createdBy: 'uid_owner',
    updatedBy: 'uid_owner',
    createdAt: '2026-11-01T09:00:00.000Z',
    updatedAt: '2026-11-01T09:00:00.000Z',
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev_1',
    workspaceId: 'ws_alpha',
    originalFileName: 'payment_receipt.pdf',
    safeFileName: 'payment_receipt.pdf',
    storagePath: 'workspaces/ws_alpha/evidence/ev_1/payment_receipt.pdf',
    fileSizeBytes: 18400,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'payment_proof',
    description: 'Verified payment capture receipt',
    uploadedBy: 'uid_owner',
    uploadedByName: 'Owner',
    uploadedAt: '2026-11-01T10:00:00.000Z',
    updatedAt: '2026-11-01T10:00:00.000Z',
    updatedBy: 'uid_owner',
    transactionIds: ['tx_1'],
    primaryTransactionId: 'tx_1',
    reviewStatus: 'verified',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_matches',
    sha256: 'a'.repeat(64),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-11-01T10:00:00.000Z',
    lastIntegrityCheckAt: '2026-11-01T10:05:00.000Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

function makeChecklist(overrides: Partial<ChecklistItemRecord> = {}): ChecklistItemRecord {
  return {
    id: 'chk_1',
    workspaceId: 'ws_alpha',
    transactionId: 'tx_1',
    title: 'Payment Proof',
    description: 'Settlement confirmation',
    required: true,
    category: 'payment_proof',
    status: 'completed',
    linkedEvidenceIds: ['ev_1'],
    createdAt: '2026-11-01T09:05:00.000Z',
    updatedAt: '2026-11-01T10:05:00.000Z',
    createdBy: 'uid_owner',
    completedAt: '2026-11-01T10:05:00.000Z',
    completedBy: 'uid_owner',
    ...overrides,
  };
}

function makeComplaint(overrides: Partial<ComplaintRecord> = {}): ComplaintRecord {
  return {
    id: 'cmp_1',
    complaintId: 'cmp_1',
    workspaceId: 'ws_alpha',
    transactionId: 'tx_1',
    transactionReference: 'PRF-2026-100',
    title: 'Item not received claim',
    description: 'Buyer states parcel was left outside and not received.',
    category: 'delivery_issue',
    status: 'open',
    priority: 'high',
    reportedAt: '2026-11-05',
    recordedAt: '2026-11-05T12:00:00.000Z',
    assignedTo: null,
    linkedEvidenceIds: [],
    createdBy: 'uid_owner',
    updatedBy: 'uid_owner',
    createdAt: '2026-11-05T12:00:00.000Z',
    updatedAt: '2026-11-05T12:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

function makeMatchConflict(overrides: Partial<EvidenceMatchResult> = {}): EvidenceMatchResult {
  return {
    id: 'sug_ev_unlinked_tx_1',
    workspaceId: 'ws_alpha',
    evidenceId: 'ev_unlinked',
    candidateTransactionId: 'tx_1',
    candidateTransactionReference: 'PRF-2026-100',
    matchingStatus: 'conflict',
    deterministicScore: 30,
    matchingSignals: ['Customer email match'],
    conflictingSignals: ['Evidence currency EUR differs from USD'],
    explanation: 'Conflicting currency signal requires human review.',
    evidenceUpdatedAtSnapshot: '2026-11-02T09:00:00.000Z',
    reviewedBy: null,
    reviewedAt: null,
    createdBy: 'uid_owner',
    createdAt: '2026-11-02T09:00:00.000Z',
    updatedAt: '2026-11-02T09:00:00.000Z',
    ...overrides,
  };
}

describe('Feature B: Rule-Based Dispute Readiness Simulator', () => {
  // =========================================================================
  // A. TRANSACTION READINESS ASSESSMENT
  // =========================================================================
  describe('A. Transaction Readiness Assessment', () => {
    it('returns documentation_complete when all required checklists, proofs, and integrity checks pass', () => {
      const tx = makeTx();
      const evPay = makeEvidence({ id: 'ev_pay', category: 'payment_proof' });
      const evPod = makeEvidence({
        id: 'ev_pod',
        category: 'delivery_confirmation',
        originalFileName: 'pod.pdf',
      });
      const chkPay = makeChecklist({
        id: 'chk_pay',
        category: 'payment_proof',
        linkedEvidenceIds: ['ev_pay'],
      });
      const chkPod = makeChecklist({
        id: 'chk_pod',
        title: 'Delivery Confirmation',
        category: 'delivery_confirmation',
        linkedEvidenceIds: ['ev_pod'],
      });

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [chkPay, chkPod],
        linkedEvidence: [evPay, evPod],
      });

      assert.equal(res.rulesetVersion, DISPUTE_READINESS_RULESET_VERSION);
      assert.equal(res.status, 'documentation_complete');
      assert.equal(res.statusLabel, 'No Configured Gaps Found');
      assert.equal(res.findings.length, 0);
      assert.equal(res.checklistSummary.completenessPercent, 100);
      assert.equal(res.isSimulated, false);
    });

    it('flags critical gaps when a disputed transaction lacks required evidence or checklist is uninitialized', () => {
      const tx = makeTx({
        transactionStatus: 'disputed',
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
      });
      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [],
        linkedEvidence: [],
      });

      assert.equal(res.status, 'critical_gaps');
      assert.ok(res.severityCounts.critical >= 2);
      const ruleIds = new Set(res.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('DR-CHK-UNINIT'));
      assert.ok(ruleIds.has('DR-PAY-001'));
      assert.ok(ruleIds.has('DR-DLV-001'));
    });

    it('treats archived target transaction as insufficient_data rather than active clean readiness', () => {
      const tx = makeTx({ isArchived: true });
      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
      });

      assert.equal(res.status, 'insufficient_data');
      assert.equal(res.findings[0]?.ruleId, 'DR-DATA-ARCHIVED');
    });
  });

  // =========================================================================
  // B. CHECKLIST & EVIDENCE INTEGRATION
  // =========================================================================
  describe('B. Checklist & Evidence Integration', () => {
    it('computes checklist completeness strictly over required non-N/A items and surfaces awaiting linkage', () => {
      const tx = makeTx({ deliveryStatus: 'pending', paymentStatus: 'unpaid' });
      const chkReqDone = makeChecklist({
        id: 'chk_1',
        required: true,
        status: 'completed',
        linkedEvidenceIds: ['ev_1'],
      });
      const chkReqMissing = makeChecklist({
        id: 'chk_2',
        title: 'Commercial Invoice',
        required: true,
        category: 'invoice',
        status: 'missing',
        linkedEvidenceIds: [],
      });
      const chkOptionalMissing = makeChecklist({
        id: 'chk_opt',
        title: 'Packaging Photo',
        required: false,
        category: 'photo_proof',
        status: 'missing',
        linkedEvidenceIds: [],
      });
      const chkNotApp = makeChecklist({
        id: 'chk_na',
        title: 'Legacy Doc',
        required: true,
        category: 'other',
        status: 'not_applicable',
        linkedEvidenceIds: [],
      });

      const unlinkedInvoice = makeEvidence({
        id: 'ev_inv_unlinked',
        category: 'invoice',
        originalFileName: 'inv_100.pdf',
        transactionIds: [],
        primaryTransactionId: null,
      });

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [chkReqDone, chkReqMissing, chkOptionalMissing, chkNotApp],
        linkedEvidence: [makeEvidence({ id: 'ev_1' })],
        workspaceUnlinkedEvidence: [unlinkedInvoice],
      });

      // 1 of 2 required non-N/A items complete => 50%
      assert.equal(res.checklistSummary.totalRequired, 2);
      assert.equal(res.checklistSummary.completedRequired, 1);
      assert.equal(res.checklistSummary.notApplicableCount, 1);
      assert.equal(res.checklistSummary.completenessPercent, 50);

      const ruleIds = new Set(res.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('DR-CHK-AWAIT'));
      const invCoverage = res.evidenceCoverage.find((c) => c.category === 'invoice');
      assert.equal(invCoverage?.unlinkedWorkspaceCandidateCount, 1);
    });

    it('detects completed_without_evidence, archived linked evidence, unrelated links, and rejected evidence', () => {
      const tx = makeTx({ paymentStatus: 'unpaid', deliveryStatus: 'pending' });
      const chkNoProof = makeChecklist({
        id: 'chk_no_proof',
        category: 'invoice',
        status: 'completed',
        linkedEvidenceIds: [],
      });
      const chkArch = makeChecklist({
        id: 'chk_arch',
        category: 'receipt',
        status: 'linked_pending_review',
        linkedEvidenceIds: ['ev_arch'],
      });
      const chkUnrel = makeChecklist({
        id: 'chk_unrel',
        category: 'contract',
        status: 'linked_pending_review',
        linkedEvidenceIds: ['ev_unrel'],
      });

      const evArch = makeEvidence({ id: 'ev_arch', category: 'receipt', isArchived: true });
      const evUnrel = makeEvidence({
        id: 'ev_unrel',
        category: 'contract',
        transactionIds: ['tx_other'],
        primaryTransactionId: 'tx_other',
      });
      const evRejected = makeEvidence({
        id: 'ev_rej',
        category: 'payment_proof',
        reviewStatus: 'rejected',
      });

      const known = new Map<string, EvidenceRecord>([
        [evArch.id, evArch],
        [evUnrel.id, evUnrel],
      ]);

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [chkNoProof, chkArch, chkUnrel],
        linkedEvidence: [evRejected],
        knownEvidenceById: known,
      });

      const ruleIds = new Set(res.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('DR-CHK-NOPROOF'));
      assert.ok(ruleIds.has('DR-CHK-ARCHIVED'));
      assert.ok(ruleIds.has('DR-CHK-UNREL'));
      assert.ok(ruleIds.has('DR-REV-REJECTED'));
    });
  });

  // =========================================================================
  // C. COMPLAINT ASSESSMENT & DEDUPLICATION
  // =========================================================================
  describe('C. Complaint Assessment & Deduplication', () => {
    it('evaluates unlinked complaints with missing transaction and supporting evidence', () => {
      const cmp = makeComplaint({
        transactionId: null,
        transactionReference: undefined,
        category: 'payment_issue',
        linkedEvidenceIds: [],
      });

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: null,
        complaints: [cmp],
      });

      assert.equal(res.scope, 'complaint');
      assert.equal(res.status, 'critical_gaps');
      const ruleIds = new Set(res.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('DR-CMP-UNLINKED'));
      assert.ok(ruleIds.has('DR-CMP-NOPROOF'));
      assert.ok(ruleIds.has('DR-CMP-PAY'));
      assert.ok(ruleIds.has('DR-CMP-OPEN'));
    });

    it('correlates and deduplicates overlapping transaction and complaint findings cleanly', () => {
      const tx = makeTx({ transactionStatus: 'disputed' });
      const evMismatch = makeEvidence({
        id: 'ev_bad',
        category: 'payment_proof',
        integrityStatus: 'hash_mismatch',
      });
      const chkMissing = makeChecklist({
        id: 'chk_dlv',
        title: 'Delivery Proof',
        category: 'delivery_confirmation',
        status: 'missing',
        linkedEvidenceIds: [],
      });
      const cmp = makeComplaint({
        category: 'delivery_issue',
        linkedEvidenceIds: ['ev_bad'],
      });

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        complaints: [cmp],
        checklistItems: [chkMissing],
        linkedEvidence: [evMismatch],
        complaintEvidence: [evMismatch],
      });

      assert.equal(res.scope, 'combined');
      const ruleIds = res.findings.map((f) => f.ruleId);
      // Transaction-level DR-INT-001 and DR-CHK-REQ exist; overlapping complaint duplicate codes omitted
      assert.ok(ruleIds.includes('DR-INT-001'));
      assert.ok(ruleIds.includes('DR-CHK-REQ'));
      assert.equal(ruleIds.includes('DR-CMP-CHK'), false);
      assert.equal(ruleIds.includes('DR-CMP-CONFLICT'), false);
    });
  });

  // =========================================================================
  // D. WHAT-IF SCENARIO SIMULATION & IMMUTABILITY
  // =========================================================================
  describe('D. What-If Scenario Simulation, Immutability & Invalidation', () => {
    it('simulates linking unlinked workspace evidence without mutating baseline inputs and sets isPersisted=false', () => {
      const tx = makeTx({ paymentStatus: 'paid', deliveryStatus: 'pending' });
      const chkPay = makeChecklist({
        id: 'chk_pay',
        category: 'payment_proof',
        status: 'missing',
        linkedEvidenceIds: [],
      });
      const unlinkedPay = makeEvidence({
        id: 'ev_unlinked_pay',
        category: 'payment_proof',
        transactionIds: [],
        primaryTransactionId: null,
        reviewStatus: 'verified',
      });

      const baselineInput = {
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [chkPay],
        linkedEvidence: [],
        workspaceUnlinkedEvidence: [unlinkedPay],
      };
      const snapshotBefore = JSON.stringify(baselineInput);

      const scenario = createEmptyScenario({
        workspaceId: 'ws_alpha',
        targetTransactionId: tx.id,
        targetComplaintId: null,
      });
      scenario.hypotheticallyLinkedEvidenceIds = ['ev_unlinked_pay'];
      scenario.proposedChecklistChanges = [
        { checklistItemId: 'chk_pay', proposedStatus: 'completed' },
      ];

      const comparison = simulateDisputeReadinessScenario({
        baselineInput,
        scenario,
      });

      // Baseline must be 100% immutable
      assert.equal(JSON.stringify(baselineInput), snapshotBefore);
      assert.equal(comparison.isPersisted, false);
      assert.equal(comparison.isValidForTarget, true);
      assert.equal(comparison.baseline.status, 'critical_gaps');
      assert.equal(comparison.projected.status, 'documentation_complete');
      assert.ok(comparison.removedFindings.some((f) => f.ruleId === 'DR-PAY-001'));
      assert.equal(comparison.projected.checklistSummary.completenessPercent, 100);
    });

    it('marks planned hypothetical future evidence strictly as unuploaded/unverified without faking verified counts', () => {
      const tx = makeTx({ paymentStatus: 'paid', deliveryStatus: 'delivered' });
      const chkPay = makeChecklist({
        id: 'chk_pay',
        category: 'payment_proof',
        status: 'missing',
        linkedEvidenceIds: [],
      });
      const baselineInput = {
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [chkPay],
        linkedEvidence: [],
      };

      const scenario = createEmptyScenario({
        workspaceId: 'ws_alpha',
        targetTransactionId: tx.id,
        targetComplaintId: null,
      });
      scenario.plannedHypotheticalEvidence = [
        {
          id: 'plan_1',
          category: 'payment_proof',
          label: 'Planned Stripe Receipt',
          targetScope: 'transaction',
        },
        {
          id: 'plan_2',
          category: 'delivery_confirmation',
          label: 'Planned Courier POD',
          targetScope: 'transaction',
        },
      ];
      // Attempting to mark checklist completed with ONLY planned evidence must be blocked!
      scenario.proposedChecklistChanges = [
        { checklistItemId: 'chk_pay', proposedStatus: 'completed' },
      ];

      const comparison = simulateDisputeReadinessScenario({
        baselineInput,
        scenario,
      });

      // Verify verified counts and checklist completeness were NOT inflated by unuploaded plans
      const payCoverage = comparison.projected.evidenceCoverage.find(
        (c) => c.category === 'payment_proof'
      );
      assert.equal(payCoverage?.linkedVerifiedCount, 0);
      assert.equal(payCoverage?.plannedHypotheticalCount, 1);
      assert.equal(payCoverage?.status, 'planned_only');
      assert.equal(comparison.projected.checklistSummary.completenessPercent, 0);
      assert.ok(
        comparison.limitations.some((l) => l.includes('Cannot simulate marking'))
      );
      assert.ok(
        comparison.limitations.some((l) => l.includes('unuploaded and unverified'))
      );
      assert.notEqual(comparison.projected.status, 'documentation_complete');
    });

    it('prevents scenario simulation from hiding or resolving SHA-256 mismatch or matching conflicts', () => {
      const tx = makeTx({ paymentStatus: 'paid', deliveryStatus: 'pending' });
      const badEv = makeEvidence({
        id: 'ev_bad',
        integrityStatus: 'hash_mismatch',
      });
      const baselineInput = {
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [makeChecklist({ linkedEvidenceIds: ['ev_bad'] })],
        linkedEvidence: [badEv],
        conflictSuggestions: [makeMatchConflict()],
      };

      const scenario = createEmptyScenario({
        workspaceId: 'ws_alpha',
        targetTransactionId: tx.id,
        targetComplaintId: null,
      });
      scenario.plannedHypotheticalEvidence = [
        {
          id: 'plan_fix',
          category: 'payment_proof',
          label: 'Replacement file',
          targetScope: 'transaction',
        },
      ];
      scenario.acknowledgedConflictIds = ['DR-INT-001:conf_hash_tx_1_ev_bad'];

      const comparison = simulateDisputeReadinessScenario({
        baselineInput,
        scenario,
      });

      const projectedRuleIds = new Set(comparison.projected.findings.map((f) => f.ruleId));
      assert.ok(projectedRuleIds.has('DR-INT-001'));
      assert.ok(projectedRuleIds.has('DR-MATCH-CONFLICT'));
      assert.equal(comparison.projected.status, 'critical_gaps');
    });

    it('invalidates scenario when target transaction or workspace switches', () => {
      const tx2 = makeTx({ id: 'tx_2', transactionReference: 'PRF-2026-200' });
      const scenario = createEmptyScenario({
        workspaceId: 'ws_alpha',
        targetTransactionId: 'tx_1',
        targetComplaintId: null,
      });
      scenario.plannedHypotheticalEvidence = [
        { id: 'p1', category: 'invoice', label: 'Inv', targetScope: 'transaction' },
      ];

      const comparison = simulateDisputeReadinessScenario({
        baselineInput: { workspaceId: 'ws_alpha', transaction: tx2 },
        scenario,
      });

      assert.equal(comparison.isValidForTarget, false);
      assert.ok(comparison.invalidationReason);
    });
  });

  // =========================================================================
  // E. DATA ISOLATION & CROSS-WORKSPACE REJECTION
  // =========================================================================
  describe('E. Data Isolation & Cross-Workspace Rejection', () => {
    it('excludes cross-workspace records from evaluation and records rejection count', () => {
      const txAlpha = makeTx({ workspaceId: 'ws_alpha' });
      const evBeta = makeEvidence({ id: 'ev_beta', workspaceId: 'ws_beta' });
      const cmpBeta = makeComplaint({ id: 'cmp_beta', workspaceId: 'ws_beta' });
      const chkBeta = makeChecklist({ id: 'chk_beta', workspaceId: 'ws_beta' });

      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: txAlpha,
        linkedEvidence: [evBeta],
        complaints: [cmpBeta],
        checklistItems: [chkBeta],
      });

      assert.equal(res.crossWorkspaceRejectedCount, 3);
      assert.equal(res.targetComplaints.length, 0);
      assert.ok(
        res.sourceCompleteness.warnings.some((w) => w.includes('Excluded 3 cross-workspace'))
      );
    });
  });

  // =========================================================================
  // F. BUSINESS LOGIC GUARDRAILS
  // =========================================================================
  describe('F. Business Logic Guardrails', () => {
    it('enforces status != proof for paid, refunded, and delivered states', () => {
      const txRefunded = makeTx({
        paymentStatus: 'refunded',
        deliveryStatus: 'delivered',
        transactionStatus: 'completed',
      });
      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: txRefunded,
        checklistItems: [],
        linkedEvidence: [],
      });

      const ruleIds = new Set(res.findings.map((f) => f.ruleId));
      assert.ok(ruleIds.has('DR-REFUND-001'));
      assert.ok(ruleIds.has('DR-DLV-001'));
    });

    it('frames SHA-256 mismatch strictly as integrity alert (never fraud) and includes non-legal disclaimer', () => {
      const tx = makeTx({ paymentStatus: 'paid', deliveryStatus: 'pending' });
      const badEv = makeEvidence({ integrityStatus: 'hash_mismatch' });
      const res = evaluateDisputeReadiness({
        workspaceId: 'ws_alpha',
        transaction: tx,
        checklistItems: [makeChecklist({ linkedEvidenceIds: ['ev_1'] })],
        linkedEvidence: [badEv],
      });

      const hashFinding = res.findings.find((f) => f.ruleId === 'DR-INT-001');
      assert.ok(hashFinding);
      assert.match(hashFinding.explanation, /not proof of fraud/i);
      assert.equal(res.disclaimer, DISPUTE_READINESS_DISCLAIMER);
      assert.match(res.disclaimer, /never legal advice/i);
      assert.match(res.disclaimer, /win probabilities/i);
    });
  });

  // =========================================================================
  // G. PERMISSIONS & ACCESS CONTROL
  // =========================================================================
  describe('G. Permissions & Access Control', () => {
    it('allows viewer role to load read-only simulator dataset', async () => {
      const tx = makeTx();
      const dataset = await loadDisputeReadinessWorkspaceDataset({
        workspaceId: 'ws_alpha',
        role: 'viewer',
        loaders: {
          fetchTransactions: async () => ({ items: [tx], pagesFetched: 1, isPartial: false }),
          fetchEvidence: async () => ({ items: [], pagesFetched: 1, isPartial: false }),
          fetchComplaints: async () => ({ items: [], pagesFetched: 1, isPartial: false }),
          fetchTransactionChecklists: async () => [],
          fetchConflictSuggestions: async () => [],
        },
      });

      assert.equal(dataset.transactions.length, 1);
      assert.equal(dataset.sourceCompleteness.isComplete, true);
    });

    it('blocks suspended members and missing intelligence:read permissions', async () => {
      await assert.rejects(
        () =>
          loadDisputeReadinessWorkspaceDataset({
            workspaceId: 'ws_alpha',
            role: 'viewer',
            memberStatus: 'suspended',
          }),
        /Workspace access is unavailable/i
      );

      await assert.rejects(
        () =>
          loadDisputeReadinessWorkspaceDataset({
            workspaceId: 'ws_alpha',
            role: 'viewer',
            permissionChecker: () => false,
          }),
        /Permission denied/i
      );
    });

    it('records partial read limitation when complaints:read is denied instead of faking clean', async () => {
      const tx = makeTx({ paymentStatus: 'unpaid', deliveryStatus: 'pending' });
      const chk = makeChecklist({ linkedEvidenceIds: ['ev_1'] });
      const ev = makeEvidence();

      const dataset = await loadDisputeReadinessWorkspaceDataset({
        workspaceId: 'ws_alpha',
        role: 'viewer',
        permissionChecker: (perm) => perm !== 'complaints:read',
        loaders: {
          fetchTransactions: async () => ({ items: [tx], pagesFetched: 1, isPartial: false }),
          fetchEvidence: async () => ({ items: [ev], pagesFetched: 1, isPartial: false }),
          fetchTransactionChecklists: async () => [chk],
          fetchConflictSuggestions: async () => [],
        },
      });

      assert.equal(dataset.sourceCompleteness.hasPermissionLimits, true);
      assert.equal(dataset.sourceCompleteness.isComplete, false);
      const input = buildDisputeInputFromDataset({
        dataset,
        selectedTransactionId: tx.id,
        selectedComplaintId: null,
      });
      const assessment = evaluateDisputeReadiness(input);
      assert.equal(assessment.status, 'incomplete_assessment');
      assert.ok(assessment.findings.some((f) => f.ruleId === 'DR-DATA-PARTIAL'));
    });
  });

  // =========================================================================
  // H. ERROR HANDLING & QUERY FAILURE COMPLETENESS
  // =========================================================================
  describe('H. Error Handling & Query Failure Completeness', () => {
    it('forces incomplete_assessment on failed or truncated sub-collection queries rather than returning false clean', async () => {
      const tx = makeTx({ paymentStatus: 'paid', deliveryStatus: 'pending' });
      const ev = makeEvidence();

      const dataset: WorkspaceSimulatorDataset = await loadDisputeReadinessWorkspaceDataset({
        workspaceId: 'ws_alpha',
        role: 'analyst',
        loaders: {
          fetchTransactions: async () => ({ items: [tx], pagesFetched: 1, isPartial: false }),
          fetchEvidence: async () => ({
            items: [ev],
            pagesFetched: 25,
            isPartial: true,
            warning: 'Reached maximum pagination limit while reading evidence.',
          }),
          fetchComplaints: async () => {
            throw new Error('Firestore permission or network failure');
          },
          fetchTransactionChecklists: async () => [makeChecklist({ linkedEvidenceIds: ['ev_1'] })],
          fetchConflictSuggestions: async () => [],
        },
      });

      assert.equal(dataset.sourceCompleteness.isComplete, false);
      assert.ok(dataset.sourceCompleteness.failedModules.includes('complaints'));

      const input = buildDisputeInputFromDataset({
        dataset,
        selectedTransactionId: tx.id,
        selectedComplaintId: null,
      });
      const assessment = evaluateDisputeReadiness(input);
      assert.equal(assessment.status, 'incomplete_assessment');
      assert.notEqual(assessment.status, 'documentation_complete');
      assert.ok(assessment.findings.some((f) => f.ruleId === 'DR-DATA-PARTIAL'));
    });
  });
});
