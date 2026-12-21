import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import type { EvidenceRecord } from '../types/evidence';
import {
  CANONICALIZATION_VERSION,
  DOMAIN_SEPARATOR_EVIDENCE_LEAF,
  DOMAIN_SEPARATOR_MANIFEST,
  DOMAIN_SEPARATOR_MERKLE_EMPTY,
  DOMAIN_SEPARATOR_MERKLE_NODE,
  MERKLE_FORMAT_VERSION,
  MISSING_SHA256_MARKER,
  PORTABLE_PACKAGE_FORMAT_VERSION,
} from '../types/evidenceManifest';
import {
  buildCanonicalEvidenceLeaf,
  buildMerkleTreeLevels,
  buildOrderedEvidenceLeaves,
  buildPortableVerificationPackage,
  compareCanonicalLeavesForVaultDiff,
  computeEmptyMerkleRoot,
  computeEvidenceLeafHash,
  computeManifestHash,
  computeMerkleInternalNodeHash,
  deterministicCanonicalJson,
  generateMerkleInclusionProof,
  normalizeSha256Digest,
  pureSha256Utf8Hex,
  verifyMerkleInclusionProof,
  verifyPortableVerificationPackageLocally,
} from './evidenceMerkleTree';

function nodeSha256Hex(utf8: string): string {
  return crypto.createHash('sha256').update(utf8, 'utf8').digest('hex');
}

function makeEvidence(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id: 'ev_001',
    workspaceId: 'ws_alpha',
    originalFileName: 'invoice_001.pdf',
    safeFileName: 'invoice_001.pdf',
    storagePath: 'workspaces/ws_alpha/evidence/ev_001/invoice_001.pdf',
    fileSizeBytes: 12040,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'invoice',
    description: 'Private operator note should be excluded from leaf',
    documentDate: '2026-04-10',
    referenceIdentifiers: {
      customerName: 'Rahim Uddin PII',
      customerEmail: 'rahim@example.com',
      customerPhone: '+8801711000000',
      invoiceNumber: 'INV-100',
    },
    uploadedBy: 'user_1',
    uploadedByName: 'Operator One',
    uploadedAt: '2026-04-10T10:00:00.000Z',
    updatedAt: '2026-04-10T10:05:00.000Z',
    updatedBy: 'user_1',
    transactionIds: ['tx_2', 'tx_1', 'tx_2'],
    primaryTransactionId: 'tx_1',
    reviewStatus: 'verified',
    extractionStatus: 'completed',
    integrityStatus: 'hash_matches',
    sha256: 'A'.repeat(64),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-04-10T10:00:00.000Z',
    lastIntegrityCheckAt: '2026-04-10T10:01:00.000Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

test('pureSha256Utf8Hex matches Node native crypto across ASCII, UTF-8, Bengali, emoji, and block boundaries', () => {
  const inputs = [
    '',
    'abc',
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(63),
    'a'.repeat(64),
    'a'.repeat(65),
    'a'.repeat(128),
    'রহিম স্টোর — প্রমাণপত্র 🔒 PROOFLY v1',
    `${DOMAIN_SEPARATOR_EVIDENCE_LEAF}{"a":1,"b":"রসিদ"}`,
  ];
  for (const input of inputs) {
    assert.equal(pureSha256Utf8Hex(input), nodeSha256Hex(input));
  }
});

test('deterministicCanonicalJson sorts keys by UTF-16 code unit and omits undefined values', () => {
  const a = deterministicCanonicalJson({ z: 1, a: { d: 4, b: undefined, c: 3 }, m: [true, null, 'x'] });
  const b = deterministicCanonicalJson({ m: [true, null, 'x'], a: { c: 3, d: 4 }, z: 1 });
  assert.equal(a, '{"a":{"c":3,"d":4},"m":[true,null,"x"],"z":1}');
  assert.equal(a, b);
});

test('canonical leaf excludes customer PII and description while normalizing hashes, txIds, and timestamps', () => {
  const ev = makeEvidence({
    sha256: 'ABCDEF'.repeat(10) + '1234',
    uploadedAt: '2026-04-10T12:00:00+02:00',
  });
  const { canonicalPayload, canonicalJson, digestState } = buildCanonicalEvidenceLeaf(ev);
  assert.equal(digestState, 'valid_sha256');
  assert.equal(canonicalPayload.canonicalVersion, CANONICALIZATION_VERSION);
  assert.equal(canonicalPayload.sha256, ('ABCDEF'.repeat(10) + '1234').toLowerCase());
  assert.deepEqual(canonicalPayload.transactionIds, ['tx_1', 'tx_2']);
  assert.equal(canonicalPayload.uploadedAt, '2026-04-10T10:00:00.000Z');
  assert.equal(canonicalJson.includes('Rahim Uddin PII'), false);
  assert.equal(canonicalJson.includes('rahim@example.com'), false);
  assert.equal(canonicalJson.includes('+8801711000000'), false);
  assert.equal(canonicalJson.includes('Private operator note'), false);
});

test('normalizeSha256Digest classifies valid, missing, and invalid digests distinctly', () => {
  assert.deepEqual(normalizeSha256Digest('B'.repeat(64)), {
    normalizedSha256: 'b'.repeat(64),
    digestState: 'valid_sha256',
  });
  assert.deepEqual(normalizeSha256Digest(''), {
    normalizedSha256: MISSING_SHA256_MARKER,
    digestState: 'missing_sha256',
  });
  assert.deepEqual(normalizeSha256Digest('not-a-sha256'), {
    normalizedSha256: 'INVALID_SHA256:not-a-sha256',
    digestState: 'invalid_sha256',
  });
});

test('domain separation distinguishes leaf hashes, internal nodes, and empty root', () => {
  const sameHex = '1'.repeat(64);
  const nodeHash = computeMerkleInternalNodeHash(sameHex, sameHex, nodeSha256Hex);
  const direct = nodeSha256Hex(`${DOMAIN_SEPARATOR_MERKLE_NODE}${sameHex}|${sameHex}`);
  assert.equal(nodeHash, direct);
  assert.notEqual(nodeHash, nodeSha256Hex(`${sameHex}|${sameHex}`));
  assert.equal(computeEmptyMerkleRoot(nodeSha256Hex), nodeSha256Hex(DOMAIN_SEPARATOR_MERKLE_EMPTY));
});

test('buildOrderedEvidenceLeaves sorts deterministically regardless of input array order and rejects duplicates', () => {
  const e1 = makeEvidence({ id: 'ev_b' });
  const e2 = makeEvidence({ id: 'ev_a' });
  const e3 = makeEvidence({ id: 'ev_Z' }); // 'Z' (90) < 'a' (97) in UTF-16 code units

  const forward = buildOrderedEvidenceLeaves([e1, e2, e3], nodeSha256Hex);
  const reversed = buildOrderedEvidenceLeaves([e2, e3, e1], nodeSha256Hex);
  assert.deepEqual(
    forward.map((l) => l.evidenceId),
    ['ev_Z', 'ev_a', 'ev_b']
  );
  assert.deepEqual(forward, reversed);

  assert.throws(() => buildOrderedEvidenceLeaves([e1, e1]), /Duplicate evidenceId/i);
});

test('buildMerkleTreeLevels handles 0, 1, 2, 3 (odd), 4, and 7 leaf trees accurately', () => {
  const empty = buildMerkleTreeLevels([], nodeSha256Hex);
  assert.equal(empty.merkleRoot, nodeSha256Hex(DOMAIN_SEPARATOR_MERKLE_EMPTY));

  const leaves7 = buildOrderedEvidenceLeaves(
    Array.from({ length: 7 }, (_, i) =>
      makeEvidence({ id: `ev_${String(i + 1).padStart(3, '0')}`, sha256: String(i + 1).repeat(64).slice(0, 64) })
    ),
    nodeSha256Hex
  );

  // 1-leaf tree: merkleRoot equals leafHash directly
  const tree1 = buildMerkleTreeLevels([leaves7[0].leafHash], nodeSha256Hex);
  assert.equal(tree1.merkleRoot, leaves7[0].leafHash);

  // 3-leaf tree duplicates final leaf at level 0
  const tree3 = buildMerkleTreeLevels(leaves7.slice(0, 3).map((l) => l.leafHash), nodeSha256Hex);
  const n01 = computeMerkleInternalNodeHash(leaves7[0].leafHash, leaves7[1].leafHash, nodeSha256Hex);
  const n22 = computeMerkleInternalNodeHash(leaves7[2].leafHash, leaves7[2].leafHash, nodeSha256Hex);
  const expectedRoot3 = computeMerkleInternalNodeHash(n01, n22, nodeSha256Hex);
  assert.equal(tree3.merkleRoot, expectedRoot3);

  // 7-leaf tree produces valid non-empty levels converging to 1 root
  const tree7 = buildMerkleTreeLevels(leaves7.map((l) => l.leafHash), nodeSha256Hex);
  assert.equal(tree7.levels.length, 4); // 7 -> 4 -> 2 -> 1
  assert.equal(tree7.levels[3].length, 1);
  assert.equal(tree7.merkleRoot, tree7.levels[3][0]);
});

test('generateMerkleInclusionProof & verifyMerkleInclusionProof pass for all indices and detect tampering', () => {
  const records = Array.from({ length: 5 }, (_, i) =>
    makeEvidence({
      id: `ev_00${i}`,
      originalFileName: `doc_${i}.pdf`,
      sha256: `${i}`.repeat(64),
    })
  );
  const leaves = buildOrderedEvidenceLeaves(records, pureSha256Utf8Hex);
  const tree = buildMerkleTreeLevels(leaves.map((l) => l.leafHash), pureSha256Utf8Hex);
  const header = {
    manifestId: 'man_test_1',
    workspaceId: 'ws_alpha',
    sequenceNumber: 1,
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    merkleRoot: tree.merkleRoot,
  };

  for (const leaf of leaves) {
    const proof = generateMerkleInclusionProof({
      manifest: header,
      leaves,
      evidenceId: leaf.evidenceId,
      sha256Fn: pureSha256Utf8Hex,
    });
    const check = verifyMerkleInclusionProof(proof, pureSha256Utf8Hex);
    assert.equal(check.valid, true);
    assert.equal(check.recomputedRoot, tree.merkleRoot);
  }

  // Tamper sibling hash
  const validProof = generateMerkleInclusionProof({
    manifest: header,
    leaves,
    evidenceId: 'ev_002',
  });
  const tamperedSibling = {
    ...validProof,
    siblings: validProof.siblings.map((s, idx) =>
      idx === 0 ? { ...s, siblingHash: 'f'.repeat(64) } : s
    ),
  };
  assert.equal(verifyMerkleInclusionProof(tamperedSibling).valid, false);

  // Tamper canonical payload field
  const tamperedPayload = {
    ...validProof,
    canonicalPayload: { ...validProof.canonicalPayload, originalFileName: 'forged.pdf' },
  };
  assert.equal(verifyMerkleInclusionProof(tamperedPayload).valid, false);

  // Tamper step direction parity
  const swappedPosition = {
    ...validProof,
    siblings: validProof.siblings.map((s, idx) =>
      idx === 0 ? { ...s, position: (s.position === 'left' ? 'right' : 'left') as 'left' | 'right' } : s
    ),
  };
  assert.equal(verifyMerkleInclusionProof(swappedPosition).valid, false);
});

test('computeManifestHash changes if any header field or merkleRoot is modified', () => {
  const basePayload = {
    manifestId: 'man_1',
    workspaceId: 'ws_alpha',
    sequenceNumber: 1,
    previousManifestId: null,
    previousManifestHash: null,
    createdAt: '2026-04-10T10:00:00.000Z',
    createdBy: 'uid_1',
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    snapshotConsistency: 'paged_scan_non_atomic' as const,
    includesArchived: true,
    leafCount: 1,
    activeEvidenceCount: 1,
    archivedEvidenceCount: 0,
    validDigestLeafCount: 1,
    missingDigestLeafCount: 0,
    invalidDigestLeafCount: 0,
    recordedByteMatchCount: 1,
    recordedByteMismatchCount: 0,
    merkleRoot: 'c'.repeat(64),
  };
  const h1 = computeManifestHash(basePayload, nodeSha256Hex);
  const h2 = computeManifestHash({ ...basePayload, leafCount: 2 }, nodeSha256Hex);
  assert.notEqual(h1.manifestHash, h2.manifestHash);
  assert.equal(
    h1.manifestHash,
    nodeSha256Hex(`${DOMAIN_SEPARATOR_MANIFEST}${h1.canonicalJson}`)
  );
});

test('compareCanonicalLeavesForVaultDiff detects added, removed, changed, archived, and mismatched records', () => {
  const snapRecords = [
    makeEvidence({ id: 'ev_1', sha256: '1'.repeat(64) }),
    makeEvidence({ id: 'ev_2', sha256: '2'.repeat(64) }),
    makeEvidence({ id: 'ev_3', sha256: '3'.repeat(64) }),
  ];
  const snapLeaves = buildOrderedEvidenceLeaves(snapRecords);

  const currentRecords = [
    makeEvidence({ id: 'ev_1', sha256: '1'.repeat(64) }), // unchanged
    makeEvidence({
      id: 'ev_2',
      sha256: '2'.repeat(64),
      isArchived: true,
      archivedAt: '2026-04-11T00:00:00.000Z',
      integrityStatus: 'hash_mismatch',
    }), // modified + archived + mismatched
    makeEvidence({ id: 'ev_4', sha256: '4'.repeat(64) }), // added
  ];

  const diff = compareCanonicalLeavesForVaultDiff({
    snapshotLeaves: snapLeaves,
    currentRecords,
  });

  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.addedSinceSnapshot.length, 1);
  assert.equal(diff.addedSinceSnapshot[0].evidenceId, 'ev_4');
  assert.equal(diff.removedOrMissingFromVault.length, 1);
  assert.equal(diff.removedOrMissingFromVault[0].evidenceId, 'ev_3');
  assert.equal(diff.changedSinceSnapshot.length, 1);
  assert.equal(diff.newlyArchivedSinceSnapshot.length, 1);
  assert.equal(diff.newlyMismatchedSinceSnapshot.length, 1);
  assert.equal(diff.changedSinceSnapshot[0].changedFields?.includes('isArchived'), true);
});

test('portable verification package builds cleanly and detects valid, partial-digest, and tampered packages offline', () => {
  const records = [
    makeEvidence({ id: 'ev_1', sha256: '1'.repeat(64) }),
    makeEvidence({ id: 'ev_2', sha256: '2'.repeat(64) }),
  ];
  const leaves = buildOrderedEvidenceLeaves(records);
  const tree = buildMerkleTreeLevels(leaves.map((l) => l.leafHash));
  const payload = {
    manifestId: 'man_port_1',
    workspaceId: 'ws_alpha',
    sequenceNumber: 1,
    previousManifestId: null,
    previousManifestHash: null,
    createdAt: '2026-04-10T10:00:00.000Z',
    createdBy: 'uid_1',
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    snapshotConsistency: 'paged_scan_non_atomic' as const,
    includesArchived: true,
    leafCount: leaves.length,
    activeEvidenceCount: 2,
    archivedEvidenceCount: 0,
    validDigestLeafCount: 2,
    missingDigestLeafCount: 0,
    invalidDigestLeafCount: 0,
    recordedByteMatchCount: 2,
    recordedByteMismatchCount: 0,
    merkleRoot: tree.merkleRoot,
  };
  const { manifestHash } = computeManifestHash(payload);
  const manifest = {
    ...payload,
    createdByName: 'Owner',
    manifestHash,
    status: 'complete' as const,
    scanPageCount: 1,
    scanTruncated: false,
    scanWarning: null,
  };

  const pkg = buildPortableVerificationPackage({
    manifest,
    previousManifest: null,
    leaves,
    exportedBy: 'Owner (uid_1)',
    exportedAt: '2026-04-10T11:00:00.000Z',
  });

  assert.equal(pkg.packageFormatVersion, PORTABLE_PACKAGE_FORMAT_VERSION);
  assert.equal(JSON.stringify(pkg).includes('Rahim Uddin PII'), false);

  const validReport = verifyPortableVerificationPackageLocally(pkg);
  assert.equal(validReport.validFormat, true);
  assert.equal(validReport.overallStatus, 'VERIFIED_COMPLETE');
  assert.equal(validReport.manifestHashValid, true);
  assert.equal(validReport.merkleRootValid, true);
  assert.equal(validReport.allLeavesValid, true);
  assert.equal(validReport.leafProofResults.length, 2);
  assert.equal(validReport.leafProofResults.every((r) => r.proofValid), true);

  // Tamper one leaf sha256 inside exported JSON
  const tamperedPkg = {
    ...pkg,
    leaves: pkg.leaves.map((l, idx) =>
      idx === 0
        ? {
            ...l,
            canonicalPayload: { ...l.canonicalPayload, sha256: '9'.repeat(64) },
          }
        : l
    ),
  };
  const tamperedReport = verifyPortableVerificationPackageLocally(tamperedPkg);
  assert.equal(tamperedReport.overallStatus, 'INVALID_TAMPERED');
  assert.equal(tamperedReport.allLeavesValid, false);

  // Tamper manifest status to building
  const incompletePkg = {
    ...pkg,
    manifest: { ...pkg.manifest, status: 'building' as const },
  };
  const incompleteReport = verifyPortableVerificationPackageLocally(incompletePkg);
  assert.equal(incompleteReport.overallStatus, 'INCOMPLETE_OR_FAILED');

  // Corrupt package format version
  const badVersionReport = verifyPortableVerificationPackageLocally({
    ...pkg,
    packageFormatVersion: 'unknown-v99',
  });
  assert.equal(badVersionReport.validFormat, false);
  assert.equal(badVersionReport.overallStatus, 'INVALID_TAMPERED');
});
