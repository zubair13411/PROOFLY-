import test from 'node:test';
import assert from 'node:assert';
import { computeTransactionAging, WARNING_THRESHOLD_DAYS, OVERDUE_THRESHOLD_DAYS } from './transactionLifecycle';
import type { TransactionRecord } from '../types/transaction';

const baseTx: TransactionRecord = {
  id: 'tx_1',
  workspaceId: 'ws_1',
  transactionReference: 'TX-2026-001',
  transactionCategory: 'physical_goods',
  customerName: 'Acme Corp',
  productOrService: 'Widgets',
  quantity: 1,
  unitPriceMinor: 1000,
  totalAmountMinor: 1000,
  currency: 'USD',
  orderDate: '2026-01-01',
  paymentStatus: 'unpaid',
  deliveryStatus: 'pending',
  transactionStatus: 'open',
  isArchived: false,
  evidenceCount: 0,
  unresolvedComplaintCount: 0,
  createdBy: 'user_1',
  updatedBy: 'user_1',
  createdAt: '2026-01-01T00:00:00.000Z',
  updatedAt: '2026-01-01T00:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
};

test('Transaction Lifecycle Aging: flags normal aging for 0-6 days', () => {
  const nowMs = new Date('2026-01-05T00:00:00.000Z').getTime(); // 4 days later
  const aging = computeTransactionAging(baseTx, nowMs);
  assert.strictEqual(aging.status, 'normal');
  assert.strictEqual(aging.ageDays, 4);
  assert.strictEqual(aging.badgeVariant, 'success');
});

test('Transaction Lifecycle Aging: flags warning for 7-13 days', () => {
  const nowMs = new Date('2026-01-10T00:00:00.000Z').getTime(); // 9 days later
  const aging = computeTransactionAging(baseTx, nowMs);
  assert.strictEqual(aging.status, 'warning');
  assert.strictEqual(aging.ageDays, 9);
  assert.strictEqual(aging.badgeVariant, 'warning');
});

test('Transaction Lifecycle Aging: flags overdue for 14+ days', () => {
  const nowMs = new Date('2026-01-20T00:00:00.000Z').getTime(); // 19 days later
  const aging = computeTransactionAging(baseTx, nowMs);
  assert.strictEqual(aging.status, 'overdue');
  assert.strictEqual(aging.ageDays, 19);
  assert.strictEqual(aging.badgeVariant, 'danger');
});

test('Transaction Lifecycle Aging: returns resolved for completed, cancelled, or archived', () => {
  const completedTx = { ...baseTx, transactionStatus: 'completed' as const };
  const aging = computeTransactionAging(completedTx, Date.now());
  assert.strictEqual(aging.status, 'resolved');
  assert.strictEqual(aging.badgeVariant, 'neutral');
});
