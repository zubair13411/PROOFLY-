import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Copy,
  Download,
  FileSearch,
  GitCompare,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  TreeDeciduous,
  X,
} from 'lucide-react';
import type {
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceMerkleProof,
  EvidenceVaultComparisonResult,
  ManifestSnapshotComparisonResult,
} from '../../types/evidenceManifest';
import { verifyMerkleInclusionProof } from '../../utils/evidenceMerkleTree';
import { formatFileSize } from '../../utils/evidenceValidation';
import { copyToClipboard } from '../../utils/clipboard';
import { downloadJsonFile } from '../../services/integrity/evidenceManifestClient';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { MerkleTreeVisualizer } from './MerkleTreeVisualizer';

interface MerkleManifestDetailProps {
  manifest: EvidenceManifestRecord;
  allManifests: EvidenceManifestRecord[];
  leaves: EvidenceManifestLeafRecord[];
  leavesTruncated: boolean;
  verification: EvidenceManifestVerificationResult | null;
  comparison: EvidenceVaultComparisonResult | null;
  snapshotComparison: ManifestSnapshotComparisonResult | null;
  selectedProof: EvidenceMerkleProof | null;
  isLoadingDetail: boolean;
  isVerifying: boolean;
  isComparing: boolean;
  isComparingSnapshots: boolean;
  isExporting: boolean;
  isLoadingProofForId: string | null;
  canRecheckLiveBytes: boolean;
  recheckingEvidenceId: string | null;
  onClose: () => void;
  onVerifyManifest: () => void;
  onCompareVault: () => void;
  onCompareSnapshot: (baseManifestId: string) => void;
  onExportPackage: () => void;
  onInspectProof: (evidenceId: string) => void;
  onRecheckLiveBytes: (leaf: EvidenceManifestLeafRecord) => void;
  onNotify: (variant: 'success' | 'error' | 'info', title: string) => void;
}

export const MerkleManifestDetail: React.FC<MerkleManifestDetailProps> = ({
  manifest,
  allManifests,
  leaves,
  leavesTruncated,
  verification,
  comparison,
  snapshotComparison,
  selectedProof,
  isLoadingDetail,
  isVerifying,
  isComparing,
  isComparingSnapshots,
  isExporting,
  isLoadingProofForId,
  canRecheckLiveBytes,
  recheckingEvidenceId,
  onClose,
  onVerifyManifest,
  onCompareVault,
  onCompareSnapshot,
  onExportPackage,
  onInspectProof,
  onRecheckLiveBytes,
  onNotify,
}) => {
  const [leafSearch, setLeafSearch] = useState('');
  const [expandedLeafId, setExpandedLeafId] = useState<string | null>(null);
  const comparableBases = useMemo(
    () =>
      allManifests.filter(
        (m) => m.status === 'complete' && m.manifestId !== manifest.manifestId
      ),
    [allManifests, manifest.manifestId]
  );
  const [selectedBaseId, setSelectedBaseId] = useState<string>(
    manifest.previousManifestId ?? comparableBases[0]?.manifestId ?? ''
  );
  const [activeSubTab, setActiveSubTab] = useState<
    'tree' | 'leaves' | 'verification' | 'comparison' | 'proof'
  >(verification ? 'verification' : 'tree');

  useEffect(() => {
    if (verification && verification.manifestId === manifest.manifestId) {
      setActiveSubTab('verification');
    }
  }, [verification, manifest.manifestId]);

  const filteredLeaves = useMemo(() => {
    const q = leafSearch.trim().toLowerCase();
    if (!q) return leaves;
    return leaves.filter(
      (l) =>
        l.evidenceId.toLowerCase().includes(q) ||
        l.canonicalPayload.originalFileName.toLowerCase().includes(q) ||
        l.canonicalPayload.sha256.toLowerCase().includes(q) ||
        l.leafHash.toLowerCase().includes(q)
    );
  }, [leaves, leafSearch]);

  const offlineProofCheck = useMemo(() => {
    if (!selectedProof) return null;
    return verifyMerkleInclusionProof(selectedProof);
  }, [selectedProof]);

  const handleCopy = async (label: string, value: string) => {
    const ok = await copyToClipboard(value);
    if (ok) {
      onNotify('info', `${label} copied to clipboard.`);
    } else {
      onNotify('error', `Unable to copy ${label}. Select text manually.`);
    }
  };

  return (
    <section
      aria-label={`Manifest #${manifest.sequenceNumber} Cryptographic Inspector`}
      className="rounded-[6px] border border-neutral-border bg-white shadow-xs overflow-hidden"
    >
      {/* Header Bar */}
      <div className="border-b border-neutral-border bg-ivory px-5 py-4 flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1 min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <TreeDeciduous className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
            <h3 className="font-display text-base font-semibold text-ink font-tabular">
              Snapshot Manifest #{manifest.sequenceNumber}
            </h3>
            <span className="rounded-[2px] border border-neutral-border bg-white px-2 py-0.5 font-mono text-[10px] uppercase text-ink">
              {manifest.status}
            </span>
            {manifest.label && (
              <span className="rounded-[2px] border border-neutral-border bg-ivory-elevated px-2 py-0.5 text-[11px] font-medium text-ink">
                {manifest.label}
              </span>
            )}
          </div>
          <p className="text-xs text-slate">
            ID: <span className="font-mono text-ink">{manifest.manifestId}</span> · Sealed{' '}
            {new Date(manifest.createdAt).toLocaleString()} by {manifest.createdByName} ·{' '}
            <span className="font-mono text-[11px]">{manifest.snapshotConsistency}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <SecondaryButton
            size="sm"
            loading={isVerifying}
            onClick={() => {
              onVerifyManifest();
              setActiveSubTab('verification');
            }}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            Verify Manifest
          </SecondaryButton>
          <SecondaryButton
            size="sm"
            loading={isComparing}
            onClick={() => {
              onCompareVault();
              setActiveSubTab('comparison');
            }}
          >
            <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
            Compare vs Vault
          </SecondaryButton>
          <SecondaryButton size="sm" loading={isExporting} onClick={onExportPackage}>
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            Export Package
          </SecondaryButton>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close manifest inspector"
            className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-slate hover:text-ink cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>

      {/* Cryptographic Hashes Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-3 p-5 border-b border-neutral-border bg-ivory-elevated/60 text-xs">
        <div className="rounded-[4px] border border-neutral-border bg-white p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate">
            <span>Merkle Root ({manifest.merkleFormatVersion})</span>
            <button
              type="button"
              onClick={() => void handleCopy('Merkle Root', manifest.merkleRoot)}
              className="text-slate hover:text-ink cursor-pointer"
              aria-label="Copy Merkle root"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="font-mono text-[11px] text-ink break-all">{manifest.merkleRoot}</div>
        </div>

        <div className="rounded-[4px] border border-neutral-border bg-white p-3 space-y-1">
          <div className="flex items-center justify-between text-[11px] font-medium text-slate">
            <span>Manifest Hash (Canonical Header Digest)</span>
            <button
              type="button"
              onClick={() => void handleCopy('Manifest Hash', manifest.manifestHash)}
              className="text-slate hover:text-ink cursor-pointer"
              aria-label="Copy manifest hash"
            >
              <Copy className="h-3.5 w-3.5" />
            </button>
          </div>
          <div className="font-mono text-[11px] text-ink break-all">{manifest.manifestHash}</div>
        </div>

        <div className="rounded-[4px] border border-neutral-border bg-white p-3 space-y-1">
          <div className="text-[11px] font-medium text-slate">Predecessor Chain Link</div>
          {manifest.previousManifestHash ? (
            <>
              <div className="text-[11px] text-ink font-mono">
                Prev Seq #{manifest.sequenceNumber - 1} · {manifest.previousManifestId}
              </div>
              <div className="font-mono text-[10px] text-slate break-all">
                {manifest.previousManifestHash}
              </div>
            </>
          ) : (
            <div className="text-xs font-medium text-brass-text">
              Genesis Manifest (Sequence #1 — No Predecessor)
            </div>
          )}
        </div>
      </div>

      {/* Coverage Metrics Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 px-5 py-3 border-b border-neutral-border text-xs">
        <div>
          <div className="text-[11px] text-slate">Sealed Leaves</div>
          <div className="font-display text-base font-bold text-ink font-tabular">
            {manifest.leafCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate">Active / Archived</div>
          <div className="font-mono text-sm font-semibold text-ink font-tabular">
            {manifest.activeEvidenceCount} / {manifest.archivedEvidenceCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate">Valid File SHA-256</div>
          <div className="font-mono text-sm font-semibold text-ink font-tabular">
            {manifest.validDigestLeafCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate">Missing / Invalid SHA-256</div>
          <div className="font-mono text-sm font-semibold text-ink font-tabular">
            {manifest.missingDigestLeafCount + manifest.invalidDigestLeafCount}
          </div>
        </div>
        <div>
          <div className="text-[11px] text-slate">Prior Byte Mismatches</div>
          <div
            className={`font-mono text-sm font-semibold font-tabular ${
              manifest.recordedByteMismatchCount > 0 ? 'text-red-700' : 'text-ink'
            }`}
          >
            {manifest.recordedByteMismatchCount}
          </div>
        </div>
      </div>

      {/* Sub-navigation Tabs */}
      <div className="border-b border-neutral-border px-5 flex flex-wrap gap-1 bg-ivory/50">
        {(
          [
            { id: 'tree', label: 'Merkle Tree' },
            { id: 'leaves', label: `Evidence Leaves (${leaves.length})` },
            { id: 'verification', label: 'Verification Report' },
            { id: 'comparison', label: 'Diff & Drift Compare' },
            { id: 'proof', label: 'Merkle Inclusion Proof' },
          ] as const
        ).map((tab) => (
          <button
            key={tab.id}
            type="button"
            onClick={() => setActiveSubTab(tab.id)}
            className={`px-3 py-2.5 text-xs font-medium border-b-2 transition-colors cursor-pointer whitespace-nowrap shrink-0 ${
              activeSubTab === tab.id
                ? 'border-ink text-ink'
                : 'border-transparent text-slate hover:text-ink'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Body Content */}
      <div className="p-5">
        {activeSubTab === 'tree' && (
          isLoadingDetail ? (
            <div className="p-8 text-center text-xs text-slate">
              <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-ink" />
              Building Merkle tree levels...
            </div>
          ) : (
            <MerkleTreeVisualizer
              merkleRoot={manifest.merkleRoot}
              leaves={leaves}
              selectedProof={selectedProof}
              loadingProofForId={isLoadingProofForId}
              onSelectLeafProof={(evidenceId) => {
                onInspectProof(evidenceId);
                setActiveSubTab('proof');
              }}
              onCopyHash={(label, value) => void handleCopy(label, value)}
            />
          )
        )}

        {activeSubTab === 'leaves' && (
          <div className="space-y-3">
            {leavesTruncated && (
              <div
                role="alert"
                className="rounded-[4px] border border-amber-300 bg-amber-50 p-3 text-xs text-amber-900"
              >
                Leaf list reached server read cap. Full leaf pagination could not complete.
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-3">
              <input
                type="text"
                value={leafSearch}
                onChange={(e) => setLeafSearch(e.target.value)}
                placeholder="Filter snapshot leaves by filename, evidenceId, or hash..."
                aria-label="Filter snapshot leaves"
                className="w-full sm:w-80 rounded-[4px] border border-neutral-border bg-ivory-elevated px-3 py-1.5 text-xs text-ink placeholder:text-slate focus:border-ink focus:bg-white focus:outline-none"
              />
              <span className="text-[11px] text-slate font-mono">
                Ordered deterministically by UTF-16 evidenceId ({filteredLeaves.length} shown)
              </span>
            </div>

            {isLoadingDetail ? (
              <div className="p-8 text-center text-xs text-slate">
                <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-ink" />
                Loading canonical Merkle leaves...
              </div>
            ) : filteredLeaves.length === 0 ? (
              <div className="rounded-[4px] border border-dashed border-neutral-border p-8 text-center text-xs text-slate">
                {leaves.length === 0
                  ? 'Empty snapshot (0 evidence records sealed; domain-separated empty Merkle root recorded).'
                  : 'No leaves match your filter.'}
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[4px] border border-neutral-border">
                <table className="w-full text-left text-xs border-collapse">
                  <thead className="bg-ivory border-b border-neutral-border text-[11px] font-semibold uppercase tracking-wider text-slate">
                    <tr>
                      <th className="px-3 py-2">#</th>
                      <th className="px-3 py-2">Evidence Record</th>
                      <th className="px-3 py-2">File SHA-256 Digest</th>
                      <th className="px-3 py-2">Canonical Leaf Hash</th>
                      <th className="px-3 py-2">Snapshot Status</th>
                      <th className="px-3 py-2 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border">
                    {filteredLeaves.map((leaf) => {
                      const isProofLoading = isLoadingProofForId === leaf.evidenceId;
                      const isByteChecking = recheckingEvidenceId === leaf.evidenceId;
                      const isExpanded = expandedLeafId === leaf.evidenceId;
                      return (
                        <React.Fragment key={leaf.evidenceId}>
                          <tr className="hover:bg-ivory-elevated/70">
                            <td className="px-3 py-2 font-mono text-[11px] text-slate font-tabular">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedLeafId((cur) =>
                                    cur === leaf.evidenceId ? null : leaf.evidenceId
                                  )
                                }
                                aria-expanded={isExpanded}
                                aria-label={`${isExpanded ? 'Collapse' : 'Expand'} leaf ${leaf.leafIndex} details`}
                                className="inline-flex items-center gap-1 font-mono text-ink hover:text-brass-text cursor-pointer"
                              >
                                {isExpanded ? (
                                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                {leaf.leafIndex}
                              </button>
                            </td>
                            <td className="px-3 py-2">
                              <div className="font-medium text-ink break-all max-w-[220px]">
                                {leaf.canonicalPayload.originalFileName || leaf.evidenceId}
                              </div>
                              <div className="font-mono text-[10px] text-slate">
                                {leaf.evidenceId} · {formatFileSize(leaf.canonicalPayload.fileSizeBytes)}
                                {leaf.canonicalPayload.isArchived ? ' · ARCHIVED' : ''}
                              </div>
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate">
                              {leaf.digestState === 'valid_sha256' ? (
                                <span title={leaf.canonicalPayload.sha256}>
                                  {leaf.canonicalPayload.sha256.slice(0, 14)}...
                                </span>
                              ) : (
                                <span className="text-amber-800 font-semibold">{leaf.digestState}</span>
                              )}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-ink">
                              <span title={leaf.leafHash}>{leaf.leafHash.slice(0, 14)}...</span>
                            </td>
                            <td className="px-3 py-2 text-[11px]">
                              <span className="font-mono uppercase text-slate">
                                {leaf.canonicalPayload.integrityStatus}
                              </span>
                            </td>
                            <td className="px-3 py-2 text-right">
                              <div className="inline-flex items-center gap-1.5">
                                <SecondaryButton
                                  size="sm"
                                  loading={isProofLoading}
                                  onClick={() => {
                                    onInspectProof(leaf.evidenceId);
                                    setActiveSubTab('proof');
                                  }}
                                >
                                  <FileSearch className="h-3.5 w-3.5" aria-hidden="true" />
                                  Proof
                                </SecondaryButton>
                                {canRecheckLiveBytes && leaf.digestState === 'valid_sha256' && (
                                  <SecondaryButton
                                    size="sm"
                                    loading={isByteChecking}
                                    onClick={() => onRecheckLiveBytes(leaf)}
                                  >
                                    <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                                    Check Bytes
                                  </SecondaryButton>
                                )}
                              </div>
                            </td>
                          </tr>
                          {isExpanded && (
                            <tr className="bg-ivory/70">
                              <td colSpan={6} className="px-4 py-3 text-xs">
                                <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
                                  <div className="space-y-2">
                                    <div className="font-semibold text-ink">
                                      Canonical Leaf Cryptographic Digests
                                    </div>
                                    <div className="rounded-[4px] border border-neutral-border bg-white p-2.5 space-y-1.5 font-mono text-[10px]">
                                      <div>
                                        <span className="text-slate">Evidence File SHA-256: </span>
                                        <span className="text-ink break-all">
                                          {leaf.canonicalPayload.sha256}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-slate">Canonical Leaf Hash: </span>
                                        <span className="text-ink break-all">{leaf.leafHash}</span>
                                      </div>
                                      <div>
                                        <span className="text-slate">Category / Review: </span>
                                        <span className="text-ink">
                                          {leaf.canonicalPayload.category} ·{' '}
                                          {leaf.canonicalPayload.reviewStatus}
                                        </span>
                                      </div>
                                      <div>
                                        <span className="text-slate">Linked Transactions: </span>
                                        <span className="text-ink">
                                          {leaf.canonicalPayload.transactionIds.join(', ') || 'None'}
                                        </span>
                                      </div>
                                    </div>
                                  </div>
                                  <div className="space-y-1.5">
                                    <div className="font-semibold text-ink">
                                      Canonical JSON Input (Customer PII Excluded)
                                    </div>
                                    <pre className="max-h-44 overflow-auto rounded-[4px] border border-neutral-border bg-white p-2.5 font-mono text-[10px] text-ink">
                                      {JSON.stringify(leaf.canonicalPayload, null, 2)}
                                    </pre>
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </React.Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}

        {activeSubTab === 'verification' && (
          <div className="space-y-4 text-xs">
            {!verification ? (
              <div className="rounded-[4px] border border-dashed border-neutral-border p-8 text-center space-y-3">
                <p className="text-slate">
                  Run server-side cryptographic verification to recompute every leaf hash, Merkle
                  root, manifest hash, predecessor linkage, and chain head alignment.
                </p>
                <PrimaryButton size="sm" loading={isVerifying} onClick={onVerifyManifest}>
                  <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                  Run Cryptographic Verification
                </PrimaryButton>
              </div>
            ) : (
              <>
                <div
                  className={`rounded-[4px] border p-4 flex flex-wrap items-center justify-between gap-3 ${
                    verification.overallStatus === 'VERIFIED_COMPLETE'
                      ? 'border-green-300 bg-green-50 text-green-950'
                      : verification.overallStatus === 'VERIFIED_WITH_WARNINGS'
                        ? 'border-amber-300 bg-amber-50 text-amber-950'
                        : 'border-red-300 bg-red-50 text-red-950'
                  }`}
                >
                  <div className="flex items-center gap-2.5">
                    {verification.overallStatus === 'INVALID_TAMPERED' ||
                    verification.overallStatus === 'INCOMPLETE_OR_FAILED' ? (
                      <ShieldAlert className="h-5 w-5 shrink-0" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="h-5 w-5 shrink-0" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-display text-sm font-bold">
                        Verification Outcome: {verification.overallStatus}
                      </div>
                      <div className="text-[11px] opacity-90">
                        Verified at {new Date(verification.verifiedAt).toLocaleString()} ·{' '}
                        {verification.observedLeafCount}/{verification.expectedLeafCount} leaves
                      </div>
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-2">
                  {[
                    { label: 'Manifest Hash', ok: verification.manifestHashValid },
                    { label: 'Merkle Root', ok: verification.merkleRootValid },
                    { label: 'Leaf Sequence', ok: verification.leafSequenceValid },
                    { label: 'Chain Predecessor', ok: verification.previousChainLinkValid },
                    { label: 'Chain Head Aligned', ok: verification.chainHeadAligned },
                  ].map((check) => (
                    <div
                      key={check.label}
                      className="rounded-[4px] border border-neutral-border bg-ivory p-2.5"
                    >
                      <div className="text-[10px] text-slate">{check.label}</div>
                      <div
                        className={`mt-0.5 font-mono text-xs font-bold ${
                          check.ok ? 'text-green-800' : 'text-red-700'
                        }`}
                      >
                        {check.ok ? 'VALID' : 'FAILED'}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="space-y-2">
                  <div className="font-semibold text-ink">Verification Findings</div>
                  <ul className="space-y-2">
                    {verification.findings.map((finding, idx) => (
                      <li
                        key={`${finding.code}-${idx}`}
                        className={`rounded-[4px] border p-3 ${
                          finding.severity === 'error'
                            ? 'border-red-300 bg-red-50 text-red-950'
                            : finding.severity === 'warning'
                              ? 'border-amber-300 bg-amber-50 text-amber-950'
                              : finding.severity === 'pass'
                                ? 'border-green-300 bg-green-50 text-green-950'
                                : 'border-neutral-border bg-ivory text-ink'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold">{finding.title}</span>
                          <span className="font-mono text-[10px] uppercase opacity-75">
                            {finding.code}
                          </span>
                        </div>
                        <p className="mt-1 text-[11px] leading-relaxed opacity-90">
                          {finding.detail}
                        </p>
                      </li>
                    ))}
                  </ul>
                </div>
              </>
            )}
          </div>
        )}

        {activeSubTab === 'comparison' && (
          <div className="space-y-5 text-xs">
            {/* Compare Two Sealed Snapshots */}
            <div className="rounded-[4px] border border-neutral-border bg-ivory/70 p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div>
                  <div className="font-semibold text-ink">
                    Compare Snapshot #{manifest.sequenceNumber} Against Another Sealed Snapshot
                  </div>
                  <p className="text-[11px] text-slate">
                    Highlight evidence added, modified, or removed between two immutable snapshots.
                  </p>
                </div>
                {comparableBases.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-2">
                    <label htmlFor="compare-base-manifest" className="sr-only">
                      Base snapshot for comparison
                    </label>
                    <select
                      id="compare-base-manifest"
                      value={selectedBaseId}
                      onChange={(e) => setSelectedBaseId(e.target.value)}
                      className="rounded-[4px] border border-neutral-border bg-white px-2.5 py-1.5 text-xs text-ink"
                    >
                      {comparableBases.map((m) => (
                        <option key={m.manifestId} value={m.manifestId}>
                          Snapshot #{m.sequenceNumber}
                          {m.label ? ` · ${m.label}` : ''}
                        </option>
                      ))}
                    </select>
                    <SecondaryButton
                      size="sm"
                      loading={isComparingSnapshots}
                      disabled={!selectedBaseId}
                      onClick={() => selectedBaseId && onCompareSnapshot(selectedBaseId)}
                    >
                      <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                      Compare Snapshots
                    </SecondaryButton>
                  </div>
                ) : (
                  <span className="text-[11px] text-slate">
                    Seal at least two snapshots to diff across chain checkpoints.
                  </span>
                )}
              </div>

              {snapshotComparison &&
                snapshotComparison.targetManifestId === manifest.manifestId && (
                  <div className="space-y-3 pt-2 border-t border-neutral-border">
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                      <div className="rounded-[4px] border border-neutral-border bg-white p-3">
                        <div className="text-[11px] text-slate">Unchanged Records</div>
                        <div className="font-display text-lg font-bold text-ink font-tabular">
                          {snapshotComparison.unchangedCount}
                        </div>
                      </div>
                      <div className="rounded-[4px] border border-green-200 bg-green-50/50 p-3">
                        <div className="text-[11px] text-green-900">
                          Added in #{snapshotComparison.targetSequenceNumber}
                        </div>
                        <div className="font-display text-lg font-bold text-green-900 font-tabular">
                          {snapshotComparison.addedInTarget.length}
                        </div>
                      </div>
                      <div className="rounded-[4px] border border-amber-200 bg-amber-50/60 p-3">
                        <div className="text-[11px] text-amber-900">Modified Canonical Fields</div>
                        <div className="font-display text-lg font-bold text-amber-900 font-tabular">
                          {snapshotComparison.changedBetweenSnapshots.length}
                        </div>
                      </div>
                      <div className="rounded-[4px] border border-red-200 bg-red-50/50 p-3">
                        <div className="text-[11px] text-red-900">
                          Removed Since #{snapshotComparison.baseSequenceNumber}
                        </div>
                        <div className="font-display text-lg font-bold text-red-900 font-tabular">
                          {snapshotComparison.removedFromBase.length}
                        </div>
                      </div>
                    </div>

                    {snapshotComparison.addedInTarget.length > 0 && (
                      <div className="space-y-1">
                        <div className="font-semibold text-green-900">
                          Added Since Snapshot #{snapshotComparison.baseSequenceNumber} (
                          {snapshotComparison.addedInTarget.length})
                        </div>
                        <ul className="divide-y divide-neutral-border rounded-[4px] border border-green-200 bg-white">
                          {snapshotComparison.addedInTarget.map((item) => (
                            <li key={item.evidenceId} className="p-2.5">
                              <span className="font-medium text-ink">
                                {item.originalFileName || item.evidenceId}
                              </span>{' '}
                              <span className="font-mono text-[10px] text-slate">
                                ({item.evidenceId}) · SHA-256: {item.sha256.slice(0, 14)}...
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {snapshotComparison.changedBetweenSnapshots.length > 0 && (
                      <div className="space-y-1">
                        <div className="font-semibold text-amber-900">
                          Modified Between #{snapshotComparison.baseSequenceNumber} and #
                          {snapshotComparison.targetSequenceNumber} (
                          {snapshotComparison.changedBetweenSnapshots.length})
                        </div>
                        <ul className="divide-y divide-neutral-border rounded-[4px] border border-amber-200 bg-white">
                          {snapshotComparison.changedBetweenSnapshots.map((item) => (
                            <li key={item.evidenceId} className="p-2.5 space-y-0.5">
                              <div className="font-medium text-ink">
                                {item.originalFileName || item.evidenceId}{' '}
                                <span className="font-mono text-[10px] text-slate">
                                  ({item.evidenceId})
                                </span>
                              </div>
                              <div className="font-mono text-[11px] text-amber-900">
                                Changed fields: {item.changedFields?.join(', ') || 'canonical payload'}
                              </div>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {snapshotComparison.removedFromBase.length > 0 && (
                      <div className="space-y-1">
                        <div className="font-semibold text-red-900">
                          Removed Since Snapshot #{snapshotComparison.baseSequenceNumber} (
                          {snapshotComparison.removedFromBase.length})
                        </div>
                        <ul className="divide-y divide-neutral-border rounded-[4px] border border-red-200 bg-white">
                          {snapshotComparison.removedFromBase.map((item) => (
                            <li key={item.evidenceId} className="p-2.5">
                              <span className="font-medium text-ink">
                                {item.originalFileName || item.evidenceId}
                              </span>{' '}
                              <span className="font-mono text-[10px] text-slate">
                                ({item.evidenceId})
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
            </div>

            {/* Compare Against Live Current Vault */}
            {!comparison ? (
              <div className="rounded-[4px] border border-dashed border-neutral-border p-8 text-center space-y-3">
                <p className="text-slate">
                  Compare this sealed snapshot against live workspace Evidence Vault metadata to
                  detect added, missing/deleted, edited, archived, or hash-mismatched files.
                </p>
                <PrimaryButton size="sm" loading={isComparing} onClick={onCompareVault}>
                  <GitCompare className="h-3.5 w-3.5" aria-hidden="true" />
                  Compare Against Current Vault
                </PrimaryButton>
              </div>
            ) : (
              <>
                {comparison.currentVaultScanTruncated && (
                  <div
                    role="alert"
                    className="rounded-[4px] border border-amber-300 bg-amber-50 p-3 text-amber-950"
                  >
                    {comparison.currentVaultScanWarning ||
                      'Live vault scan reached pagination cap; comparison may be partial.'}
                  </div>
                )}

                <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Unchanged Since Snapshot</div>
                    <div className="font-display text-lg font-bold text-ink font-tabular">
                      {comparison.unchangedCount}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Added Since Snapshot</div>
                    <div className="font-display text-lg font-bold text-ink font-tabular">
                      {comparison.addedSinceSnapshot.length}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Changed Metadata / Hash</div>
                    <div className="font-display text-lg font-bold text-amber-900 font-tabular">
                      {comparison.changedSinceSnapshot.length}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Missing / Removed</div>
                    <div className="font-display text-lg font-bold text-red-700 font-tabular">
                      {comparison.removedOrMissingFromVault.length}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Newly Byte-Mismatched</div>
                    <div className="font-display text-lg font-bold text-red-700 font-tabular">
                      {comparison.newlyMismatchedSinceSnapshot.length}
                    </div>
                  </div>
                </div>

                {comparison.changedSinceSnapshot.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-ink">
                      Modified Records Since Snapshot ({comparison.changedSinceSnapshot.length})
                    </div>
                    <ul className="divide-y divide-neutral-border rounded-[4px] border border-neutral-border">
                      {comparison.changedSinceSnapshot.map((item) => (
                        <li key={item.evidenceId} className="p-3 space-y-1">
                          <div className="font-medium text-ink">
                            {item.originalFileName || item.evidenceId}{' '}
                            <span className="font-mono text-[10px] text-slate">
                              ({item.evidenceId})
                            </span>
                          </div>
                          <div className="text-[11px] text-amber-900 font-mono">
                            Changed canonical fields:{' '}
                            {item.changedFields?.join(', ') || 'canonical payload'}
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {comparison.removedOrMissingFromVault.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-red-800">
                      Present in Snapshot but Missing from Current Vault Scope (
                      {comparison.removedOrMissingFromVault.length})
                    </div>
                    <ul className="divide-y divide-neutral-border rounded-[4px] border border-red-200 bg-red-50/40">
                      {comparison.removedOrMissingFromVault.map((item) => (
                        <li key={item.evidenceId} className="p-3">
                          <div className="font-medium text-ink">
                            {item.originalFileName || item.evidenceId}
                          </div>
                          <div className="font-mono text-[10px] text-slate">
                            {item.evidenceId} · Snapshot leaf: {item.snapshotLeafHash?.slice(0, 16)}...
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {comparison.addedSinceSnapshot.length > 0 && (
                  <div className="space-y-1.5">
                    <div className="font-semibold text-ink">
                      Added After Snapshot ({comparison.addedSinceSnapshot.length})
                    </div>
                    <ul className="divide-y divide-neutral-border rounded-[4px] border border-neutral-border">
                      {comparison.addedSinceSnapshot.map((item) => (
                        <li key={item.evidenceId} className="p-3">
                          <div className="font-medium text-ink">
                            {item.originalFileName || item.evidenceId}
                          </div>
                          <div className="font-mono text-[10px] text-slate">
                            {item.evidenceId} · SHA-256: {item.sha256.slice(0, 16)}...
                          </div>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
              </>
            )}
          </div>
        )}

        {activeSubTab === 'proof' && (
          <div className="space-y-4 text-xs">
            {!selectedProof ? (
              <div className="rounded-[4px] border border-dashed border-neutral-border p-8 text-center text-slate">
                Select any leaf row under Evidence Leaves and click <strong>Proof</strong> to
                generate and locally verify its Merkle inclusion proof against root{' '}
                <code className="font-mono text-ink">{manifest.merkleRoot.slice(0, 16)}...</code>.
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3 rounded-[4px] border border-neutral-border bg-ivory p-3.5">
                  <div>
                    <div className="font-semibold text-ink">
                      Inclusion Proof for {selectedProof.canonicalPayload.originalFileName || selectedProof.evidenceId}
                    </div>
                    <div className="font-mono text-[11px] text-slate">
                      Leaf Index {selectedProof.leafIndex} of {selectedProof.leafCount} ·{' '}
                      {selectedProof.siblings.length} sibling proof step(s)
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <SecondaryButton
                      size="sm"
                      onClick={() => void handleCopy('Merkle Proof JSON', JSON.stringify(selectedProof, null, 2))}
                    >
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      Copy Proof
                    </SecondaryButton>
                    <SecondaryButton
                      size="sm"
                      onClick={() =>
                        downloadJsonFile(
                          selectedProof,
                          `proofly-merkle-proof-seq${selectedProof.sequenceNumber}-${selectedProof.evidenceId}.json`
                        )
                      }
                    >
                      <Download className="h-3.5 w-3.5" aria-hidden="true" />
                      Download Proof
                    </SecondaryButton>
                  </div>
                </div>

                {offlineProofCheck && (
                  <div
                    className={`rounded-[4px] border p-3.5 flex items-start gap-2.5 ${
                      offlineProofCheck.valid
                        ? 'border-green-300 bg-green-50 text-green-950'
                        : 'border-red-300 bg-red-50 text-red-950'
                    }`}
                  >
                    {offlineProofCheck.valid ? (
                      <CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    ) : (
                      <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                    )}
                    <div>
                      <div className="font-semibold">
                        {offlineProofCheck.valid
                          ? 'Client-Side Merkle Inclusion Proof Verified'
                          : 'Merkle Inclusion Proof Verification Failed'}
                      </div>
                      <div className="font-mono text-[11px] mt-0.5 break-all">
                        Recomputed Root: {offlineProofCheck.recomputedRoot}
                      </div>
                      {offlineProofCheck.reason && (
                        <div className="mt-1 text-[11px]">{offlineProofCheck.reason}</div>
                      )}
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  <div className="space-y-1.5">
                    <div className="font-semibold text-ink">
                      Sibling Path ({selectedProof.siblings.length} levels)
                    </div>
                    {selectedProof.siblings.length === 0 ? (
                      <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 font-mono text-[11px] text-slate">
                        Single-leaf tree: leafHash equals merkleRoot directly.
                      </div>
                    ) : (
                      <ol className="space-y-1.5">
                        {selectedProof.siblings.map((step, i) => (
                          <li
                            key={`${step.siblingHash}-${i}`}
                            className="rounded-[4px] border border-neutral-border bg-ivory p-2.5 font-mono text-[11px]"
                          >
                            <span className="font-semibold text-brass-text uppercase">
                              Level {i} · Sibling on {step.position}
                            </span>
                            <div className="text-ink break-all mt-0.5">{step.siblingHash}</div>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>

                  <div className="space-y-1.5">
                    <div className="font-semibold text-ink">
                      Canonical Leaf Payload (Customer PII Excluded)
                    </div>
                    <pre className="max-h-72 overflow-auto rounded-[4px] border border-neutral-border bg-ivory p-3 font-mono text-[10px] text-ink">
                      {JSON.stringify(selectedProof.canonicalPayload, null, 2)}
                    </pre>
                  </div>
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </section>
  );
};
