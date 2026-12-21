import type {
  EvidenceChainHeadState,
  EvidenceManifestChainPayloadV1,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
} from '../../types/evidenceManifest';
import {
  CANONICALIZATION_VERSION,
  MERKLE_FORMAT_VERSION,
} from '../../types/evidenceManifest';
import type { IntegrityCheckRecord } from '../../types/integrity';
import {
  buildMerkleTreeLevels,
  buildOrderedEvidenceLeaves,
  computeManifestHash,
  pureSha256Utf8Hex,
  type CanonicalLeafInput,
} from '../../utils/evidenceMerkleTree';
import { DEMO_WORKSPACE_ID } from '../demoRuntimeGuard';
import { VITTORE_EVIDENCE } from './evidence';
import { GENERATED_TAMPERED_ASSETS } from './generatedAssetManifest';

export const VITTORE_INTEGRITY_CHECKS: IntegrityCheckRecord[] = VITTORE_EVIDENCE.map(
  (ev, idx) => {
    const isMismatch = ev.integrityStatus === 'hash_mismatch';
    const isUnavailable = ev.integrityStatus === 'unavailable';
    const tampered = GENERATED_TAMPERED_ASSETS[ev.id];
    const status = isMismatch
      ? 'MISMATCH'
      : isUnavailable
      ? 'UNAVAILABLE'
      : 'MATCH';

    return {
      id: `INTCHK-VIT-${String(idx + 1).padStart(3, '0')}`,
      workspaceId: DEMO_WORKSPACE_ID,
      evidenceId: ev.id,
      evidenceName: ev.originalFileName,
      category: ev.category,
      storagePath: ev.storagePath,
      recordedSha256: ev.sha256,
      recomputedSha256: isMismatch && tampered
        ? tampered.sha256
        : isUnavailable
        ? ''
        : ev.sha256,
      status,
      checkedBy: 'demo_uid_zubair',
      checkedByName: 'Zubair (Founder & Owner)',
      checkedAt: ev.lastIntegrityCheckAt || '2026-12-19T18:30:00.000Z',
      createdAt: ev.lastIntegrityCheckAt || '2026-12-19T18:30:00.000Z',
      notes: isMismatch
        ? 'Separate altered copy detected (TRK-HF-1006 variance). Sealed original digest preserved for audit.'
        : isUnavailable
        ? 'Cold-tier archival pointer: live bytes unavailable during scheduled integrity sweep.'
        : 'SHA-256 byte verification matched sealed upload baseline.',
    };
  }
);

function buildInitialManifestChain(): {
  manifests: EvidenceManifestRecord[];
  leavesByManifestId: Record<string, EvidenceManifestLeafRecord[]>;
  head: EvidenceChainHeadState;
} {
  const leafInputs: CanonicalLeafInput[] = VITTORE_EVIDENCE.map((ev) => ({
    id: ev.id,
    workspaceId: DEMO_WORKSPACE_ID,
    originalFileName: ev.originalFileName,
    safeFileName: ev.safeFileName,
    storagePath: ev.storagePath,
    fileSizeBytes: ev.fileSizeBytes,
    contentType: ev.contentType,
    fileExtension: ev.fileExtension,
    category: ev.category,
    documentDate: ev.documentDate || ev.uploadedAt.slice(0, 10),
    sha256: ev.sha256,
    hashCalculatedAt: ev.hashCalculatedAt,
    uploadedBy: ev.uploadedBy,
    uploadedAt: ev.uploadedAt,
    updatedAt: ev.updatedAt,
    transactionIds: ev.transactionIds,
    primaryTransactionId: ev.primaryTransactionId,
    reviewStatus: ev.reviewStatus,
    integrityStatus: ev.integrityStatus,
    lastIntegrityCheckAt: ev.lastIntegrityCheckAt,
    isArchived: ev.isArchived,
    archivedAt: ev.archivedAt,
  }));

  // Snapshot #1: Early wave (first 17 evidence records up to EVD-017)
  const wave1Inputs = leafInputs.slice(0, 17);
  const leaves1 = buildOrderedEvidenceLeaves(wave1Inputs, pureSha256Utf8Hex);
  const tree1 = buildMerkleTreeLevels(
    leaves1.map((l) => l.leafHash),
    pureSha256Utf8Hex
  );

  const payload1: EvidenceManifestChainPayloadV1 = {
    manifestId: 'man_vittore_001',
    workspaceId: DEMO_WORKSPACE_ID,
    sequenceNumber: 1,
    previousManifestId: null,
    previousManifestHash: null,
    createdAt: '2026-12-08T18:00:00.000Z',
    createdBy: 'demo_uid_zubair',
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    snapshotConsistency: 'paged_scan_non_atomic',
    includesArchived: true,
    leafCount: leaves1.length,
    activeEvidenceCount: leaves1.length,
    archivedEvidenceCount: 0,
    validDigestLeafCount: leaves1.filter((l) => l.digestState === 'valid_sha256').length,
    missingDigestLeafCount: 0,
    invalidDigestLeafCount: 0,
    recordedByteMatchCount: leaves1.length,
    recordedByteMismatchCount: 0,
    merkleRoot: tree1.merkleRoot,
  };
  const manifest1: EvidenceManifestRecord = {
    ...payload1,
    createdByName: 'Zubair (Founder & Owner)',
    manifestHash: computeManifestHash(payload1, pureSha256Utf8Hex).manifestHash,
    status: 'complete',
    label: 'VITTORE Genesis Audit Snapshot (Wave 1)',
    notes: 'Covers early Dhaka Q4 2026 orders VIT-TXN-001 through VIT-TXN-005.',
    scanPageCount: 1,
    scanTruncated: false,
    scanWarning: null,
    failureReason: null,
  };

  // Snapshot #2: Full 46-artifact showcase manifest linked cleanly to manifest1
  const leaves2 = buildOrderedEvidenceLeaves(leafInputs, pureSha256Utf8Hex);
  const tree2 = buildMerkleTreeLevels(
    leaves2.map((l) => l.leafHash),
    pureSha256Utf8Hex
  );
  const payload2: EvidenceManifestChainPayloadV1 = {
    manifestId: 'man_vittore_002',
    workspaceId: DEMO_WORKSPACE_ID,
    sequenceNumber: 2,
    previousManifestId: manifest1.manifestId,
    previousManifestHash: manifest1.manifestHash,
    createdAt: '2026-12-20T08:00:00.000Z',
    createdBy: 'demo_uid_zubair',
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    snapshotConsistency: 'paged_scan_non_atomic',
    includesArchived: true,
    leafCount: leaves2.length,
    activeEvidenceCount: leaves2.length,
    archivedEvidenceCount: 0,
    validDigestLeafCount: leaves2.filter((l) => l.digestState === 'valid_sha256').length,
    missingDigestLeafCount: 0,
    invalidDigestLeafCount: 0,
    recordedByteMatchCount: leafInputs.filter((r) => r.integrityStatus === 'hash_matches').length,
    recordedByteMismatchCount: leafInputs.filter((r) => r.integrityStatus === 'hash_mismatch').length,
    merkleRoot: tree2.merkleRoot,
  };
  const manifest2: EvidenceManifestRecord = {
    ...payload2,
    createdByName: 'Zubair (Founder & Owner)',
    manifestHash: computeManifestHash(payload2, pureSha256Utf8Hex).manifestHash,
    status: 'complete',
    label: 'VITTORE Enterprise Showcase Chain Snapshot #2',
    notes: 'Includes 38 primary PDFs, 4 photo proofs (.jpg/.png/.webp/.jpeg), plus 4 verified redacted derivatives.',
    scanPageCount: 1,
    scanTruncated: false,
    scanWarning: null,
    failureReason: null,
  };

  const head: EvidenceChainHeadState = {
    workspaceId: DEMO_WORKSPACE_ID,
    latestManifestId: manifest2.manifestId,
    latestSequenceNumber: manifest2.sequenceNumber,
    latestManifestHash: manifest2.manifestHash,
    latestMerkleRoot: manifest2.merkleRoot,
    updatedAt: manifest2.createdAt,
    updatedBy: 'demo_uid_zubair',
  };

  return {
    manifests: [manifest2, manifest1],
    leavesByManifestId: {
      [manifest1.manifestId]: leaves1,
      [manifest2.manifestId]: leaves2,
    },
    head,
  };
}

export const VITTORE_INITIAL_CHAIN = buildInitialManifestChain();
