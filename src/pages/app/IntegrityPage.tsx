import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Copy,
  Download,
  FileCheck,
  FileSpreadsheet,
  Filter,
  GitBranch,
  History,
  Lock,
  RefreshCw,
  Search,
  Shield,
  ShieldAlert,
  ShieldCheck,
  X,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { EvidenceIntegrityChain } from '../../components/evidence/EvidenceIntegrityChain';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../components/ui/Toast';
import type {
  IntegrityCheckRecord,
  IntegrityComparisonState,
  IntegrityLedgerItem,
} from '../../types/integrity';
import {
  fetchIntegrityLedger,
  mapIntegrityStatusToState,
  performEvidenceIntegrityRecheck,
} from '../../services/integrity/integrityService';
import { IntegrityRecheckRequestError } from '../../services/evidence/evidenceService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { downloadIntegrityLedgerCsv } from '../../utils/csvExport';
import { formatFileSize } from '../../utils/evidenceValidation';
import { copyToClipboard } from '../../utils/clipboard';
import { createVittoreIntegrityChainAdapter } from '../../demo/demoAdapters';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';

export const IntegrityPage: React.FC = () => {
  const { activeWorkspace, activeRole, can } = useWorkspace();
  const { userProfile, firebaseUser } = useAuth();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab = searchParams.get('tab') === 'chain' ? 'chain' : 'ledger';

  const setActiveTab = (tab: 'ledger' | 'chain') => {
    if (tab === 'chain') {
      setSearchParams({ tab: 'chain' });
    } else {
      setSearchParams({});
    }
  };

  const [ledger, setLedger] = useState<IntegrityLedgerItem[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [recheckingId, setRecheckingId] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | IntegrityComparisonState>('all');
  const [categoryFilter, setCategoryFilter] = useState('all');

  // Modal State
  const [selectedItem, setSelectedItem] = useState<IntegrityLedgerItem | null>(null);

  const canRecheck = can('evidence:recheck_integrity') || can('evidence:update');

  const demoChainAdapter = React.useMemo(() => {
    if (!activeWorkspace || !isDemoWorkspace(activeWorkspace.id)) return undefined;
    return createVittoreIntegrityChainAdapter({
      role: activeRole ?? 'owner',
      actorUid: firebaseUser?.uid || 'demo_uid_zubair',
      actorName: userProfile?.displayName || firebaseUser?.displayName || 'Zubair (VITTORE)',
    });
  }, [activeWorkspace?.id, activeRole, firebaseUser?.uid, firebaseUser?.displayName, userProfile?.displayName]);

  const loadLedger = async () => {
    if (!activeWorkspace) return;
    setIsLoading(true);
    try {
      const items = await fetchIntegrityLedger(activeWorkspace.id);
      setLedger(items);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Failed to load file integrity ledger.',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadLedger();
  }, [activeWorkspace?.id]);

  useEffect(() => {
    if (!selectedItem) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setSelectedItem(null);
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [selectedItem]);

  const handleRecheckSingle = async (item: IntegrityLedgerItem) => {
    if (!activeWorkspace) return;
    setRecheckingId(item.evidenceId);

    try {
      const fakeEvRecord = {
        id: item.evidenceId,
        workspaceId: activeWorkspace.id,
        originalFileName: item.fileName,
        safeFileName: item.fileName,
        storagePath: item.storagePath,
        fileSizeBytes: item.fileSizeBytes,
        contentType: 'application/octet-stream',
        fileExtension: '',
        category: item.category as any,
        description: '',
        uploadedBy: '',
        uploadedByName: item.uploadedByName,
        uploadedAt: item.uploadedAt,
        updatedAt: item.uploadedAt,
        updatedBy: '',
        transactionIds: item.linkedTransactionIds,
        primaryTransactionId: item.primaryTransactionId,
        reviewStatus: 'verified' as any,
        extractionStatus: 'not_requested' as any,
        integrityStatus: 'pending' as any,
        sha256: item.recordedSha256,
        hashAlgorithm: 'SHA-256' as const,
        hashCalculatedAt: item.hashCalculatedAt,
        lastIntegrityCheckAt: item.lastIntegrityCheckAt,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      };

      const result = await performEvidenceIntegrityRecheck({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser?.uid || 'user',
        actorName: userProfile?.displayName || firebaseUser?.displayName || 'Member',
        evidence: fakeEvRecord,
      });

      const checkedAtIso =
        result.evidence.lastIntegrityCheckAt ?? result.integrityCheck.checkedAt;
      const newCheckRecord: IntegrityCheckRecord = result.integrityCheck;

      setLedger((prev) =>
        prev.map((it) =>
          it.evidenceId === item.evidenceId
            ? {
                ...it,
                currentStatus: result.status,
                lastIntegrityCheckAt: checkedAtIso,
                recheckHistory: [newCheckRecord, ...(it.recheckHistory ?? [])],
              }
            : it
        )
      );
      setSelectedItem((prev) =>
        prev && prev.evidenceId === item.evidenceId
          ? {
              ...prev,
              currentStatus: result.status,
              lastIntegrityCheckAt: checkedAtIso,
              recheckHistory: [newCheckRecord, ...(prev.recheckHistory ?? [])],
            }
          : prev
      );

      if (result.status === 'MATCH') {
        notify({ variant: 'success', title: `SHA-256 matched stored bytes for ${item.fileName}.` });
      } else if (result.status === 'MISMATCH') {
        notify({ variant: 'error', title: `WARNING: SHA-256 mismatch detected for ${item.fileName}!` });
      } else {
        notify({ variant: 'info', title: `Integrity check completed: status is ${result.status}.` });
      }
    } catch (err) {
      if (err instanceof IntegrityRecheckRequestError && err.evidence) {
        const nextStatus = mapIntegrityStatusToState(
          err.evidence.integrityStatus,
          err.evidence.sha256
        );
        const checkedAtIso =
          err.evidence.lastIntegrityCheckAt ?? err.integrityCheck?.checkedAt ?? null;
        const nextHistory = err.integrityCheck
          ? [err.integrityCheck, ...(item.recheckHistory ?? [])]
          : item.recheckHistory;
        setLedger((prev) =>
          prev.map((it) =>
            it.evidenceId === item.evidenceId
              ? {
                  ...it,
                  currentStatus: nextStatus,
                  lastIntegrityCheckAt: checkedAtIso,
                  recheckHistory: err.integrityCheck
                    ? [err.integrityCheck, ...(it.recheckHistory ?? [])]
                    : it.recheckHistory,
                }
              : it
          )
        );
        setSelectedItem((prev) =>
          prev && prev.evidenceId === item.evidenceId
            ? {
                ...prev,
                currentStatus: nextStatus,
                lastIntegrityCheckAt: checkedAtIso,
                recheckHistory: nextHistory,
              }
            : prev
        );
      }
      notify({
        variant: 'error',
        title: err instanceof Error ? err.message : 'Integrity verification failed.',
      });
    } finally {
      setRecheckingId(null);
    }
  };

  const handleExportCsv = () => {
    if (ledger.length === 0) return;
    try {
      downloadIntegrityLedgerCsv(ledger, activeWorkspace?.name || 'Workspace');
      notify({ variant: 'success', title: 'Integrity ledger exported to CSV.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to generate integrity CSV.' });
    }
  };

  const copyHash = async (hash: string) => {
    const ok = await copyToClipboard(hash);
    if (ok) {
      notify({ variant: 'info', title: 'SHA-256 hash copied to clipboard.' });
    } else {
      notify({
        variant: 'error',
        title: 'Unable to copy automatically — open audit details to select the hash.',
      });
    }
  };

  // Metrics
  const totalFiles = ledger.length;
  const matchCount = ledger.filter((i) => i.currentStatus === 'MATCH').length;
  const mismatchCount = ledger.filter((i) => i.currentStatus === 'MISMATCH').length;
  const notCheckedCount = ledger.filter((i) => i.currentStatus === 'NOT_YET_CHECKED').length;
  const unavailableCount = ledger.filter((i) => i.currentStatus === 'UNAVAILABLE').length;

  const filteredLedger = ledger.filter((item) => {
    if (statusFilter !== 'all' && item.currentStatus !== statusFilter) return false;
    if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
    if (search.trim()) {
      const q = search.toLowerCase();
      return (
        item.fileName.toLowerCase().includes(q) ||
        item.recordedSha256.toLowerCase().includes(q) ||
        (item.primaryTransactionId && item.primaryTransactionId.toLowerCase().includes(q))
      );
    }
    return true;
  });

  return (
    <AppShell
      title="Cryptographic File Integrity Ledger"
      subtitle="Immutable SHA-256 baseline verification against stored evidence bytes"
      actions={
        activeTab === 'ledger' ? (
          <div className="flex items-center gap-2">
            <SecondaryButton onClick={loadLedger} size="sm">
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${isLoading ? 'animate-spin' : ''}`} />
              Refresh
            </SecondaryButton>
            {ledger.length > 0 && (
              <SecondaryButton onClick={handleExportCsv} size="sm">
                <FileSpreadsheet className="h-3.5 w-3.5 mr-1" />
                Export CSV
              </SecondaryButton>
            )}
          </div>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* TOP VIEW SWITCHER */}
        <div
          role="tablist"
          aria-label="Integrity verification views"
          className="flex flex-wrap items-center gap-2 border-b border-neutral-border pb-3"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'ledger'}
            onClick={() => setActiveTab('ledger')}
            className={`inline-flex items-center gap-2 rounded-[4px] border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'ledger'
                ? 'border-ink bg-ink text-ivory'
                : 'border-neutral-border bg-white text-ink hover:bg-ivory-elevated'
            }`}
          >
            <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
            File Integrity Ledger
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'chain'}
            onClick={() => setActiveTab('chain')}
            className={`inline-flex items-center gap-2 rounded-[4px] border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
              activeTab === 'chain'
                ? 'border-ink bg-ink text-ivory'
                : 'border-neutral-border bg-white text-ink hover:bg-ivory-elevated'
            }`}
          >
            <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
            Evidence Integrity Chain (Merkle Tree)
          </button>
        </div>

        {activeTab === 'chain' ? (
          <EvidenceIntegrityChain adapter={demoChainAdapter} />
        ) : (
          <>
            {/* DISCLAIMER CALLOUT BANNER */}
            <div className="rounded-[6px] border border-neutral-border bg-ivory p-4 shadow-xs">
              <div className="flex items-start gap-3">
                <Shield className="h-5 w-5 text-brass-text shrink-0 mt-0.5" />
                <div className="text-xs text-slate space-y-1">
                  <div className="font-semibold text-ink">
                    Cryptographic Integrity Scope & Limitations
                  </div>
                  <p className="leading-relaxed">
                    PROOFLY verifies byte-level consistency against recorded SHA-256 hashes calculated at upload.
                    A verified match confirms that stored bytes remain identical to the original file since upload.
                    It does <strong>not</strong> certify external legal authenticity, third-party document authorship, or physical possession.
                  </p>
                </div>
              </div>
            </div>

        {/* CRITICAL MISMATCH ALERT IF ANY EXIST */}
        {mismatchCount > 0 && (
          <div className="rounded-[6px] border border-red-300 bg-red-50 p-4 shadow-xs">
            <div className="flex items-start gap-3">
              <AlertOctagon className="h-5 w-5 text-red-700 shrink-0 mt-0.5" />
              <div className="text-xs text-red-900 space-y-1">
                <div className="font-bold text-red-950">
                  CRITICAL: SHA-256 Digest Mismatch Detected ({mismatchCount} file{mismatchCount > 1 ? 's' : ''})
                </div>
                <p className="leading-relaxed text-red-800">
                  One or more files in your evidence vault have recomputed hashes that differ from their recorded baseline.
                  Inspect the stored files and review activity audit logs immediately before relying on them in dispute or compliance proceedings.
                </p>
              </div>
            </div>
          </div>
        )}

        {/* SUMMARY KPI CARDS */}
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
          <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs">
            <div className="text-[11px] font-medium text-slate">Monitored Files</div>
            <div className="mt-1 font-display text-xl font-bold text-ink">{totalFiles}</div>
          </div>

          <div className="rounded-[6px] border border-green-200 bg-green-50/40 p-3.5 shadow-xs">
            <div className="text-[11px] font-medium text-green-800">Verified Matches</div>
            <div className="mt-1 font-display text-xl font-bold text-green-900">{matchCount}</div>
          </div>

          <div className="rounded-[6px] border border-red-200 bg-red-50/40 p-3.5 shadow-xs">
            <div className="text-[11px] font-medium text-red-800">Mismatches</div>
            <div className="mt-1 font-display text-xl font-bold text-red-900">{mismatchCount}</div>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-3.5 shadow-xs">
            <div className="text-[11px] font-medium text-slate">Unchecked</div>
            <div className="mt-1 font-display text-xl font-bold text-ink">{notCheckedCount}</div>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-3.5 shadow-xs">
            <div className="text-[11px] font-medium text-slate">Unavailable</div>
            <div className="mt-1 font-display text-xl font-bold text-slate">{unavailableCount}</div>
          </div>
        </div>

        {/* FILTER BAR */}
        <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs flex flex-col sm:flex-row gap-3 items-center justify-between">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search file name, SHA-256 digest, transaction..."
              className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated pl-9 pr-3 py-1.5 text-xs text-ink placeholder:text-slate focus:border-ink focus:bg-white focus:outline-none"
            />
          </div>

          <div className="flex items-center gap-2 w-full sm:w-auto">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value as any)}
              className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink"
            >
              <option value="all">All Verification States</option>
              <option value="MATCH">Matches Only</option>
              <option value="MISMATCH">Mismatches Only</option>
              <option value="NOT_YET_CHECKED">Unchecked Only</option>
              <option value="UNAVAILABLE">Unavailable</option>
            </select>

            <select
              value={categoryFilter}
              onChange={(e) => setCategoryFilter(e.target.value)}
              className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink"
            >
              <option value="all">All Categories</option>
              <option value="invoice">Invoice</option>
              <option value="payment_proof">Payment Proof</option>
              <option value="delivery_confirmation">Delivery Confirmation</option>
              <option value="waybill">Waybill</option>
              <option value="contract">Contract</option>
              <option value="other">Other</option>
            </select>
          </div>
        </div>

        {/* LEDGER TABLE */}
        <div className="rounded-[6px] border border-neutral-border bg-white overflow-hidden shadow-xs">
          {isLoading ? (
            <div className="p-12 text-center text-xs text-slate">
              <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-ink" />
              <p className="font-medium text-ink">Loading cryptographic manifest...</p>
            </div>
          ) : filteredLedger.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate">
              <Lock className="h-8 w-8 text-slate/40 mx-auto mb-2" />
              <p className="font-medium text-ink">No evidence files match your search criteria.</p>
              <p className="mt-1">
                Upload files to the Evidence Vault to establish immutable SHA-256 baselines.
              </p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
              <thead className="bg-ivory border-b border-neutral-border text-slate font-medium">
                <tr>
                  <th className="py-2.5 px-3">File Name & Category</th>
                  <th className="py-2.5 px-3">SHA-256 Baseline Digest</th>
                  <th className="py-2.5 px-3">Size & Upload Date</th>
                  <th className="py-2.5 px-3">Last Verified</th>
                  <th className="py-2.5 px-3 text-center">Status</th>
                  <th className="py-2.5 px-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-border/60">
                {filteredLedger.map((item) => {
                  const isRechecking = recheckingId === item.evidenceId;
                  return (
                    <tr key={item.evidenceId} className="hover:bg-ivory/40">
                      {/* Name & Category */}
                      <td className="py-2.5 px-3">
                        <div className="font-medium text-ink max-w-xs truncate">
                          {item.fileName}
                        </div>
                        <div className="flex items-center gap-1.5 mt-0.5">
                          <span className="font-mono text-[10px] uppercase text-brass-text">
                            {item.category.replace(/_/g, ' ')}
                          </span>
                          {item.primaryTransactionId && (
                            <span className="text-[10px] text-slate">
                              · Tx: {item.primaryTransactionId}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* Hash Digest */}
                      <td className="py-2.5 px-3">
                        {item.recordedSha256 ? (
                          <div className="flex items-center gap-1.5">
                            <code className="font-mono text-[11px] text-slate bg-ivory px-1.5 py-0.5 rounded-[2px] border border-neutral-border/60">
                              {item.recordedSha256.slice(0, 16)}...{item.recordedSha256.slice(-8)}
                            </code>
                            <button
                              type="button"
                              onClick={() => copyHash(item.recordedSha256)}
                              className="text-slate hover:text-ink p-1"
                              title="Copy full 64-char SHA-256"
                            >
                              <Copy className="h-3 w-3" />
                            </button>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate italic">None recorded</span>
                        )}
                      </td>

                      {/* Size & Upload */}
                      <td className="py-2.5 px-3 text-slate">
                        <div>{formatFileSize(item.fileSizeBytes)}</div>
                        <div className="text-[10px]">
                          {new Date(item.uploadedAt).toLocaleDateString()} by {item.uploadedByName}
                        </div>
                      </td>

                      {/* Last Checked */}
                      <td className="py-2.5 px-3 text-slate">
                        {item.lastIntegrityCheckAt ? (
                          new Date(item.lastIntegrityCheckAt).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          })
                        ) : (
                          <span className="italic text-slate/70">At upload time</span>
                        )}
                      </td>

                      {/* Status Badge */}
                      <td className="py-2.5 px-3 text-center">
                        {item.currentStatus === 'MATCH' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-green-100 text-green-800 border border-green-200">
                            <CheckCircle2 className="h-3 w-3" />
                            MATCH
                          </span>
                        ) : item.currentStatus === 'MISMATCH' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-red-100 text-red-800 border border-red-200 animate-pulse">
                            <AlertTriangle className="h-3 w-3" />
                            MISMATCH
                          </span>
                        ) : item.currentStatus === 'NOT_YET_CHECKED' ? (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-ivory text-slate border border-neutral-border">
                            <Clock className="h-3 w-3" />
                            RECORDED
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-gray-100 text-gray-600">
                            UNAVAILABLE
                          </span>
                        )}
                      </td>

                      {/* Actions */}
                      <td className="py-2.5 px-3 text-right">
                        <div className="flex items-center justify-end gap-1.5">
                          {canRecheck && item.recordedSha256 && (
                            <button
                              type="button"
                              onClick={() => handleRecheckSingle(item)}
                              disabled={isRechecking}
                              className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] font-medium text-ink hover:bg-ivory shadow-2xs transition-colors disabled:opacity-50"
                              title="Re-read storage object and verify hash"
                            >
                              <RefreshCw className={`h-3 w-3 ${isRechecking ? 'animate-spin' : ''}`} />
                              {isRechecking ? 'Checking...' : 'Re-check'}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => setSelectedItem(item)}
                            className="rounded-[3px] p-1 text-slate hover:text-ink hover:bg-ivory transition-colors"
                            title="View hash audit details"
                          >
                            <History className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            </div>
          )}
        </div>

        {/* AUDIT DETAILS & HISTORY MODAL */}
        {selectedItem && (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-ink/50 p-4"
            onClick={(e) => {
              if (e.target === e.currentTarget) setSelectedItem(null);
            }}
          >
            <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
              <div className="flex items-center justify-between border-b border-neutral-border/60 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-5 w-5 text-brass-text" />
                  <h3 className="font-display text-base font-semibold text-ink">
                    File Cryptographic Audit Record
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedItem(null)}
                  aria-label="Close audit record modal"
                  className="text-slate hover:text-ink p-1 cursor-pointer"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="space-y-3 text-xs">
                <div>
                  <div className="text-[11px] font-medium text-slate">File Name</div>
                  <div className="font-semibold text-ink break-all">{selectedItem.fileName}</div>
                </div>

                <div>
                  <div className="text-[11px] font-medium text-slate">Baseline SHA-256 Digest (Recorded at Upload)</div>
                  <div className="mt-1 flex items-center gap-2 p-2 rounded-[4px] bg-ivory font-mono text-[11px] text-ink break-all border border-neutral-border">
                    <span>{selectedItem.recordedSha256 || 'None recorded'}</span>
                    {selectedItem.recordedSha256 && (
                      <button
                        type="button"
                        onClick={() => void copyHash(selectedItem.recordedSha256)}
                        className="text-slate hover:text-ink shrink-0 ml-auto cursor-pointer"
                        aria-label="Copy SHA-256 digest"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3 p-3 rounded-[4px] bg-ivory-elevated border border-neutral-border">
                  <div>
                    <div className="text-[10px] font-medium text-slate">Storage Path</div>
                    <div className="font-mono text-[10px] text-ink truncate" title={selectedItem.storagePath}>
                      {selectedItem.storagePath}
                    </div>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-slate">File Size</div>
                    <div className="text-ink">{formatFileSize(selectedItem.fileSizeBytes)}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-slate">Uploaded By</div>
                    <div className="text-ink">{selectedItem.uploadedByName}</div>
                  </div>
                  <div>
                    <div className="text-[10px] font-medium text-slate">Current Status</div>
                    <div className="font-bold text-ink">{selectedItem.currentStatus}</div>
                  </div>
                </div>

                {/* Recheck History Log */}
                <div>
                  <div className="text-[11px] font-medium text-slate mb-1.5">
                    Verification Check History ({selectedItem.recheckHistory?.length ?? 0})
                  </div>
                  {!selectedItem.recheckHistory || selectedItem.recheckHistory.length === 0 ? (
                    <p className="rounded-[4px] border border-dashed border-neutral-border bg-ivory/60 px-3 py-2 text-[11px] text-slate">
                      Baseline digest recorded at upload. No subsequent manual re-checks logged yet.
                    </p>
                  ) : (
                    <ul className="max-h-40 overflow-y-auto divide-y divide-neutral-border rounded-[4px] border border-neutral-border bg-ivory/40 text-[11px]">
                      {selectedItem.recheckHistory.map((chk) => (
                        <li
                          key={chk.id}
                          className="px-3 py-2 space-y-1"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <div className="min-w-0">
                              <span
                                className={`font-semibold ${
                                  chk.status === 'MATCH'
                                    ? 'text-green-800'
                                    : chk.status === 'MISMATCH'
                                      ? 'text-red-800'
                                      : 'text-ink'
                                }`}
                              >
                                {chk.status}
                              </span>
                              <span className="text-slate"> · by {chk.checkedByName}</span>
                            </div>
                            <span className="font-mono text-[10px] text-slate shrink-0">
                              {new Date(chk.checkedAt).toLocaleString('en-US', {
                                month: 'short',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                                hour12: false,
                              })}
                            </span>
                          </div>
                          {chk.recomputedSha256 ? (
                            <div className="font-mono text-[10px] text-slate break-all">
                              Recomputed: {chk.recomputedSha256}
                            </div>
                          ) : chk.status === 'UNAVAILABLE' ? (
                            <div className="text-[10px] text-slate italic">
                              {chk.notes || 'Stored file bytes were unavailable in Storage.'}
                            </div>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                <div className="pt-1 text-[11px] text-slate italic leading-relaxed">
                  Cryptographic guarantee: Byte-level SHA-256 equality confirms the file in Firebase Storage has not been altered since initial ingestion.
                </div>
              </div>

              <div className="flex justify-end pt-3 border-t border-neutral-border/60">
                <SecondaryButton onClick={() => setSelectedItem(null)} size="sm">
                  Close Audit Record
                </SecondaryButton>
              </div>
            </div>
          </div>
        )}
          </>
        )}
      </div>
    </AppShell>
  );
};
