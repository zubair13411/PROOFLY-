import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateLineTotalMinor,
  formatMinorCurrency,
  isValidCurrencyCode,
  majorToMinor,
  minorToMajorString,
} from './money.ts';

describe('Money & Minor-Unit Calculations', () => {
  it('avoids floating-point drift when converting major decimals to minor integers', () => {
    assert.equal(majorToMinor('19.99', 'USD'), 1999);
    assert.equal(majorToMinor('0.1', 'USD'), 10);
    assert.equal(majorToMinor('0.20', 'USD'), 20);
    assert.equal(majorToMinor('248', 'USD'), 24800);
    assert.equal(majorToMinor('1500', 'JPY'), 1500);
  });

  it('rejects invalid decimals and negative inputs', () => {
    assert.equal(majorToMinor('19.999', 'USD'), null);
    assert.equal(majorToMinor('12.5', 'JPY'), null);
    assert.equal(majorToMinor('-10.00', 'USD'), null);
    assert.equal(majorToMinor('abc', 'USD'), null);
  });

  it('calculates exact line totals without float rounding bugs', () => {
    assert.equal(calculateLineTotalMinor(3, 1999), 5997);
    assert.equal(calculateLineTotalMinor(1.5, 10000), 15000);
    assert.throws(() => calculateLineTotalMinor(0, 1000));
    assert.throws(() => calculateLineTotalMinor(1, -10));
  });

  it('formats locale-aware currency values accurately', () => {
    assert.equal(minorToMajorString(24800, 'USD'), '248.00');
    assert.equal(minorToMajorString(1500, 'JPY'), '1500');
    assert.match(formatMinorCurrency(24800, 'USD', 'en-US'), /248\.00/);
    assert.equal(isValidCurrencyCode('usd'), true);
    assert.equal(isValidCurrencyCode('XYZ'), false);
  });
});
