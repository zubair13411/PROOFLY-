import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  detectLikelyDuplicateTransactions,
  sanitizeRedirectPath,
  validateTransactionInput,
} from './transactionValidation.ts';
import type { TransactionFormInput, TransactionRecord } from '../types/transaction.ts';

const baseValidInput: TransactionFormInput = {
  transactionReference: 'TX-2026-0418',
  transactionCategory: 'physical_goods',
  customerName: 'Maya Chen',
  customerEmail: 'maya@example.com',
  customerPhone: '+1 555 019 4410',
  productOrService: 'Indigo Linen Coat',
  description: 'Size M',
  quantity: '2',
  unitPriceMajor: '124.00',
  currency: 'USD',
  orderDate: '2026-10-14',
  paymentMethod: 'Card',
  paymentStatus: 'paid',
  deliveryStatus: 'delivered',
  transactionStatus: 'open',
  notes: 'Confirmed dispatch',
};

describe('Transaction Validation, Duplicate Detection & Redirect Sanitization', () => {
  it('accepts valid transaction input and computes exact minor total', () => {
    const result = validateTransactionInput(baseValidInput);
    assert.equal(result.valid, true);
    assert.equal(result.computed?.unitPriceMinor, 12400);
    assert.equal(result.computed?.totalAmountMinor, 24800);
  });

  it('rejects missing/invalid required fields, bad email, invalid date, and non-positive quantity', () => {
    const result = validateTransactionInput({
      ...baseValidInput,
      transactionReference: '!!',
      customerName: 'A',
      customerEmail: 'not-an-email',
      quantity: '0',
      orderDate: '2026-02-31',
      currency: 'ZZZ',
    });
    assert.equal(result.valid, false);
    assert.ok(result.errors.transactionReference);
    assert.ok(result.errors.customerName);
    assert.ok(result.errors.customerEmail);
    assert.ok(result.errors.quantity);
    assert.ok(result.errors.orderDate);
    assert.ok(result.errors.currency);
  });

  it('detects likely duplicate active transactions without blocking archived matches', () => {
    const existing: TransactionRecord[] = [
      {
        id: 'tx_1',
        workspaceId: 'ws_1',
        transactionReference: 'TX-2026-0418',
        transactionCategory: 'physical_goods',
        customerName: 'Maya Chen',
        productOrService: 'Indigo Linen Coat',
        quantity: 2,
        unitPriceMinor: 12400,
        totalAmountMinor: 24800,
        currency: 'USD',
        orderDate: '2026-10-14',
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        transactionStatus: 'open',
        isArchived: false,
        evidenceCount: 0,
        unresolvedComplaintCount: 0,
        createdBy: 'user_1',
        updatedBy: 'user_1',
        createdAt: '2026-10-14T00:00:00.000Z',
        updatedAt: '2026-10-14T00:00:00.000Z',
        archivedAt: null,
        archivedBy: null,
      },
      {
        id: 'tx_2',
        workspaceId: 'ws_1',
        transactionReference: 'TX-2026-0419',
        transactionCategory: 'physical_goods',
        customerName: 'Maya Chen',
        productOrService: 'Indigo Linen Coat',
        quantity: 2,
        unitPriceMinor: 12400,
        totalAmountMinor: 24800,
        currency: 'USD',
        orderDate: '2026-10-14',
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        transactionStatus: 'open',
        isArchived: true,
        evidenceCount: 0,
        unresolvedComplaintCount: 0,
        createdBy: 'user_1',
        updatedBy: 'user_1',
        createdAt: '2026-10-14T00:00:00.000Z',
        updatedAt: '2026-10-14T00:00:00.000Z',
        archivedAt: '2026-10-15T00:00:00.000Z',
        archivedBy: 'user_1',
      },
    ];

    const warnings = detectLikelyDuplicateTransactions(
      {
        transactionReference: 'TX-2026-0418',
        customerName: 'Maya Chen',
        orderDate: '2026-10-14',
        totalAmountMinor: 24800,
        currency: 'USD',
      },
      existing
    );
    assert.equal(warnings.length, 1);
    assert.equal(warnings[0].transactionId, 'tx_1');
  });

  it('prevents open redirects on authentication redirect parameter', () => {
    assert.equal(sanitizeRedirectPath('/app/transactions'), '/app/transactions');
    assert.equal(sanitizeRedirectPath('https://evil.example/steal'), '/app');
    assert.equal(sanitizeRedirectPath('//evil.example/steal'), '/app');
    assert.equal(sanitizeRedirectPath('/login'), '/app');
  });

  it('computes rounded integer minor total for fractional quantities', () => {
    const result = validateTransactionInput({
      ...baseValidInput,
      quantity: '1.5',
      unitPriceMajor: '3.33',
    });
    assert.equal(result.valid, true);
    assert.equal(result.computed?.quantityNumber, 1.5);
    assert.equal(result.computed?.unitPriceMinor, 333);
    assert.equal(result.computed?.totalAmountMinor, 500);
  });

  it('rejects unit prices and computed totals exceeding Firestore blueprint bounds', () => {
    const overUnit = validateTransactionInput({
      ...baseValidInput,
      quantity: '1',
      unitPriceMajor: '1000000000.01',
    });
    assert.equal(overUnit.valid, false);
    assert.ok(overUnit.errors.unitPriceMajor);

    const overTotal = validateTransactionInput({
      ...baseValidInput,
      quantity: '101',
      unitPriceMajor: '100000000.00',
    });
    assert.equal(overTotal.valid, false);
    assert.ok(overTotal.errors.unitPriceMajor);
  });
});
