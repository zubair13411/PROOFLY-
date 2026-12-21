import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChecklistItemRecord, EvidenceRecord } from '../types/evidence.ts';
import type { ComplaintRecord } from '../types/intelligence.ts';
import type { TransactionRecord } from '../types/transaction.ts';
import {
  evaluateComplaintIntelligence,
  isComplaintUnresolved,
  validateComplaintInput,
} from './complaintIntelligence.ts';

function makeComplaint(overrides: Partial<ComplaintRecord> = {}): ComplaintRecord {
  return {
    id: 'cmp_1',
    complaintId: 'cmp_1',
    workspaceId: 'ws_alpha',
    transactionId: 'tx_1',
    title: 'Double charge claimed',
    description: 'Customer reported two card authorizations.',
    category: 'payment_issue',
    status: 'open',
    priority: 'high',
    reportedAt: '2026-10-15',
    recordedAt: '2026-10-15T12:00:00.000Z',
    assignedTo: null,
    linkedEvidenceIds: [],
    createdBy: 'uid_1',
    updatedBy: 'uid_1',
    createdAt: '2026-10-15T12:00:00.000Z',
    updatedAt: '2026-10-15T12:00:00.000Z',
    resolvedAt: null,
    ...overrides,
  };
}

describe('Complaint Intelligence Foundation', () => {
  it('validates complaint inputs and requires resolution summary when resolving/closing', () => {
    assert.equal(isComplaintUnresolved('open'), true);
    assert.equal(isComplaintUnresolved('awaiting_customer'), true);
    assert.equal(isComplaintUnresolved('resolved'), false);
    assert.equal(isComplaintUnresolved('closed'), false);

    const missingSummary = validateComplaintInput({
      transactionId: '',
      title: 'Missing item in box',
      description: 'Customer states charger was omitted.',
      category: 'product_issue',
      status: 'resolved',
      priority: 'medium',
      reportedAt: '2026-10-15',
      customerReference: '',
      assignedTo: '',
      resolutionSummary: '',
    });
    assert.equal(missingSummary.valid, false);
    assert.ok(missingSummary.errors.resolutionSummary);

    const validUnlinked = validateComplaintInput({
      transactionId: '',
      title: 'Unmatched refund inquiry',
      description: 'Customer emailed without an order number.',
      category: 'refund_request',
      status: 'open',
      priority: 'medium',
      reportedAt: '2026-10-15',
      customerReference: 'CUST-99',
      assignedTo: '',
      resolutionSummary: '',
    });
    assert.equal(validUnlinked.valid, true);
  });

  it('produces deterministic workflow indicators without legal liability claims', () => {
    const cmp = makeComplaint({ transactionId: null, category: 'payment_issue' });
    const indicators = evaluateComplaintIntelligence({
      complaint: cmp,
      linkedTransaction: null,
      complaintEvidence: [],
      transactionEvidence: [],
      transactionChecklist: [],
    });
    const codes = new Set(indicators.map((i) => i.code));
    assert.ok(codes.has('unlinked_transaction'));
    assert.ok(codes.has('no_supporting_evidence'));
    assert.ok(codes.has('payment_complaint_missing_payment_proof'));
  });

  it('flags delivery complaints missing delivery docs, unresolved checklists, and hash mismatches', () => {
    const tx: TransactionRecord = {
      id: 'tx_1',
      workspaceId: 'ws_alpha',
      transactionReference: 'PRF-2026-999',
      transactionCategory: 'physical_goods',
      customerName: 'Jordan',
      productOrService: 'Sneakers',
      quantity: 1,
      unitPriceMinor: 12000,
      totalAmountMinor: 12000,
      currency: 'USD',
      orderDate: '2026-10-12',
      paymentStatus: 'paid',
      deliveryStatus: 'shipped',
      transactionStatus: 'disputed',
      isArchived: false,
      evidenceCount: 1,
      unresolvedComplaintCount: 1,
      createdBy: 'uid_1',
      updatedBy: 'uid_1',
      createdAt: '2026-10-12T08:00:00.000Z',
      updatedAt: '2026-10-12T08:00:00.000Z',
      archivedAt: null,
      archivedBy: null,
    };

    const mismatchEv: EvidenceRecord = {
      id: 'ev_bad',
      workspaceId: 'ws_alpha',
      originalFileName: 'chat.png',
      safeFileName: 'chat.png',
      storagePath: 'workspaces/ws_alpha/evidence/ev_bad/chat.png',
      fileSizeBytes: 5000,
      contentType: 'image/png',
      fileExtension: 'png',
      category: 'customer_message',
      description: 'Customer message',
      uploadedBy: 'uid_1',
      uploadedByName: 'Member',
      uploadedAt: '2026-10-13T10:00:00.000Z',
      updatedAt: '2026-10-13T10:00:00.000Z',
      updatedBy: 'uid_1',
      transactionIds: ['tx_1'],
      primaryTransactionId: 'tx_1',
      reviewStatus: 'pending_review',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_mismatch',
      sha256: 'd'.repeat(64),
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-10-13T10:00:00.000Z',
      lastIntegrityCheckAt: '2026-10-14T10:00:00.000Z',
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    };

    const chk: ChecklistItemRecord = {
      id: 'chk_del',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_1',
      title: 'Delivery Proof',
      description: 'POD',
      required: true,
      category: 'delivery_confirmation',
      status: 'missing',
      linkedEvidenceIds: [],
      createdAt: '2026-10-12T08:05:00.000Z',
      updatedAt: '2026-10-12T08:05:00.000Z',
      createdBy: 'uid_1',
      completedAt: null,
      completedBy: null,
    };

    const cmp = makeComplaint({
      category: 'delivery_issue',
      linkedEvidenceIds: ['ev_bad'],
    });

    const indicators = evaluateComplaintIntelligence({
      complaint: cmp,
      linkedTransaction: tx,
      complaintEvidence: [mismatchEv],
      transactionEvidence: [mismatchEv],
      transactionChecklist: [chk],
    });
    const codes = new Set(indicators.map((i) => i.code));
    assert.ok(codes.has('delivery_complaint_missing_delivery_proof'));
    assert.ok(codes.has('unresolved_checklist_requirements'));
    assert.ok(codes.has('conflicting_associated_records'));
    assert.equal(codes.has('no_supporting_evidence'), false);
  });
});
