import type {
  EvidenceChainHeadState,
  EvidenceManifestChainPayloadV1,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceVaultComparisonResult,
  ManifestVerificationFinding,
  PortableVerificationPackageV1,
} from '../../types/evidenceManifest';
import {
  CANONICALIZATION_VERSION,
  MERKLE_FORMAT_VERSION,
} from '../../types/evidenceManifest';
import {
  buildMerkleTreeLevels,
  buildOrderedEvidenceLeaves,
  buildPortableVerificationPackage,
  compareCanonicalLeavesForVaultDiff,
  compareCodeUnitAsc,
  compareManifestSnapshots,
  computeEvidenceLeafHash,
  computeManifestHash,
  generateMerkleInclusionProof,
  pureSha256Utf8Hex,
  type CanonicalLeafInput,
} from '../../utils/evidenceMerkleTree';
import type { EvidenceIntegrityChainAdapter } from './manifestAdapter';

const DEMO_WORKSPACE_ID = 'ws_demo_synthetic_feature_c';
const DEMO_WORKSPACE_NAME = 'DEMO DATA · Northstar Demo Supply Co.';
const DEMO_ACTOR_UID = 'demo_operator_local';
const DEMO_ACTOR_NAME = 'Demo Auditor (Synthetic)';

function deterministicSyntheticDigest(seed: string): string {
  return pureSha256Utf8Hex(`PROOFLY_SYNTHETIC_DEMO_FILE_BYTES:${seed}`);
}

function buildBaselineDataset(): {
  recordsV1: CanonicalLeafInput[];
  recordsV2: CanonicalLeafInput[];
  manifest1: EvidenceManifestRecord;
  leaves1: EvidenceManifestLeafRecord[];
  manifest2: EvidenceManifestRecord;
  leaves2: EvidenceManifestLeafRecord[];
  head: EvidenceChainHeadState;
} {
  const baseTime = '2026-03-01T09:00:00.000Z';
  const v2Time = '2026-03-14T15:30:00.000Z';

  const recordsV1: CanonicalLeafInput[] = [
    {
      id: 'demo_ev_001',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Invoice_INV-2026-0412.pdf',
      safeFileName: 'DEMO_Invoice_INV-2026-0412.pdf',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_001.pdf`,
      fileSizeBytes: 184320,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'invoice',
      documentDate: '2026-02-26',
      sha256: deterministicSyntheticDigest('demo_ev_001_invoice_pdf'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_412'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'verified',
      integrityStatus: 'hash_matches',
      lastIntegrityCheckAt: baseTime,
      isArchived: false,
      archivedAt: null,
    },
    {
      id: 'demo_ev_002',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Payment_Proof_ACH_8821.pdf',
      safeFileName: 'DEMO_Payment_Proof_ACH_8821.pdf',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_002.pdf`,
      fileSizeBytes: 92410,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'payment_proof',
      documentDate: '2026-02-27',
      sha256: deterministicSyntheticDigest('demo_ev_002_payment_ach'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_412'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'verified',
      integrityStatus: 'hash_matches',
      lastIntegrityCheckAt: baseTime,
      isArchived: false,
      archivedAt: null,
    },
    {
      id: 'demo_ev_003',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Courier_Waybill_AWB_77419.pdf',
      safeFileName: 'DEMO_Courier_Waybill_AWB_77419.pdf',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_003.pdf`,
      fileSizeBytes: 245100,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'waybill',
      documentDate: '2026-02-28',
      sha256: deterministicSyntheticDigest('demo_ev_003_waybill_77419'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_412', 'demo_tx_413'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'verified',
      integrityStatus: 'hash_matches',
      lastIntegrityCheckAt: baseTime,
      isArchived: false,
      archivedAt: null,
    },
    {
      id: 'demo_ev_004',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Delivery_Confirmation_Signed.png',
      safeFileName: 'DEMO_Delivery_Confirmation_Signed.png',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_004.png`,
      fileSizeBytes: 612800,
      contentType: 'image/png',
      fileExtension: 'png',
      category: 'delivery_confirmation',
      documentDate: '2026-03-01',
      sha256: deterministicSyntheticDigest('demo_ev_004_delivery_signed'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_412'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'pending_review',
      integrityStatus: 'hash_recorded',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
    },
    {
      id: 'demo_ev_005',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Customer_Message_Transcript.json',
      safeFileName: 'DEMO_Customer_Message_Transcript.json',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_005.json`,
      fileSizeBytes: 38940,
      contentType: 'application/json',
      fileExtension: 'json',
      category: 'customer_message',
      documentDate: '2026-03-01',
      sha256: deterministicSyntheticDigest('demo_ev_005_customer_msg'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_412'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'verified',
      integrityStatus: 'hash_recorded',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
    },
    {
      id: 'demo_ev_006',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Refund_Settlement_Notice.pdf',
      safeFileName: 'DEMO_Refund_Settlement_Notice.pdf',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_006.pdf`,
      fileSizeBytes: 114020,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'refund_proof',
      documentDate: '2026-03-01',
      sha256: deterministicSyntheticDigest('demo_ev_006_refund_notice'),
      hashCalculatedAt: baseTime,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: baseTime,
      updatedAt: baseTime,
      transactionIds: ['demo_tx_413'],
      primaryTransactionId: 'demo_tx_413',
      reviewStatus: 'pending_review',
      integrityStatus: 'hash_recorded',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
    },
  ];

  // Snapshot #2 evolves the synthetic vault: demo_ev_004 is reviewed/matched and demo_ev_007 is added
  const recordsV2: CanonicalLeafInput[] = [
    ...recordsV1.map((rec) =>
      rec.id === 'demo_ev_004'
        ? {
            ...rec,
            reviewStatus: 'verified' as const,
            integrityStatus: 'hash_matches' as const,
            lastIntegrityCheckAt: v2Time,
            updatedAt: v2Time,
          }
        : rec
    ),
    {
      id: 'demo_ev_007',
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: 'DEMO_Carrier_POD_Archive_Packet.pdf',
      safeFileName: 'DEMO_Carrier_POD_Archive_Packet.pdf',
      storagePath: `demo-synthetic/${DEMO_WORKSPACE_ID}/demo_ev_007.pdf`,
      fileSizeBytes: 341500,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'contract',
      documentDate: '2026-03-14',
      sha256: deterministicSyntheticDigest('demo_ev_007_pod_packet'),
      hashCalculatedAt: v2Time,
      uploadedBy: DEMO_ACTOR_UID,
      uploadedAt: v2Time,
      updatedAt: v2Time,
      transactionIds: ['demo_tx_412', 'demo_tx_413'],
      primaryTransactionId: 'demo_tx_412',
      reviewStatus: 'verified',
      integrityStatus: 'hash_matches',
      lastIntegrityCheckAt: v2Time,
      isArchived: false,
      archivedAt: null,
    },
  ];

  const sealDemoManifest = (params: {
    manifestId: string;
    sequenceNumber: number;
    previousManifestId: string | null;
    previousManifestHash: string | null;
    createdAt: string;
    label: string;
    notes: string;
    records: CanonicalLeafInput[];
  }): { manifest: EvidenceManifestRecord; leaves: EvidenceManifestLeafRecord[] } => {
    const leaves = buildOrderedEvidenceLeaves(params.records, pureSha256Utf8Hex);
    const tree = buildMerkleTreeLevels(
      leaves.map((l) => l.leafHash),
      pureSha256Utf8Hex
    );

    let activeEvidenceCount = 0;
    let archivedEvidenceCount = 0;
    let validDigestLeafCount = 0;
    let missingDigestLeafCount = 0;
    let invalidDigestLeafCount = 0;
    let recordedByteMatchCount = 0;
    let recordedByteMismatchCount = 0;

    for (const leaf of leaves) {
      if (leaf.canonicalPayload.isArchived) archivedEvidenceCount += 1;
      else activeEvidenceCount += 1;

      if (leaf.digestState === 'valid_sha256') validDigestLeafCount += 1;
      else if (leaf.digestState === 'missing_sha256') missingDigestLeafCount += 1;
      else invalidDigestLeafCount += 1;

      if (
        leaf.canonicalPayload.integrityStatus === 'hash_matches' ||
        leaf.canonicalPayload.integrityStatus === 'hash_recorded'
      ) {
        recordedByteMatchCount += 1;
      } else if (leaf.canonicalPayload.integrityStatus === 'hash_mismatch') {
        recordedByteMismatchCount += 1;
      }
    }

    const payload: EvidenceManifestChainPayloadV1 = {
      manifestId: params.manifestId,
      workspaceId: DEMO_WORKSPACE_ID,
      sequenceNumber: params.sequenceNumber,
      previousManifestId: params.previousManifestId,
      previousManifestHash: params.previousManifestHash,
      createdAt: params.createdAt,
      createdBy: DEMO_ACTOR_UID,
      canonicalizationVersion: CANONICALIZATION_VERSION,
      merkleFormatVersion: MERKLE_FORMAT_VERSION,
      snapshotConsistency: 'paged_scan_non_atomic',
      includesArchived: true,
      leafCount: leaves.length,
      activeEvidenceCount,
      archivedEvidenceCount,
      validDigestLeafCount,
      missingDigestLeafCount,
      invalidDigestLeafCount,
      recordedByteMatchCount,
      recordedByteMismatchCount,
      merkleRoot: tree.merkleRoot,
    };

    const { manifestHash } = computeManifestHash(payload, pureSha256Utf8Hex);
    return {
      manifest: {
        ...payload,
        createdByName: DEMO_ACTOR_NAME,
        manifestHash,
        status: 'complete',
        label: params.label,
        notes: params.notes,
        scanPageCount: 1,
        scanTruncated: false,
        scanWarning: null,
      },
      leaves,
    };
  };

  const sealed1 = sealDemoManifest({
    manifestId: 'man_demo_001',
    sequenceNumber: 1,
    previousManifestId: null,
    previousManifestHash: null,
    createdAt: baseTime,
    label: 'DEMO DATA · Genesis Audit Seal',
    notes: 'Synthetic initial baseline manifest (6 evidence leaves)',
    records: recordsV1,
  });

  const sealed2 = sealDemoManifest({
    manifestId: 'man_demo_002',
    sequenceNumber: 2,
    previousManifestId: sealed1.manifest.manifestId,
    previousManifestHash: sealed1.manifest.manifestHash,
    createdAt: v2Time,
    label: 'DEMO DATA · Pre-Dispute Checkpoint',
    notes: 'Synthetic linked manifest (1 modified record + 1 added record)',
    records: recordsV2,
  });

  const head: EvidenceChainHeadState = {
    workspaceId: DEMO_WORKSPACE_ID,
    latestManifestId: sealed2.manifest.manifestId,
    latestSequenceNumber: sealed2.manifest.sequenceNumber,
    latestManifestHash: sealed2.manifest.manifestHash,
    latestMerkleRoot: sealed2.manifest.merkleRoot,
    updatedAt: sealed2.manifest.createdAt,
    updatedBy: DEMO_ACTOR_UID,
  };

  return {
    recordsV1,
    recordsV2,
    manifest1: sealed1.manifest,
    leaves1: sealed1.leaves,
    manifest2: sealed2.manifest,
    leaves2: sealed2.leaves,
    head,
  };
}

export function createFeatureCDemoAdapter(): EvidenceIntegrityChainAdapter {
  let manifests: EvidenceManifestRecord[] = [];
  let leavesByManifest = new Map<string, EvidenceManifestLeafRecord[]>();
  let currentVaultRecords: CanonicalLeafInput[] = [];
  let head: EvidenceChainHeadState | null = null;
  const clientRequestCache = new Map<string, EvidenceManifestRecord>();

  const reset = () => {
    const base = buildBaselineDataset();
    manifests = [base.manifest2, base.manifest1];
    leavesByManifest = new Map([
      [base.manifest1.manifestId, base.leaves1],
      [base.manifest2.manifestId, base.leaves2],
    ]);
    currentVaultRecords = base.recordsV2.map((r) => ({ ...r, transactionIds: [...r.transactionIds] }));
    head = { ...base.head };
    clientRequestCache.clear();
  };

  reset();

  return {
    mode: 'demo',
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: DEMO_WORKSPACE_NAME,
    actorName: DEMO_ACTOR_NAME,
    canCreateManifest: true,
    canRecheckBytes: false,

    async listManifests(limit = 30) {
      return {
        head: head ? { ...head } : null,
        manifests: manifests.slice(0, limit).map((m) => ({ ...m })),
      };
    },

    async createManifest({ includesArchived, clientRequestId, label, notes }) {
      const existing = clientRequestCache.get(clientRequestId);
      if (existing && head) {
        return { manifest: { ...existing }, head: { ...head }, idempotentReplay: true };
      }

      const prevManifest = manifests[0] ?? null;
      const nextSeq = (prevManifest?.sequenceNumber ?? 0) + 1;
      const scopedRecords = includesArchived
        ? currentVaultRecords
        : currentVaultRecords.filter((r) => !r.isArchived);

      const leaves = buildOrderedEvidenceLeaves(scopedRecords, pureSha256Utf8Hex);
      const tree = buildMerkleTreeLevels(
        leaves.map((l) => l.leafHash),
        pureSha256Utf8Hex
      );

      let activeEvidenceCount = 0;
      let archivedEvidenceCount = 0;
      let validDigestLeafCount = 0;
      let missingDigestLeafCount = 0;
      let invalidDigestLeafCount = 0;
      let recordedByteMatchCount = 0;
      let recordedByteMismatchCount = 0;

      for (const leaf of leaves) {
        if (leaf.canonicalPayload.isArchived) archivedEvidenceCount += 1;
        else activeEvidenceCount += 1;

        if (leaf.digestState === 'valid_sha256') validDigestLeafCount += 1;
        else if (leaf.digestState === 'missing_sha256') missingDigestLeafCount += 1;
        else invalidDigestLeafCount += 1;

        if (
          leaf.canonicalPayload.integrityStatus === 'hash_matches' ||
          leaf.canonicalPayload.integrityStatus === 'hash_recorded'
        ) {
          recordedByteMatchCount += 1;
        } else if (leaf.canonicalPayload.integrityStatus === 'hash_mismatch') {
          recordedByteMismatchCount += 1;
        }
      }

      const manifestId = `man_demo_${String(nextSeq).padStart(3, '0')}`;
      const createdAt = new Date().toISOString();
      const payload: EvidenceManifestChainPayloadV1 = {
        manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: nextSeq,
        previousManifestId: prevManifest?.manifestId ?? null,
        previousManifestHash: prevManifest?.manifestHash ?? null,
        createdAt,
        createdBy: DEMO_ACTOR_UID,
        canonicalizationVersion: CANONICALIZATION_VERSION,
        merkleFormatVersion: MERKLE_FORMAT_VERSION,
        snapshotConsistency: 'paged_scan_non_atomic',
        includesArchived,
        leafCount: leaves.length,
        activeEvidenceCount,
        archivedEvidenceCount,
        validDigestLeafCount,
        missingDigestLeafCount,
        invalidDigestLeafCount,
        recordedByteMatchCount,
        recordedByteMismatchCount,
        merkleRoot: tree.merkleRoot,
      };
      const { manifestHash } = computeManifestHash(payload, pureSha256Utf8Hex);

      const created: EvidenceManifestRecord = {
        ...payload,
        createdByName: DEMO_ACTOR_NAME,
        manifestHash,
        status: 'complete',
        clientRequestId,
        label: label?.trim() ? label.trim() : `DEMO DATA · Snapshot #${nextSeq}`,
        notes: notes?.trim() ? notes.trim() : 'Synthetic in-memory snapshot',
        scanPageCount: 1,
        scanTruncated: false,
        scanWarning: null,
      };

      const nextHead: EvidenceChainHeadState = {
        workspaceId: DEMO_WORKSPACE_ID,
        latestManifestId: created.manifestId,
        latestSequenceNumber: created.sequenceNumber,
        latestManifestHash: created.manifestHash,
        latestMerkleRoot: created.merkleRoot,
        updatedAt: created.createdAt,
        updatedBy: DEMO_ACTOR_UID,
      };

      manifests = [created, ...manifests];
      leavesByManifest.set(created.manifestId, leaves);
      head = nextHead;
      clientRequestCache.set(clientRequestId, created);

      return { manifest: { ...created }, head: { ...nextHead }, idempotentReplay: false };
    },

    async getManifestDetail(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error(`Demo manifest "${manifestId}" not found.`);
      const leaves = leavesByManifest.get(manifestId) ?? [];
      return {
        manifest: { ...manifest },
        head: head ? { ...head } : null,
        leaves: leaves.map((l) => ({ ...l })),
        leavesTruncated: false,
      };
    },

    async verifyManifest(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error(`Demo manifest "${manifestId}" not found.`);
      const leaves = [...(leavesByManifest.get(manifestId) ?? [])].sort(
        (a, b) => a.leafIndex - b.leafIndex
      );
      const prevManifest = manifest.previousManifestId
        ? manifests.find((m) => m.manifestId === manifest.previousManifestId) ?? null
        : null;

      const findings: ManifestVerificationFinding[] = [];
      let leafSequenceValid = leaves.length === manifest.leafCount;

      for (let i = 0; i < leaves.length; i += 1) {
        const leaf = leaves[i];
        if (leaf.leafIndex !== i) leafSequenceValid = false;
        if (i > 0 && compareCodeUnitAsc(leaves[i - 1].evidenceId, leaf.evidenceId) >= 0) {
          leafSequenceValid = false;
        }
        const { leafHash } = computeEvidenceLeafHash(leaf.canonicalPayload, pureSha256Utf8Hex);
        if (leafHash !== leaf.leafHash) {
          leafSequenceValid = false;
          findings.push({
            code: 'invalid_leaf_hash',
            severity: 'error',
            title: `Leaf hash mismatch on ${leaf.evidenceId}`,
            detail: 'Canonical payload does not match stored leaf hash.',
          });
        }
      }

      const built = buildMerkleTreeLevels(
        leaves.map((l) => l.leafHash),
        pureSha256Utf8Hex
      );
      const merkleRootValid = leafSequenceValid && built.merkleRoot === manifest.merkleRoot;
      const { manifestHash: recomputedManifestHash } = computeManifestHash(
        manifest,
        pureSha256Utf8Hex
      );
      const manifestHashValid = recomputedManifestHash === manifest.manifestHash;

      let previousChainLinkValid = true;
      if (manifest.sequenceNumber === 1) {
        previousChainLinkValid =
          manifest.previousManifestId === null && manifest.previousManifestHash === null;
      } else {
        previousChainLinkValid = Boolean(
          prevManifest &&
            prevManifest.manifestHash === manifest.previousManifestHash &&
            prevManifest.sequenceNumber === manifest.sequenceNumber - 1
        );
      }

      const chainHeadAligned = Boolean(
        head &&
          (head.latestManifestId === manifest.manifestId
            ? head.latestManifestHash === manifest.manifestHash &&
              head.latestMerkleRoot === manifest.merkleRoot
            : manifest.sequenceNumber < head.latestSequenceNumber)
      );

      if (
        manifestHashValid &&
        merkleRootValid &&
        leafSequenceValid &&
        previousChainLinkValid &&
        chainHeadAligned
      ) {
        findings.push({
          code: 'manifest_valid',
          severity: 'pass',
          title: 'Synthetic manifest cryptographic verification passed',
          detail: `All ${leaves.length} canonical leaves, Merkle root, manifest hash, predecessor hash link, and chain head verified locally.`,
        });
      }

      findings.push({
        code: 'no_fresh_byte_verification',
        severity: 'info',
        title: 'Synthetic preview operates locally in memory',
        detail: 'No Firebase Storage or Firestore calls were performed.',
      });

      const hasError =
        !manifestHashValid ||
        !merkleRootValid ||
        !leafSequenceValid ||
        !previousChainLinkValid ||
        !chainHeadAligned;

      const verification: EvidenceManifestVerificationResult = {
        manifestId: manifest.manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: manifest.sequenceNumber,
        verifiedAt: new Date().toISOString(),
        overallStatus: hasError ? 'INVALID_TAMPERED' : 'VERIFIED_COMPLETE',
        manifestHashValid,
        merkleRootValid,
        leafSequenceValid,
        previousChainLinkValid,
        chainHeadAligned,
        recomputedMerkleRoot: built.merkleRoot,
        recomputedManifestHash,
        expectedLeafCount: manifest.leafCount,
        observedLeafCount: leaves.length,
        validDigestLeafCount: manifest.validDigestLeafCount,
        missingDigestLeafCount: manifest.missingDigestLeafCount,
        invalidDigestLeafCount: manifest.invalidDigestLeafCount,
        recordedByteMismatchCount: manifest.recordedByteMismatchCount,
        findings,
        limitations: [
          'Synthetic development preview: all hashes and Merkle proofs are computed locally over fictional records.',
        ],
      };

      return { manifest: { ...manifest }, verification };
    },

    async compareManifestToVault(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error(`Demo manifest "${manifestId}" not found.`);
      const snapshotLeaves = leavesByManifest.get(manifestId) ?? [];
      const diff = compareCanonicalLeavesForVaultDiff({
        snapshotLeaves,
        currentRecords: currentVaultRecords,
        sha256Fn: pureSha256Utf8Hex,
      });
      const comparison: EvidenceVaultComparisonResult = {
        manifestId: manifest.manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: manifest.sequenceNumber,
        comparedAt: new Date().toISOString(),
        currentVaultScanTruncated: false,
        currentVaultScanWarning: null,
        ...diff,
      };
      return { comparison };
    },

    async compareManifests({ baseManifestId, targetManifestId }) {
      const baseManifest = manifests.find((m) => m.manifestId === baseManifestId);
      const targetManifest = manifests.find((m) => m.manifestId === targetManifestId);
      if (!baseManifest || !targetManifest) {
        throw new Error('Selected snapshots could not be located in demo state.');
      }
      const snapshotComparison = compareManifestSnapshots({
        baseManifest,
        baseLeaves: leavesByManifest.get(baseManifestId) ?? [],
        targetManifest,
        targetLeaves: leavesByManifest.get(targetManifestId) ?? [],
      });
      return { snapshotComparison };
    },

    async getMerkleProof({ manifestId, evidenceId }) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error(`Demo manifest "${manifestId}" not found.`);
      const leaves = leavesByManifest.get(manifestId) ?? [];
      const proof = generateMerkleInclusionProof({
        manifest,
        leaves,
        evidenceId,
        sha256Fn: pureSha256Utf8Hex,
      });
      return { proof };
    },

    async exportManifestPackage(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error(`Demo manifest "${manifestId}" not found.`);
      const leaves = leavesByManifest.get(manifestId) ?? [];
      const previousManifest = manifest.previousManifestId
        ? manifests.find((m) => m.manifestId === manifest.previousManifestId) ?? null
        : null;
      const pkg = buildPortableVerificationPackage({
        manifest,
        previousManifest,
        leaves,
        exportedBy: `${DEMO_ACTOR_NAME} (${DEMO_ACTOR_UID})`,
      });
      return { pkg };
    },

    async buildTamperedPackageSample(manifestId) {
      const { pkg } = await this.exportManifestPackage(manifestId);
      const cloned: PortableVerificationPackageV1 = JSON.parse(JSON.stringify(pkg));
      const targetLeaf = cloned.leaves[0];
      if (targetLeaf) {
        // Flip one hex character in recorded file SHA-256 without updating leafHash/merkleRoot
        const origSha = targetLeaf.canonicalPayload.sha256;
        const flippedChar = origSha.startsWith('a') ? 'b' : 'a';
        targetLeaf.canonicalPayload.sha256 = `${flippedChar}${origSha.slice(1)}`;
        targetLeaf.canonicalPayload.originalFileName = `TAMPERED_${targetLeaf.canonicalPayload.originalFileName}`;
      }
      return {
        fileName: `tampered-synthetic-manifest-seq${pkg.manifest.sequenceNumber}.json`,
        tamperedPackage: cloned,
        tamperDescription:
          'Simulated tampering: modified Leaf #0 SHA-256 and filename inside an exported JSON copy without recomputing Merkle root or manifest hash.',
      };
    },

    async resetDemoState() {
      reset();
    },
  };
}
