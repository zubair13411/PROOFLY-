import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  CloudUpload,
  Eraser,
  Eye,
  FileText,
  FolderLock,
  GitBranch,
  GitCompareArrows,
  ImageOff,
  Plus,
  RotateCcw,
  ScanSearch,
  Search,
  ShieldAlert,
  UploadCloud,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  fetchEvidenceOverviewCounts,
  isLocalEvidenceRecord,
  queryEvidencePage,
  type EvidenceOverviewSummary,
} from '../../services/evidence/evidenceService';
import { queryTransactionsPage } from '../../services/transactions/transactionService';
import {
  confirmMatchingSuggestion,
  rejectMatchingSuggestion,
  runWorkspaceUnlinkedMatchingScan,
} from '../../services/intelligence/matchingService';
import type { EvidenceMatchResult } from '../../types/intelligence';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import type {
  EvidenceArchivedScope,
  EvidenceCategory,
  EvidenceIntegrityStatus,
  EvidenceQueryFilters,
  EvidenceRecord,
  EvidenceReviewStatus,
  EvidenceSortField,
} from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import { EVIDENCE_CATEGORY_LABELS, formatFileSize } from '../../utils/evidenceValidation';
import {
  EvidenceArtifactOriginBadge,
  EvidenceCategoryBadge,
  EvidenceIntegrityBadge,
  EvidenceReviewBadge,
  RedactionVerificationBadge,
} from '../../components/evidence/EvidenceStatusBadges';
import { EvidenceUploadModal } from '../../components/evidence/EvidenceUploadModal';
import { EvidenceDetailModal } from '../../components/evidence/EvidenceDetailModal';
import { EvidenceImportCenter } from '../../components/evidence/EvidenceImportCenter';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Select, TextInput } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoAssetRepository } from '../../demo/DemoAssetRepository';

const EvidenceRowThumbnail: React.FC<{
  evidence: EvidenceRecord;
  onInspect: () => void;
}> = ({ evidence, onInspect }) => {
  const [failed, setFailed] = useState(false);
  const isImage = evidence.contentType.startsWith('image/');
  const demoUrl =
    isImage && isDemoWorkspace(evidence.workspaceId)
      ? demoAssetRepository.getAssetUrl(evidence.id, evidence.storagePath)
      : null;

  if (!isImage) {
    return <FileText className="h-4 w-4 text-brass-text mt-0.5 shrink-0" aria-hidden="true" />;
  }

  if (!demoUrl || demoUrl === '__UNAVAILABLE_COLD_ARCHIVE__' || failed) {
    return (
      <button
        type="button"
        onClick={onInspect}
        aria-label={`Inspect image ${evidence.originalFileName}`}
        className="flex h-12 w-16 shrink-0 items-center justify-center rounded-[4px] border border-neutral-border bg-ivory text-slate hover:border-ink cursor-pointer"
        title={failed ? 'Image thumbnail failed to load' : 'Click to load preview'}
      >
        <ImageOff className="h-4 w-4" aria-hidden="true" />
      </button>
    );
  }

  return (
    <button
      type="button"
      onClick={onInspect}
      aria-label={`Preview image ${evidence.originalFileName}`}
      className="group relative h-12 w-16 shrink-0 overflow-hidden rounded-[4px] border border-neutral-border bg-ivory cursor-pointer focus-visible:outline-2 focus-visible:outline-brass"
    >
      <img
        src={demoUrl}
        alt={`Thumbnail of ${evidence.originalFileName}`}
        loading="lazy"
        decoding="async"
        onError={() => setFailed(true)}
        className="h-full w-full object-cover transition-transform duration-150 group-hover:scale-105"
      />
    </button>
  );
};

const DEFAULT_FILTERS: EvidenceQueryFilters = {
  search: '',
  category: 'all',
  reviewStatus: 'all',
  integrityStatus: 'all',
  linkedScope: 'all',
  transactionId: '',
  archivedScope: 'active',
  sortField: 'uploadedAt',
  sortDirection: 'desc',
};

export const EvidenceVaultPage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const [filters, setFilters] = useState<EvidenceQueryFilters>(DEFAULT_FILTERS);
  const [searchText, setSearchText] = useState('');
  const [originFilter, setOriginFilter] = useState<'all' | 'originals' | 'redacted'>('all');
  const [items, setItems] = useState<EvidenceRecord[]>([]);
  const [cursor, setCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [overview, setOverview] = useState<EvidenceOverviewSummary | null>(null);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [uploadOpen, setUploadOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [selectedEvidence, setSelectedEvidence] = useState<EvidenceRecord | null>(null);
  const [scanningMatches, setScanningMatches] = useState(false);
  const [scanSuggestions, setScanSuggestions] = useState<EvidenceMatchResult[] | null>(null);
  const [actingSugId, setActingSugId] = useState<string | null>(null);
  const vaultReqIdRef = useRef(0);

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';

  const loadWorkspaceMeta = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      const [overviewRes, txRes] = await Promise.all([
        fetchEvidenceOverviewCounts(activeWorkspace.id),
        queryTransactionsPage({
          workspaceId: activeWorkspace.id,
          filters: {
            search: '',
            transactionStatus: 'all',
            paymentStatus: 'all',
            deliveryStatus: 'all',
            archivedScope: 'active',
            dateFrom: '',
            dateTo: '',
            sortField: 'orderDate',
            sortDirection: 'desc',
          },
          pageSize: 50,
        }),
      ]);
      setOverview(overviewRes);
      setTransactions(txRes.items);
    } catch {
      // Page query handles surface error banner
    }
  }, [activeWorkspace]);

  const loadVault = useCallback(
    async (append = false, nextCursor: QueryDocumentSnapshot<DocumentData> | null = null) => {
      if (!activeWorkspace) return;
      const reqId = ++vaultReqIdRef.current;
      if (append) {
        setLoadingMore(true);
      } else {
        setLoading(true);
        setError(null);
      }

      try {
        const pageRes = await queryEvidencePage({
          workspaceId: activeWorkspace.id,
          filters,
          pageSize: 18,
          cursor: append ? nextCursor : null,
        });

        if (reqId !== vaultReqIdRef.current) return;
        setItems((prev) => (append ? [...prev, ...pageRes.items] : pageRes.items));
        setCursor(pageRes.lastDocSnapshot);
        setHasMore(pageRes.hasMore);
      } catch (err) {
        if (reqId !== vaultReqIdRef.current) return;
        setError(toFriendlyFirestoreMessage(err));
      } finally {
        if (reqId === vaultReqIdRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [activeWorkspace, filters]
  );

  useEffect(() => {
    void loadWorkspaceMeta();
  }, [loadWorkspaceMeta]);

  useEffect(() => {
    void loadVault(false, null);
  }, [loadVault]);

  const filteredItems = useMemo(() => {
    const qText = searchText.trim().toLowerCase();
    return items.filter((item) => {
      if (originFilter === 'originals' && item.isRedactedDerivative) return false;
      if (originFilter === 'redacted' && !item.isRedactedDerivative) return false;
      if (!qText) return true;
      return (
        item.originalFileName.toLowerCase().includes(qText) ||
        item.description.toLowerCase().includes(qText) ||
        item.sha256.toLowerCase().includes(qText) ||
        item.uploadedByName.toLowerCase().includes(qText) ||
        (item.originalEvidenceId ?? '').toLowerCase().includes(qText)
      );
    });
  }, [items, searchText, originFilter]);

  const handleUploaded = (created: EvidenceRecord) => {
    notify({
      variant: 'success',
      title: `Stored ${created.originalFileName}`,
      description:
        created.integrityStatus === 'hash_recorded'
          ? `SHA-256 recorded (${created.sha256.slice(0, 12)}...).`
          : 'Stored in Evidence Vault.',
    });
    void loadVault(false, null);
    void loadWorkspaceMeta();
  };

  const handleEvidenceUpdated = (updated: EvidenceRecord) => {
    setSelectedEvidence(updated);
    setItems((prev) => prev.map((item) => (item.id === updated.id ? updated : item)));
    if (activeWorkspace) {
      void fetchEvidenceOverviewCounts(activeWorkspace.id).then(setOverview).catch(() => {});
    }
  };

  const categoryOptions = [
    { value: 'all', label: 'All categories' },
    ...(Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map((key) => ({
      value: key,
      label: EVIDENCE_CATEGORY_LABELS[key],
    })),
  ];

  const handleRunWorkspaceScan = async () => {
    if (!activeWorkspace || !firebaseUser) return;
    setScanningMatches(true);
    try {
      const res = await runWorkspaceUnlinkedMatchingScan({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName,
      });
      setScanSuggestions(res.suggestionsFound);
      notify({
        variant: 'info',
        title: `Scanned ${res.scannedEvidenceCount} unlinked file(s)`,
        description:
          res.suggestionsFound.length > 0
            ? `${res.suggestionsFound.length} deterministic match candidate(s) await review.`
            : 'No new deterministic identifier matches found.',
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Matching scan failed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setScanningMatches(false);
    }
  };

  return (
    <AppShell
      title="Evidence Vault"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Private Firebase Storage & SHA-256 Records`
          : undefined
      }
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {can('integrity:read') && (
            <SecondaryButton size="sm" to="/app/integrity?tab=chain">
              <GitBranch className="h-3.5 w-3.5" aria-hidden="true" />
              Integrity Chain
            </SecondaryButton>
          )}
          {can('redaction:scan') && (
            <SecondaryButton size="sm" to="/app/redaction">
              <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
              Privacy Redaction
            </SecondaryButton>
          )}
          {can('intelligence:suggest') && (
            <SecondaryButton
              size="sm"
              loading={scanningMatches}
              onClick={() => void handleRunWorkspaceScan()}
            >
              <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
              Scan Unlinked Matches
            </SecondaryButton>
          )}
          {can('evidence:upload') && (
            <>
              <SecondaryButton size="sm" to="/app/offline">
                <CloudUpload className="h-3.5 w-3.5" aria-hidden="true" />
                Offline Capture
              </SecondaryButton>
              <SecondaryButton size="sm" onClick={() => setImportOpen(true)}>
                <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                Import Evidence
              </SecondaryButton>
              <PrimaryButton size="sm" onClick={() => setUploadOpen(true)}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Upload Evidence
              </PrimaryButton>
            </>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {scanSuggestions && scanSuggestions.length > 0 && (
          <section className="rounded-[6px] border border-neutral-border bg-white p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <GitCompareArrows className="h-4 w-4 text-brass-text" aria-hidden="true" />
                <h2 className="font-display text-sm font-semibold text-ink">
                  Deterministic Match Candidates ({scanSuggestions.length})
                </h2>
              </div>
              <SecondaryButton size="sm" onClick={() => setScanSuggestions(null)}>
                Dismiss
              </SecondaryButton>
            </div>
            <ul className="divide-y divide-neutral-border text-xs">
              {scanSuggestions.map((sug) => {
                const ev = items.find((i) => i.id === sug.evidenceId);
                return (
                  <li
                    key={sug.id}
                    className="py-2.5 flex flex-wrap items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-mono font-semibold text-ink">
                          Score {sug.deterministicScore}/100
                        </span>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-ink">
                          {ev ? ev.originalFileName : sug.evidenceId}
                        </span>
                        <span aria-hidden="true">→</span>
                        <Link
                          to={`/app/transactions/${sug.candidateTransactionId}`}
                          className="font-mono font-semibold text-brass-text hover:underline"
                        >
                          {sug.candidateTransactionReference ?? sug.candidateTransactionId}
                        </Link>
                      </div>
                      <p className="mt-0.5 text-slate">{sug.explanation}</p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {can('relationships:confirm') && (
                        <PrimaryButton
                          size="sm"
                          loading={actingSugId === sug.id}
                          onClick={async () => {
                            if (!activeWorkspace || !firebaseUser) return;
                            setActingSugId(sug.id);
                            try {
                              await confirmMatchingSuggestion({
                                workspaceId: activeWorkspace.id,
                                suggestion: sug,
                                actorUid: firebaseUser.uid,
                                actorName,
                              });
                              setScanSuggestions((prev) =>
                                prev ? prev.filter((x) => x.id !== sug.id) : null
                              );
                              notify({ variant: 'success', title: 'Confirmed match link' });
                              void loadVault(false, null);
                            } catch (err) {
                              notify({
                                variant: 'error',
                                title: 'Confirm failed',
                                description: toFriendlyFirestoreMessage(err),
                              });
                            } finally {
                              setActingSugId(null);
                            }
                          }}
                        >
                          Confirm Link
                        </PrimaryButton>
                      )}
                      {can('suggestions:reject') && (
                        <SecondaryButton
                          size="sm"
                          loading={actingSugId === sug.id}
                          onClick={async () => {
                            if (!activeWorkspace || !firebaseUser) return;
                            setActingSugId(sug.id);
                            try {
                              await rejectMatchingSuggestion({
                                workspaceId: activeWorkspace.id,
                                suggestion: sug,
                                actorUid: firebaseUser.uid,
                                actorName,
                              });
                              setScanSuggestions((prev) =>
                                prev ? prev.filter((x) => x.id !== sug.id) : null
                              );
                              notify({ variant: 'info', title: 'Dismissed suggestion' });
                            } catch (err) {
                              notify({
                                variant: 'error',
                                title: 'Dismiss failed',
                                description: toFriendlyFirestoreMessage(err),
                              });
                            } finally {
                              setActingSugId(null);
                            }
                          }}
                        >
                          Reject
                        </SecondaryButton>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </section>
        )}
        {/* Summary Counts Strip (Real getCountFromServer Counts) */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Active Evidence Files</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.totalActiveEvidence : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Non-archived documents stored in workspace vault
            </p>
          </div>
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Pending Review</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.pendingReviewEvidence : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Awaiting operator classification or approval
            </p>
          </div>
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Unlinked Files</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.unlinkedEvidence : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Active files not yet attached to any transaction
            </p>
          </div>
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Integrity Mismatches</span>
              <ShieldAlert className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.mismatchEvidence : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Stored bytes differing from recorded SHA-256
            </p>
          </div>
        </section>

        {/* Search & Filter Controls */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-4 space-y-3">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <div className="lg:col-span-2 relative">
              <TextInput
                label="Search filename, SHA-256, uploader"
                placeholder="Search e.g. invoice.pdf or sha256 prefix..."
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
              />
            </div>
            <Select
              label="Category"
              value={filters.category}
              onChange={(e) =>
                setFilters((f) => ({ ...f, category: e.target.value as EvidenceCategory | 'all' }))
              }
              options={categoryOptions}
            />
            <Select
              label="Review Status"
              value={filters.reviewStatus}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  reviewStatus: e.target.value as EvidenceReviewStatus | 'all',
                }))
              }
              options={[
                { value: 'all', label: 'All statuses' },
                { value: 'pending_review', label: 'Pending Review' },
                { value: 'verified', label: 'Verified' },
                { value: 'rejected', label: 'Rejected' },
              ]}
            />
            <Select
              label="Integrity"
              value={filters.integrityStatus}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  integrityStatus: e.target.value as EvidenceIntegrityStatus | 'all',
                }))
              }
              options={[
                { value: 'all', label: 'All digests' },
                { value: 'hash_recorded', label: 'Hash Recorded' },
                { value: 'hash_matches', label: 'Hash Matches' },
                { value: 'hash_mismatch', label: 'Hash Mismatch' },
                { value: 'unavailable', label: 'Unavailable' },
              ]}
            />
            <Select
              label="Archive Scope"
              value={filters.archivedScope}
              onChange={(e) =>
                setFilters((f) => ({
                  ...f,
                  archivedScope: e.target.value as EvidenceArchivedScope,
                }))
              }
              options={[
                { value: 'active', label: 'Active files' },
                { value: 'archived', label: 'Archived files' },
                { value: 'all', label: 'All files' },
              ]}
            />
          </div>

          <div className="flex flex-wrap items-end justify-between gap-3 pt-1">
            <div className="flex flex-wrap items-end gap-3">
              <div className="w-44">
                <Select
                  label="Linkage"
                  value={filters.linkedScope}
                  onChange={(e) =>
                    setFilters((f) => ({
                      ...f,
                      linkedScope: e.target.value as EvidenceQueryFilters['linkedScope'],
                    }))
                  }
                  options={[
                    { value: 'all', label: 'All records' },
                    { value: 'linked', label: 'Linked to transactions' },
                    { value: 'unlinked', label: 'Unlinked only' },
                  ]}
                />
              </div>
              <div className="w-44">
                <Select
                  label="Artifact Origin"
                  value={originFilter}
                  onChange={(e) =>
                    setOriginFilter(e.target.value as 'all' | 'originals' | 'redacted')
                  }
                  options={[
                    { value: 'all', label: 'All artifacts' },
                    { value: 'originals', label: 'Original evidence only' },
                    { value: 'redacted', label: 'Redacted derivatives only' },
                  ]}
                />
              </div>
              <div className="w-44">
                <Select
                  label="Sort by"
                  value={filters.sortField}
                  onChange={(e) =>
                    setFilters((f) => ({ ...f, sortField: e.target.value as EvidenceSortField }))
                  }
                  options={[
                    { value: 'uploadedAt', label: 'Upload date' },
                    { value: 'fileSizeBytes', label: 'File size' },
                    { value: 'originalFileName', label: 'Filename' },
                  ]}
                />
              </div>
            </div>
            <SecondaryButton
              size="sm"
              onClick={() => {
                setSearchText('');
                setOriginFilter('all');
                setFilters(DEFAULT_FILTERS);
              }}
            >
              Reset Filters
            </SecondaryButton>
          </div>
        </section>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <SecondaryButton size="sm" onClick={() => void loadVault(false, null)}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Vault Table */}
        <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          {loading ? (
            <div className="p-8 text-center text-xs text-slate">
              Loading workspace Evidence Vault...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-10 text-center max-w-lg mx-auto space-y-3">
              <FolderLock className="mx-auto h-8 w-8 text-brass-text" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                No evidence records match this view
              </h2>
              <p className="text-xs text-slate leading-relaxed">
                Upload PDFs, receipts, courier waybills, delivery photos, or CSV logs. PROOFLY
                records a SHA-256 byte digest on upload and keeps files strictly isolated inside
                your workspace.
              </p>
              {can('evidence:upload') && (
                <div className="pt-1 flex flex-wrap items-center justify-center gap-2">
                  <SecondaryButton size="sm" onClick={() => setImportOpen(true)}>
                    <UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />
                    Import Multiple Files
                  </SecondaryButton>
                  <PrimaryButton size="sm" onClick={() => setUploadOpen(true)}>
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                    Upload Single Evidence
                  </PrimaryButton>
                </div>
              )}
            </div>
          ) : (
            <>
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="border-b border-neutral-border bg-ivory text-[11px] font-semibold uppercase tracking-wider text-slate">
                    <tr>
                      <th className="px-3 py-2.5">File</th>
                      <th className="px-2.5 py-2.5">Category</th>
                      <th className="px-2.5 py-2.5">Transactions</th>
                      <th className="px-2.5 py-2.5">Review</th>
                      <th className="px-2.5 py-2.5">Integrity</th>
                      <th className="px-2.5 py-2.5">Uploaded</th>
                      <th className="px-3 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border">
                    {filteredItems.map((ev) => (
                      <tr
                        key={ev.id}
                        className="hover:bg-ivory-elevated transition-colors"
                      >
                        <td className="px-3 py-3 max-w-[270px]">
                          <div className="flex items-start gap-2.5">
                            <EvidenceRowThumbnail
                              evidence={ev}
                              onInspect={() => setSelectedEvidence(ev)}
                            />
                            <div className="min-w-0 space-y-1">
                              <button
                                type="button"
                                onClick={() => setSelectedEvidence(ev)}
                                className="font-medium text-ink hover:underline text-left break-all cursor-pointer"
                              >
                                {ev.originalFileName}
                              </button>
                              <div className="flex flex-wrap items-center gap-1.5">
                                <EvidenceArtifactOriginBadge
                                  isRedactedDerivative={ev.isRedactedDerivative}
                                  redactionVersion={ev.redactionVersion ?? undefined}
                                />
                                {ev.isRedactedDerivative && ev.redactionVerificationStatus && (
                                  <RedactionVerificationBadge
                                    status={ev.redactionVerificationStatus}
                                  />
                                )}
                                {isLocalEvidenceRecord(ev) && (
                                  <span
                                    title="Saved locally in this browser for your account (not synced across devices)."
                                    className="rounded-[2px] border border-neutral-border bg-ivory px-1.5 py-0.5 font-mono text-[10px] uppercase tracking-wider text-slate"
                                  >
                                    Local
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] text-slate">
                                {formatFileSize(ev.fileSizeBytes)} · .{ev.fileExtension}
                                {ev.isRedactedDerivative && ev.originalEvidenceId
                                  ? ` · Derived from ${ev.originalEvidenceId}`
                                  : ''}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-2.5 py-3">
                          <EvidenceCategoryBadge category={ev.category} />
                        </td>
                        <td className="px-2.5 py-3">
                          {ev.transactionIds.length === 0 ? (
                            <span className="text-slate">Unlinked</span>
                          ) : (
                            <div className="flex flex-wrap gap-1">
                              {ev.transactionIds.slice(0, 2).map((txId) => {
                                const tx = transactions.find((t) => t.id === txId);
                                return (
                                  <Link
                                    key={txId}
                                    to={`/app/transactions/${txId}`}
                                    className="rounded-[2px] border border-neutral-border bg-ivory px-1.5 py-0.5 font-mono text-[10px] text-ink hover:border-ink whitespace-nowrap"
                                  >
                                    {tx ? tx.transactionReference : txId}
                                  </Link>
                                );
                              })}
                              {ev.transactionIds.length > 2 && (
                                <span className="font-mono text-[10px] text-slate">
                                  +{ev.transactionIds.length - 2}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="px-2.5 py-3">
                          <EvidenceReviewBadge status={ev.reviewStatus} />
                        </td>
                        <td className="px-2.5 py-3">
                          <div className="space-y-1">
                            <EvidenceIntegrityBadge status={ev.integrityStatus} />
                            {ev.sha256 && (
                              <div className="font-mono text-[10px] text-slate whitespace-nowrap">
                                {ev.sha256.slice(0, 12)}...
                              </div>
                            )}
                          </div>
                        </td>
                        <td className="px-2.5 py-3">
                          <div className="font-mono text-[11px] text-ink whitespace-nowrap">
                            {ev.uploadedAt.slice(0, 10)}
                          </div>
                          <div className="text-[11px] text-slate truncate max-w-[96px]">
                            {ev.uploadedByName}
                          </div>
                        </td>
                        <td className="px-3 py-3 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            {can('redaction:scan') && !ev.isArchived && (
                              <SecondaryButton
                                size="sm"
                                to={`/app/redaction?evidenceId=${encodeURIComponent(ev.id)}`}
                              >
                                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                                Redact
                              </SecondaryButton>
                            )}
                            <SecondaryButton
                              size="sm"
                              onClick={() => setSelectedEvidence(ev)}
                            >
                              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                              Inspect
                            </SecondaryButton>
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {hasMore && (
                <div className="border-t border-neutral-border bg-ivory-elevated p-4 text-center">
                  <SecondaryButton
                    size="sm"
                    loading={loadingMore}
                    onClick={() => void loadVault(true, cursor)}
                  >
                    <Search className="h-3.5 w-3.5" aria-hidden="true" />
                    Load More Evidence
                  </SecondaryButton>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {activeWorkspace && firebaseUser && (
        <>
          <EvidenceUploadModal
            open={uploadOpen}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            availableTransactions={transactions}
            onClose={() => setUploadOpen(false)}
            onUploaded={handleUploaded}
          />
          <EvidenceImportCenter
            open={importOpen}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            canSuggestMatching={can('intelligence:suggest')}
            onClose={() => setImportOpen(false)}
            onBatchComplete={(importedCount) => {
              if (importedCount > 0) {
                notify({
                  variant: 'success',
                  title: `Imported ${importedCount} evidence file(s)`,
                  description: 'Files are now registered in the Evidence Vault.',
                });
                void loadVault(false, null);
                void loadWorkspaceMeta();
              }
            }}
          />
          <EvidenceDetailModal
            open={Boolean(selectedEvidence)}
            evidence={selectedEvidence}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            transactions={transactions}
            canUpdate={can('evidence:update')}
            canLink={can('evidence:link')}
            canRecheck={can('evidence:recheck_integrity')}
            canArchive={can('evidence:archive')}
            canRestore={can('evidence:restore')}
            onClose={() => setSelectedEvidence(null)}
            onUpdated={handleEvidenceUpdated}
          />
        </>
      )}
    </AppShell>
  );
};
