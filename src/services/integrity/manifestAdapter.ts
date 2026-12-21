import type {
  EvidenceChainHeadState,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceMerkleProof,
  EvidenceVaultComparisonResult,
  ManifestSnapshotComparisonResult,
  PortableVerificationPackageV1,
} from '../../types/evidenceManifest';

import type { IntegrityComparisonState } from '../../types/integrity';

export interface LiveByteRecheckOutcome {
  status: IntegrityComparisonState;
  recomputedSha256: string;
}

export interface EvidenceIntegrityChainAdapter {
  mode: 'real' | 'demo';
  workspaceId: string;
  workspaceName: string;
  actorName: string;
  canCreateManifest: boolean;
  canRecheckBytes: boolean;

  listManifests(limit?: number): Promise<{
    head: EvidenceChainHeadState | null;
    manifests: EvidenceManifestRecord[];
  }>;

  createManifest(params: {
    includesArchived: boolean;
    clientRequestId: string;
    label?: string;
    notes?: string;
  }): Promise<{
    manifest: EvidenceManifestRecord;
    head: EvidenceChainHeadState;
    idempotentReplay: boolean;
  }>;

  getManifestDetail(manifestId: string): Promise<{
    manifest: EvidenceManifestRecord;
    head: EvidenceChainHeadState | null;
    leaves: EvidenceManifestLeafRecord[];
    leavesTruncated: boolean;
  }>;

  verifyManifest(manifestId: string): Promise<{
    manifest: EvidenceManifestRecord;
    verification: EvidenceManifestVerificationResult;
  }>;

  compareManifestToVault(manifestId: string): Promise<{
    comparison: EvidenceVaultComparisonResult;
  }>;

  compareManifests(params: {
    baseManifestId: string;
    targetManifestId: string;
  }): Promise<{
    snapshotComparison: ManifestSnapshotComparisonResult;
  }>;

  getMerkleProof(params: {
    manifestId: string;
    evidenceId: string;
  }): Promise<{
    proof: EvidenceMerkleProof;
  }>;

  exportManifestPackage(manifestId: string): Promise<{
    pkg: PortableVerificationPackageV1;
  }>;

  recheckLiveBytes?(leaf: EvidenceManifestLeafRecord): Promise<LiveByteRecheckOutcome>;

  buildTamperedPackageSample?(manifestId: string): Promise<{
    fileName: string;
    tamperedPackage: PortableVerificationPackageV1;
    tamperDescription: string;
  }>;

  resetDemoState?(): Promise<void>;
}
