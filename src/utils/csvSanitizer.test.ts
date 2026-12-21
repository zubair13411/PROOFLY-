import test from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeCsvField, sanitizeCsvRows } from './csvSanitizer';

test('CSV Sanitization neutralizes formula injection characters', () => {
  assert.equal(sanitizeCsvField('=SUM(1+1)'), "'=SUM(1+1)");
  assert.equal(sanitizeCsvField('+12345'), "'+12345");
  assert.equal(sanitizeCsvField('-100'), "'-100");
  assert.equal(sanitizeCsvField('@SUM'), "'@SUM");
  assert.equal(sanitizeCsvField('Normal Text'), 'Normal Text');
  assert.equal(sanitizeCsvField(123), '123');
});

test('sanitizeCsvRows processes objects correctly', () => {
  const rows = [{ name: '=CMD', val: 10 }];
  const sanitized = sanitizeCsvRows(rows);
  assert.equal(sanitized[0].name, "'=CMD");
  assert.equal(sanitized[0].val, 10);
});
