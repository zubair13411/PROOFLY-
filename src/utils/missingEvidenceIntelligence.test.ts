import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChecklistItemRecord, EvidenceRecord } from '../types/evidence.ts';
import type { TransactionRecord } from '../types/transaction.ts';
import {
  classifyMissingEvidenceSeverity,
  evaluateTransactionMissingEvidence,
} from './missingEvidenceIntelligence.ts';

function makeTx(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: 'tx_1',
    workspaceId: 'ws_alpha',
    transactionReference: 'PRF-2026-001',
    transactionCategory: 'physical_goods',
    customerName: 'Samira Patel',
    productOrService: 'Leather Bag',
    quantity: 1,
    unitPriceMinor: 15000,
    totalAmountMinor: 15000,
    currency: 'USD',
    orderDate: '2026-10-10',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'open',
    isArchived: false,
    evidenceCount: 1,
    unresolvedComplaintCount: 0,
    createdBy: 'uid_owner',
    updatedBy: 'uid_owner',
    createdAt: '2026-10-10T09:00:00.000Z',
    updatedAt: '2026-10-10T09:00:00.000Z',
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
    status: 'missing',
    linkedEvidenceIds: [],
    createdAt: '2026-10-10T09:05:00.000Z',
    updatedAt: '2026-10-10T09:05:00.000Z',
    createdBy: 'uid_owner',
    completedAt: null,
    completedBy: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev_1',
    workspaceId: 'ws_alpha',
    originalFileName: 'payment_proof.pdf',
    safeFileName: 'payment_proof.pdf',
    storagePath: 'workspaces/ws_alpha/evidence/ev_1/payment_proof.pdf',
    fileSizeBytes: 24000,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'payment_proof',
    description: 'Payment capture log',
    uploadedBy: 'uid_owner',
    uploadedByName: 'Owner',
    uploadedAt: '2026-10-10T09:10:00.000Z',
    updatedAt: '2026-10-10T09:10:00.000Z',
    updatedBy: 'uid_owner',
    transactionIds: ['tx_1'],
    primaryTransactionId: 'tx_1',
    reviewStatus: 'verified',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_matches',
    sha256: 'b'.repeat(64),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-10-10T09:10:00.000Z',
    lastIntegrityCheckAt: '2026-10-10T09:11:00.000Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

describe('Missing Evidence Intelligence Engine', () => {
  it('classifies severity deterministically for disputed vs draft vs optional missing records', () => {
    const disputedReq = classifyMissingEvidenceSeverity({
      findingType: 'missing_required',
      required: true,
      category: 'invoice',
      transactionStatus: 'disputed',
    });
    assert.equal(disputedReq.severity, 'critical');

    const optionalMissing = classifyMissingEvidenceSeverity({
      findingType: 'missing_required',
      required: false,
      category: 'photo_proof',
      transactionStatus: 'open',
    });
    assert.equal(optionalMissing.severity, 'low');

    const draftMissing = classifyMissingEvidenceSeverity({
      findingType: 'missing_required',
      required: true,
      category: 'invoice',
      transactionStatus: 'draft',
    });
    assert.equal(draftMissing.severity, 'low');
  });

  it('detects missing required, completed without evidence, awaiting linkage, archived evidence, unrelated links, and hash mismatches', () => {
    const tx = makeTx({ transactionStatus: 'disputed' });
    const chkMissing = makeChecklist({ id: 'chk_missing', category: 'invoice', title: 'Invoice' });
    const chkNoProof = makeChecklist({
      id: 'chk_noproof',
      category: 'waybill',
      title: 'Waybill',
      status: 'completed',
      linkedEvidenceIds: [],
    });
    const chkAwait = makeChecklist({
      id: 'chk_await',
      category: 'payment_proof',
      title: 'Payment Proof',
      status: 'missing',
    });
    const chkArchived = makeChecklist({
      id: 'chk_archived',
      category: 'receipt',
      title: 'Receipt',
      status: 'linked_pending_review',
      linkedEvidenceIds: ['ev_arch'],
    });
    const chkUnrelated = makeChecklist({
      id: 'chk_unrel',
      category: 'contract',
      title: 'Contract',
      status: 'linked_pending_review',
      linkedEvidenceIds: ['ev_unrel'],
    });

    const evLinkedMismatch = makeEvidence({
      id: 'ev_1',
      category: 'payment_proof',
      integrityStatus: 'hash_mismatch',
    });
    const evArchived = makeEvidence({
      id: 'ev_arch',
      category: 'receipt',
      isArchived: true,
    });
    const evUnrelated = makeEvidence({
      id: 'ev_unrel',
      category: 'contract',
      transactionIds: ['tx_other'],
      primaryTransactionId: 'tx_other',
    });

    const knownMap = new Map<string, EvidenceRecord>([
      [evArchived.id, evArchived],
      [evUnrelated.id, evUnrelated],
    ]);

    const alerts = evaluateTransactionMissingEvidence({
      transaction: tx,
      checklistItems: [chkMissing, chkNoProof, chkAwait, chkArchived, chkUnrelated],
      linkedEvidence: [evLinkedMismatch],
      knownEvidenceById: knownMap,
    });

    const types = new Set(alerts.map((a) => a.findingType));
    assert.ok(types.has('missing_required'));
    assert.ok(types.has('completed_without_evidence'));
    assert.ok(types.has('evidence_awaiting_linkage'));
    assert.ok(types.has('archived_linked_evidence'));
    assert.ok(types.has('unrelated_transaction_link'));
    assert.ok(types.has('conflicting_records'));
  });

  it('produces recently_resolved when checklist item is completed with valid evidence', () => {
    const tx = makeTx();
    const chkDone = makeChecklist({
      status: 'completed',
      linkedEvidenceIds: ['ev_1'],
      completedAt: '2026-10-10T10:00:00.000Z',
    });
    const ev = makeEvidence();
    const alerts = evaluateTransactionMissingEvidence({
      transaction: tx,
      checklistItems: [chkDone],
      linkedEvidence: [ev],
    });
    assert.equal(alerts.length, 1);
    assert.equal(alerts[0].findingType, 'recently_resolved');
    assert.equal(alerts[0].severity, 'low');
  });
});
