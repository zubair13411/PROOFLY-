import type { EvidenceCategory, EvidenceIntegrityStatus, EvidenceReviewStatus } from './evidence';

export const CANONICALIZATION_VERSION = 'evidence-canonical-v1' as const;
export const MERKLE_FORMAT_VERSION = 'merkle-sha256-v1' as const;
export const PORTABLE_PACKAGE_FORMAT_VERSION = 'proofly-verification-package-v1' as const;

export const MISSING_SHA256_MARKER = '__MISSING_SHA256__' as const;

export const DOMAIN_SEPARATOR_EVIDENCE_LEAF = 'PROOFLY_EVIDENCE_LEAF_V1\0';
export const DOMAIN_SEPARATOR_MERKLE_NODE = 'PROOFLY_MERKLE_NODE_V1\0';
export const DOMAIN_SEPARATOR_MERKLE_EMPTY = 'PROOFLY_MERKLE_EMPTY_V1';
export const DOMAIN_SEPARATOR_MANIFEST = 'PROOFLY_MANIFEST_V1\0';

export type ManifestStatus = 'building' | 'complete' | 'failed' | 'abandoned';
export type SnapshotConsistencyMode = 'paged_scan_non_atomic';
export type LeafDigestState = 'valid_sha256' | 'missing_sha256' | 'invalid_sha256';
export type Sha256HexFn = (utf8Input: string) => string;

/**
 * Canonicalized leaf payload (v1) excludes customer PII (customerName, customerEmail,
 * customerPhone) and mutable human descriptions so verification packages are privacy-safe
 * and strictly deterministic.
 */
export interface CanonicalEvidenceLeafV1 {
  canonicalVersion: typeof CANONICALIZATION_VERSION;
  workspaceId: string;
  evidenceId: string;
  originalFileName: string;
  safeFileName: string;
  storagePath: string;
  fileSizeBytes: number;
  contentType: string;
  fileExtension: string;
  category: EvidenceCategory | string;
  documentDate: string;
  sha256: string;
  hashAlgorithm: 'SHA-256';
  hashCalculatedAt: string | null;
  uploadedBy: string;
  uploadedAt: string;
  updatedAt: string;
  transactionIds: string[];
  primaryTransactionId: string | null;
  reviewStatus: EvidenceReviewStatus | string;
  integrityStatus: EvidenceIntegrityStatus | string;
  lastIntegrityCheckAt: string | null;
  isArchived: boolean;
  archivedAt: string | null;
}

export interface EvidenceManifestLeafRecord {
  leafIndex: number;
  evidenceId: string;
  leafHash: string;
  digestState: LeafDigestState;
  canonicalPayload: CanonicalEvidenceLeafV1;
  canonicalJson: string;
}

export interface EvidenceManifestChainPayloadV1 {
  manifestId: string;
  workspaceId: string;
  sequenceNumber: number;
  previousManifestId: string | null;
  previousManifestHash: string | null;
  createdAt: string;
  createdBy: string;
  canonicalizationVersion: typeof CANONICALIZATION_VERSION;
  merkleFormatVersion: typeof MERKLE_FORMAT_VERSION;
  snapshotConsistency: SnapshotConsistencyMode;
  includesArchived: boolean;
  leafCount: number;
  activeEvidenceCount: number;
  archivedEvidenceCount: number;
  validDigestLeafCount: number;
  missingDigestLeafCount: number;
  invalidDigestLeafCount: number;
  recordedByteMatchCount: number;
  recordedByteMismatchCount: number;
  merkleRoot: string;
}

export interface EvidenceManifestRecord extends EvidenceManifestChainPayloadV1 {
  createdByName: string;
  manifestHash: string;
  status: ManifestStatus;
  clientRequestId?: string;
  label?: string;
  notes?: string;
  scanPageCount: number;
  scanTruncated: boolean;
  scanWarning?: string | null;
  failureReason?: string | null;
  staleCleanupAttempted?: boolean;
  staleCleanupSucceeded?: boolean;
}

export interface EvidenceChainHeadState {
  workspaceId: string;
  latestManifestId: string | null;
  latestSequenceNumber: number;
  latestManifestHash: string | null;
  latestMerkleRoot: string | null;
  updatedAt: string;
  updatedBy: string;
}

export interface EvidenceMerkleProofStep {
  position: 'left' | 'right';
  siblingHash: string;
}

export interface EvidenceMerkleProof {
  manifestId: string;
  workspaceId: string;
  sequenceNumber: number;
  canonicalizationVersion: typeof CANONICALIZATION_VERSION;
  merkleFormatVersion: typeof MERKLE_FORMAT_VERSION;
  evidenceId: string;
  leafIndex: number;
  leafCount: number;
  leafHash: string;
  merkleRoot: string;
  siblings: EvidenceMerkleProofStep[];
  canonicalPayload: CanonicalEvidenceLeafV1;
  canonicalJson: string;
}

export type ManifestVerificationFindingCode =
  | 'manifest_valid'
  | 'invalid_manifest_hash'
  | 'invalid_merkle_root'
  | 'missing_leaf'
  | 'duplicate_leaf_index'
  | 'duplicate_evidence_id'
  | 'unexpected_leaf'
  | 'invalid_leaf_hash'
  | 'leaf_canonical_mismatch'
  | 'leaf_order_mismatch'
  | 'broken_previous_hash'
  | 'sequence_gap'
  | 'chain_head_mismatch'
  | 'incomplete_snapshot'
  | 'recorded_digest_coverage_partial'
  | 'historical_byte_check_only'
  | 'no_fresh_byte_verification'
  | 'unsupported_version'
  | 'non_complete_status';

export type FindingSeverity = 'pass' | 'info' | 'warning' | 'error';

export interface ManifestVerificationFinding {
  code: ManifestVerificationFindingCode;
  severity: FindingSeverity;
  title: string;
  detail: string;
  evidenceId?: string;
  leafIndex?: number;
}

export type ManifestOverallStatus =
  | 'VERIFIED_COMPLETE'
  | 'VERIFIED_WITH_WARNINGS'
  | 'INVALID_TAMPERED'
  | 'INCOMPLETE_OR_FAILED';

export interface EvidenceManifestVerificationResult {
  manifestId: string;
  workspaceId: string;
  sequenceNumber: number;
  verifiedAt: string;
  overallStatus: ManifestOverallStatus;
  manifestHashValid: boolean;
  merkleRootValid: boolean;
  leafSequenceValid: boolean;
  previousChainLinkValid: boolean;
  chainHeadAligned: boolean;
  recomputedMerkleRoot: string;
  recomputedManifestHash: string;
  expectedLeafCount: number;
  observedLeafCount: number;
  validDigestLeafCount: number;
  missingDigestLeafCount: number;
  invalidDigestLeafCount: number;
  recordedByteMismatchCount: number;
  findings: ManifestVerificationFinding[];
  limitations: string[];
}

export interface SnapshotDiffEvidenceSummary {
  evidenceId: string;
  originalFileName: string;
  sha256: string;
  isArchived: boolean;
  integrityStatus: string;
  reviewStatus: string;
  snapshotLeafHash?: string;
  currentLeafHash?: string;
  changedFields?: string[];
}

export interface EvidenceVaultComparisonResult {
  manifestId: string;
  workspaceId: string;
  sequenceNumber: number;
  comparedAt: string;
  currentVaultScanTruncated: boolean;
  currentVaultScanWarning?: string | null;
  unchangedCount: number;
  addedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  removedOrMissingFromVault: SnapshotDiffEvidenceSummary[];
  changedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  newlyArchivedSinceSnapshot: SnapshotDiffEvidenceSummary[];
  newlyMismatchedSinceSnapshot: SnapshotDiffEvidenceSummary[];
}

export interface PortableVerificationPackageV1 {
  packageFormatVersion: typeof PORTABLE_PACKAGE_FORMAT_VERSION;
  exportedAt: string;
  exportedBy: string;
  trustModelNotice: string;
  manifest: EvidenceManifestRecord;
  previousManifestSummary: {
    manifestId: string;
    sequenceNumber: number;
    manifestHash: string;
    merkleRoot: string;
    createdAt: string;
  } | null;
  leaves: EvidenceManifestLeafRecord[];
}

export interface LocalPackageVerificationReport {
  validFormat: boolean;
  overallStatus: ManifestOverallStatus;
  manifestHashValid: boolean;
  merkleRootValid: boolean;
  allLeavesValid: boolean;
  recomputedMerkleRoot: string;
  recomputedManifestHash: string;
  leafCount: number;
  findings: ManifestVerificationFinding[];
  limitations: string[];
  leafProofResults: Array<{
    evidenceId: string;
    leafIndex: number;
    leafHashValid: boolean;
    proofValid: boolean;
  }>;
}

export interface ManifestSnapshotComparisonResult {
  baseManifestId: string;
  baseSequenceNumber: number;
  targetManifestId: string;
  targetSequenceNumber: number;
  comparedAt: string;
  unchangedCount: number;
  addedInTarget: SnapshotDiffEvidenceSummary[];
  removedFromBase: SnapshotDiffEvidenceSummary[];
  changedBetweenSnapshots: SnapshotDiffEvidenceSummary[];
}
