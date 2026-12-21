import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  ArrowRight,
  CheckCircle2,
  Clock,
  FolderLock,
  Plus,
  ReceiptText,
  RotateCcw,
  Settings,
  ShieldAlert,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  createTransaction,
  fetchDashboardSummary,
  fetchRecentTransactionsForDuplicateCheck,
} from '../../services/transactions/transactionService';
import {
  clearDashboardSummaryCache,
  getCachedDashboardSummary,
  setCachedDashboardSummary,
} from '../../services/transactions/dashboardCache';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { resolveDateRangeBounds } from '../../utils/dashboardMetrics';
import { formatMinorCurrency } from '../../utils/money';
import type {
  DashboardDateRangePreset,
  DashboardMetrics,
  TransactionFormInput,
  TransactionRecord,
} from '../../types/transaction';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Select, TextInput } from '../../components/ui/FormControls';
import { TransactionStatusBadge } from '../../components/transactions/StatusBadge';
import { TransactionFormModal } from '../../components/transactions/TransactionFormModal';
import { useToast } from '../../components/ui/Toast';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';

export const DashboardPage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const [datePreset, setDatePreset] = useState<DashboardDateRangePreset>('all');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');

  const [metrics, setMetrics] = useState<DashboardMetrics | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [createOpen, setCreateOpen] = useState(false);
  const [creating, setCreating] = useState(false);
  const [dupCandidates, setDupCandidates] = useState<TransactionRecord[]>([]);

  const bounds = useMemo(
    () => resolveDateRangeBounds(datePreset, customFrom, customTo),
    [datePreset, customFrom, customTo]
  );

  const loadDashboard = useCallback(async (options?: { force?: boolean }) => {
    if (!activeWorkspace) return;
    const cacheKey = {
      workspaceId: activeWorkspace.id,
      dateFrom: bounds.dateFrom,
      dateTo: bounds.dateTo,
    };
    const cached = options?.force ? null : getCachedDashboardSummary(cacheKey);
    if (cached) {
      setMetrics(cached);
      setLoading(false);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const result = await fetchDashboardSummary(cacheKey);
      setCachedDashboardSummary(cacheKey, result);
      setMetrics(result);
    } catch (err) {
      if (!cached) {
        setError(toFriendlyFirestoreMessage(err));
      }
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, bounds.dateFrom, bounds.dateTo]);

  useEffect(() => {
    void loadDashboard();
  }, [loadDashboard]);

  const handleOpenCreate = async () => {
    setCreateOpen(true);
    if (!activeWorkspace) return;
    try {
      const recent = await fetchRecentTransactionsForDuplicateCheck(activeWorkspace.id);
      setDupCandidates(recent);
    } catch {
      setDupCandidates([]);
    }
  };

  const handleCreateTransaction = async (input: TransactionFormInput) => {
    if (!activeWorkspace || !firebaseUser) return;
    setCreating(true);
    try {
      const created = await createTransaction({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || activeMembership?.displayName || 'Member',
        input,
      });
      notify({
        variant: 'success',
        title: `Created ${created.transactionReference}`,
        description: `${created.customerName} recorded in ${activeWorkspace.name}.`,
      });
      clearDashboardSummaryCache(activeWorkspace.id);
      await loadDashboard({ force: true });
    } finally {
      setCreating(false);
    }
  };

  const kpis = metrics
    ? [
        {
          label: 'Total Active Transactions',
          value: metrics.counts.totalTransactions,
          definition: 'Non-archived transactions matching filter window',
          icon: ReceiptText,
          to: '/app/transactions',
        },
        {
          label: 'Completed',
          value: metrics.counts.completedTransactions,
          definition: 'Explicitly marked Completed by workspace operator',
          icon: CheckCircle2,
          to: '/app/transactions?status=completed',
        },
        {
          label: 'Open & Draft',
          value: metrics.counts.pendingTransactions,
          definition: 'Transactions currently in Draft or Open lifecycle',
          icon: Clock,
          to: '/app/transactions?status=open',
        },
        {
          label: 'Disputed',
          value: metrics.counts.disputedTransactions,
          definition: 'Transactions flagged Disputed requiring proof review',
          icon: ShieldAlert,
          to: '/app/transactions?status=disputed',
        },
        {
          label: 'Soft Archived',
          value: metrics.counts.archivedTransactions,
          definition: 'Preserved records excluded from active ledger',
          icon: Archive,
          to: '/app/transactions?archived=archived',
        },
      ]
    : [];

  return (
    <AppShell
      title="Workspace Dashboard"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · ${activeWorkspace.currency} · Scoped server counts`
          : undefined
      }
      actions={
        can('transactions:create') ? (
          <PrimaryButton size="sm" onClick={() => void handleOpenCreate()}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Transaction
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* Date-Range Filter Bar */}
        <section
          aria-label="Dashboard date range controls"
          className="rounded-[6px] border border-neutral-border bg-white p-4 flex flex-wrap items-end justify-between gap-4"
        >
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-48">
              <Select
                label="Order date window"
                value={datePreset}
                onChange={(e) => setDatePreset(e.target.value as DashboardDateRangePreset)}
                options={[
                  { value: 'all', label: 'All recorded dates' },
                  { value: '7d', label: 'Last 7 days' },
                  { value: '30d', label: 'Last 30 days' },
                  { value: '90d', label: 'Last 90 days' },
                  { value: 'custom', label: 'Custom range' },
                ]}
              />
            </div>
            {datePreset === 'custom' && (
              <>
                <div className="w-40">
                  <TextInput
                    label="From"
                    type="date"
                    value={customFrom}
                    onChange={(e) => setCustomFrom(e.target.value)}
                  />
                </div>
                <div className="w-40">
                  <TextInput
                    label="To"
                    type="date"
                    value={customTo}
                    onChange={(e) => setCustomTo(e.target.value)}
                  />
                </div>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SecondaryButton to="/app/transactions" size="sm">
              View All Transactions
            </SecondaryButton>
            <SecondaryButton to="/app/intelligence" size="sm">
              Evidence Intelligence
            </SecondaryButton>
            <SecondaryButton to="/app/transactions?status=disputed" size="sm">
              Review Attention Items
            </SecondaryButton>
            <SecondaryButton to="/app/settings" size="sm">
              <Settings className="h-3.5 w-3.5" aria-hidden="true" />
              Settings
            </SecondaryButton>
          </div>
        </section>

        {/* Error State */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <SecondaryButton size="sm" onClick={() => void loadDashboard()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Loading Skeletons */}
        {loading && !metrics && (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-28 rounded-[6px] border border-neutral-border bg-white p-4 animate-pulse"
              >
                <div className="h-3 w-24 rounded bg-ivory" />
                <div className="mt-4 h-7 w-12 rounded bg-ivory" />
                <div className="mt-3 h-2.5 w-36 rounded bg-ivory" />
              </div>
            ))}
          </div>
        )}

        {/* Primary KPI Cards (Real Firestore Server Counts) */}
        {metrics && (
          <>
            <section aria-label="Transaction metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-4">
              {kpis.map((kpi) => {
                const Icon = kpi.icon;
                return (
                  <Link
                    key={kpi.label}
                    to={kpi.to}
                    className="group rounded-[6px] border border-neutral-border bg-white p-4 transition-colors hover:border-ink"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium text-slate">{kpi.label}</span>
                      <Icon className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                    </div>
                    <div className="mt-3 font-display text-3xl font-bold text-ink font-tabular">
                      {kpi.value}
                    </div>
                    <p className="mt-2 text-[11px] text-slate leading-snug">{kpi.definition}</p>
                  </Link>
                );
              })}
            </section>

            {/* Live Evidence & Checklist Strip + Prompt 07 Honest Complaint Placeholder */}
            <section
              aria-label="Evidence vault and checklist metrics"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4"
            >
              <Link
                to="/app/evidence"
                className="group rounded-[6px] border border-neutral-border bg-white p-4 transition-colors hover:border-ink"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate">Evidence Records</span>
                  <FolderLock className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-3 font-display text-3xl font-bold text-ink font-tabular">
                  {metrics.evidenceCount ?? 0}
                </div>
                <p className="mt-2 text-[11px] text-slate leading-snug">
                  Active workspace files in Evidence Vault with SHA-256 digests.
                </p>
              </Link>

              <Link
                to="/app/checklists"
                className="group rounded-[6px] border border-neutral-border bg-white p-4 transition-colors hover:border-ink"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate">Evidence Completeness</span>
                  <CheckCircle2 className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-3 font-display text-3xl font-bold text-ink font-tabular">
                  {metrics.evidenceCompletenessPercent !== null
                    ? `${metrics.evidenceCompletenessPercent}%`
                    : '—'}
                </div>
                <p className="mt-2 text-[11px] text-slate leading-snug">
                  {metrics.evidenceCompletenessPercent !== null
                    ? 'Verified required proofs completed across initialized checklists.'
                    : 'Initialize checklists on transactions to measure required proof readiness.'}
                </p>
              </Link>

              <Link
                to="/app/checklists"
                className="group rounded-[6px] border border-neutral-border bg-white p-4 transition-colors hover:border-ink"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate">Missing Evidence Alerts</span>
                  <AlertTriangle className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-3 font-display text-3xl font-bold text-ink font-tabular">
                  {metrics.missingEvidenceIndicatorsCount ?? 0}
                </div>
                <p className="mt-2 text-[11px] text-slate leading-snug">
                  Required checklist items currently missing linked evidence completion.
                </p>
              </Link>

              <Link
                to="/app/complaints?status=unresolved"
                className="group rounded-[6px] border border-neutral-border bg-white p-4 transition-colors hover:border-ink"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-medium text-slate">Unresolved Complaints</span>
                  <ShieldAlert className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                </div>
                <div className="mt-3 font-display text-3xl font-bold text-ink font-tabular">
                  {metrics.complaintsModuleReady
                    ? (metrics.unresolvedComplaintsCount ?? 0)
                    : '0'}
                </div>
                <p className="mt-2 text-[11px] text-slate leading-snug">
                  Active complaints in open, under review, or awaiting response status.
                </p>
              </Link>
            </section>

            {/* Honest Empty Workspace Guidance */}
            {metrics.isEmptyWorkspace && (
              <section className="rounded-[6px] border border-neutral-border bg-white p-6 sm:p-8">
                <div className="max-w-2xl">
                  <p className="font-mono text-[11px] uppercase tracking-[0.14em] text-brass-text">
                    Ready for your first record
                  </p>
                  <h2 className="mt-1.5 font-display text-xl font-semibold text-ink">
                    Your workspace ledger has zero transactions so far
                  </h2>
                  <p className="mt-2 text-sm text-slate leading-relaxed">
                    PROOFLY displays only verified workspace records—never synthetic sample rows
                    or invented trends. Create your first transaction to establish a canonical
                    reference, customer details, monetary amount in{' '}
                    <span className="font-mono text-ink">{activeWorkspace?.currency}</span>, and
                    independent payment/delivery lifecycles.
                  </p>
                  <div className="mt-5 flex flex-wrap gap-3">
                    {can('transactions:create') && (
                      <PrimaryButton onClick={() => void handleOpenCreate()}>
                        <Plus className="h-4 w-4" aria-hidden="true" />
                        Create First Transaction
                      </PrimaryButton>
                    )}
                    <SecondaryButton to="/app/settings">
                      Review Workspace Defaults
                    </SecondaryButton>
                  </div>
                </div>
              </section>
            )}

            {/* Recent Transactions + Recent Real Activity */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
              <section className="lg:col-span-2 rounded-[6px] border border-neutral-border bg-white overflow-hidden">
                <div className="flex items-center justify-between border-b border-neutral-border px-5 py-4">
                  <div>
                    <h2 className="font-display text-sm font-semibold text-ink">
                      Recent Transactions
                    </h2>
                    <p className="text-xs text-slate">
                      Bounded query of up to 6 latest active records
                    </p>
                  </div>
                  <Link
                    to="/app/transactions"
                    className="inline-flex items-center gap-1 text-xs font-medium text-ink hover:text-brass-text"
                  >
                    Open ledger
                    <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </Link>
                </div>

                {metrics.recentTransactions.length === 0 ? (
                  <div className="p-6 text-xs text-slate">
                    No active transactions match the selected date window.
                  </div>
                ) : (
                  <div className="divide-y divide-neutral-border">
                    {metrics.recentTransactions.map((tx) => (
                      <Link
                        key={tx.id}
                        to={`/app/transactions/${tx.id}`}
                        className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 hover:bg-ivory-elevated transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-xs font-semibold text-ink">
                              {tx.transactionReference}
                            </span>
                            <TransactionStatusBadge
                              status={tx.transactionStatus}
                              isArchived={tx.isArchived}
                            />
                          </div>
                          <div className="mt-1 text-xs text-slate truncate">
                            {tx.customerName} · {tx.productOrService}
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <div className="font-mono text-xs font-semibold text-ink font-tabular">
                            {formatMinorCurrency(tx.totalAmountMinor, tx.currency)}
                          </div>
                          <div className="mt-0.5 font-mono text-[11px] text-slate">
                            {tx.orderDate}
                          </div>
                        </div>
                      </Link>
                    ))}
                  </div>
                )}
              </section>

              <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
                <div className="border-b border-neutral-border px-5 py-4">
                  <h2 className="font-display text-sm font-semibold text-ink">
                    Recent Workspace Activity
                  </h2>
                  <p className="text-xs text-slate">
                    {isDemoWorkspace(activeWorkspace?.id)
                      ? 'Immutable event entries recorded in visitor demo session'
                      : 'Immutable event entries recorded in Firestore'}
                  </p>
                </div>

                {metrics.recentActivity.length === 0 ? (
                  <div className="p-6 text-xs text-slate">
                    No workspace events recorded yet.
                  </div>
                ) : (
                  <ul className="divide-y divide-neutral-border">
                    {metrics.recentActivity.map((evt) => (
                      <li key={evt.id} className="px-5 py-3 text-xs">
                        <p className="font-medium text-ink leading-snug">{evt.summary}</p>
                        <div className="mt-1 flex items-center justify-between text-[11px] text-slate">
                          <span>{evt.actorName}</span>
                          <span className="font-mono">
                            {evt.createdAt.slice(0, 16).replace('T', ' ')}
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            </div>
          </>
        )}
      </div>

      {activeWorkspace && (
        <TransactionFormModal
          open={createOpen}
          mode="create"
          defaultCurrency={activeWorkspace.currency}
          defaultPrefix={activeWorkspace.referencePrefix}
          defaultCategory={activeWorkspace.defaultTransactionCategory}
          existingTransactionsForDupCheck={dupCandidates}
          saving={creating}
          onClose={() => setCreateOpen(false)}
          onSubmit={handleCreateTransaction}
        />
      )}
    </AppShell>
  );
};
