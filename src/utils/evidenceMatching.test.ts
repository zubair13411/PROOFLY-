import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { EvidenceRecord } from '../types/evidence.ts';
import type { TransactionRecord } from '../types/transaction.ts';
import {
  buildMatchingSuggestionId,
  evaluateEvidenceAgainstTransaction,
  generateDeterministicMatches,
  shouldSkipRejectedSuggestion,
} from './evidenceMatching.ts';

function makeTx(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: 'tx_1001',
    workspaceId: 'ws_alpha',
    transactionReference: 'PRF-2026-00101',
    transactionCategory: 'physical_goods',
    customerName: 'Nadia Bennett',
    customerEmail: 'nadia@example.com',
    customerPhone: '+15550192834',
    orderReference: 'ORD-9912',
    invoiceNumber: 'INV-2026-550',
    paymentReference: 'PAY-CH-7711',
    courierTrackingNumber: 'DHL-88990011',
    customerReference: 'CUST-44',
    sellerReference: 'SEL-12',
    productOrService: 'Merino Wool Coat',
    quantity: 1,
    unitPriceMinor: 25000,
    totalAmountMinor: 25000,
    currency: 'USD',
    orderDate: '2026-10-12',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'open',
    isArchived: false,
    evidenceCount: 0,
    unresolvedComplaintCount: 0,
    createdBy: 'uid_owner1',
    updatedBy: 'uid_owner1',
    createdAt: '2026-10-12T10:00:00.000Z',
    updatedAt: '2026-10-12T10:00:00.000Z',
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev_2001',
    workspaceId: 'ws_alpha',
    originalFileName: 'bank_transfer_receipt.pdf',
    safeFileName: 'bank_transfer_receipt.pdf',
    storagePath: 'workspaces/ws_alpha/evidence/ev_2001/bank_transfer_receipt.pdf',
    fileSizeBytes: 120000,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'payment_proof',
    description: 'Settlement transfer proof',
    documentDate: '2026-10-12',
    uploadedBy: 'uid_owner1',
    uploadedByName: 'Owner',
    uploadedAt: '2026-10-13T09:00:00.000Z',
    updatedAt: '2026-10-13T09:00:00.000Z',
    updatedBy: 'uid_owner1',
    transactionIds: [],
    primaryTransactionId: null,
    reviewStatus: 'pending_review',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256: 'a'.repeat(64),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-10-13T09:00:00.000Z',
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

describe('Deterministic Evidence Matching Engine', () => {
  it('matches exact transaction ID and exact transaction reference with high suggested score', () => {
    const tx = makeTx();
    const ev = makeEvidence({
      referenceIdentifiers: {
        transactionId: 'tx_1001',
        transactionReference: 'PRF-2026-00101',
      },
    });
    const res = evaluateEvidenceAgainstTransaction(ev, tx);
    assert.ok(res);
    assert.equal(res.matchingStatus, 'suggested');
    assert.equal(res.deterministicScore, 100);
    assert.equal(res.conflictingSignals.length, 0);
  });

  it('matches exact invoice number, payment reference, and courier tracking from explicit or filename signals', () => {
    const tx = makeTx();
    const ev = makeEvidence({
      originalFileName: 'INV-2026-550_receipt.pdf',
      referenceIdentifiers: {
        paymentReference: 'PAY-CH-7711',
        courierTrackingNumber: 'DHL-88990011',
      },
    });
    const res = evaluateEvidenceAgainstTransaction(ev, tx);
    assert.ok(res);
    assert.equal(res.matchingStatus, 'suggested');
    assert.ok(res.matchingSignals.some((s) => s.includes('Exact invoice number match')));
    assert.ok(res.matchingSignals.some((s) => s.includes('Exact payment reference match')));
    assert.ok(res.matchingSignals.some((s) => s.includes('Exact courier tracking number match')));
  });

  it('matches customer email + amount + currency + date correlation when references are absent', () => {
    const tx = makeTx();
    const ev = makeEvidence({
      documentDate: '2026-10-14',
      referenceIdentifiers: {
        customerEmail: 'NADIA@example.com',
        amountMinor: 25000,
        currency: 'USD',
      },
    });
    const res = evaluateEvidenceAgainstTransaction(ev, tx);
    assert.ok(res);
    assert.equal(res.matchingStatus, 'needs_review');
    assert.equal(res.deterministicScore, 35);
    assert.ok(res.matchingSignals[0].includes('Customer email, total amount, and currency match'));
  });

  it('flags conflicting identifiers on the same transaction as conflict status', () => {
    const tx = makeTx();
    const ev = makeEvidence({
      referenceIdentifiers: {
        invoiceNumber: 'INV-2026-550',
        amountMinor: 99999,
        currency: 'EUR',
      },
    });
    const res = evaluateEvidenceAgainstTransaction(ev, tx);
    assert.ok(res);
    assert.equal(res.matchingStatus, 'conflict');
    assert.ok(res.conflictingSignals.length >= 2);
  });

  it('flags competing multi-transaction candidates as conflict requiring human review', () => {
    const tx1 = makeTx({ id: 'tx_1', transactionReference: 'PRF-2026-001', invoiceNumber: 'INV-SHARED' });
    const tx2 = makeTx({ id: 'tx_2', transactionReference: 'PRF-2026-002', invoiceNumber: 'INV-SHARED' });
    const ev = makeEvidence({
      referenceIdentifiers: {
        invoiceNumber: 'INV-SHARED',
      },
    });
    const results = generateDeterministicMatches({
      evidence: ev,
      candidateTransactions: [tx1, tx2],
    });
    assert.equal(results.length, 2);
    assert.equal(results[0].matchingStatus, 'conflict');
    assert.equal(results[1].matchingStatus, 'conflict');
    assert.ok(results[0].conflictingSignals.some((s) => s.includes('Multiple candidate transactions')));
  });

  it('returns null when no deterministic identifiers exist and blocks cross-workspace candidates', () => {
    const txSame = makeTx();
    const txOtherWs = makeTx({ id: 'tx_other', workspaceId: 'ws_beta' });
    const emptyEv = makeEvidence();
    assert.equal(evaluateEvidenceAgainstTransaction(emptyEv, txSame), null);

    const matchEv = makeEvidence({ referenceIdentifiers: { transactionId: 'tx_other' } });
    assert.equal(evaluateEvidenceAgainstTransaction(matchEv, txOtherWs), null);
  });

  it('suppresses rejected suggestions until the evidence record is updated and produces deterministic IDs', () => {
    const ev = makeEvidence({ updatedAt: '2026-10-13T09:00:00.000Z' });
    const id1 = buildMatchingSuggestionId('ev_2001', 'tx_1001');
    const id2 = buildMatchingSuggestionId('ev_2001', 'tx_1001');
    assert.equal(id1, id2);
    assert.equal(
      shouldSkipRejectedSuggestion(
        { matchingStatus: 'rejected', evidenceUpdatedAtSnapshot: '2026-10-13T09:00:00.000Z' },
        ev
      ),
      true
    );
    assert.equal(
      shouldSkipRejectedSuggestion(
        { matchingStatus: 'rejected', evidenceUpdatedAtSnapshot: '2026-10-13T08:00:00.000Z' },
        ev
      ),
      false
    );
  });
});
