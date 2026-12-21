import type { EvidenceRecord } from '../../types/evidence';
import type { EvidenceManifestLeafRecord } from '../../types/evidenceManifest';
import { compareManifestSnapshots } from '../../utils/evidenceMerkleTree';
import {
  compareEvidenceManifestToVault,
  createEvidenceManifest,
  exportEvidenceManifestPackage,
  getEvidenceManifestDetail,
  getEvidenceMerkleProof,
  listEvidenceManifests,
  verifyEvidenceManifest,
} from './evidenceManifestClient';
import { performEvidenceIntegrityRecheck } from './integrityService';
import type { EvidenceIntegrityChainAdapter } from './manifestAdapter';

export function createRealManifestAdapter(params: {
  workspaceId: string;
  workspaceName: string;
  actorUid: string;
  actorName: string;
  canCreateManifest: boolean;
  canRecheckBytes: boolean;
}): EvidenceIntegrityChainAdapter {
  const { workspaceId, workspaceName, actorUid, actorName, canCreateManifest, canRecheckBytes } =
    params;

  return {
    mode: 'real',
    workspaceId,
    workspaceName,
    actorName,
    canCreateManifest,
    canRecheckBytes,

    async listManifests(limit = 30) {
      const res = await listEvidenceManifests(workspaceId, limit);
      return { head: res.head, manifests: res.manifests };
    },

    async createManifest({ includesArchived, clientRequestId, label, notes }) {
      return createEvidenceManifest({
        workspaceId,
        includesArchived,
        clientRequestId,
        label,
        notes,
      });
    },

    async getManifestDetail(manifestId) {
      return getEvidenceManifestDetail({
        workspaceId,
        manifestId,
        includeLeaves: true,
      });
    },

    async verifyManifest(manifestId) {
      return verifyEvidenceManifest({ workspaceId, manifestId });
    },

    async compareManifestToVault(manifestId) {
      return compareEvidenceManifestToVault({ workspaceId, manifestId });
    },

    async compareManifests({ baseManifestId, targetManifestId }) {
      const [baseDetail, targetDetail] = await Promise.all([
        getEvidenceManifestDetail({
          workspaceId,
          manifestId: baseManifestId,
          includeLeaves: true,
        }),
        getEvidenceManifestDetail({
          workspaceId,
          manifestId: targetManifestId,
          includeLeaves: true,
        }),
      ]);
      const snapshotComparison = compareManifestSnapshots({
        baseManifest: baseDetail.manifest,
        baseLeaves: baseDetail.leaves,
        targetManifest: targetDetail.manifest,
        targetLeaves: targetDetail.leaves,
      });
      return { snapshotComparison };
    },

    async getMerkleProof({ manifestId, evidenceId }) {
      return getEvidenceMerkleProof({ workspaceId, manifestId, evidenceId });
    },

    async exportManifestPackage(manifestId) {
      const res = await exportEvidenceManifestPackage({ workspaceId, manifestId });
      return { pkg: res.package };
    },

    async recheckLiveBytes(leaf: EvidenceManifestLeafRecord) {
      const p = leaf.canonicalPayload;
      const stub: EvidenceRecord = {
        id: p.evidenceId,
        workspaceId: p.workspaceId,
        originalFileName: p.originalFileName,
        safeFileName: p.safeFileName,
        storagePath: p.storagePath,
        fileSizeBytes: p.fileSizeBytes,
        contentType: p.contentType,
        fileExtension: p.fileExtension,
        category: p.category as EvidenceRecord['category'],
        description: '',
        documentDate: p.documentDate || undefined,
        uploadedBy: p.uploadedBy,
        uploadedByName: 'Member',
        uploadedAt: p.uploadedAt,
        updatedAt: p.updatedAt,
        updatedBy: p.uploadedBy,
        transactionIds: p.transactionIds,
        primaryTransactionId: p.primaryTransactionId,
        reviewStatus: p.reviewStatus as EvidenceRecord['reviewStatus'],
        extractionStatus: 'not_requested',
        integrityStatus: p.integrityStatus as EvidenceRecord['integrityStatus'],
        sha256: p.sha256,
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: p.hashCalculatedAt,
        lastIntegrityCheckAt: p.lastIntegrityCheckAt,
        isArchived: p.isArchived,
        archivedAt: p.archivedAt,
        archivedBy: null,
      };

      const res = await performEvidenceIntegrityRecheck({
        workspaceId,
        actorUid,
        actorName,
        evidence: stub,
      });

      return {
        status: res.status,
        recomputedSha256: res.integrityCheck.recomputedSha256,
      };
    },
  };
}
