import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Eye,
  FileUp,
  GitBranch,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  Shield,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import type {
  EvidenceChainHeadState,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceMerkleProof,
  EvidenceVaultComparisonResult,
  LocalPackageVerificationReport,
  ManifestSnapshotComparisonResult,
} from '../../types/evidenceManifest';
import {
  downloadPortableVerificationPackage,
  generateManifestClientRequestId,
  ManifestClientError,
  parseAndVerifyPortablePackageFile,
} from '../../services/integrity/evidenceManifestClient';
import { verifyPortableVerificationPackageLocally } from '../../utils/evidenceMerkleTree';
import type { EvidenceIntegrityChainAdapter } from '../../services/integrity/manifestAdapter';
import { createRealManifestAdapter } from '../../services/integrity/realManifestAdapter';
import { useToast } from '../ui/Toast';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { MerkleManifestDetail } from './MerkleManifestDetail';

interface EvidenceIntegrityChainProps {
  adapter?: EvidenceIntegrityChainAdapter;
  autoInspectLatest?: boolean;
}

export const EvidenceIntegrityChain: React.FC<EvidenceIntegrityChainProps> = ({
  adapter: adapterProp,
  autoInspectLatest = false,
}) => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const adapter = useMemo<EvidenceIntegrityChainAdapter | null>(() => {
    if (adapterProp) return adapterProp;
    if (!activeWorkspace) return null;
    const canCreate =
      can('integrity:recheck') && can('evidence:recheck_integrity') && can('evidence:read');
    const canRecheck = can('evidence:recheck_integrity');
    const actorName =
      userProfile?.displayName || activeMembership?.displayName || firebaseUser?.email || 'Member';
    return createRealManifestAdapter({
      workspaceId: activeWorkspace.id,
      workspaceName: activeWorkspace.name,
      actorUid: firebaseUser?.uid || '',
      actorName,
      canCreateManifest: canCreate,
      canRecheckBytes: canRecheck,
    });
  }, [adapterProp, activeWorkspace, activeMembership, firebaseUser, userProfile, can]);

  const [head, setHead] = useState<EvidenceChainHeadState | null>(null);
  const [manifests, setManifests] = useState<EvidenceManifestRecord[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listError, setListError] = useState<string | null>(null);

  // Create snapshot controls
  const [includesArchived, setIncludesArchived] = useState(true);
  const [snapshotLabel, setSnapshotLabel] = useState('');
  const [snapshotNotes, setSnapshotNotes] = useState('');
  const [pendingClientRequestId, setPendingClientRequestId] = useState<string | null>(null);
  const [creatingSnapshot, setCreatingSnapshot] = useState(false);

  // Selected manifest inspector state
  const [selectedManifest, setSelectedManifest] = useState<EvidenceManifestRecord | null>(null);
  const [leaves, setLeaves] = useState<EvidenceManifestLeafRecord[]>([]);
  const [leavesTruncated, setLeavesTruncated] = useState(false);
  const [loadingDetail, setLoadingDetail] = useState(false);

  const [verification, setVerification] = useState<EvidenceManifestVerificationResult | null>(null);
  const [verifyingManifest, setVerifyingManifest] = useState(false);

  const [comparison, setComparison] = useState<EvidenceVaultComparisonResult | null>(null);
  const [comparingVault, setComparingVault] = useState(false);

  const [snapshotComparison, setSnapshotComparison] =
    useState<ManifestSnapshotComparisonResult | null>(null);
  const [comparingSnapshots, setComparingSnapshots] = useState(false);

  const [selectedProof, setSelectedProof] = useState<EvidenceMerkleProof | null>(null);
  const [loadingProofId, setLoadingProofId] = useState<string | null>(null);
  const [exportingManifestId, setExportingManifestId] = useState<string | null>(null);
  const [recheckingEvidenceId, setRecheckingEvidenceId] = useState<string | null>(null);
  const [resettingDemo, setResettingDemo] = useState(false);

  // Local offline package verifier state
  const [offlineFileName, setOfflineFileName] = useState<string | null>(null);
  const [offlineNote, setOfflineNote] = useState<string | null>(null);
  const [offlineReport, setOfflineReport] = useState<LocalPackageVerificationReport | null>(null);
  const [offlineError, setOfflineError] = useState<string | null>(null);

  const autoInspectedRef = useRef(false);
  const canCreateManifest = adapter?.canCreateManifest ?? false;
  const canRecheckBytes = adapter?.canRecheckBytes ?? false;

  const loadChain = useCallback(async () => {
    if (!adapter) return;
    setLoadingList(true);
    setListError(null);
    try {
      const res = await adapter.listManifests(30);
      setHead(res.head);
      setManifests(res.manifests);
      return res.manifests;
    } catch (err) {
      setListError(
        err instanceof Error ? err.message : 'Unable to load workspace evidence integrity chain.'
      );
      return [];
    } finally {
      setLoadingList(false);
    }
  }, [adapter]);

  const handleInspectManifest = useCallback(
    async (manifest: EvidenceManifestRecord) => {
      if (!adapter) return;
      setSelectedManifest(manifest);
      setLeaves([]);
      setLeavesTruncated(false);
      setVerification(null);
      setComparison(null);
      setSnapshotComparison(null);
      setSelectedProof(null);
      setLoadingDetail(true);

      try {
        const res = await adapter.getManifestDetail(manifest.manifestId);
        setSelectedManifest(res.manifest);
        setHead(res.head);
        setLeaves(res.leaves);
        setLeavesTruncated(res.leavesTruncated);
      } catch (err) {
        notify({
          variant: 'error',
          title: 'Failed to load manifest details',
          description: err instanceof Error ? err.message : 'Request failed.',
        });
      } finally {
        setLoadingDetail(false);
      }
    },
    [adapter, notify]
  );

  useEffect(() => {
    setSelectedManifest(null);
    setLeaves([]);
    setVerification(null);
    setComparison(null);
    setSnapshotComparison(null);
    setSelectedProof(null);
    autoInspectedRef.current = false;
    void loadChain().then((loaded) => {
      if (autoInspectLatest && loaded && loaded.length > 0 && !autoInspectedRef.current) {
        autoInspectedRef.current = true;
        void handleInspectManifest(loaded[0]);
      }
    });
  }, [loadChain, autoInspectLatest, handleInspectManifest]);

  const handleCreateSnapshot = async (reusePendingId = false) => {
    if (!adapter || !canCreateManifest) return;
    const reqId =
      reusePendingId && pendingClientRequestId
        ? pendingClientRequestId
        : generateManifestClientRequestId();
    setPendingClientRequestId(reqId);
    setCreatingSnapshot(true);

    try {
      const res = await adapter.createManifest({
        includesArchived,
        clientRequestId: reqId,
        label: snapshotLabel,
        notes: snapshotNotes,
      });
      setPendingClientRequestId(null);
      setSnapshotLabel('');
      setSnapshotNotes('');
      setHead(res.head);
      await loadChain();
      await handleInspectManifest(res.manifest);
      notify({
        variant: 'success',
        title: res.idempotentReplay
          ? `Recovered existing Snapshot #${res.manifest.sequenceNumber}`
          : `Sealed Tamper-Evident Snapshot #${res.manifest.sequenceNumber}`,
        description: `${res.manifest.leafCount} evidence record(s) committed to Merkle root ${res.manifest.merkleRoot.slice(0, 12)}...`,
      });
    } catch (err) {
      const conflictNote =
        err instanceof ManifestClientError && err.code === 'MANIFEST_CHAIN_HEAD_CONFLICT'
          ? 'Another operator updated the chain head concurrently. Chain state will refresh.'
          : undefined;
      if (conflictNote) {
        setPendingClientRequestId(null);
        void loadChain();
      }
      notify({
        variant: 'error',
        title: 'Unable to seal evidence snapshot',
        description: conflictNote || (err instanceof Error ? err.message : 'Request failed.'),
      });
    } finally {
      setCreatingSnapshot(false);
    }
  };

  const handleVerifyManifest = async (target?: EvidenceManifestRecord) => {
    const manifest = target ?? selectedManifest;
    if (!adapter || !manifest) return;
    setVerifyingManifest(true);
    try {
      if (selectedManifest?.manifestId !== manifest.manifestId) {
        await handleInspectManifest(manifest);
      }
      const res = await adapter.verifyManifest(manifest.manifestId);
      setSelectedManifest(res.manifest);
      setVerification(res.verification);
      notify({
        variant:
          res.verification.overallStatus === 'VERIFIED_COMPLETE'
            ? 'success'
            : res.verification.overallStatus === 'VERIFIED_WITH_WARNINGS'
              ? 'info'
              : 'error',
        title: `Verification: ${res.verification.overallStatus}`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Manifest verification failed',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setVerifyingManifest(false);
    }
  };

  const handleCompareVault = async (target?: EvidenceManifestRecord) => {
    const manifest = target ?? selectedManifest;
    if (!adapter || !manifest) return;
    setComparingVault(true);
    try {
      if (selectedManifest?.manifestId !== manifest.manifestId) {
        await handleInspectManifest(manifest);
      }
      const res = await adapter.compareManifestToVault(manifest.manifestId);
      setComparison(res.comparison);
      notify({
        variant: 'info',
        title: 'Vault comparison complete',
        description: `${res.comparison.unchangedCount} unchanged, ${res.comparison.changedSinceSnapshot.length} modified, ${res.comparison.removedOrMissingFromVault.length} missing.`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Vault comparison failed',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setComparingVault(false);
    }
  };

  const handleCompareSnapshot = async (baseManifestId: string) => {
    if (!adapter || !selectedManifest) return;
    setComparingSnapshots(true);
    try {
      const res = await adapter.compareManifests({
        baseManifestId,
        targetManifestId: selectedManifest.manifestId,
      });
      setSnapshotComparison(res.snapshotComparison);
      notify({
        variant: 'info',
        title: `Compared #${res.snapshotComparison.baseSequenceNumber} vs #${res.snapshotComparison.targetSequenceNumber}`,
        description: `${res.snapshotComparison.addedInTarget.length} added, ${res.snapshotComparison.changedBetweenSnapshots.length} modified, ${res.snapshotComparison.unchangedCount} unchanged.`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Snapshot comparison failed',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setComparingSnapshots(false);
    }
  };

  const handleExportPackage = async (target?: EvidenceManifestRecord) => {
    const manifest = target ?? selectedManifest;
    if (!adapter || !manifest) return;
    setExportingManifestId(manifest.manifestId);
    try {
      const res = await adapter.exportManifestPackage(manifest.manifestId);
      const fileName = downloadPortableVerificationPackage(res.pkg, adapter.workspaceName);
      notify({
        variant: 'success',
        title: `Exported ${fileName}`,
        description: 'Can be independently verified offline via the Local Package Verifier below.',
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Portable package export failed',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setExportingManifestId(null);
    }
  };

  const handleInspectProof = async (evidenceId: string) => {
    if (!adapter || !selectedManifest) return;
    setLoadingProofId(evidenceId);
    try {
      const res = await adapter.getMerkleProof({
        manifestId: selectedManifest.manifestId,
        evidenceId,
      });
      setSelectedProof(res.proof);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to retrieve Merkle proof',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setLoadingProofId(null);
    }
  };

  const handleRecheckLiveBytes = async (leaf: EvidenceManifestLeafRecord) => {
    if (!adapter?.recheckLiveBytes) return;
    setRecheckingEvidenceId(leaf.evidenceId);
    try {
      const res = await adapter.recheckLiveBytes(leaf);
      notify({
        variant: res.status === 'MATCH' ? 'success' : 'error',
        title: `Live byte check: ${res.status}`,
        description: `${leaf.canonicalPayload.originalFileName} hash ${res.recomputedSha256.slice(0, 12)}...`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Live byte check failed',
        description: err instanceof Error ? err.message : 'Request failed.',
      });
    } finally {
      setRecheckingEvidenceId(null);
    }
  };

  const handleOfflinePackageUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setOfflineError(null);
    setOfflineNote(null);
    setOfflineReport(null);
    setOfflineFileName(file.name);

    try {
      const { report } = await parseAndVerifyPortablePackageFile(file);
      setOfflineReport(report);
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : 'Unable to parse verification package.');
    }
  };

  const handleRunDemoPackageVerification = async (tampered: boolean) => {
    if (!adapter) return;
    const targetManifest = selectedManifest ?? manifests[0];
    if (!targetManifest) return;
    setOfflineError(null);
    setOfflineNote(null);
    setOfflineReport(null);

    try {
      if (tampered && adapter.buildTamperedPackageSample) {
        const sample = await adapter.buildTamperedPackageSample(targetManifest.manifestId);
        const report = verifyPortableVerificationPackageLocally(sample.tamperedPackage);
        setOfflineFileName(sample.fileName);
        setOfflineNote(sample.tamperDescription);
        setOfflineReport(report);
      } else {
        const { pkg } = await adapter.exportManifestPackage(targetManifest.manifestId);
        const report = verifyPortableVerificationPackageLocally(pkg);
        setOfflineFileName(`synthetic-manifest-seq${targetManifest.sequenceNumber}.json`);
        setOfflineNote('Unmodified exported portable verification package verified locally.');
        setOfflineReport(report);
      }
    } catch (err) {
      setOfflineError(err instanceof Error ? err.message : 'Package verification test failed.');
    }
  };

  const handleResetDemo = async () => {
    if (!adapter?.resetDemoState) return;
    setResettingDemo(true);
    try {
      await adapter.resetDemoState();
      setOfflineFileName(null);
      setOfflineNote(null);
      setOfflineReport(null);
      setOfflineError(null);
      const loaded = await loadChain();
      if (loaded && loaded.length > 0) {
        await handleInspectManifest(loaded[0]);
      } else {
        setSelectedManifest(null);
        setLeaves([]);
      }
      notify({ variant: 'info', title: 'Synthetic demo workspace reset to baseline (2 manifests).' });
    } finally {
      setResettingDemo(false);
    }
  };

  const latestManifest = manifests[0] ?? null;

  return (
    <div className="space-y-6">
      {/* Honest Cryptographic Trust Boundary Banner */}
      <section className="rounded-[6px] border border-neutral-border bg-ivory p-4 shadow-xs">
        <div className="flex items-start gap-3">
          <Shield className="h-5 w-5 text-brass-text shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs text-slate space-y-1.5">
            <div className="font-semibold text-ink">
              Tamper-Evident Evidence Chain & Merkle Vault Tree — Security Scope
            </div>
            <p className="leading-relaxed">
              Each snapshot seals an ordered Merkle tree over canonicalized workspace evidence
              metadata and recorded SHA-256 digests, chained by <code className="font-mono text-ink">previousManifestHash</code>{' '}
              into an append-only ledger. Customer PII is excluded from Merkle leaves.
            </p>
            <p className="leading-relaxed text-[11px]">
              <strong>Honest limitations:</strong> This ledger is <em>tamper-evident</em>, not tamper-proof,
              blockchain-backed, or third-party TSA-signed. Snapshots use paginated Firestore scans (
              <code className="font-mono text-ink">paged_scan_non_atomic</code>) and verify recorded SHA-256
              digests rather than automatically re-downloading Storage bytes. It does not prove legal
              authenticity or external document validity.
            </p>
          </div>
        </div>
      </section>

      {/* Chain Head Overview + Create Snapshot Panel */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
        {/* Chain Head Telemetry */}
        <section className="lg:col-span-2 rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <GitBranch className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-ink">
                Workspace Merkle Chain Head
              </h2>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {adapter?.resetDemoState && (
                <SecondaryButton
                  size="sm"
                  loading={resettingDemo}
                  onClick={() => void handleResetDemo()}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Reset Demo
                </SecondaryButton>
              )}
              <SecondaryButton size="sm" onClick={() => void loadChain()} loading={loadingList}>
                <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                Refresh Chain
              </SecondaryButton>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
              <div className="text-[11px] text-slate">Latest Sequence</div>
              <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                {head ? `#${head.latestSequenceNumber}` : 'None'}
              </div>
            </div>
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
              <div className="text-[11px] text-slate">Sealed Snapshots</div>
              <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                {manifests.filter((m) => m.status === 'complete').length}
              </div>
            </div>
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
              <div className="text-[11px] text-slate">Latest Leaf Count</div>
              <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                {latestManifest ? latestManifest.leafCount : 0}
              </div>
            </div>
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
              <div className="text-[11px] text-slate">Digest Coverage</div>
              <div className="mt-1 font-mono text-sm font-bold text-ink font-tabular">
                {latestManifest
                  ? `${latestManifest.validDigestLeafCount}/${latestManifest.leafCount}`
                  : '0/0'}
              </div>
            </div>
          </div>

          {head?.latestMerkleRoot && (
            <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 space-y-1.5 text-[11px]">
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium text-slate">Head Merkle Root:</span>
                <span className="font-mono text-ink break-all">{head.latestMerkleRoot}</span>
              </div>
              <div className="flex flex-wrap justify-between gap-2">
                <span className="font-medium text-slate">Head Manifest Hash:</span>
                <span className="font-mono text-ink break-all">{head.latestManifestHash}</span>
              </div>
            </div>
          )}
        </section>

        {/* Seal New Snapshot Panel */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs space-y-3 flex flex-col justify-between">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Lock className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-ink">
                Seal Snapshot Manifest
              </h2>
            </div>

            {!canCreateManifest ? (
              <p className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-slate">
                Your workspace role has read-only access to the Evidence Integrity Chain.
                Authorized operators can seal new snapshots.
              </p>
            ) : (
              <>
                <div>
                  <label
                    htmlFor="manifest-label-input"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Snapshot Label (Optional)
                  </label>
                  <input
                    id="manifest-label-input"
                    type="text"
                    maxLength={100}
                    value={snapshotLabel}
                    onChange={(e) => setSnapshotLabel(e.target.value)}
                    placeholder="e.g. Monthly Audit Seal"
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink placeholder:text-slate focus:border-ink focus:bg-white focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="manifest-notes-input"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Operator Notes (Optional)
                  </label>
                  <input
                    id="manifest-notes-input"
                    type="text"
                    maxLength={500}
                    value={snapshotNotes}
                    onChange={(e) => setSnapshotNotes(e.target.value)}
                    placeholder="e.g. Pre-dispute export snapshot"
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink placeholder:text-slate focus:border-ink focus:bg-white focus:outline-none"
                  />
                </div>
                <label className="flex items-center gap-2 text-xs text-ink cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includesArchived}
                    onChange={(e) => setIncludesArchived(e.target.checked)}
                    className="rounded-[2px] border-neutral-border"
                  />
                  <span>Include soft-archived evidence records</span>
                </label>
              </>
            )}
          </div>

          {canCreateManifest && (
            <div className="space-y-2 pt-1">
              <PrimaryButton
                size="sm"
                className="w-full"
                loading={creatingSnapshot}
                onClick={() => void handleCreateSnapshot(false)}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Seal Cryptographic Snapshot
              </PrimaryButton>
              {pendingClientRequestId && !creatingSnapshot && (
                <SecondaryButton
                  size="sm"
                  className="w-full"
                  onClick={() => void handleCreateSnapshot(true)}
                >
                  Retry Previous Request Safely (Idempotent)
                </SecondaryButton>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Manifest History Table */}
      <section className="rounded-[6px] border border-neutral-border bg-white shadow-xs overflow-hidden">
        <div className="border-b border-neutral-border bg-ivory px-5 py-3 flex items-center justify-between">
          <h3 className="font-display text-sm font-semibold text-ink">
            Append-Only Snapshot Manifest History
          </h3>
          <span className="font-mono text-[11px] text-slate">
            {manifests.length} snapshot record(s)
          </span>
        </div>

        {listError ? (
          <div className="p-6 text-xs text-red-800 bg-red-50 flex items-center justify-between gap-3">
            <span>{listError}</span>
            <SecondaryButton size="sm" onClick={() => void loadChain()}>
              Retry
            </SecondaryButton>
          </div>
        ) : loadingList ? (
          <div className="p-10 text-center text-xs text-slate">
            <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-ink" />
            Loading tamper-evident chain history...
          </div>
        ) : manifests.length === 0 ? (
          <div className="p-10 text-center text-xs text-slate space-y-2">
            <Lock className="h-7 w-7 text-slate/40 mx-auto" aria-hidden="true" />
            <div className="font-medium text-ink">No cryptographic snapshots sealed yet.</div>
            <p className="max-w-md mx-auto">
              Seal your first workspace manifest to capture an append-only Merkle root over current
              Evidence Vault records and SHA-256 digests.
            </p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-ivory/60 border-b border-neutral-border text-[11px] font-semibold uppercase tracking-wider text-slate">
                <tr>
                  <th className="px-4 py-2.5">Seq</th>
                  <th className="px-4 py-2.5">Sealed At & Actor</th>
                  <th className="px-4 py-2.5">Leaves / SHA-256</th>
                  <th className="px-4 py-2.5">Merkle Root</th>
                  <th className="px-4 py-2.5">Status</th>
                  <th className="px-4 py-2.5 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-border">
                {manifests.map((man) => {
                  const isSelected = selectedManifest?.manifestId === man.manifestId;
                  return (
                    <tr
                      key={man.manifestId}
                      className={isSelected ? 'bg-ivory' : 'hover:bg-ivory-elevated/60'}
                    >
                      <td className="px-4 py-3 font-mono font-bold text-ink font-tabular">
                        #{man.sequenceNumber}
                      </td>
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink">
                          {new Date(man.createdAt).toLocaleString()}
                        </div>
                        <div className="text-[11px] text-slate">
                          {man.createdByName}
                          {man.label ? ` · ${man.label}` : ''}
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] font-tabular">
                        <div className="text-ink font-semibold">{man.leafCount} leaves</div>
                        <div className="text-slate">
                          {man.validDigestLeafCount} valid · {man.missingDigestLeafCount} missing
                        </div>
                      </td>
                      <td className="px-4 py-3 font-mono text-[11px] text-slate">
                        <span title={man.merkleRoot}>{man.merkleRoot.slice(0, 18)}...</span>
                      </td>
                      <td className="px-4 py-3">
                        <span
                          className={`inline-block rounded-[2px] border px-2 py-0.5 font-mono text-[10px] uppercase ${
                            man.status === 'complete'
                              ? 'border-green-300 bg-green-50 text-green-900'
                              : 'border-red-300 bg-red-50 text-red-900'
                          }`}
                        >
                          {man.status}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <SecondaryButton
                            size="sm"
                            onClick={() => void handleInspectManifest(man)}
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                            Inspect
                          </SecondaryButton>
                          <SecondaryButton
                            size="sm"
                            loading={verifyingManifest && isSelected}
                            onClick={() => void handleVerifyManifest(man)}
                          >
                            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                            Verify
                          </SecondaryButton>
                          <SecondaryButton
                            size="sm"
                            loading={exportingManifestId === man.manifestId}
                            disabled={man.status !== 'complete'}
                            onClick={() => void handleExportPackage(man)}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Export
                          </SecondaryButton>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Selected Manifest Cryptographic Inspector */}
      {selectedManifest && (
        <MerkleManifestDetail
          key={selectedManifest.manifestId}
          manifest={selectedManifest}
          allManifests={manifests}
          leaves={leaves}
          leavesTruncated={leavesTruncated}
          verification={verification}
          comparison={comparison}
          snapshotComparison={snapshotComparison}
          selectedProof={selectedProof}
          isLoadingDetail={loadingDetail}
          isVerifying={verifyingManifest}
          isComparing={comparingVault}
          isComparingSnapshots={comparingSnapshots}
          isExporting={exportingManifestId === selectedManifest.manifestId}
          isLoadingProofForId={loadingProofId}
          canRecheckLiveBytes={canRecheckBytes}
          recheckingEvidenceId={recheckingEvidenceId}
          onClose={() => setSelectedManifest(null)}
          onVerifyManifest={() => void handleVerifyManifest(selectedManifest)}
          onCompareVault={() => void handleCompareVault(selectedManifest)}
          onCompareSnapshot={(baseId) => void handleCompareSnapshot(baseId)}
          onExportPackage={() => void handleExportPackage(selectedManifest)}
          onInspectProof={(evidenceId) => void handleInspectProof(evidenceId)}
          onRecheckLiveBytes={(leaf) => void handleRecheckLiveBytes(leaf)}
          onNotify={(variant, title) => notify({ variant, title })}
        />
      )}

      {/* Local Offline Verification Package Inspector */}
      <section className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-display text-sm font-semibold text-ink">
              Offline Portable Package Verifier (Zero Network Calls)
            </h3>
            <p className="text-xs text-slate mt-0.5">
              Upload any exported <code className="font-mono text-ink">proofly-evidence-manifest-*.json</code>{' '}
              package to independently verify canonical leaf hashes, Merkle tree proofs, and manifest
              hash locally in your browser.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {adapter?.buildTamperedPackageSample && manifests.length > 0 && (
              <>
                <SecondaryButton
                  size="sm"
                  onClick={() => void handleRunDemoPackageVerification(false)}
                >
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Verify Synthetic Package
                </SecondaryButton>
                <SecondaryButton
                  size="sm"
                  onClick={() => void handleRunDemoPackageVerification(true)}
                >
                  <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                  Demonstrate Tampered Package
                </SecondaryButton>
              </>
            )}
            <label className="inline-flex items-center gap-2 rounded-[4px] border border-neutral-border bg-ivory px-3.5 py-2 text-xs font-medium text-ink hover:bg-ivory-elevated cursor-pointer">
              <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Select Verification JSON</span>
              <input
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleOfflinePackageUpload(e)}
                className="sr-only"
              />
            </label>
          </div>
        </div>

        {offlineNote && (
          <div className="rounded-[4px] border border-neutral-border bg-ivory px-3 py-2 text-xs text-slate">
            {offlineNote}
          </div>
        )}

        {offlineError && (
          <div
            role="alert"
            className="rounded-[4px] border border-red-300 bg-red-50 p-3 text-xs text-red-900 flex items-center gap-2"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{offlineError}</span>
          </div>
        )}

        {offlineReport && (
          <div className="space-y-3 text-xs">
            <div
              className={`rounded-[4px] border p-3.5 flex flex-wrap items-center justify-between gap-3 ${
                offlineReport.overallStatus === 'VERIFIED_COMPLETE'
                  ? 'border-green-300 bg-green-50 text-green-950'
                  : offlineReport.overallStatus === 'VERIFIED_WITH_WARNINGS'
                    ? 'border-amber-300 bg-amber-50 text-amber-950'
                    : 'border-red-300 bg-red-50 text-red-950'
              }`}
            >
              <div className="flex items-center gap-2">
                {offlineReport.overallStatus === 'INVALID_TAMPERED' ||
                offlineReport.overallStatus === 'INCOMPLETE_OR_FAILED' ? (
                  <ShieldAlert className="h-4 w-4 shrink-0" aria-hidden="true" />
                ) : (
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                )}
                <span className="font-semibold">
                  {offlineFileName}: {offlineReport.overallStatus} ({offlineReport.leafCount} leaves)
                </span>
              </div>
              <span className="font-mono text-[11px]">
                Root valid: {offlineReport.merkleRootValid ? 'YES' : 'NO'} · Manifest hash valid:{' '}
                {offlineReport.manifestHashValid ? 'YES' : 'NO'}
              </span>
            </div>

            {offlineReport.recomputedMerkleRoot && (
              <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 font-mono text-[11px] space-y-1">
                <div className="break-all">
                  <span className="text-slate">Recomputed Merkle Root: </span>
                  <span className="text-ink">{offlineReport.recomputedMerkleRoot}</span>
                </div>
                <div className="break-all">
                  <span className="text-slate">Recomputed Manifest Hash: </span>
                  <span className="text-ink">{offlineReport.recomputedManifestHash}</span>
                </div>
              </div>
            )}

            <ul className="space-y-1.5">
              {offlineReport.findings.map((finding, idx) => (
                <li
                  key={`${finding.code}-${idx}`}
                  className="rounded-[4px] border border-neutral-border bg-ivory/60 px-3 py-2"
                >
                  <span className="font-semibold text-ink">{finding.title}: </span>
                  <span className="text-slate">{finding.detail}</span>
                </li>
              ))}
            </ul>
          </div>
        )}
      </section>
    </div>
  );
};
