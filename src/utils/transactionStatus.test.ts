import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateStatusConsistency,
  isValidDeliveryTransition,
  isValidPaymentTransition,
  isValidTransactionTransition,
} from './transactionStatus.ts';

describe('Payment, Delivery, and Transaction Status Lifecycles', () => {
  it('enforces valid payment status transitions and locks refunded terminal state', () => {
    assert.equal(isValidPaymentTransition('unpaid', 'paid'), true);
    assert.equal(isValidPaymentTransition('paid', 'partially_refunded'), true);
    assert.equal(isValidPaymentTransition('refunded', 'paid'), false);
  });

  it('enforces valid delivery status transitions independently', () => {
    assert.equal(isValidDeliveryTransition('pending', 'shipped'), true);
    assert.equal(isValidDeliveryTransition('shipped', 'delivered'), true);
    assert.equal(isValidDeliveryTransition('delivered', 'processing'), false);
  });

  it('allows completed -> disputed but locks cancelled as terminal', () => {
    assert.equal(isValidTransactionTransition('open', 'completed'), true);
    assert.equal(isValidTransactionTransition('completed', 'disputed'), true);
    assert.equal(isValidTransactionTransition('cancelled', 'open'), false);
    assert.equal(isValidTransactionTransition('cancelled', 'completed'), false);
  });

  it('blocks completing transactions with failed payment or failed delivery without auto-completing', () => {
    const failedPay = evaluateStatusConsistency('failed', 'delivered', 'completed', 'physical_goods');
    assert.equal(failedPay.valid, false);

    const failedDel = evaluateStatusConsistency('paid', 'failed', 'completed', 'physical_goods');
    assert.equal(failedDel.valid, false);

    // Paid + Delivered can remain 'open' (never auto-completed)
    const openWhilePaidDelivered = evaluateStatusConsistency('paid', 'delivered', 'open', 'physical_goods');
    assert.equal(openWhilePaidDelivered.valid, true);
    assert.equal(openWhilePaidDelivered.warnings.length, 0);
  });
});
