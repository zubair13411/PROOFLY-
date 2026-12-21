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
  type CanonicalEvidenceLeafV1,
  type EvidenceManifestChainPayloadV1,
  type EvidenceManifestLeafRecord,
  type EvidenceManifestRecord,
  type EvidenceMerkleProof,
  type EvidenceMerkleProofStep,
  type LeafDigestState,
  type LocalPackageVerificationReport,
  type ManifestSnapshotComparisonResult,
  type ManifestVerificationFinding,
  type PortableVerificationPackageV1,
  type Sha256HexFn,
  type SnapshotDiffEvidenceSummary,
} from '../types/evidenceManifest';

const SHA256_REGEX = /^[a-f0-9]{64}$/;
export const MAX_PORTABLE_PACKAGE_BYTES = 10 * 1024 * 1024; // 10 MB safety ceiling for offline verification

/**
 * Pure TypeScript FIPS 180-4 SHA-256 implementation operating on UTF-8 bytes.
 * Verified bit-for-bit identical against Node's native `crypto.createHash('sha256')`
 * so both browser offline verification and server verification share deterministic output
 * without importing Node built-ins into client bundles.
 */
const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const utf8Encoder = new TextEncoder();

export function pureSha256Utf8Hex(input: string): string {
  const bytes = utf8Encoder.encode(input);
  const bitLen = bytes.length * 8;
  // Pad message: original + 0x80 + k zero bytes so total ≡ 56 (mod 64), plus 8-byte big-endian length
  const paddedLength = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLength);
  padded.set(bytes, 0);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLength - 8, highBits, false);
  view.setUint32(paddedLength - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLength; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 =
        ((w[i - 15] >>> 7) | (w[i - 15] << 25)) ^
        ((w[i - 15] >>> 18) | (w[i - 15] << 14)) ^
        (w[i - 15] >>> 3);
      const s1 =
        ((w[i - 2] >>> 17) | (w[i - 2] << 15)) ^
        ((w[i - 2] >>> 19) | (w[i - 2] << 13)) ^
        (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

export function isValidSha256Hex(value: unknown): value is string {
  return typeof value === 'string' && SHA256_REGEX.test(value.trim().toLowerCase());
}

export function normalizeSha256Digest(raw: unknown): {
  normalizedSha256: string;
  digestState: LeafDigestState;
} {
  if (typeof raw !== 'string') {
    return { normalizedSha256: MISSING_SHA256_MARKER, digestState: 'missing_sha256' };
  }
  const trimmed = raw.trim().toLowerCase();
  if (!trimmed || trimmed === MISSING_SHA256_MARKER.toLowerCase()) {
    return { normalizedSha256: MISSING_SHA256_MARKER, digestState: 'missing_sha256' };
  }
  if (SHA256_REGEX.test(trimmed)) {
    return { normalizedSha256: trimmed, digestState: 'valid_sha256' };
  }
  return {
    normalizedSha256: `INVALID_SHA256:${trimmed.slice(0, 128)}`,
    digestState: 'invalid_sha256',
  };
}

export function normalizeUtcTimestamp(raw: unknown, allowNull: false): string;
export function normalizeUtcTimestamp(raw: unknown, allowNull: true): string | null;
export function normalizeUtcTimestamp(raw: unknown, allowNull: boolean): string | null {
  if (raw === null || raw === undefined || raw === '') {
    return allowNull ? null : new Date(0).toISOString();
  }
  if (raw instanceof Date) {
    return Number.isNaN(raw.getTime())
      ? allowNull
        ? null
        : new Date(0).toISOString()
      : raw.toISOString();
  }
  if (typeof raw === 'string') {
    const parsed = new Date(raw.trim());
    if (!Number.isNaN(parsed.getTime())) {
      return parsed.toISOString();
    }
  }
  if (
    typeof raw === 'object' &&
    raw !== null &&
    'toDate' in raw &&
    typeof (raw as { toDate?: unknown }).toDate === 'function'
  ) {
    const d = (raw as { toDate: () => Date }).toDate();
    if (!Number.isNaN(d.getTime())) {
      return d.toISOString();
    }
  }
  return allowNull ? null : new Date(0).toISOString();
}

export function compareCodeUnitAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

/**
 * Deterministic recursive key-sorted JSON serializer.
 * Object keys are sorted strictly by UTF-16 code-unit order; arrays preserve order;
 * undefined object properties are omitted consistently.
 */
export function deterministicCanonicalJson(value: unknown): string {
  if (value === null) return 'null';
  const kind = typeof value;
  if (kind === 'boolean') return value ? 'true' : 'false';
  if (kind === 'number') {
    if (!Number.isFinite(value)) return 'null';
    return JSON.stringify(value);
  }
  if (kind === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    return `[${value.map((item) => deterministicCanonicalJson(item === undefined ? null : item)).join(',')}]`;
  }
  if (kind === 'object') {
    const obj = value as Record<string, unknown>;
    const keys = Object.keys(obj)
      .filter((k) => obj[k] !== undefined)
      .sort(compareCodeUnitAsc);
    const entries = keys.map(
      (key) => `${JSON.stringify(key)}:${deterministicCanonicalJson(obj[key])}`
    );
    return `{${entries.join(',')}}`;
  }
  return 'null';
}

export type CanonicalLeafInput = Pick<
  EvidenceRecord,
  | 'id'
  | 'workspaceId'
  | 'originalFileName'
  | 'safeFileName'
  | 'storagePath'
  | 'fileSizeBytes'
  | 'contentType'
  | 'fileExtension'
  | 'category'
  | 'documentDate'
  | 'sha256'
  | 'hashCalculatedAt'
  | 'uploadedBy'
  | 'uploadedAt'
  | 'updatedAt'
  | 'transactionIds'
  | 'primaryTransactionId'
  | 'reviewStatus'
  | 'integrityStatus'
  | 'lastIntegrityCheckAt'
  | 'isArchived'
  | 'archivedAt'
>;

export function buildCanonicalEvidenceLeaf(record: CanonicalLeafInput): {
  canonicalPayload: CanonicalEvidenceLeafV1;
  canonicalJson: string;
  digestState: LeafDigestState;
} {
  const { normalizedSha256, digestState } = normalizeSha256Digest(record.sha256);
  const uniqueTxIds = Array.from(
    new Set(
      (Array.isArray(record.transactionIds) ? record.transactionIds : [])
        .map((id) => String(id).trim())
        .filter(Boolean)
    )
  ).sort(compareCodeUnitAsc);

  const primaryTx =
    typeof record.primaryTransactionId === 'string' && record.primaryTransactionId.trim()
      ? record.primaryTransactionId.trim()
      : null;

  const isArchived = Boolean(record.isArchived);
  const archivedAt = isArchived ? normalizeUtcTimestamp(record.archivedAt, true) : null;

  const canonicalPayload: CanonicalEvidenceLeafV1 = {
    canonicalVersion: CANONICALIZATION_VERSION,
    workspaceId: String(record.workspaceId ?? '').trim(),
    evidenceId: String(record.id ?? '').trim(),
    originalFileName: String(record.originalFileName ?? ''),
    safeFileName: String(record.safeFileName ?? ''),
    storagePath: String(record.storagePath ?? ''),
    fileSizeBytes: Number.isFinite(Number(record.fileSizeBytes))
      ? Math.max(0, Math.trunc(Number(record.fileSizeBytes)))
      : 0,
    contentType: String(record.contentType ?? 'application/octet-stream').trim().toLowerCase(),
    fileExtension: String(record.fileExtension ?? '').trim().toLowerCase(),
    category: String(record.category ?? 'other').trim(),
    documentDate: typeof record.documentDate === 'string' ? record.documentDate.trim() : '',
    sha256: normalizedSha256,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: normalizeUtcTimestamp(record.hashCalculatedAt, true),
    uploadedBy: String(record.uploadedBy ?? '').trim(),
    uploadedAt: normalizeUtcTimestamp(record.uploadedAt, false),
    updatedAt: normalizeUtcTimestamp(record.updatedAt, false),
    transactionIds: uniqueTxIds,
    primaryTransactionId: primaryTx,
    reviewStatus: String(record.reviewStatus ?? 'pending_review').trim(),
    integrityStatus: String(record.integrityStatus ?? 'unavailable').trim(),
    lastIntegrityCheckAt: normalizeUtcTimestamp(record.lastIntegrityCheckAt, true),
    isArchived,
    archivedAt,
  };

  const canonicalJson = deterministicCanonicalJson(canonicalPayload);
  return { canonicalPayload, canonicalJson, digestState };
}

export function computeEvidenceLeafHash(
  canonicalPayload: CanonicalEvidenceLeafV1,
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): { leafHash: string; canonicalJson: string } {
  const canonicalJson = deterministicCanonicalJson(canonicalPayload);
  const leafHash = sha256Fn(`${DOMAIN_SEPARATOR_EVIDENCE_LEAF}${canonicalJson}`);
  return { leafHash, canonicalJson };
}

export function computeMerkleInternalNodeHash(
  leftHash: string,
  rightHash: string,
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): string {
  return sha256Fn(
    `${DOMAIN_SEPARATOR_MERKLE_NODE}${leftHash.trim().toLowerCase()}|${rightHash.trim().toLowerCase()}`
  );
}

export function computeEmptyMerkleRoot(sha256Fn: Sha256HexFn = pureSha256Utf8Hex): string {
  return sha256Fn(DOMAIN_SEPARATOR_MERKLE_EMPTY);
}

/**
 * Builds an ordered list of canonical leaf records sorted deterministically by evidenceId
 * (UTF-16 code unit order), rejecting any duplicate evidenceId.
 */
export function buildOrderedEvidenceLeaves(
  records: readonly CanonicalLeafInput[],
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): EvidenceManifestLeafRecord[] {
  const sorted = [...records].sort((a, b) =>
    compareCodeUnitAsc(String(a.id ?? '').trim(), String(b.id ?? '').trim())
  );

  const seenIds = new Set<string>();
  return sorted.map((record, index) => {
    const evidenceId = String(record.id ?? '').trim();
    if (!evidenceId) {
      throw new Error(`Evidence record at sorted index ${index} has an empty id.`);
    }
    if (seenIds.has(evidenceId)) {
      throw new Error(`Duplicate evidenceId detected while building Merkle leaves: ${evidenceId}`);
    }
    seenIds.add(evidenceId);

    const { canonicalPayload, canonicalJson, digestState } = buildCanonicalEvidenceLeaf(record);
    const leafHash = sha256Fn(`${DOMAIN_SEPARATOR_EVIDENCE_LEAF}${canonicalJson}`);

    return {
      leafIndex: index,
      evidenceId,
      leafHash,
      digestState,
      canonicalPayload,
      canonicalJson,
    };
  });
}

export interface MerkleTreeBuildOutput {
  merkleRoot: string;
  levels: string[][];
}

export function buildMerkleTreeLevels(
  leafHashes: readonly string[],
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): MerkleTreeBuildOutput {
  if (leafHashes.length === 0) {
    const emptyRoot = computeEmptyMerkleRoot(sha256Fn);
    return { merkleRoot: emptyRoot, levels: [] };
  }

  for (let i = 0; i < leafHashes.length; i += 1) {
    if (!isValidSha256Hex(leafHashes[i])) {
      throw new Error(`Invalid leaf hash at index ${i}: expected 64-character hex SHA-256.`);
    }
  }

  let currentLevel = leafHashes.map((h) => h.trim().toLowerCase());
  const levels: string[][] = [currentLevel];

  while (currentLevel.length > 1) {
    const nextLevel: string[] = [];
    for (let i = 0; i < currentLevel.length; i += 2) {
      const left = currentLevel[i];
      const right = i + 1 < currentLevel.length ? currentLevel[i + 1] : left;
      nextLevel.push(computeMerkleInternalNodeHash(left, right, sha256Fn));
    }
    levels.push(nextLevel);
    currentLevel = nextLevel;
  }

  return {
    merkleRoot: currentLevel[0],
    levels,
  };
}

export function generateMerkleInclusionProof(params: {
  manifest: Pick<
    EvidenceManifestRecord,
    'manifestId' | 'workspaceId' | 'sequenceNumber' | 'canonicalizationVersion' | 'merkleFormatVersion' | 'merkleRoot'
  >;
  leaves: readonly EvidenceManifestLeafRecord[];
  evidenceId: string;
  sha256Fn?: Sha256HexFn;
}): EvidenceMerkleProof {
  const sha256Fn = params.sha256Fn ?? pureSha256Utf8Hex;
  const { manifest, leaves, evidenceId } = params;

  const targetLeaf = leaves.find((l) => l.evidenceId === evidenceId);
  if (!targetLeaf) {
    throw new Error(`Evidence "${evidenceId}" is not included in manifest ${manifest.manifestId}.`);
  }

  const orderedLeaves = [...leaves].sort((a, b) => a.leafIndex - b.leafIndex);
  const targetPosition = orderedLeaves.findIndex((l) => l.evidenceId === evidenceId);
  if (targetPosition < 0 || orderedLeaves[targetPosition].leafIndex !== targetPosition) {
    throw new Error('Manifest leaf sequence is non-contiguous; cannot build inclusion proof.');
  }

  const tree = buildMerkleTreeLevels(
    orderedLeaves.map((l) => l.leafHash),
    sha256Fn
  );

  const siblings: EvidenceMerkleProofStep[] = [];
  let idx = targetPosition;

  for (let levelIndex = 0; levelIndex < tree.levels.length - 1; levelIndex += 1) {
    const level = tree.levels[levelIndex];
    const isRightChild = idx % 2 === 1;
    if (isRightChild) {
      siblings.push({
        position: 'left',
        siblingHash: level[idx - 1],
      });
    } else {
      const rightIndex = idx + 1 < level.length ? idx + 1 : idx;
      siblings.push({
        position: 'right',
        siblingHash: level[rightIndex],
      });
    }
    idx = Math.floor(idx / 2);
  }

  return {
    manifestId: manifest.manifestId,
    workspaceId: manifest.workspaceId,
    sequenceNumber: manifest.sequenceNumber,
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    evidenceId: targetLeaf.evidenceId,
    leafIndex: targetLeaf.leafIndex,
    leafCount: orderedLeaves.length,
    leafHash: targetLeaf.leafHash,
    merkleRoot: tree.merkleRoot,
    siblings,
    canonicalPayload: targetLeaf.canonicalPayload,
    canonicalJson: targetLeaf.canonicalJson,
  };
}

export function verifyMerkleInclusionProof(
  proof: Pick<
    EvidenceMerkleProof,
    'leafHash' | 'leafIndex' | 'leafCount' | 'merkleRoot' | 'siblings' | 'merkleFormatVersion'
  > & { canonicalPayload?: CanonicalEvidenceLeafV1 },
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): { valid: boolean; recomputedRoot: string; recomputedLeafHash?: string; reason?: string } {
  if (proof.merkleFormatVersion !== MERKLE_FORMAT_VERSION) {
    return {
      valid: false,
      recomputedRoot: '',
      reason: `Unsupported Merkle format version "${proof.merkleFormatVersion}".`,
    };
  }
  if (!isValidSha256Hex(proof.leafHash) || !isValidSha256Hex(proof.merkleRoot)) {
    return {
      valid: false,
      recomputedRoot: '',
      reason: 'Leaf hash or Merkle root is not a valid 64-character SHA-256 hex digest.',
    };
  }
  if (!Number.isInteger(proof.leafIndex) || proof.leafIndex < 0 || proof.leafIndex >= proof.leafCount) {
    return {
      valid: false,
      recomputedRoot: '',
      reason: 'Leaf index is out of bounds for leafCount.',
    };
  }

  let recomputedLeafHash: string | undefined;
  if (proof.canonicalPayload) {
    recomputedLeafHash = computeEvidenceLeafHash(proof.canonicalPayload, sha256Fn).leafHash;
    if (recomputedLeafHash !== proof.leafHash.trim().toLowerCase()) {
      return {
        valid: false,
        recomputedRoot: '',
        recomputedLeafHash,
        reason: 'Canonical evidence payload does not match proof leafHash.',
      };
    }
  }

  // Validate expected sibling path depth for binary tree
  let expectedSteps = 0;
  let n = proof.leafCount;
  while (n > 1) {
    expectedSteps += 1;
    n = Math.ceil(n / 2);
  }
  if (!Array.isArray(proof.siblings) || proof.siblings.length !== expectedSteps) {
    return {
      valid: false,
      recomputedRoot: '',
      recomputedLeafHash,
      reason: `Proof step count ${proof.siblings?.length ?? 0} does not match expected tree depth ${expectedSteps}.`,
    };
  }

  let runningHash = proof.leafHash.trim().toLowerCase();
  let runningIdx = proof.leafIndex;

  for (let i = 0; i < proof.siblings.length; i += 1) {
    const step = proof.siblings[i];
    if (!step || !isValidSha256Hex(step.siblingHash)) {
      return {
        valid: false,
        recomputedRoot: '',
        recomputedLeafHash,
        reason: `Proof step ${i} contains an invalid siblingHash.`,
      };
    }
    const expectedPosition: 'left' | 'right' = runningIdx % 2 === 1 ? 'left' : 'right';
    if (step.position !== expectedPosition) {
      return {
        valid: false,
        recomputedRoot: '',
        recomputedLeafHash,
        reason: `Proof step ${i} position "${step.position}" conflicts with leafIndex parity (expected "${expectedPosition}").`,
      };
    }
    runningHash =
      step.position === 'left'
        ? computeMerkleInternalNodeHash(step.siblingHash, runningHash, sha256Fn)
        : computeMerkleInternalNodeHash(runningHash, step.siblingHash, sha256Fn);
    runningIdx = Math.floor(runningIdx / 2);
  }

  const targetRoot = proof.merkleRoot.trim().toLowerCase();
  return {
    valid: runningHash === targetRoot,
    recomputedRoot: runningHash,
    recomputedLeafHash,
    ...(runningHash !== targetRoot
      ? { reason: 'Recomputed Merkle root from proof steps does not match manifest merkleRoot.' }
      : {}),
  };
}

export function extractManifestChainPayload(
  manifest: EvidenceManifestChainPayloadV1
): EvidenceManifestChainPayloadV1 {
  return {
    manifestId: manifest.manifestId,
    workspaceId: manifest.workspaceId,
    sequenceNumber: manifest.sequenceNumber,
    previousManifestId: manifest.previousManifestId ?? null,
    previousManifestHash: manifest.previousManifestHash ?? null,
    createdAt: manifest.createdAt,
    createdBy: manifest.createdBy,
    canonicalizationVersion: manifest.canonicalizationVersion,
    merkleFormatVersion: manifest.merkleFormatVersion,
    snapshotConsistency: manifest.snapshotConsistency,
    includesArchived: Boolean(manifest.includesArchived),
    leafCount: manifest.leafCount,
    activeEvidenceCount: manifest.activeEvidenceCount,
    archivedEvidenceCount: manifest.archivedEvidenceCount,
    validDigestLeafCount: manifest.validDigestLeafCount,
    missingDigestLeafCount: manifest.missingDigestLeafCount,
    invalidDigestLeafCount: manifest.invalidDigestLeafCount,
    recordedByteMatchCount: manifest.recordedByteMatchCount,
    recordedByteMismatchCount: manifest.recordedByteMismatchCount,
    merkleRoot: manifest.merkleRoot,
  };
}

export function computeManifestHash(
  manifestPayload: EvidenceManifestChainPayloadV1,
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): { manifestHash: string; canonicalJson: string } {
  const normalized = extractManifestChainPayload(manifestPayload);
  const canonicalJson = deterministicCanonicalJson(normalized);
  const manifestHash = sha256Fn(`${DOMAIN_SEPARATOR_MANIFEST}${canonicalJson}`);
  return { manifestHash, canonicalJson };
}

export function computeChangedCanonicalFields(
  snapshotLeaf: CanonicalEvidenceLeafV1,
  currentLeaf: CanonicalEvidenceLeafV1
): string[] {
  const keys = Object.keys(snapshotLeaf) as Array<keyof CanonicalEvidenceLeafV1>;
  const changed: string[] = [];
  for (const key of keys) {
    if (
      deterministicCanonicalJson(snapshotLeaf[key]) !==
      deterministicCanonicalJson(currentLeaf[key])
    ) {
      changed.push(key);
    }
  }
  return changed.sort(compareCodeUnitAsc);
}

export function compareCanonicalLeavesForVaultDiff(params: {
  snapshotLeaves: readonly EvidenceManifestLeafRecord[];
  currentRecords: readonly CanonicalLeafInput[];
  sha256Fn?: Sha256HexFn;
}): {
  unchangedCount: number;
  addedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  removedOrMissingFromVault: SnapshotDiffEvidenceSummary[];
  changedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  newlyArchivedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  newlyMismatchedSinceSnapshot: SnapshotDiffEvidenceSummary[];
} {
  const sha256Fn = params.sha256Fn ?? pureSha256Utf8Hex;
  const snapshotMap = new Map<string, EvidenceManifestLeafRecord>();
  for (const leaf of params.snapshotLeaves) {
    snapshotMap.set(leaf.evidenceId, leaf);
  }

  const currentLeaves = buildOrderedEvidenceLeaves(params.currentRecords, sha256Fn);
  const currentMap = new Map<string, EvidenceManifestLeafRecord>();
  for (const leaf of currentLeaves) {
    currentMap.set(leaf.evidenceId, leaf);
  }

  let unchangedCount = 0;
  const addedSinceSnapshot: SnapshotDiffEvidenceSummary[] = [];
  const removedOrMissingFromVault: SnapshotDiffEvidenceSummary[] = [];
  const changedSinceSnapshot: SnapshotDiffEvidenceSummary[] = [];
  const newlyArchivedSinceSnapshot: SnapshotDiffEvidenceSummary[] = [];
  const newlyMismatchedSinceSnapshot: SnapshotDiffEvidenceSummary[] = [];

  for (const curLeaf of currentLeaves) {
    const snapLeaf = snapshotMap.get(curLeaf.evidenceId);
    if (!snapLeaf) {
      addedSinceSnapshot.push({
        evidenceId: curLeaf.evidenceId,
        originalFileName: curLeaf.canonicalPayload.originalFileName,
        sha256: curLeaf.canonicalPayload.sha256,
        isArchived: curLeaf.canonicalPayload.isArchived,
        integrityStatus: curLeaf.canonicalPayload.integrityStatus,
        reviewStatus: curLeaf.canonicalPayload.reviewStatus,
        currentLeafHash: curLeaf.leafHash,
      });
      continue;
    }

    if (snapLeaf.leafHash === curLeaf.leafHash) {
      unchangedCount += 1;
      continue;
    }

    const changedFields = computeChangedCanonicalFields(
      snapLeaf.canonicalPayload,
      curLeaf.canonicalPayload
    );
    const diffEntry: SnapshotDiffEvidenceSummary = {
      evidenceId: curLeaf.evidenceId,
      originalFileName: curLeaf.canonicalPayload.originalFileName,
      sha256: curLeaf.canonicalPayload.sha256,
      isArchived: curLeaf.canonicalPayload.isArchived,
      integrityStatus: curLeaf.canonicalPayload.integrityStatus,
      reviewStatus: curLeaf.canonicalPayload.reviewStatus,
      snapshotLeafHash: snapLeaf.leafHash,
      currentLeafHash: curLeaf.leafHash,
      changedFields,
    };
    changedSinceSnapshot.push(diffEntry);

    if (!snapLeaf.canonicalPayload.isArchived && curLeaf.canonicalPayload.isArchived) {
      newlyArchivedSinceSnapshot.push(diffEntry);
    }
    if (
      snapLeaf.canonicalPayload.integrityStatus !== 'hash_mismatch' &&
      curLeaf.canonicalPayload.integrityStatus === 'hash_mismatch'
    ) {
      newlyMismatchedSinceSnapshot.push(diffEntry);
    }
  }

  for (const snapLeaf of params.snapshotLeaves) {
    if (!currentMap.has(snapLeaf.evidenceId)) {
      removedOrMissingFromVault.push({
        evidenceId: snapLeaf.evidenceId,
        originalFileName: snapLeaf.canonicalPayload.originalFileName,
        sha256: snapLeaf.canonicalPayload.sha256,
        isArchived: snapLeaf.canonicalPayload.isArchived,
        integrityStatus: snapLeaf.canonicalPayload.integrityStatus,
        reviewStatus: snapLeaf.canonicalPayload.reviewStatus,
        snapshotLeafHash: snapLeaf.leafHash,
      });
    }
  }

  return {
    unchangedCount,
    addedSinceSnapshot,
    removedOrMissingFromVault,
    changedSinceSnapshot,
    newlyArchivedSinceSnapshot,
    newlyMismatchedSinceSnapshot,
  };
}

export function compareManifestSnapshots(params: {
  baseManifest: Pick<EvidenceManifestRecord, 'manifestId' | 'sequenceNumber'>;
  baseLeaves: readonly EvidenceManifestLeafRecord[];
  targetManifest: Pick<EvidenceManifestRecord, 'manifestId' | 'sequenceNumber'>;
  targetLeaves: readonly EvidenceManifestLeafRecord[];
  comparedAt?: string;
}): ManifestSnapshotComparisonResult {
  const baseMap = new Map<string, EvidenceManifestLeafRecord>();
  for (const leaf of params.baseLeaves) {
    baseMap.set(leaf.evidenceId, leaf);
  }
  const targetMap = new Map<string, EvidenceManifestLeafRecord>();
  for (const leaf of params.targetLeaves) {
    targetMap.set(leaf.evidenceId, leaf);
  }

  let unchangedCount = 0;
  const addedInTarget: SnapshotDiffEvidenceSummary[] = [];
  const removedFromBase: SnapshotDiffEvidenceSummary[] = [];
  const changedBetweenSnapshots: SnapshotDiffEvidenceSummary[] = [];

  for (const targetLeaf of params.targetLeaves) {
    const baseLeaf = baseMap.get(targetLeaf.evidenceId);
    if (!baseLeaf) {
      addedInTarget.push({
        evidenceId: targetLeaf.evidenceId,
        originalFileName: targetLeaf.canonicalPayload.originalFileName,
        sha256: targetLeaf.canonicalPayload.sha256,
        isArchived: targetLeaf.canonicalPayload.isArchived,
        integrityStatus: targetLeaf.canonicalPayload.integrityStatus,
        reviewStatus: targetLeaf.canonicalPayload.reviewStatus,
        currentLeafHash: targetLeaf.leafHash,
      });
      continue;
    }

    if (baseLeaf.leafHash === targetLeaf.leafHash) {
      unchangedCount += 1;
      continue;
    }

    const changedFields = computeChangedCanonicalFields(
      baseLeaf.canonicalPayload,
      targetLeaf.canonicalPayload
    );
    changedBetweenSnapshots.push({
      evidenceId: targetLeaf.evidenceId,
      originalFileName: targetLeaf.canonicalPayload.originalFileName,
      sha256: targetLeaf.canonicalPayload.sha256,
      isArchived: targetLeaf.canonicalPayload.isArchived,
      integrityStatus: targetLeaf.canonicalPayload.integrityStatus,
      reviewStatus: targetLeaf.canonicalPayload.reviewStatus,
      snapshotLeafHash: baseLeaf.leafHash,
      currentLeafHash: targetLeaf.leafHash,
      changedFields,
    });
  }

  for (const baseLeaf of params.baseLeaves) {
    if (!targetMap.has(baseLeaf.evidenceId)) {
      removedFromBase.push({
        evidenceId: baseLeaf.evidenceId,
        originalFileName: baseLeaf.canonicalPayload.originalFileName,
        sha256: baseLeaf.canonicalPayload.sha256,
        isArchived: baseLeaf.canonicalPayload.isArchived,
        integrityStatus: baseLeaf.canonicalPayload.integrityStatus,
        reviewStatus: baseLeaf.canonicalPayload.reviewStatus,
        snapshotLeafHash: baseLeaf.leafHash,
      });
    }
  }

  return {
    baseManifestId: params.baseManifest.manifestId,
    baseSequenceNumber: params.baseManifest.sequenceNumber,
    targetManifestId: params.targetManifest.manifestId,
    targetSequenceNumber: params.targetManifest.sequenceNumber,
    comparedAt: params.comparedAt ?? new Date().toISOString(),
    unchangedCount,
    addedInTarget,
    removedFromBase,
    changedBetweenSnapshots,
  };
}

export const DEFAULT_TRUST_MODEL_NOTICE =
  'This portable package is tamper-evident against post-snapshot alterations to manifest metadata or canonical evidence records. ' +
  'It records SHA-256 digests and manifest linkage inside PROOFLY; it is not signed by a third-party certificate authority or blockchain, ' +
  'does not re-verify raw Firebase Storage object bytes offline, and does not constitute legal certification or proof of external document authenticity.';

export function buildPortableVerificationPackage(params: {
  manifest: EvidenceManifestRecord;
  previousManifest: EvidenceManifestRecord | null;
  leaves: readonly EvidenceManifestLeafRecord[];
  exportedBy: string;
  exportedAt?: string;
}): PortableVerificationPackageV1 {
  const orderedLeaves = [...params.leaves].sort((a, b) => a.leafIndex - b.leafIndex);
  return {
    packageFormatVersion: PORTABLE_PACKAGE_FORMAT_VERSION,
    exportedAt: params.exportedAt ?? new Date().toISOString(),
    exportedBy: params.exportedBy,
    trustModelNotice: DEFAULT_TRUST_MODEL_NOTICE,
    manifest: params.manifest,
    previousManifestSummary: params.previousManifest
      ? {
          manifestId: params.previousManifest.manifestId,
          sequenceNumber: params.previousManifest.sequenceNumber,
          manifestHash: params.previousManifest.manifestHash,
          merkleRoot: params.previousManifest.merkleRoot,
          createdAt: params.previousManifest.createdAt,
        }
      : null,
    leaves: orderedLeaves,
  };
}

/**
 * Pure client/local offline verifier for portable PROOFLY verification JSON packages.
 * Recomputes every leaf hash, verifies ordering & uniqueness, rebuilds the Merkle root,
 * recomputes the manifest hash, and verifies Merkle inclusion proofs locally with zero API calls.
 */
export function verifyPortableVerificationPackageLocally(
  rawInput: unknown,
  sha256Fn: Sha256HexFn = pureSha256Utf8Hex
): LocalPackageVerificationReport {
  const findings: ManifestVerificationFinding[] = [];
  const limitations: string[] = [
    'Offline package verification verifies canonical leaf hashes, Merkle tree structure, and manifest hash only.',
    'Live Firebase Storage object bytes and chain-head continuity across other snapshots cannot be checked offline.',
  ];

  const invalidReport = (reason: string): LocalPackageVerificationReport => {
    findings.push({
      code: 'unsupported_version',
      severity: 'error',
      title: 'Invalid portable verification package',
      detail: reason,
    });
    return {
      validFormat: false,
      overallStatus: 'INVALID_TAMPERED',
      manifestHashValid: false,
      merkleRootValid: false,
      allLeavesValid: false,
      recomputedMerkleRoot: '',
      recomputedManifestHash: '',
      leafCount: 0,
      findings,
      limitations,
      leafProofResults: [],
    };
  };

  if (!rawInput || typeof rawInput !== 'object') {
    return invalidReport('Package must be a JSON object.');
  }

  const pkg = rawInput as Partial<PortableVerificationPackageV1>;
  if (pkg.packageFormatVersion !== PORTABLE_PACKAGE_FORMAT_VERSION) {
    return invalidReport(
      `Unsupported packageFormatVersion "${String(pkg.packageFormatVersion ?? 'missing')}". Expected "${PORTABLE_PACKAGE_FORMAT_VERSION}".`
    );
  }
  if (!pkg.manifest || typeof pkg.manifest !== 'object' || !Array.isArray(pkg.leaves)) {
    return invalidReport('Package is missing required manifest or leaves array.');
  }

  const manifest = pkg.manifest;
  if (
    manifest.canonicalizationVersion !== CANONICALIZATION_VERSION ||
    manifest.merkleFormatVersion !== MERKLE_FORMAT_VERSION
  ) {
    return invalidReport(
      `Unsupported manifest formats (${String(manifest.canonicalizationVersion)}, ${String(manifest.merkleFormatVersion)}).`
    );
  }

  if (manifest.status !== 'complete') {
    findings.push({
      code: 'non_complete_status',
      severity: 'error',
      title: 'Manifest was never finalized as complete',
      detail: `Manifest status is "${String(manifest.status)}". Incomplete or failed manifests cannot certify snapshot integrity.`,
    });
  }

  if (manifest.scanTruncated) {
    findings.push({
      code: 'incomplete_snapshot',
      severity: 'error',
      title: 'Manifest scan was marked truncated',
      detail: manifest.scanWarning || 'Evidence scan reached page limit before capturing all vault files.',
    });
  }

  let allLeavesValid = true;
  const leaves = [...pkg.leaves].sort((a, b) => a.leafIndex - b.leafIndex);

  if (leaves.length !== manifest.leafCount) {
    allLeavesValid = false;
    findings.push({
      code: leaves.length < manifest.leafCount ? 'missing_leaf' : 'unexpected_leaf',
      severity: 'error',
      title: 'Leaf count mismatch',
      detail: `Manifest declares ${manifest.leafCount} leaves, but package contains ${leaves.length}.`,
    });
  }

  const seenIndices = new Set<number>();
  const seenIds = new Set<string>();
  const leafProofResults: LocalPackageVerificationReport['leafProofResults'] = [];

  for (let expectedIdx = 0; expectedIdx < leaves.length; expectedIdx += 1) {
    const leaf = leaves[expectedIdx];
    if (!leaf || !leaf.canonicalPayload) {
      allLeavesValid = false;
      findings.push({
        code: 'leaf_canonical_mismatch',
        severity: 'error',
        title: `Malformed leaf at position ${expectedIdx}`,
        detail: 'Leaf entry is missing canonicalPayload.',
        leafIndex: expectedIdx,
      });
      continue;
    }

    if (seenIndices.has(leaf.leafIndex)) {
      allLeavesValid = false;
      findings.push({
        code: 'duplicate_leaf_index',
        severity: 'error',
        title: `Duplicate leafIndex ${leaf.leafIndex}`,
        detail: `Leaf index ${leaf.leafIndex} appears more than once.`,
        leafIndex: leaf.leafIndex,
      });
    }
    seenIndices.add(leaf.leafIndex);

    if (leaf.leafIndex !== expectedIdx) {
      allLeavesValid = false;
      findings.push({
        code: 'missing_leaf',
        severity: 'error',
        title: `Non-contiguous leafIndex ${leaf.leafIndex}`,
        detail: `Expected leafIndex ${expectedIdx} but found ${leaf.leafIndex}.`,
        evidenceId: leaf.evidenceId,
        leafIndex: leaf.leafIndex,
      });
    }

    if (seenIds.has(leaf.evidenceId)) {
      allLeavesValid = false;
      findings.push({
        code: 'duplicate_evidence_id',
        severity: 'error',
        title: `Duplicate evidenceId "${leaf.evidenceId}"`,
        detail: 'Multiple leaves claim the same evidenceId.',
        evidenceId: leaf.evidenceId,
      });
    }
    seenIds.add(leaf.evidenceId);

    if (expectedIdx > 0 && compareCodeUnitAsc(leaves[expectedIdx - 1].evidenceId, leaf.evidenceId) >= 0) {
      allLeavesValid = false;
      findings.push({
        code: 'leaf_order_mismatch',
        severity: 'error',
        title: `Out-of-order leaf at index ${expectedIdx}`,
        detail: `Evidence ID "${leaf.evidenceId}" breaks deterministic UTF-16 ascending order.`,
        evidenceId: leaf.evidenceId,
        leafIndex: leaf.leafIndex,
      });
    }

    const { leafHash: expectedHash, canonicalJson: expectedCanonicalJson } =
      computeEvidenceLeafHash(leaf.canonicalPayload, sha256Fn);
    const leafHashMatches =
      expectedHash === String(leaf.leafHash ?? '').trim().toLowerCase() &&
      leaf.evidenceId === leaf.canonicalPayload.evidenceId &&
      leaf.canonicalPayload.workspaceId === manifest.workspaceId &&
      (!leaf.canonicalJson || leaf.canonicalJson === expectedCanonicalJson);

    if (!leafHashMatches) {
      allLeavesValid = false;
      findings.push({
        code: 'invalid_leaf_hash',
        severity: 'error',
        title: `Leaf hash mismatch for ${leaf.evidenceId}`,
        detail: `Recomputed leaf hash (${expectedHash.slice(0, 12)}...) differs from stored leafHash (${String(leaf.leafHash).slice(0, 12)}...) or canonical payload binding.`,
        evidenceId: leaf.evidenceId,
        leafIndex: leaf.leafIndex,
      });
    }
  }

  let recomputedMerkleRoot = '';
  let merkleRootValid = false;
  try {
    const built = buildMerkleTreeLevels(
      leaves.map((l) => l.leafHash),
      sha256Fn
    );
    recomputedMerkleRoot = built.merkleRoot;
    merkleRootValid =
      allLeavesValid &&
      recomputedMerkleRoot === String(manifest.merkleRoot ?? '').trim().toLowerCase();
  } catch (err) {
    merkleRootValid = false;
    findings.push({
      code: 'invalid_merkle_root',
      severity: 'error',
      title: 'Failed to recompute Merkle root',
      detail: err instanceof Error ? err.message : 'Invalid leaf digest prevented Merkle calculation.',
    });
  }

  if (!merkleRootValid && allLeavesValid) {
    findings.push({
      code: 'invalid_merkle_root',
      severity: 'error',
      title: 'Merkle root mismatch',
      detail: `Recomputed Merkle root (${recomputedMerkleRoot.slice(0, 16)}...) does not match manifest merkleRoot (${String(manifest.merkleRoot).slice(0, 16)}...).`,
    });
  }

  const { manifestHash: recomputedManifestHash } = computeManifestHash(manifest, sha256Fn);
  const manifestHashValid =
    recomputedManifestHash === String(manifest.manifestHash ?? '').trim().toLowerCase();
  if (!manifestHashValid) {
    findings.push({
      code: 'invalid_manifest_hash',
      severity: 'error',
      title: 'Manifest hash mismatch',
      detail: `Recomputed manifestHash (${recomputedManifestHash.slice(0, 16)}...) does not match stored manifestHash (${String(manifest.manifestHash).slice(0, 16)}...).`,
    });
  }

  if (pkg.previousManifestSummary) {
    const prevMatch =
      pkg.previousManifestSummary.manifestId === manifest.previousManifestId &&
      pkg.previousManifestSummary.manifestHash === manifest.previousManifestHash &&
      pkg.previousManifestSummary.sequenceNumber === manifest.sequenceNumber - 1;
    if (!prevMatch) {
      findings.push({
        code: 'broken_previous_hash',
        severity: 'error',
        title: 'Previous manifest summary mismatch',
        detail: 'Embedded previousManifestSummary does not match previousManifestId/Hash/sequenceNumber.',
      });
    }
  }

  if (merkleRootValid && manifestHashValid && allLeavesValid && leaves.length > 0) {
    for (const leaf of leaves) {
      try {
        const proof = generateMerkleInclusionProof({
          manifest,
          leaves,
          evidenceId: leaf.evidenceId,
          sha256Fn,
        });
        const proofCheck = verifyMerkleInclusionProof(proof, sha256Fn);
        leafProofResults.push({
          evidenceId: leaf.evidenceId,
          leafIndex: leaf.leafIndex,
          leafHashValid: true,
          proofValid: proofCheck.valid,
        });
        if (!proofCheck.valid) {
          allLeavesValid = false;
        }
      } catch {
        leafProofResults.push({
          evidenceId: leaf.evidenceId,
          leafIndex: leaf.leafIndex,
          leafHashValid: false,
          proofValid: false,
        });
        allLeavesValid = false;
      }
    }
  }

  if (manifest.missingDigestLeafCount > 0 || manifest.invalidDigestLeafCount > 0) {
    findings.push({
      code: 'recorded_digest_coverage_partial',
      severity: 'warning',
      title: 'Incomplete file SHA-256 baseline coverage',
      detail: `${manifest.missingDigestLeafCount} missing and ${manifest.invalidDigestLeafCount} invalid file SHA-256 digests were recorded in this snapshot.`,
    });
  }
  if (manifest.recordedByteMismatchCount > 0) {
    findings.push({
      code: 'historical_byte_check_only',
      severity: 'warning',
      title: 'Snapshot recorded prior byte mismatches',
      detail: `${manifest.recordedByteMismatchCount} evidence record(s) already had integrityStatus = "hash_mismatch" at snapshot time.`,
    });
  }
  findings.push({
    code: 'no_fresh_byte_verification',
    severity: 'info',
    title: 'Offline verification did not read live Storage bytes',
    detail:
      'Verification checked the exported manifest JSON and canonical leaf metadata offline. Run live byte re-checks inside PROOFLY if needed.',
  });

  const hasError = findings.some((f) => f.severity === 'error');
  const hasWarning = findings.some((f) => f.severity === 'warning');
  const overallStatus =
    manifest.status !== 'complete' || manifest.scanTruncated
      ? 'INCOMPLETE_OR_FAILED'
      : hasError || !manifestHashValid || !merkleRootValid || !allLeavesValid
        ? 'INVALID_TAMPERED'
        : hasWarning
          ? 'VERIFIED_WITH_WARNINGS'
          : 'VERIFIED_COMPLETE';

  if (!hasError && !hasWarning) {
    findings.unshift({
      code: 'manifest_valid',
      severity: 'pass',
      title: 'Portable package verified',
      detail: `All ${leaves.length} canonical leaves, Merkle root, and manifest hash verified locally.`,
    });
  }

  return {
    validFormat: true,
    overallStatus,
    manifestHashValid,
    merkleRootValid,
    allLeavesValid,
    recomputedMerkleRoot,
    recomputedManifestHash,
    leafCount: leaves.length,
    findings,
    limitations,
    leafProofResults,
  };
}
