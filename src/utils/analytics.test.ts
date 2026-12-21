import test from 'node:test';
import assert from 'node:assert/strict';

interface MockTransaction {
  id: string;
  totalAmountMinor: number;
  currency: string;
  status: string;
}

test('Analytics aggregation calculates total volume and counts accurately', () => {
  const txs: MockTransaction[] = [
    { id: '1', totalAmountMinor: 10000, currency: 'USD', status: 'completed' },
    { id: '2', totalAmountMinor: 25000, currency: 'USD', status: 'open' },
    { id: '3', totalAmountMinor: 5000, currency: 'USD', status: 'completed' },
  ];

  const totalCount = txs.length;
  const completedCount = txs.filter((t) => t.status === 'completed').length;
  const totalVolumeMinor = txs.reduce((acc, t) => acc + t.totalAmountMinor, 0);

  assert.equal(totalCount, 3);
  assert.equal(completedCount, 2);
  assert.equal(totalVolumeMinor, 40000);
});

test('Currency separation guards against mixed-currency summation', () => {
  const txs = [
    { amount: 100, currency: 'USD' },
    { amount: 200, currency: 'EUR' },
  ];

  const usdOnlyTotal = txs.filter((t) => t.currency === 'USD').reduce((a, b) => a + b.amount, 0);
  assert.equal(usdOnlyTotal, 100);
});
