import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { compareSha256Digests, computeSha256Hex, describeIntegrityStatus } from './evidenceHash.ts';

describe('SHA-256 Byte Digest Computation & Honest Integrity Semantics', () => {
  it('computes exact NIST SHA-256 digest for known test vectors', async () => {
    const abcBytes = new TextEncoder().encode('abc');
    const result = await computeSha256Hex(abcBytes);
    assert.equal(result.integrityStatus, 'hash_recorded');
    assert.equal(result.hashAlgorithm, 'SHA-256');
    assert.equal(
      result.sha256,
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    assert.ok(result.hashCalculatedAt);
  });

  it('detects matching and mismatched digests accurately', () => {
    const baseline = 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad';
    assert.equal(compareSha256Digests(baseline, baseline.toUpperCase()), 'hash_matches');
    assert.equal(
      compareSha256Digests(
        baseline,
        '0000000000000000000000000000000000000000000000000000000000000000'
      ),
      'hash_mismatch'
    );
    assert.equal(compareSha256Digests('', baseline), 'unavailable');
  });

  it('uses honest non-legalistic terminology in integrity explanations', () => {
    const recorded = describeIntegrityStatus('hash_recorded');
    assert.equal(recorded.label, 'Hash Recorded');
    assert.match(recorded.explanation, /not whether a document is truthful or authentic/i);

    const matches = describeIntegrityStatus('hash_matches');
    assert.equal(matches.label, 'Hash Matches');
    assert.match(matches.explanation, /not document origin or legal authenticity/i);
  });
});
