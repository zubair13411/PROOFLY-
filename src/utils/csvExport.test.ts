import test from 'node:test';
import assert from 'node:assert/strict';
import {
  formatCsvValue,
  rowsToCsvString,
  sanitizeCsvCell,
  exportTransactionsToCsv,
  exportEvidenceInventoryToCsv,
  exportIntegrityLedgerToCsv,
  exportAnalyticsSummaryToCsv,
} from './csvExport';
import type { TransactionRecord } from '../types/transaction';
import type { EvidenceRecord } from '../types/evidence';
import type { IntegrityLedgerItem } from '../types/integrity';
import type { WorkspaceAnalyticsData } from '../types/analytics';

test('sanitizeCsvCell protects against CWE-1236 formula injection', () => {
  // Dangerous formula trigger characters
  assert.equal(sanitizeCsvCell('=1+1'), "'=1+1");
  assert.equal(sanitizeCsvCell('+cmd|'), "'+cmd|");
  assert.equal(sanitizeCsvCell('@SUM(A1:A10)'), "'@SUM(A1:A10)");
  assert.equal(sanitizeCsvCell('\tcalc'), "'\tcalc");
  assert.equal(sanitizeCsvCell('\rpowershell'), "'\rpowershell");

  // Pure numeric literals with + or - must not be mangled
  assert.equal(sanitizeCsvCell('-12.50'), '-12.50');
  assert.equal(sanitizeCsvCell('+42'), '+42');
  assert.equal(sanitizeCsvCell('100.00'), '100.00');

  // Normal text strings
  assert.equal(sanitizeCsvCell('Acme Corporation'), 'Acme Corporation');
  assert.equal(sanitizeCsvCell(''), '');
  assert.equal(sanitizeCsvCell(null), '');
  assert.equal(sanitizeCsvCell(undefined), '');
});

test('formatCsvValue applies RFC 4180 escaping and quote escaping', () => {
  assert.equal(formatCsvValue('Simple'), 'Simple');
  assert.equal(formatCsvValue('Hello, World'), '"Hello, World"');
  assert.equal(formatCsvValue('Line 1\nLine 2'), '"Line 1\nLine 2"');
  assert.equal(formatCsvValue('He said "Hello"'), '"He said ""Hello"""');
});

test('rowsToCsvString prepends UTF-8 BOM', () => {
  const csv = rowsToCsvString(['Col1', 'Col2'], [['Val1', 'Val2']]);
  assert.ok(csv.startsWith('\uFEFF'), 'CSV must start with UTF-8 BOM for Excel compatibility');
  assert.ok(csv.includes('Col1,Col2'));
  assert.ok(csv.includes('Val1,Val2'));
});

test('transactionsToCsvString renders headers and formatted minor currencies', () => {
  const mockTx: TransactionRecord[] = [
    {
      id: 'tx_123',
      workspaceId: 'ws_abc',
      transactionReference: 'TX-2026-001',
      transactionCategory: 'physical_goods',
      customerName: 'John Doe',
      customerEmail: 'john@example.com',
      productOrService: 'Widget Pro',
      quantity: 2,
      unitPriceMinor: 5000,
      totalAmountMinor: 10000,
      currency: 'USD',
      orderDate: '2026-03-01',
      paymentStatus: 'paid',
      deliveryStatus: 'delivered',
      transactionStatus: 'completed',
      evidenceCount: 1,
      unresolvedComplaintCount: 0,
      isArchived: false,
      createdAt: '2026-03-01T10:00:00.000Z',
      updatedAt: '2026-03-01T10:00:00.000Z',
      createdBy: 'user_1',
      updatedBy: 'user_1',
      archivedAt: null,
      archivedBy: null,
    },
  ];

  const csv = exportTransactionsToCsv(mockTx);
  assert.ok(csv.includes('Transaction Reference,Category,Customer Name'));
  assert.ok(csv.includes('TX-2026-001'));
  assert.ok(csv.includes('100.00')); // 10000 minor units formatted to 100.00
  assert.ok(csv.includes('USD'));
  assert.ok(csv.includes('John Doe'));
});

test('exportIntegrityLedgerToCsv contains recorded hash and verification state', () => {
  const mockLedger: IntegrityLedgerItem[] = [
    {
      evidenceId: 'ev_001',
      fileName: 'invoice_march.pdf',
      category: 'invoice',
      storagePath: 'workspaces/ws_abc/evidence/ev_001.pdf',
      fileSizeBytes: 2048,
      uploadedAt: '2026-03-01T10:00:00Z',
      uploadedByName: 'Alice Smith',
      recordedSha256: 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-03-01T10:00:00Z',
      lastIntegrityCheckAt: '2026-03-02T10:00:00Z',
      currentStatus: 'MATCH',
      linkedTransactionIds: ['tx_123'],
      primaryTransactionId: 'tx_123',
      recheckHistory: [],
    },
  ];

  const csv = exportIntegrityLedgerToCsv(mockLedger);
  assert.ok(csv.includes('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'));
  assert.ok(csv.includes('MATCH'));
  assert.ok(csv.includes('invoice_march.pdf'));
});
