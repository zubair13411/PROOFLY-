import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  FlaskConical,
  FolderLock,
  GitBranch,
  GitCompareArrows,
  MessageSquareWarning,
  RotateCcw,
  ScanSearch,
  ShieldAlert,
  X,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  fetchWorkspaceIntelligenceOverview,
  type WorkspaceIntelligenceSnapshot,
} from '../../services/intelligence/intelligenceService';
import {
  confirmMatchingSuggestion,
  rejectMatchingSuggestion,
  runWorkspaceUnlinkedMatchingScan,
} from '../../services/intelligence/matchingService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { RELATIONSHIP_TYPE_LABELS } from '../../utils/relationshipValidation';
import {
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
} from '../../utils/complaintIntelligence';
import type { MissingEvidenceSeverity } from '../../types/intelligence';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { DisputeReadinessSimulator } from '../../components/intelligence/DisputeReadinessSimulator';

const SEV_STYLE: Record<MissingEvidenceSeverity, string> = {
  critical: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  high: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  medium: 'border-neutral-border bg-ivory text-ink',
  low: 'border-neutral-border bg-ivory-elevated text-slate',
};

export const IntelligencePage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const activeTab =
    searchParams.get('tab') === 'simulator' ? 'simulator' : 'overview';
  const paramTransactionId = searchParams.get('transactionId');
  const paramComplaintId = searchParams.get('complaintId');

  const [snapshot, setSnapshot] = useState<WorkspaceIntelligenceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [scanning, setScanning] = useState(false);
  const [busySugId, setBusySugId] = useState<string | null>(null);

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';

  const switchTab = (tab: 'overview' | 'simulator', opts?: { transactionId?: string | null; complaintId?: string | null }) => {
    const next = new URLSearchParams(searchParams);
    if (tab === 'simulator') {
      next.set('tab', 'simulator');
      if (opts?.transactionId !== undefined) {
        if (opts.transactionId) next.set('transactionId', opts.transactionId);
        else next.delete('transactionId');
      }
      if (opts?.complaintId !== undefined) {
        if (opts.complaintId) next.set('complaintId', opts.complaintId);
        else next.delete('complaintId');
      }
    } else {
      next.delete('tab');
    }
    setSearchParams(next, { replace: false });
  };

  const loadIntelligence = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const res = await fetchWorkspaceIntelligenceOverview(activeWorkspace.id);
      setSnapshot(res);
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void loadIntelligence();
  }, [loadIntelligence]);

  const handleScanUnlinked = async () => {
    if (!activeWorkspace || !firebaseUser) return;
    setScanning(true);
    try {
      const res = await runWorkspaceUnlinkedMatchingScan({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName,
      });
      notify({
        variant: 'info',
        title: `Scanned ${res.scannedEvidenceCount} unlinked evidence file(s)`,
        description:
          res.suggestionsFound.length > 0
            ? `${res.suggestionsFound.length} candidate match(es) ready for human review.`
            : 'No new deterministic identifier matches detected.',
      });
      await loadIntelligence();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Scan failed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setScanning(false);
    }
  };

  const actionableMissing =
    snapshot?.missingEvidenceAlerts.filter((a) => a.findingType !== 'recently_resolved') ?? [];

  return (
    <AppShell
      title="Evidence Intelligence"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Deterministic Matching, Missing Proof & Relationship Graph`
          : undefined
      }
      actions={
        can('intelligence:suggest') && activeTab === 'overview' ? (
          <PrimaryButton size="sm" loading={scanning} onClick={() => void handleScanUnlinked()}>
            <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
            Scan Unlinked Evidence
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* Mode Switcher Tabs */}
        <div
          role="tablist"
          aria-label="Intelligence workspace views"
          className="inline-flex items-center gap-1 rounded-[6px] border border-neutral-border bg-white p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'overview'}
            onClick={() => switchTab('overview')}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === 'overview'
                ? 'bg-ink text-ivory'
                : 'text-slate hover:text-ink'
            }`}
          >
            <GitCompareArrows className="h-3.5 w-3.5" aria-hidden="true" />
            Overview &amp; Matching
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'simulator'}
            onClick={() => switchTab('simulator')}
            className={`inline-flex items-center gap-1.5 rounded-[4px] px-3 py-1.5 text-xs font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeTab === 'simulator'
                ? 'bg-ink text-ivory'
                : 'text-slate hover:text-ink'
            }`}
          >
            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
            Dispute Readiness Simulator
          </button>
        </div>

        {activeTab === 'simulator' ? (
          <DisputeReadinessSimulator
            initialTransactionId={paramTransactionId}
            initialComplaintId={paramComplaintId}
            onTargetChange={(txId, cmpId) =>
              switchTab('simulator', { transactionId: txId, complaintId: cmpId })
            }
          />
        ) : (
          <>
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <SecondaryButton size="sm" onClick={() => void loadIntelligence()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Section F: Bounded Intelligence KPIs & Quick Navigation */}
        <section
          aria-label="Evidence intelligence summary counts"
          className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4"
        >
          <a
            href="#section-matching"
            className="rounded-[6px] border border-neutral-border bg-white p-4 hover:border-ink transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Pending Match Review</span>
              <GitCompareArrows className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {snapshot ? snapshot.metrics.pendingMatchingSuggestionsCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              {snapshot ? `${snapshot.metrics.conflictSuggestionsCount} conflict(s)` : 'Bounded server count'}
            </p>
          </a>

          <Link
            to="/app/checklists"
            className="rounded-[6px] border border-neutral-border bg-white p-4 hover:border-ink transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Incomplete Transactions</span>
              <AlertTriangle className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {snapshot ? snapshot.metrics.transactionsWithIncompleteEvidenceCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Out of {snapshot ? snapshot.metrics.inspectedTransactionsCount : 0} inspected recent records
            </p>
          </Link>

          <a
            href="#section-relationships"
            className="rounded-[6px] border border-neutral-border bg-white p-4 hover:border-ink transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Confirmed Relationships</span>
              <GitBranch className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {snapshot ? snapshot.metrics.confirmedRelationshipsCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">Typed cross-record edges</p>
          </a>

          <Link
            to="/app/evidence"
            className="rounded-[6px] border border-neutral-border bg-white p-4 hover:border-ink transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Integrity &amp; Review</span>
              <FolderLock className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {snapshot
                ? snapshot.metrics.evidenceAwaitingReviewCount +
                  snapshot.metrics.evidenceHashMismatchCount
                : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              {snapshot
                ? `${snapshot.metrics.evidenceAwaitingReviewCount} review · ${snapshot.metrics.evidenceHashMismatchCount} SHA-256 mismatch`
                : 'Vault verification queue'}
            </p>
          </Link>

          <Link
            to="/app/complaints?status=unresolved"
            className="rounded-[6px] border border-neutral-border bg-white p-4 hover:border-ink transition-colors"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate">Unresolved Complaints</span>
              <MessageSquareWarning className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {snapshot ? snapshot.metrics.openComplaintsCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">Active buyer complaints</p>
          </Link>
        </section>

        {loading && !snapshot ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
            Running workspace evidence intelligence checks...
          </div>
        ) : (
          snapshot && (
            <>
              {/* Section A: Pending Deterministic Matching Suggestions */}
              <section
                id="section-matching"
                className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
              >
                <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-ink">
                      A. Pending Matching Suggestions ({snapshot.pendingSuggestions.length})
                    </h2>
                    <p className="text-xs text-slate">
                      Deterministic candidate links awaiting human confirmation or rejection (ranked
                      0–100; never auto-linked).
                    </p>
                  </div>
                  <SecondaryButton to="/app/evidence" size="sm">
                    Open Evidence Vault
                  </SecondaryButton>
                </div>

                {snapshot.pendingSuggestions.length === 0 ? (
                  <div className="p-6 text-xs text-slate">
                    No pending deterministic match suggestions. Upload unlinked documents or click
                    &ldquo;Scan Unlinked Evidence&rdquo; above to check for identifier matches.
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-border">
                    {snapshot.pendingSuggestions.map((sug) => {
                      const ev = snapshot.evidenceById[sug.evidenceId];
                      const tx = snapshot.transactionById[sug.candidateTransactionId];
                      return (
                        <li
                          key={sug.id}
                          className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3 text-xs"
                        >
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${
                                  sug.matchingStatus === 'conflict'
                                    ? SEV_STYLE.critical
                                    : SEV_STYLE.high
                                }`}
                              >
                                {sug.matchingStatus.replace('_', ' ')}
                              </span>
                              <span className="font-mono font-semibold text-ink font-tabular">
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
                                {sug.candidateTransactionReference ??
                                  tx?.transactionReference ??
                                  sug.candidateTransactionId}
                              </Link>
                            </div>
                            <p className="text-slate">{sug.explanation}</p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            {can('relationships:confirm') && (
                              <PrimaryButton
                                size="sm"
                                loading={busySugId === sug.id}
                                onClick={async () => {
                                  if (!activeWorkspace || !firebaseUser) return;
                                  setBusySugId(sug.id);
                                  try {
                                    await confirmMatchingSuggestion({
                                      workspaceId: activeWorkspace.id,
                                      suggestion: sug,
                                      actorUid: firebaseUser.uid,
                                      actorName,
                                    });
                                    notify({ variant: 'success', title: 'Confirmed evidence link' });
                                    await loadIntelligence();
                                  } catch (err) {
                                    notify({
                                      variant: 'error',
                                      title: 'Confirm failed',
                                      description: toFriendlyFirestoreMessage(err),
                                    });
                                  } finally {
                                    setBusySugId(null);
                                  }
                                }}
                              >
                                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                                Confirm
                              </PrimaryButton>
                            )}
                            {can('suggestions:reject') && (
                              <SecondaryButton
                                size="sm"
                                loading={busySugId === sug.id}
                                onClick={async () => {
                                  if (!activeWorkspace || !firebaseUser) return;
                                  setBusySugId(sug.id);
                                  try {
                                    await rejectMatchingSuggestion({
                                      workspaceId: activeWorkspace.id,
                                      suggestion: sug,
                                      actorUid: firebaseUser.uid,
                                      actorName,
                                    });
                                    notify({ variant: 'info', title: 'Suggestion dismissed' });
                                    await loadIntelligence();
                                  } catch (err) {
                                    notify({
                                      variant: 'error',
                                      title: 'Dismiss failed',
                                      description: toFriendlyFirestoreMessage(err),
                                    });
                                  } finally {
                                    setBusySugId(null);
                                  }
                                }}
                              >
                                <X className="h-3.5 w-3.5" aria-hidden="true" />
                                Reject
                              </SecondaryButton>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Section B: Missing Evidence Alerts */}
              <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
                <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-ink">
                      B. Missing Evidence Alerts ({actionableMissing.length})
                    </h2>
                    <p className="text-xs text-slate">
                      Sorted by deterministic severity across inspected active transactions.
                    </p>
                  </div>
                  <SecondaryButton to="/app/checklists" size="sm">
                    Filter All Alerts
                  </SecondaryButton>
                </div>

                {actionableMissing.length === 0 ? (
                  <div className="p-6 text-xs text-slate flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 text-[#1F542D]" aria-hidden="true" />
                    No actionable missing evidence alerts across inspected recent transactions.
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-border">
                    {actionableMissing.slice(0, 12).map((alert) => (
                      <li
                        key={alert.id}
                        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span
                              className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${SEV_STYLE[alert.severity]}`}
                            >
                              {alert.severity}
                            </span>
                            <Link
                              to={`/app/transactions/${alert.transactionId}`}
                              className="font-mono font-semibold text-ink hover:underline"
                            >
                              {alert.transactionReference}
                            </Link>
                            <span className="font-medium text-ink">{alert.title}</span>
                          </div>
                          <p className="text-slate">{alert.explanation}</p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <SecondaryButton
                            size="sm"
                            onClick={() =>
                              switchTab('simulator', {
                                transactionId: alert.transactionId,
                                complaintId: null,
                              })
                            }
                          >
                            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                            Simulate
                          </SecondaryButton>
                          <Link
                            to={`/app/transactions/${alert.transactionId}`}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory"
                          >
                            Inspect
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              {/* Section C & D Grid: Confirmed Relationships + Verification Alerts */}
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                <section
                  id="section-relationships"
                  className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
                >
                  <div className="border-b border-neutral-border px-5 py-4">
                    <h2 className="font-display text-sm font-semibold text-ink">
                      C. Confirmed Evidence Relationships ({snapshot.confirmedRelationships.length})
                    </h2>
                    <p className="text-xs text-slate">
                      Recent human-confirmed edges connecting evidence, transactions, and complaints.
                    </p>
                  </div>
                  {snapshot.confirmedRelationships.length === 0 ? (
                    <div className="p-6 text-xs text-slate">
                      No confirmed typed relationships recorded yet. Confirm a match suggestion or
                      add typed relationships from a transaction or evidence inspector.
                    </div>
                  ) : (
                    <ul className="divide-y divide-neutral-border text-xs">
                      {snapshot.confirmedRelationships.slice(0, 10).map((rel) => {
                        const ev = snapshot.evidenceById[rel.sourceEvidenceId];
                        const tx =
                          rel.targetType === 'transaction'
                            ? snapshot.transactionById[rel.targetId]
                            : undefined;
                        return (
                          <li
                            key={rel.id}
                            className="px-5 py-3 flex flex-wrap items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <span className="font-medium text-ink">
                                {ev ? ev.originalFileName : rel.sourceEvidenceId}
                              </span>{' '}
                              <span className="font-mono text-[11px] text-brass-text">
                                [{RELATIONSHIP_TYPE_LABELS[rel.relationshipType]}]
                              </span>{' '}
                              {rel.targetType === 'transaction' ? (
                                <Link
                                  to={`/app/transactions/${rel.targetId}`}
                                  className="font-mono font-semibold text-ink hover:underline"
                                >
                                  {tx ? tx.transactionReference : rel.targetId}
                                </Link>
                              ) : (
                                <span className="font-mono text-ink">{rel.targetId}</span>
                              )}
                            </div>
                            <span className="font-mono text-[11px] text-slate">
                              {rel.createdAt.slice(0, 10)}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </section>

                <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
                  <div className="border-b border-neutral-border px-5 py-4">
                    <h2 className="font-display text-sm font-semibold text-ink">
                      D. Verification &amp; SHA-256 Integrity Alerts
                    </h2>
                    <p className="text-xs text-slate">
                      Files awaiting operator review and any stored byte digest mismatches.
                    </p>
                  </div>
                  <div className="p-5 space-y-3 text-xs">
                    <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3.5 flex items-center justify-between">
                      <div>
                        <div className="font-semibold text-ink">Evidence Awaiting Review</div>
                        <p className="text-slate">
                          Documents still in Pending Review classification status.
                        </p>
                      </div>
                      <span className="font-display text-xl font-bold text-ink font-tabular">
                        {snapshot.metrics.evidenceAwaitingReviewCount}
                      </span>
                    </div>

                    <div
                      className={`rounded-[4px] border p-3.5 flex items-center justify-between ${
                        snapshot.metrics.evidenceHashMismatchCount > 0
                          ? SEV_STYLE.critical
                          : 'border-neutral-border bg-ivory-elevated text-ink'
                      }`}
                    >
                      <div className="flex items-start gap-2">
                        <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
                        <div>
                          <div className="font-semibold">SHA-256 Byte Mismatch Records</div>
                          <p className="opacity-85">
                            Digest checks verify whether stored bytes changed since upload—never
                            legal authenticity.
                          </p>
                        </div>
                      </div>
                      <span className="font-display text-xl font-bold font-tabular">
                        {snapshot.metrics.evidenceHashMismatchCount}
                      </span>
                    </div>

                    <div className="pt-1 flex flex-wrap gap-2">
                      <SecondaryButton to="/app/evidence" size="sm">
                        Inspect Evidence Vault
                      </SecondaryButton>
                      <SecondaryButton to="/app/timeline" size="sm">
                        Open Timeline Hub
                      </SecondaryButton>
                    </div>
                  </div>
                </section>
              </div>

              {/* Section E: Complaint Readiness Summary */}
              <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
                <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-ink">
                      E. Unresolved Complaint Readiness Summary ({snapshot.recentComplaints.length})
                    </h2>
                    <p className="text-xs text-slate">
                      Active complaints needing supporting evidence, linkage, or resolution updates.
                    </p>
                  </div>
                  <SecondaryButton to="/app/complaints" size="sm">
                    Open Complaint Intelligence
                  </SecondaryButton>
                </div>

                {snapshot.recentComplaints.length === 0 ? (
                  <div className="p-6 text-xs text-slate">
                    No unresolved complaints currently open in this workspace.
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-border text-xs">
                    {snapshot.recentComplaints.slice(0, 8).map((cmp) => (
                      <li
                        key={cmp.id}
                        className="px-5 py-3 flex flex-wrap items-center justify-between gap-3"
                      >
                        <div className="min-w-0 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-mono text-[11px] font-semibold uppercase text-ink">
                              {COMPLAINT_STATUS_LABELS[cmp.status]}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{COMPLAINT_PRIORITY_LABELS[cmp.priority]}</span>
                            <span aria-hidden="true">·</span>
                            <span className="font-medium text-ink">{cmp.title}</span>
                          </div>
                          <p className="text-slate">
                            {cmp.transactionReference
                              ? `Linked to ${cmp.transactionReference}`
                              : 'Unlinked complaint'}{' '}
                            · {cmp.linkedEvidenceIds.length} evidence file(s) attached
                          </p>
                        </div>
                        <div className="flex items-center gap-2 shrink-0">
                          <SecondaryButton
                            size="sm"
                            onClick={() =>
                              switchTab('simulator', {
                                transactionId: cmp.transactionId,
                                complaintId: cmp.id,
                              })
                            }
                          >
                            <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                            Simulate
                          </SecondaryButton>
                          <Link
                            to={`/app/complaints?id=${encodeURIComponent(cmp.id)}`}
                            className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory"
                          >
                            Review
                            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </>
          )
        )}
          </>
        )}
      </div>
    </AppShell>
  );
};
