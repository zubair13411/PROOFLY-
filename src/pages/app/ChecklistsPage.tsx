import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckSquare,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  fetchWorkspaceChecklistOverview,
  initializeChecklistFromTemplate,
  type WorkspaceChecklistOverview,
} from '../../services/checklists/checklistService';
import {
  fetchLinkableWorkspaceEvidence,
  fetchUnlinkedWorkspaceEvidence,
} from '../../services/evidence/evidenceService';
import { fetchMatchingSuggestions } from '../../services/intelligence/matchingService';
import { evaluateTransactionMissingEvidence } from '../../utils/missingEvidenceIntelligence';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  EvidenceMatchResult,
  MissingEvidenceAlert,
  MissingEvidenceFindingType,
  MissingEvidenceSeverity,
} from '../../types/intelligence';
import type { TransactionStatus } from '../../types/transaction';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { TransactionStatusBadge } from '../../components/transactions/StatusBadge';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Select, TextInput } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';

const SEVERITY_BADGE: Record<MissingEvidenceSeverity, string> = {
  critical: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  high: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  medium: 'border-neutral-border bg-ivory text-ink',
  low: 'border-neutral-border bg-ivory-elevated text-slate',
};

export const ChecklistsPage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const [overview, setOverview] = useState<WorkspaceChecklistOverview | null>(null);
  const [workspaceEvidence, setWorkspaceEvidence] = useState<EvidenceRecord[]>([]);
  const [unlinkedEvidence, setUnlinkedEvidence] = useState<EvidenceRecord[]>([]);
  const [conflictSuggestions, setConflictSuggestions] = useState<EvidenceMatchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [initializingTxId, setInitializingTxId] = useState<string | null>(null);

  const [sevFilter, setSevFilter] = useState<MissingEvidenceSeverity | 'all'>('all');
  const [findingFilter, setFindingFilter] = useState<MissingEvidenceFindingType | 'actionable'>(
    'actionable'
  );
  const [txStatusFilter, setTxStatusFilter] = useState<TransactionStatus | 'all'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';

  const loadChecklists = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    setError(null);
    try {
      const [res, allEv, unlinkedEv, conflicts] = await Promise.all([
        fetchWorkspaceChecklistOverview(activeWorkspace.id),
        fetchLinkableWorkspaceEvidence(activeWorkspace.id).catch(() => []),
        fetchUnlinkedWorkspaceEvidence(activeWorkspace.id, 20).catch(() => []),
        fetchMatchingSuggestions({
          workspaceId: activeWorkspace.id,
          statusFilter: 'conflict',
          maxItems: 25,
        }).catch(() => []),
      ]);
      setOverview(res);
      setWorkspaceEvidence(allEv);
      setUnlinkedEvidence(unlinkedEv);
      setConflictSuggestions(conflicts);
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void loadChecklists();
  }, [loadChecklists]);

  const missingAlerts = useMemo<MissingEvidenceAlert[]>(() => {
    if (!overview) return [];
    const evMap = new Map<string, EvidenceRecord>();
    for (const ev of [...workspaceEvidence, ...unlinkedEvidence]) evMap.set(ev.id, ev);
    const collected: MissingEvidenceAlert[] = [];

    for (const entry of overview.recentTransactionsChecked) {
      const txEvidence = workspaceEvidence.filter((ev) =>
        ev.transactionIds.includes(entry.transaction.id)
      );
      collected.push(
        ...evaluateTransactionMissingEvidence({
          transaction: entry.transaction,
          checklistItems: entry.items,
          linkedEvidence: txEvidence,
          knownEvidenceById: evMap,
          workspaceUnlinkedEvidence: unlinkedEvidence,
          conflictSuggestions,
        })
      );
    }

    const order: Record<MissingEvidenceSeverity, number> = {
      critical: 0,
      high: 1,
      medium: 2,
      low: 3,
    };
    return collected.sort((a, b) => order[a.severity] - order[b.severity]);
  }, [overview, workspaceEvidence, unlinkedEvidence, conflictSuggestions]);

  const filteredAlerts = useMemo(() => {
    return missingAlerts.filter((a) => {
      if (findingFilter === 'actionable' && a.findingType === 'recently_resolved') return false;
      if (findingFilter !== 'actionable' && a.findingType !== findingFilter) return false;
      if (sevFilter !== 'all' && a.severity !== sevFilter) return false;
      if (txStatusFilter !== 'all' && a.transactionStatus !== txStatusFilter) return false;
      if (dateFrom && a.orderDate < dateFrom) return false;
      if (dateTo && a.orderDate > dateTo) return false;
      return true;
    });
  }, [missingAlerts, findingFilter, sevFilter, txStatusFilter, dateFrom, dateTo]);

  const handleInitTx = async (txId: string, txRef: string, category: Parameters<typeof initializeChecklistFromTemplate>[0]['transactionCategory']) => {
    if (!activeWorkspace || !firebaseUser) return;
    setInitializingTxId(txId);
    try {
      await initializeChecklistFromTemplate({
        workspaceId: activeWorkspace.id,
        transactionId: txId,
        transactionReference: txRef,
        transactionCategory: category,
        actorUid: firebaseUser.uid,
        actorName,
      });
      notify({
        variant: 'success',
        title: `Initialized checklist for ${txRef}`,
      });
      await loadChecklists();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Initialization failed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setInitializingTxId(null);
    }
  };

  return (
    <AppShell
      title="Evidence Checklists & Missing Proof"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Deterministic Completeness Tracking`
          : undefined
      }
      actions={
        <SecondaryButton to="/app/evidence" size="sm">
          Open Evidence Vault
        </SecondaryButton>
      }
    >
      <div className="space-y-6">
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <SecondaryButton size="sm" onClick={() => void loadChecklists()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Deterministic Completeness KPIs */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Required Proofs Completed</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview?.overallProgress.completenessPercent !== null && overview
                ? `${overview.overallProgress.completenessPercent}%`
                : 'Not initialized'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Calculated strictly from verified checklist links
            </p>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Missing Required Items</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.overallProgress.missingRequiredCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Required documents not yet marked completed
            </p>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Linked · Pending Review</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.overallProgress.linkedPendingReviewCount : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Files attached awaiting human checklist completion
            </p>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="text-xs font-medium text-slate">Transactions Needing Proof</div>
            <div className="mt-2 font-display text-2xl font-bold text-ink font-tabular">
              {overview ? overview.transactionsWithMissingRequired.length : '—'}
            </div>
            <p className="mt-1 text-[11px] text-slate">
              Active recent records with missing or uninitialized items
            </p>
          </div>
        </section>

        {/* Transaction Checklist Matrix */}
        <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-sm font-semibold text-ink">
                Recent Transactions Proof Readiness
              </h2>
              <p className="text-xs text-slate">
                Bounded view of up to 25 active transactions and their required evidence items.
              </p>
            </div>
            <SecondaryButton to="/app/transactions" size="sm">
              View All Transactions
            </SecondaryButton>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate">
              Calculating checklist completeness...
            </div>
          ) : !overview || overview.recentTransactionsChecked.length === 0 ? (
            <div className="p-10 text-center max-w-lg mx-auto space-y-3">
              <CheckSquare className="mx-auto h-8 w-8 text-brass-text" aria-hidden="true" />
              <h3 className="font-display text-base font-semibold text-ink">
                No active transactions to check yet
              </h3>
              <p className="text-xs text-slate">
                Create a transaction first, then initialize its category-tailored evidence
                checklist from the transaction detail view or here.
              </p>
              <PrimaryButton to="/app/transactions" size="sm">
                Go to Transactions
              </PrimaryButton>
            </div>
          ) : (
            <div className="divide-y divide-neutral-border">
              {overview.recentTransactionsChecked.map(({ transaction: tx, items, progress }) => (
                <div
                  key={tx.id}
                  className="px-5 py-4 flex flex-wrap items-center justify-between gap-4 hover:bg-ivory-elevated transition-colors"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        to={`/app/transactions/${tx.id}`}
                        className="font-mono text-xs font-semibold text-ink hover:underline"
                      >
                        {tx.transactionReference}
                      </Link>
                      <TransactionStatusBadge
                        status={tx.transactionStatus}
                        isArchived={tx.isArchived}
                      />
                      <span className="rounded-[2px] border border-neutral-border bg-ivory px-1.5 py-0.5 font-mono text-[10px] text-slate capitalize">
                        {tx.transactionCategory.replace('_', ' ')}
                      </span>
                    </div>
                    <div className="text-xs text-slate">
                      {tx.customerName} · {tx.productOrService} · {tx.evidenceCount} linked file(s)
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 shrink-0">
                    {items.length === 0 ? (
                      <>
                        <span className="text-xs text-slate">Checklist not initialized</span>
                        {can('checklists:manage') && (
                          <SecondaryButton
                            size="sm"
                            loading={initializingTxId === tx.id}
                            onClick={() =>
                              void handleInitTx(
                                tx.id,
                                tx.transactionReference,
                                tx.transactionCategory
                              )
                            }
                          >
                            <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                            Initialize Checklist
                          </SecondaryButton>
                        )}
                      </>
                    ) : (
                      <div className="text-right">
                        <div className="font-mono text-xs font-semibold text-ink">
                          {progress.completenessPercent !== null
                            ? `${progress.completenessPercent}% complete`
                            : 'Optional only'}
                        </div>
                        <div className="text-[11px] text-slate">
                          {progress.completedRequired}/{progress.totalRequired} required ·{' '}
                          {progress.missingRequiredCount} missing
                        </div>
                      </div>
                    )}

                    <Link
                      to={`/app/transactions/${tx.id}`}
                      className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory"
                    >
                      Open
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>
        {/* Missing Evidence Intelligence Engine */}
        <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="border-b border-neutral-border px-5 py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-sm font-semibold text-ink">
                  Missing Evidence Intelligence Findings ({filteredAlerts.length})
                </h2>
                <p className="text-xs text-slate">
                  Deterministic detection of missing required proofs, unlinked category matches,
                  archived attachments, and conflicting identifiers.
                </p>
              </div>
              <SecondaryButton to="/app/intelligence" size="sm">
                Open Intelligence Overview
              </SecondaryButton>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
              <Select
                label="Severity"
                value={sevFilter}
                onChange={(e) => setSevFilter(e.target.value as MissingEvidenceSeverity | 'all')}
                options={[
                  { value: 'all', label: 'All severities' },
                  { value: 'critical', label: 'Critical' },
                  { value: 'high', label: 'High' },
                  { value: 'medium', label: 'Medium' },
                  { value: 'low', label: 'Low' },
                ]}
              />
              <Select
                label="Finding Type"
                value={findingFilter}
                onChange={(e) =>
                  setFindingFilter(e.target.value as MissingEvidenceFindingType | 'actionable')
                }
                options={[
                  { value: 'actionable', label: 'All actionable findings' },
                  { value: 'missing_required', label: 'Missing required proof' },
                  { value: 'completed_without_evidence', label: 'Completed without file' },
                  { value: 'evidence_awaiting_linkage', label: 'Evidence awaiting linkage' },
                  { value: 'archived_linked_evidence', label: 'Archived linked evidence' },
                  { value: 'unrelated_transaction_link', label: 'Unrelated transaction link' },
                  { value: 'conflicting_records', label: 'Conflicting records' },
                  { value: 'incomplete_documentation', label: 'Incomplete documentation' },
                  { value: 'recently_resolved', label: 'Recently resolved' },
                ]}
              />
              <Select
                label="Transaction Status"
                value={txStatusFilter}
                onChange={(e) => setTxStatusFilter(e.target.value as TransactionStatus | 'all')}
                options={[
                  { value: 'all', label: 'All transaction states' },
                  { value: 'disputed', label: 'Disputed' },
                  { value: 'open', label: 'Open' },
                  { value: 'completed', label: 'Completed' },
                  { value: 'draft', label: 'Draft' },
                ]}
              />
              <TextInput
                label="Order date from"
                type="date"
                value={dateFrom}
                onChange={(e) => setDateFrom(e.target.value)}
              />
              <TextInput
                label="Order date to"
                type="date"
                value={dateTo}
                onChange={(e) => setDateTo(e.target.value)}
              />
            </div>
          </div>

          {loading ? (
            <div className="p-6 text-xs text-slate">Evaluating missing evidence rules...</div>
          ) : filteredAlerts.length === 0 ? (
            <div className="p-6 text-xs text-slate">
              No missing evidence alerts match your current filters across the inspected
              transactions.
            </div>
          ) : (
            <ul className="divide-y divide-neutral-border">
              {filteredAlerts.map((alert) => (
                <li
                  key={alert.id}
                  className="px-5 py-3.5 flex flex-wrap items-start justify-between gap-3 hover:bg-ivory-elevated transition-colors text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${SEVERITY_BADGE[alert.severity]}`}
                      >
                        {alert.severity}
                      </span>
                      <Link
                        to={`/app/transactions/${alert.transactionId}`}
                        className="font-mono font-semibold text-ink hover:underline"
                      >
                        {alert.transactionReference}
                      </Link>
                      <span className="text-slate" aria-hidden="true">
                        ·
                      </span>
                      <span className="font-medium text-ink">{alert.title}</span>
                    </div>
                    <p className="text-slate">{alert.explanation}</p>
                    <p className="text-[11px] text-slate">
                      <span className="font-medium text-ink">Reason:</span> {alert.severityReason}{' '}
                      <span aria-hidden="true">·</span>{' '}
                      <span className="font-medium text-ink">Next:</span> {alert.recommendedAction}
                    </p>
                  </div>
                  <Link
                    to={`/app/transactions/${alert.transactionId}`}
                    className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory"
                  >
                    Resolve
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </AppShell>
  );
};
