import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicFindingId,
  detectDuplicatePaymentAnomalies,
  detectUnusualRefundAnomalies,
  detectDeliveryFailureAnomalies,
  detectAmountInconsistencyAnomalies,
  detectLifecycleAnomalies,
  detectComplaintPatternAnomalies,
  detectHistoricalBaselineAnomalies,
  runAllRiskDetectionRules,
} from './riskRadarRules';
import type { TransactionRecord } from '../types/transaction';
import type { EvidenceRecord } from '../types/evidence';
import type { ComplaintRecord } from '../types/intelligence';

function makeMockTx(overrides: Partial<TransactionRecord> = {}): TransactionRecord {
  return {
    id: 'tx_1',
    workspaceId: 'ws_test',
    transactionReference: 'TX-2026-001',
    transactionCategory: 'physical_goods',
    customerName: 'Acme Corp',
    productOrService: 'Widgets',
    quantity: 1,
    unitPriceMinor: 10000,
    totalAmountMinor: 10000,
    currency: 'USD',
    orderDate: '2026-03-01',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'completed',
    isArchived: false,
    evidenceCount: 1,
    unresolvedComplaintCount: 0,
    createdBy: 'user_1',
    updatedBy: 'user_1',
    createdAt: '2026-03-01T10:00:00Z',
    updatedAt: '2026-03-01T10:00:00Z',
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

function makeMockEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev_1',
    workspaceId: 'ws_test',
    originalFileName: 'invoice.pdf',
    safeFileName: 'invoice.pdf',
    storagePath: 'workspaces/ws_test/evidence/ev_1.pdf',
    fileSizeBytes: 120000,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'invoice',
    description: 'Tax Invoice',
    uploadedBy: 'user_1',
    uploadedByName: 'Alice',
    uploadedAt: '2026-03-01T10:05:00Z',
    updatedAt: '2026-03-01T10:05:00Z',
    updatedBy: 'user_1',
    transactionIds: ['tx_1'],
    primaryTransactionId: 'tx_1',
    reviewStatus: 'verified',
    extractionStatus: 'completed',
    integrityStatus: 'hash_matches',
    sha256: 'abc123def456',
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-03-01T10:05:00Z',
    lastIntegrityCheckAt: '2026-03-01T10:05:00Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

function makeMockComplaint(overrides: Partial<ComplaintRecord> = {}): ComplaintRecord {
  return {
    id: 'cmp_1',
    complaintId: 'cmp_1',
    workspaceId: 'ws_test',
    transactionId: 'tx_1',
    transactionReference: 'TX-2026-001',
    title: 'Item Damaged',
    description: 'The package arrived broken.',
    category: 'product_issue',
    status: 'open',
    priority: 'high',
    reportedAt: '2026-03-02T12:00:00Z',
    linkedEvidenceIds: [],
    recordedAt: '2026-03-02T12:00:00Z',
    createdAt: '2026-03-02T12:00:00Z',
    updatedAt: '2026-03-02T12:00:00Z',
    createdBy: 'user_1',
    updatedBy: 'user_1',
    resolvedAt: null,
    assignedTo: null,
    ...overrides,
  };
}

// ---------------------------------------------------------------------------
// 1. Duplicate Payment Detection (Strong vs Weak Circumstantial)
// ---------------------------------------------------------------------------
test('Duplicate Payment: flags collisions on authoritative payment reference as strong/high', () => {
  const tx1 = makeMockTx({ id: 'tx_1', transactionReference: 'TX-001', paymentReference: 'PAY-REF-999' });
  const tx2 = makeMockTx({ id: 'tx_2', transactionReference: 'TX-002', paymentReference: 'PAY-REF-999' });

  const findings = detectDuplicatePaymentAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-DUP-PAY-01');
  assert.equal(findings[0].severity, 'high');
  assert.equal(findings[0].confidence, 'strong_evidence');
  assert.ok(findings[0].explanation.includes('PAY-REF-999'));
});

test('Duplicate Payment: does NOT flag identical customer, date, and amount when distinct payment references exist', () => {
  const tx1 = makeMockTx({
    id: 'tx_1',
    transactionReference: 'TX-001',
    customerName: 'John Doe',
    totalAmountMinor: 5000,
    currency: 'USD',
    orderDate: '2026-03-05',
    paymentReference: 'ch_stripe_111111'
  });
  const tx2 = makeMockTx({
    id: 'tx_2',
    transactionReference: 'TX-002',
    customerName: 'John Doe',
    totalAmountMinor: 5000,
    currency: 'USD',
    orderDate: '2026-03-05',
    paymentReference: 'ch_stripe_222222'
  });

  const findings = detectDuplicatePaymentAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 0);
});

test('Duplicate Payment: flags identical customer, date, and amount with missing payment references as weak_evidence / low severity', () => {
  const tx1 = makeMockTx({ id: 'tx_1', customerName: 'John Doe', totalAmountMinor: 5000, orderDate: '2026-03-05' });
  const tx2 = makeMockTx({ id: 'tx_2', customerName: 'John Doe', totalAmountMinor: 5000, orderDate: '2026-03-05' });

  const findings = detectDuplicatePaymentAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-DUP-PAY-02');
  assert.equal(findings[0].severity, 'low');
  assert.equal(findings[0].confidence, 'weak_evidence');
  assert.match(findings[0].title, /Verification Needed|Potential Repeat/i);
  assert.match(findings[0].explanation, /legitimate same-day repeat purchase|without matching payment gateway references/i);
});

test('Duplicate Payment: ignores placeholder paymentReference values like N/A and distinguishes currencies', () => {
  const tx1 = makeMockTx({ id: 'tx_1', customerName: 'Alice', totalAmountMinor: 5000, currency: 'USD', orderDate: '2026-03-05', paymentReference: 'N/A' });
  const tx2 = makeMockTx({ id: 'tx_2', customerName: 'Alice', totalAmountMinor: 5000, currency: 'EUR', orderDate: '2026-03-05', paymentReference: 'N/A' });

  const findings = detectDuplicatePaymentAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 0);
});

test('Duplicate Payment: does not flag transactions with different customers or amounts', () => {
  const tx1 = makeMockTx({ id: 'tx_1', customerName: 'Alice', totalAmountMinor: 5000, orderDate: '2026-03-05' });
  const tx2 = makeMockTx({ id: 'tx_2', customerName: 'Bob', totalAmountMinor: 5000, orderDate: '2026-03-05' });

  const findings = detectDuplicatePaymentAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 0);
});

// ---------------------------------------------------------------------------
// 2. Unusual Refund Detection
// ---------------------------------------------------------------------------
test('Unusual Refund: flags refunded status on zero-value transactions', () => {
  const tx = makeMockTx({ id: 'tx_zero', paymentStatus: 'refunded', totalAmountMinor: 0 });
  const findings = detectUnusualRefundAnomalies([tx], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-REF-01');
  assert.equal(findings[0].severity, 'high');
});

test('Unusual Refund: flags refund evidence exceeding transaction total amount (same currency)', () => {
  const tx = makeMockTx({ id: 'tx_small', totalAmountMinor: 10000 }); // $100
  const ev = makeMockEvidence({
    id: 'ev_refund',
    category: 'refund_proof',
    primaryTransactionId: 'tx_small',
    referenceIdentifiers: { amountMinor: 15000, currency: 'USD' } // $150 refund
  });

  const findings = detectUnusualRefundAnomalies([tx], [ev]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-REF-02');
  assert.equal(findings[0].severity, 'critical');
  assert.ok(findings[0].explanation.includes('$150.00'));
});

test('Unusual Refund: avoids false minor-unit comparison across mismatched refund currency', () => {
  const tx = makeMockTx({ id: 'tx_usd', totalAmountMinor: 10000, currency: 'USD' });
  const ev = makeMockEvidence({
    id: 'ev_jpy',
    category: 'refund_proof',
    primaryTransactionId: 'tx_usd',
    referenceIdentifiers: { amountMinor: 15000, currency: 'JPY' }
  });

  const findings = detectUnusualRefundAnomalies([tx], [ev]);
  assert.equal(findings.length, 0);
});

// ---------------------------------------------------------------------------
// 3. Delivery Failure Detection
// ---------------------------------------------------------------------------
test('Delivery Failure: flags failed delivery status on completed transaction with high severity', () => {
  const tx = makeMockTx({ id: 'tx_failed', deliveryStatus: 'failed', transactionStatus: 'completed' });
  const findings = detectDeliveryFailureAnomalies([tx], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-DELIV-01');
  assert.equal(findings[0].severity, 'high');
});

test('Delivery Failure: flags reused courier tracking number across multiple orders', () => {
  const tx1 = makeMockTx({ id: 'tx_1', courierTrackingNumber: 'TRK-DHL-888' });
  const tx2 = makeMockTx({ id: 'tx_2', courierTrackingNumber: 'TRK-DHL-888' });

  const findings = detectDeliveryFailureAnomalies([tx1, tx2], []);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-DELIV-02');
  assert.equal(findings[0].severity, 'high');
});

// ---------------------------------------------------------------------------
// 4. Amount Inconsistency Detection
// ---------------------------------------------------------------------------
test('Amount Inconsistency: flags material discrepancy between transaction and invoice', () => {
  const tx = makeMockTx({ id: 'tx_1', totalAmountMinor: 10000 }); // $100
  const ev = makeMockEvidence({
    id: 'ev_inv',
    category: 'invoice',
    primaryTransactionId: 'tx_1',
    referenceIdentifiers: { amountMinor: 15000, currency: 'USD' } // $150
  });

  const findings = detectAmountInconsistencyAnomalies([tx], [ev]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-AMT-01');
  assert.equal(findings[0].severity, 'medium');
});

test('Amount Inconsistency: flags currency mismatch without double-flagging cross-currency minor amount', () => {
  const tx = makeMockTx({ id: 'tx_1', currency: 'USD', totalAmountMinor: 10000 });
  const ev = makeMockEvidence({
    id: 'ev_eur',
    category: 'invoice',
    primaryTransactionId: 'tx_1',
    referenceIdentifiers: { amountMinor: 15000, currency: 'EUR' }
  });

  const findings = detectAmountInconsistencyAnomalies([tx], [ev]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-AMT-02');
  assert.ok(findings[0].explanation.includes('EUR'));
});

// ---------------------------------------------------------------------------
// 5. Lifecycle Anomalies
// ---------------------------------------------------------------------------
test('Lifecycle: flags transaction completed while payment failed as critical', () => {
  const tx = makeMockTx({ id: 'tx_bad', transactionStatus: 'completed', paymentStatus: 'failed' });
  const findings = detectLifecycleAnomalies([tx]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-LIFE-01');
  assert.equal(findings[0].severity, 'critical');
});

test('Lifecycle: flags transaction completed while unpaid as medium', () => {
  const tx = makeMockTx({ id: 'tx_unpaid', transactionStatus: 'completed', paymentStatus: 'unpaid' });
  const findings = detectLifecycleAnomalies([tx]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-LIFE-02');
  assert.equal(findings[0].severity, 'medium');
});

// ---------------------------------------------------------------------------
// 6. Complaint Pattern Detection
// ---------------------------------------------------------------------------
test('Complaint Pattern: flags transactions with multiple unresolved complaints', () => {
  const tx = makeMockTx({ id: 'tx_disputed_cmp' });
  const cmp1 = makeMockComplaint({ id: 'cmp_1', transactionId: 'tx_disputed_cmp', title: 'Late shipment' });
  const cmp2 = makeMockComplaint({ id: 'cmp_2', transactionId: 'tx_disputed_cmp', title: 'Damaged item' });

  const findings = detectComplaintPatternAnomalies([tx], [cmp1, cmp2]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-CMP-01');
  assert.equal(findings[0].severity, 'high');
  assert.equal(findings[0].complaintIds.length, 2);
});

test('Complaint Pattern: flags non-delivery complaint on marked delivered transaction', () => {
  const tx = makeMockTx({ id: 'tx_deliv', deliveryStatus: 'delivered' });
  const cmp = makeMockComplaint({
    id: 'cmp_urgent',
    transactionId: 'tx_deliv',
    category: 'delivery_issue',
    priority: 'critical',
    title: 'Never arrived'
  });

  const findings = detectComplaintPatternAnomalies([tx], [cmp]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-CMP-02');
  assert.equal(findings[0].severity, 'high');
});

// ---------------------------------------------------------------------------
// 7. Historical Baseline & Statistical Hardening
// ---------------------------------------------------------------------------
test('Baseline: returns empty when sample size is under 10 (insufficient data)', () => {
  const fewTx = Array.from({ length: 9 }, (_, i) =>
    makeMockTx({ id: `tx_${i}`, totalAmountMinor: 10000 })
  );

  const findings = detectHistoricalBaselineAnomalies(fewTx);
  assert.equal(findings.length, 0);
});

test('Baseline: handles zero-variance uniform transactions cleanly with 0 false flags', () => {
  const uniformTx = Array.from({ length: 15 }, (_, i) =>
    makeMockTx({ id: `tx_uni_${i}`, totalAmountMinor: 25000, currency: 'USD' })
  );

  const findings = detectHistoricalBaselineAnomalies(uniformTx);
  assert.equal(findings.length, 0);
});

test('Baseline: isolates currencies strictly so mixed currencies never distort averages', () => {
  // 8 USD orders of $100 + 5 JPY orders of ¥5,000,000 -> neither currency hits 10 records
  const usdTx = Array.from({ length: 8 }, (_, i) =>
    makeMockTx({ id: `tx_usd_${i}`, totalAmountMinor: 10000, currency: 'USD' })
  );
  const jpyTx = Array.from({ length: 5 }, (_, i) =>
    makeMockTx({ id: `tx_jpy_${i}`, totalAmountMinor: 500000000, currency: 'JPY' })
  );
  assert.equal(detectHistoricalBaselineAnomalies([...usdTx, ...jpyTx]).length, 0);

  // Now add 10 EUR orders + 1 EUR spike, alongside 10 normal USD orders -> only EUR spike flagged using EUR baseline
  const usdCohort = Array.from({ length: 10 }, (_, i) =>
    makeMockTx({ id: `tx_usd_c_${i}`, totalAmountMinor: 500000, currency: 'USD' }) // $5,000 each
  );
  const eurNormal = Array.from({ length: 10 }, (_, i) =>
    makeMockTx({ id: `tx_eur_n_${i}`, totalAmountMinor: 10000 + i * 500, currency: 'EUR' }) // ~122.50 EUR
  );
  const eurSpike = makeMockTx({
    id: 'tx_eur_spike',
    transactionReference: 'TX-EUR-SPIKE',
    totalAmountMinor: 200000, // 2000 EUR (> 3x 122.50 EUR, even though < USD $5,000!)
    currency: 'EUR'
  });

  const findings = detectHistoricalBaselineAnomalies([...usdCohort, ...eurNormal, eurSpike]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].transactionIds[0], 'tx_eur_spike');
  assert.equal(findings[0].baselineInfo?.currency, 'EUR');
  assert.equal(findings[0].baselineInfo?.sampleSize, 10); // 10 EUR peers (leave-one-out)
  assert.equal(findings[0].baselineInfo?.exclusionApplied, true);
});

test('Baseline: excludes archived, zero, negative, and NaN amounts before minimum sample threshold', () => {
  const validTx = Array.from({ length: 9 }, (_, i) =>
    makeMockTx({ id: `tx_val_${i}`, totalAmountMinor: 10000, currency: 'USD' })
  );
  const archivedSpike = makeMockTx({ id: 'tx_arch', totalAmountMinor: 9000000, isArchived: true, currency: 'USD' });
  const zeroTx = makeMockTx({ id: 'tx_zero', totalAmountMinor: 0, currency: 'USD' });
  const negativeTx = makeMockTx({ id: 'tx_neg', totalAmountMinor: -5000, currency: 'USD' });
  const nanTx = makeMockTx({ id: 'tx_nan', totalAmountMinor: Number.NaN, currency: 'USD' });

  // Only 9 valid active positive records remain -> below 10 threshold -> 0 findings
  const findings = detectHistoricalBaselineAnomalies([...validTx, archivedSpike, zeroTx, negativeTx, nanTx]);
  assert.equal(findings.length, 0);
});

test('Baseline: flags extreme amount outlier with leave-one-out peer baseline (>= 10)', () => {
  // 12 transactions of $100, plus one massive outlier of $10,000
  const normalTx = Array.from({ length: 12 }, (_, i) =>
    makeMockTx({ id: `tx_norm_${i}`, totalAmountMinor: 10000 })
  );
  const outlierTx = makeMockTx({ id: 'tx_huge', totalAmountMinor: 1000000 }); // $10,000

  const findings = detectHistoricalBaselineAnomalies([...normalTx, outlierTx]);
  assert.equal(findings.length, 1);
  assert.equal(findings[0].ruleId, 'RULE-BASE-01');
  assert.ok(findings[0].baselineInfo);
  assert.equal(findings[0].baselineInfo?.sampleSize, 12); // Leave-one-out excludes self
  assert.equal(findings[0].baselineInfo?.baselineValue, 100);
  assert.equal(findings[0].baselineInfo?.exclusionApplied, true);
});

// ---------------------------------------------------------------------------
// 8. Complete Suite Execution & Firestore-Safe Deterministic IDs
// ---------------------------------------------------------------------------
test('runAllRiskDetectionRules: runs all modules and generates compact Firestore-safe IDs', () => {
  const manyTx = Array.from({ length: 20 }, (_, i) =>
    makeMockTx({ id: `tx_very_long_identifier_${i}_${'a'.repeat(20)}`, paymentReference: 'COLLIDE_REF' })
  );
  const findings = runAllRiskDetectionRules({
    transactions: manyTx,
    evidenceList: [],
    complaints: []
  });

  assert.ok(findings.length >= 1);
  const f = findings[0];
  assert.ok(f.fingerprint.startsWith('RULE-DUP-PAY-01:'));
  assert.ok(f.id.length <= 128);
  assert.match(f.id, /^[a-zA-Z0-9_-]+$/);
  assert.equal(f.id, buildDeterministicFindingId('RULE-DUP-PAY-01', f.fingerprint));
});
