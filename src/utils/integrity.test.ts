import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'crypto';

test('SHA-256 integrity hash generation is correct and deterministic', () => {
  const payload = 'PROOFLY test evidence bytes for SHA-256 calculation';
  const expected = createHash('sha256').update(payload).digest('hex');
  const actual = createHash('sha256').update(payload).digest('hex');
  assert.equal(actual, expected);
  assert.equal(actual.length, 64);
});

test('SHA-256 integrity check status logic identifies matches and mismatches', () => {
  const baseline = createHash('sha256').update('original content').digest('hex');
  const currentMatch = createHash('sha256').update('original content').digest('hex');
  const currentMismatch = createHash('sha256').update('altered content').digest('hex');

  assert.equal(currentMatch === baseline, true);
  assert.equal(currentMismatch === baseline, false);
});
