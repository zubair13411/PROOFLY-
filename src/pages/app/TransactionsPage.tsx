import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  Archive,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  Eye,
  Plus,
  RotateCcw,
  Search,
  SlidersHorizontal,
  X,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  archiveTransaction,
  createTransaction,
  fetchRecentTransactionsForDuplicateCheck,
  fetchTransactionActivityEvents,
  queryTransactionsPage,
  restoreTransaction,
  updateTransaction,
} from '../../services/transactions/transactionService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { formatMinorCurrency } from '../../utils/money';
import type {
  ArchivedScope,
  DeliveryStatus,
  PaymentStatus,
  TransactionFormInput,
  TransactionQueryFilters,
  TransactionRecord,
  TransactionSortDirection,
  TransactionSortField,
  TransactionStatus,
  WorkspaceActivityEvent,
} from '../../types/transaction';
import {
  DELIVERY_STATUS_META,
  PAYMENT_STATUS_META,
  TRANSACTION_STATUS_META,
} from '../../utils/transactionStatus';
import { computeTransactionAging } from '../../utils/transactionLifecycle';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Select, TextInput } from '../../components/ui/FormControls';
import {
  DeliveryStatusBadge,
  PaymentStatusBadge,
  TransactionStatusBadge,
} from '../../components/transactions/StatusBadge';
import { TransactionFormModal } from '../../components/transactions/TransactionFormModal';
import { ArchiveConfirmModal } from '../../components/transactions/ArchiveConfirmModal';
import {
  fetchEvidenceForTransaction,
  fetchLinkableWorkspaceEvidence,
  linkEvidenceToTransaction,
  unlinkEvidenceFromTransaction,
} from '../../services/evidence/evidenceService';
import { getTransactionChecklist } from '../../services/checklists/checklistService';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import { TransactionDetailView } from '../../components/transactions/TransactionDetailView';
import { EvidenceUploadModal } from '../../components/evidence/EvidenceUploadModal';
import { EvidenceDetailModal } from '../../components/evidence/EvidenceDetailModal';
import { useToast } from '../../components/ui/Toast';

const PAGE_SIZE = 15;

export const TransactionsPage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [filters, setFilters] = useState<TransactionQueryFilters>(() => ({
    search: '',
    transactionStatus:
      (searchParams.get('status') as TransactionStatus | null) ?? 'all',
    paymentStatus: 'all',
    deliveryStatus: 'all',
    archivedScope:
      (searchParams.get('archived') as ArchivedScope | null) ?? 'active',
    dateFrom: '',
    dateTo: '',
    sortField: 'orderDate',
    sortDirection: 'desc',
  }));

  const [cursorStack, setCursorStack] = useState<(QueryDocumentSnapshot<DocumentData> | null)[]>([
    null,
  ]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [searchText, setSearchText] = useState('');
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const queryReqIdRef = useRef(0);

  // Modals & Detail Drawer
  const [formOpen, setFormOpen] = useState(() => searchParams.get('create') === '1');
  const [formMode, setFormMode] = useState<'create' | 'edit'>('create');
  const [editingTx, setEditingTx] = useState<TransactionRecord | null>(null);
  const [savingForm, setSavingForm] = useState(false);
  const [dupCandidates, setDupCandidates] = useState<TransactionRecord[]>([]);

  const [archiveTarget, setArchiveTarget] = useState<{
    tx: TransactionRecord;
    mode: 'archive' | 'restore';
  } | null>(null);
  const [archiving, setArchiving] = useState(false);

  const [drawerTx, setDrawerTx] = useState<TransactionRecord | null>(null);
  const [drawerEvents, setDrawerEvents] = useState<WorkspaceActivityEvent[]>([]);
  const [drawerEvidence, setDrawerEvidence] = useState<EvidenceRecord[]>([]);
  const [drawerLinkableEvidence, setDrawerLinkableEvidence] = useState<EvidenceRecord[]>([]);
  const [drawerChecklist, setDrawerChecklist] = useState<ChecklistItemRecord[]>([]);
  const [loadingDrawerEvents, setLoadingDrawerEvents] = useState(false);
  const [drawerUploadOpen, setDrawerUploadOpen] = useState(false);
  const [drawerInspectEvidence, setDrawerInspectEvidence] = useState<EvidenceRecord | null>(null);

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';
  const activeCursor = cursorStack[pageIndex] ?? null;

  const loadTransactions = useCallback(async () => {
    if (!activeWorkspace) return;
    const reqId = ++queryReqIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const page = await queryTransactionsPage({
        workspaceId: activeWorkspace.id,
        filters,
        pageSize: PAGE_SIZE,
        cursor: activeCursor,
      });
      if (reqId !== queryReqIdRef.current) return;
      setTransactions(page.items);
      setHasMore(page.hasMore);
      setNextCursor(page.lastDocSnapshot);
    } catch (err) {
      if (reqId !== queryReqIdRef.current) return;
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      if (reqId === queryReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeWorkspace, filters, activeCursor]);

  useEffect(() => {
    void loadTransactions();
  }, [loadTransactions]);

  useEffect(() => {
    if (!drawerTx) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !drawerUploadOpen && !drawerInspectEvidence && !formOpen && !archiveTarget) {
        setDrawerTx(null);
      }
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [drawerTx, drawerUploadOpen, drawerInspectEvidence, formOpen, archiveTarget]);

  const displayedTransactions = useMemo(() => {
    const qText = searchText.trim().toLowerCase();
    if (!qText) return transactions;
    return transactions.filter(
      (tx) =>
        tx.transactionReference.toLowerCase().includes(qText) ||
        tx.customerName.toLowerCase().includes(qText) ||
        tx.productOrService.toLowerCase().includes(qText) ||
        (tx.customerEmail ?? '').toLowerCase().includes(qText)
    );
  }, [transactions, searchText]);

  const resetPaginationAndUpdate = (patch: Partial<TransactionQueryFilters>) => {
    setCursorStack([null]);
    setPageIndex(0);
    setFilters((prev) => ({ ...prev, ...patch }));
  };

  const handleResetAllFilters = () => {
    setSearchParams({});
    setSearchText('');
    setCursorStack([null]);
    setPageIndex(0);
    setFilters({
      search: '',
      transactionStatus: 'all',
      paymentStatus: 'all',
      deliveryStatus: 'all',
      archivedScope: 'active',
      dateFrom: '',
      dateTo: '',
      sortField: 'orderDate',
      sortDirection: 'desc',
    });
  };

  const handleNextPage = () => {
    if (!hasMore || !nextCursor) return;
    const nextIdx = pageIndex + 1;
    setCursorStack((prev) => {
      const updated = prev.slice(0, nextIdx);
      updated.push(nextCursor);
      return updated;
    });
    setPageIndex(nextIdx);
  };

  const handlePrevPage = () => {
    if (pageIndex === 0) return;
    setPageIndex((i) => Math.max(0, i - 1));
  };

  const loadDuplicateCandidates = async () => {
    if (!activeWorkspace) return;
    try {
      const recent = await fetchRecentTransactionsForDuplicateCheck(activeWorkspace.id);
      setDupCandidates(recent);
    } catch {
      setDupCandidates([]);
    }
  };

  const openCreateModal = () => {
    setFormMode('create');
    setEditingTx(null);
    setFormOpen(true);
    void loadDuplicateCandidates();
  };

  const openEditModal = (tx: TransactionRecord) => {
    setFormMode('edit');
    setEditingTx(tx);
    setFormOpen(true);
    void loadDuplicateCandidates();
  };

  const openDetailDrawer = async (tx: TransactionRecord) => {
    setDrawerTx(tx);
    if (!activeWorkspace) return;
    setLoadingDrawerEvents(true);
    try {
      const [events, evList, allEv, chkList] = await Promise.all([
        fetchTransactionActivityEvents(activeWorkspace.id, tx.id),
        fetchEvidenceForTransaction(activeWorkspace.id, tx.id).catch(() => []),
        fetchLinkableWorkspaceEvidence(activeWorkspace.id).catch(() => []),
        getTransactionChecklist(activeWorkspace.id, tx.id).catch(() => []),
      ]);
      setDrawerEvents(events);
      setDrawerEvidence(evList);
      setDrawerLinkableEvidence(allEv.filter((e) => !e.transactionIds.includes(tx.id)));
      setDrawerChecklist(chkList);
    } catch {
      setDrawerEvents([]);
      setDrawerEvidence([]);
      setDrawerLinkableEvidence([]);
      setDrawerChecklist([]);
    } finally {
      setLoadingDrawerEvents(false);
    }
  };

  const handleFormSubmit = async (input: TransactionFormInput) => {
    if (!activeWorkspace || !firebaseUser) return;
    setSavingForm(true);
    const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';
    try {
      if (formMode === 'create') {
        const created = await createTransaction({
          workspaceId: activeWorkspace.id,
          actorUid: firebaseUser.uid,
          actorName,
          input,
        });
        notify({
          variant: 'success',
          title: `Created ${created.transactionReference}`,
        });
      } else if (editingTx) {
        const updated = await updateTransaction({
          workspaceId: activeWorkspace.id,
          actorUid: firebaseUser.uid,
          actorName,
          existing: editingTx,
          input,
        });
        if (drawerTx?.id === updated.id) {
          setDrawerTx(updated);
          const events = await fetchTransactionActivityEvents(activeWorkspace.id, updated.id);
          setDrawerEvents(events);
        }
        notify({
          variant: 'success',
          title: `Updated ${updated.transactionReference}`,
        });
      }
      await loadTransactions();
    } finally {
      setSavingForm(false);
    }
  };

  const handleArchiveOrRestoreConfirm = async () => {
    if (!archiveTarget || !activeWorkspace || !firebaseUser) return;
    setArchiving(true);
    const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';
    try {
      const updated =
        archiveTarget.mode === 'archive'
          ? await archiveTransaction({
              workspaceId: activeWorkspace.id,
              actorUid: firebaseUser.uid,
              actorName,
              transaction: archiveTarget.tx,
            })
          : await restoreTransaction({
              workspaceId: activeWorkspace.id,
              actorUid: firebaseUser.uid,
              actorName,
              transaction: archiveTarget.tx,
            });

      if (drawerTx?.id === updated.id) {
        setDrawerTx(updated);
        const events = await fetchTransactionActivityEvents(activeWorkspace.id, updated.id);
        setDrawerEvents(events);
      }

      notify({
        variant: 'success',
        title:
          archiveTarget.mode === 'archive'
            ? `Archived ${updated.transactionReference}`
            : `Restored ${updated.transactionReference}`,
      });
      setArchiveTarget(null);
      await loadTransactions();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Action could not be completed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setArchiving(false);
    }
  };

  return (
    <AppShell
      title="Transactions Ledger"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Cursor-paginated (${PAGE_SIZE} per page)`
          : undefined
      }
      actions={
        can('transactions:create') ? (
          <PrimaryButton size="sm" onClick={openCreateModal}>
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Transaction
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Search & Multi-Facet Filter Controls */}
        <section
          aria-label="Transaction search and filters"
          className="rounded-[6px] border border-neutral-border bg-white p-4 space-y-4"
        >
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 min-w-[240px]">
              <TextInput
                label="Search current page (Reference, Customer, Email, Product)"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                placeholder="Search e.g. TX-2026 or Maya Chen..."
              />
            </div>
            <div className="flex items-center gap-2">
              <SecondaryButton size="sm" onClick={handleResetAllFilters}>
                <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                Reset Filters
              </SecondaryButton>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-6 gap-3">
            <Select
              label="Lifecycle Status"
              value={filters.transactionStatus}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  transactionStatus: e.target.value as TransactionStatus | 'all',
                })
              }
              options={[
                { value: 'all', label: 'All lifecycle states' },
                ...(Object.keys(TRANSACTION_STATUS_META) as TransactionStatus[]).map((s) => ({
                  value: s,
                  label: TRANSACTION_STATUS_META[s].label,
                })),
              ]}
            />
            <Select
              label="Payment Status"
              value={filters.paymentStatus}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  paymentStatus: e.target.value as PaymentStatus | 'all',
                })
              }
              options={[
                { value: 'all', label: 'All payment states' },
                ...(Object.keys(PAYMENT_STATUS_META) as PaymentStatus[]).map((s) => ({
                  value: s,
                  label: PAYMENT_STATUS_META[s].label,
                })),
              ]}
            />
            <Select
              label="Delivery Status"
              value={filters.deliveryStatus}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  deliveryStatus: e.target.value as DeliveryStatus | 'all',
                })
              }
              options={[
                { value: 'all', label: 'All delivery states' },
                ...(Object.keys(DELIVERY_STATUS_META) as DeliveryStatus[]).map((s) => ({
                  value: s,
                  label: DELIVERY_STATUS_META[s].label,
                })),
              ]}
            />
            <Select
              label="Archive Scope"
              value={filters.archivedScope}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  archivedScope: e.target.value as ArchivedScope,
                })
              }
              options={[
                { value: 'active', label: 'Active records' },
                { value: 'archived', label: 'Archived records' },
                { value: 'all', label: 'Active + Archived' },
              ]}
            />
            <Select
              label="Sort Field"
              value={filters.sortField}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  sortField: e.target.value as TransactionSortField,
                })
              }
              options={[
                { value: 'orderDate', label: 'Order Date' },
                { value: 'createdAt', label: 'Created Date' },
                { value: 'totalAmountMinor', label: 'Amount' },
                { value: 'customerName', label: 'Customer Name' },
                { value: 'transactionStatus', label: 'Lifecycle Status' },
              ]}
            />
            <Select
              label="Sort Order"
              value={filters.sortDirection}
              onChange={(e) =>
                resetPaginationAndUpdate({
                  sortDirection: e.target.value as TransactionSortDirection,
                })
              }
              options={[
                { value: 'desc', label: 'Descending' },
                { value: 'asc', label: 'Ascending' },
              ]}
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 pt-1">
            <TextInput
              label="Order date from"
              type="date"
              value={filters.dateFrom}
              onChange={(e) => resetPaginationAndUpdate({ dateFrom: e.target.value })}
            />
            <TextInput
              label="Order date to"
              type="date"
              value={filters.dateTo}
              onChange={(e) => resetPaginationAndUpdate({ dateTo: e.target.value })}
            />
          </div>
        </section>

        {/* Error Alert */}
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
              <span>{error}</span>
            </div>
            <SecondaryButton size="sm" onClick={() => void loadTransactions()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Loading State */}
        {loading ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-6 space-y-3 animate-pulse">
            {Array.from({ length: 5 }).map((_, idx) => (
              <div key={idx} className="h-10 rounded bg-ivory" />
            ))}
          </div>
        ) : displayedTransactions.length === 0 ? (
          /* Empty State */
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center">
            <Search className="mx-auto h-6 w-6 text-slate" aria-hidden="true" />
            <h2 className="mt-3 font-display text-base font-semibold text-ink">
              No matching transaction records
            </h2>
            <p className="mt-1 text-xs text-slate max-w-md mx-auto leading-relaxed">
              {searchText ||
              filters.transactionStatus !== 'all' ||
              filters.paymentStatus !== 'all' ||
              filters.deliveryStatus !== 'all' ||
              filters.archivedScope !== 'active' ||
              filters.dateFrom ||
              filters.dateTo
                ? 'Try clearing or widening your active filters.'
                : 'Create your first workspace transaction to begin tracking payment, delivery, and evidence readiness.'}
            </p>
            <div className="mt-5 flex justify-center gap-2.5">
              {can('transactions:create') && (
                <PrimaryButton size="sm" onClick={openCreateModal}>
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  New Transaction
                </PrimaryButton>
              )}
              <SecondaryButton size="sm" onClick={handleResetAllFilters}>
                Reset Filters
              </SecondaryButton>
            </div>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden lg:block rounded-[6px] border border-neutral-border bg-white overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-neutral-border bg-ivory-elevated text-[11px] font-mono uppercase tracking-wider text-slate">
                    <th className="px-4 py-3 font-medium">Reference / Date</th>
                    <th className="px-4 py-3 font-medium">Customer / Item</th>
                    <th className="px-4 py-3 font-medium text-right">Amount</th>
                    <th className="px-4 py-3 font-medium">Payment</th>
                    <th className="px-4 py-3 font-medium">Delivery</th>
                    <th className="px-4 py-3 font-medium">Lifecycle</th>
                    <th className="px-4 py-3 font-medium text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-border text-xs">
                  {displayedTransactions.map((tx) => (
                    <tr key={tx.id} className="hover:bg-ivory-elevated/70 transition-colors">
                      <td className="px-4 py-3 align-top">
                        <Link
                          to={`/app/transactions/${tx.id}`}
                          className="font-mono font-semibold text-ink hover:text-brass-text hover:underline"
                        >
                          {tx.transactionReference}
                        </Link>
                        <div className="mt-0.5 font-mono text-[11px] text-slate">
                          {tx.orderDate}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top max-w-[240px]">
                        <div className="font-medium text-ink truncate">{tx.customerName}</div>
                        <div className="mt-0.5 text-slate truncate">{tx.productOrService}</div>
                      </td>
                      <td className="px-4 py-3 align-top text-right font-mono font-semibold text-ink font-tabular whitespace-nowrap">
                        {formatMinorCurrency(tx.totalAmountMinor, tx.currency)}
                      </td>
                      <td className="px-4 py-3 align-top">
                        <PaymentStatusBadge status={tx.paymentStatus} />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <DeliveryStatusBadge status={tx.deliveryStatus} />
                      </td>
                      <td className="px-4 py-3 align-top">
                        <div className="space-y-1">
                          <TransactionStatusBadge
                            status={tx.transactionStatus}
                            isArchived={tx.isArchived}
                          />
                          {(() => {
                            const aging = computeTransactionAging(tx);
                            if (aging.status === 'resolved') return null;
                            return (
                              <div>
                                <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-mono font-medium ${
                                  aging.status === 'overdue' ? 'bg-[#FBECEC] text-[#8C2323] border border-[#E8C1C1]' :
                                  aging.status === 'warning' ? 'bg-[#FCF6EC] text-[#8C6D23] border border-[#E8D9B9]' :
                                  'bg-[#EBF5EE] text-[#236839] border border-[#C6E4D1]'
                                }`}>
                                  {aging.label}
                                </span>
                              </div>
                            );
                          })()}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => void openDetailDrawer(tx)}
                            aria-label={`Inspect ${tx.transactionReference}`}
                            title="Quick inspect"
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink hover:bg-ivory cursor-pointer"
                          >
                            <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                          {can('transactions:update') &&
                            !tx.isArchived &&
                            tx.transactionStatus !== 'cancelled' && (
                              <button
                                type="button"
                                onClick={() => openEditModal(tx)}
                                aria-label={`Edit ${tx.transactionReference}`}
                                title="Edit"
                                className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink hover:bg-ivory cursor-pointer"
                              >
                                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          {!tx.isArchived && can('transactions:archive') && (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget({ tx, mode: 'archive' })}
                              aria-label={`Archive ${tx.transactionReference}`}
                              title="Soft archive"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-slate hover:text-ink hover:bg-ivory cursor-pointer"
                            >
                              <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                          {tx.isArchived && can('transactions:restore') && (
                            <button
                              type="button"
                              onClick={() => setArchiveTarget({ tx, mode: 'restore' })}
                              aria-label={`Restore ${tx.transactionReference}`}
                              title="Restore"
                              className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink hover:bg-ivory cursor-pointer"
                            >
                              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List (No horizontal overflow) */}
            <div className="lg:hidden space-y-3">
              {displayedTransactions.map((tx) => (
                <article
                  key={tx.id}
                  className="rounded-[6px] border border-neutral-border bg-white p-4 space-y-3"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <Link
                        to={`/app/transactions/${tx.id}`}
                        className="font-mono text-xs font-semibold text-ink underline underline-offset-4"
                      >
                        {tx.transactionReference}
                      </Link>
                      <div className="mt-1 text-sm font-medium text-ink truncate">
                        {tx.customerName}
                      </div>
                      <div className="text-xs text-slate truncate">{tx.productOrService}</div>
                    </div>
                    <div className="text-right shrink-0">
                      <div className="font-mono text-sm font-semibold text-ink font-tabular">
                        {formatMinorCurrency(tx.totalAmountMinor, tx.currency)}
                      </div>
                      <div className="font-mono text-[11px] text-slate">{tx.orderDate}</div>
                    </div>
                  </div>

                  <div className="flex flex-wrap gap-1.5 items-center">
                    <TransactionStatusBadge
                      status={tx.transactionStatus}
                      isArchived={tx.isArchived}
                    />
                    <PaymentStatusBadge status={tx.paymentStatus} />
                    <DeliveryStatusBadge status={tx.deliveryStatus} />
                    {(() => {
                      const aging = computeTransactionAging(tx);
                      if (aging.status === 'resolved') return null;
                      return (
                        <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-mono font-medium ${
                          aging.status === 'overdue' ? 'bg-[#FBECEC] text-[#8C2323] border border-[#E8C1C1]' :
                          aging.status === 'warning' ? 'bg-[#FCF6EC] text-[#8C6D23] border border-[#E8D9B9]' :
                          'bg-[#EBF5EE] text-[#236839] border border-[#C6E4D1]'
                        }`}>
                          {aging.label}
                        </span>
                      );
                    })()}
                  </div>

                  <div className="flex flex-wrap gap-2 border-t border-neutral-border pt-3">
                    <SecondaryButton
                      size="sm"
                      onClick={() => void openDetailDrawer(tx)}
                      className="flex-1"
                    >
                      Inspect
                    </SecondaryButton>
                    {can('transactions:update') &&
                      !tx.isArchived &&
                      tx.transactionStatus !== 'cancelled' && (
                        <SecondaryButton
                          size="sm"
                          onClick={() => openEditModal(tx)}
                          className="flex-1"
                        >
                          Edit
                        </SecondaryButton>
                      )}
                  </div>
                </article>
              ))}
            </div>

            {/* Cursor Pagination Controls */}
            <div className="flex items-center justify-between rounded-[6px] border border-neutral-border bg-white px-4 py-3 text-xs">
              <span className="font-mono text-slate">
                Page {pageIndex + 1} · Showing {displayedTransactions.length} record
                {displayedTransactions.length === 1 ? '' : 's'}
              </span>
              <div className="flex items-center gap-2">
                <SecondaryButton
                  size="sm"
                  onClick={handlePrevPage}
                  disabled={pageIndex === 0}
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Previous
                </SecondaryButton>
                <SecondaryButton size="sm" onClick={handleNextPage} disabled={!hasMore}>
                  Next
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </SecondaryButton>
              </div>
            </div>
          </>
        )}
      </div>

      {/* Create / Edit Modal */}
      {activeWorkspace && (
        <TransactionFormModal
          open={formOpen}
          mode={formMode}
          initialTransaction={editingTx}
          defaultCurrency={activeWorkspace.currency}
          defaultPrefix={activeWorkspace.referencePrefix}
          defaultCategory={activeWorkspace.defaultTransactionCategory}
          existingTransactionsForDupCheck={dupCandidates}
          saving={savingForm}
          onClose={() => setFormOpen(false)}
          onSubmit={handleFormSubmit}
        />
      )}

      {/* Soft Archive / Restore Modal */}
      <ArchiveConfirmModal
        open={Boolean(archiveTarget)}
        mode={archiveTarget?.mode ?? 'archive'}
        transaction={archiveTarget?.tx ?? null}
        loading={archiving}
        onClose={() => setArchiveTarget(null)}
        onConfirm={() => void handleArchiveOrRestoreConfirm()}
      />

      {/* Responsive Slide-over Detail Drawer */}
      {drawerTx && (
        <div
          className="fixed inset-0 z-50 flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label={`Transaction ${drawerTx.transactionReference} details`}
        >
          <div
            className="fixed inset-0 bg-ink/50"
            onClick={() => setDrawerTx(null)}
            aria-hidden="true"
          />
          <div className="relative z-10 w-full max-w-2xl bg-ivory h-full overflow-y-auto border-l border-neutral-border shadow-2xl flex flex-col">
            <div className="sticky top-0 z-20 flex items-center justify-between border-b border-neutral-border bg-ivory px-5 py-4">
              <div className="flex items-center gap-3 min-w-0">
                <span className="font-mono text-sm font-semibold text-ink truncate">
                  {drawerTx.transactionReference}
                </span>
                <Link
                  to={`/app/transactions/${drawerTx.id}`}
                  className="inline-flex items-center gap-1 text-xs font-medium text-brass-text hover:underline"
                >
                  Full Page
                  <ExternalLink className="h-3 w-3" aria-hidden="true" />
                </Link>
              </div>
              <button
                type="button"
                onClick={() => setDrawerTx(null)}
                aria-label="Close detail drawer"
                className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink hover:bg-ivory-elevated cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="p-5 flex-1">
              <TransactionDetailView
                workspaceId={activeWorkspace?.id ?? ''}
                actorUid={firebaseUser?.uid ?? ''}
                actorName={actorName}
                transaction={drawerTx}
                activityEvents={drawerEvents}
                linkedEvidence={drawerEvidence}
                linkableEvidenceOptions={drawerLinkableEvidence}
                checklistItems={drawerChecklist}
                loadingEvents={loadingDrawerEvents}
                loadingEvidence={loadingDrawerEvents}
                loadingChecklist={loadingDrawerEvents}
                canEdit={can('transactions:update')}
                canArchive={can('transactions:archive')}
                canRestore={can('transactions:restore')}
                canUploadEvidence={can('evidence:upload')}
                canLinkEvidence={can('evidence:link')}
                canManageChecklist={can('checklists:manage')}
                onEdit={() => openEditModal(drawerTx)}
                onArchive={() => setArchiveTarget({ tx: drawerTx, mode: 'archive' })}
                onRestore={() => setArchiveTarget({ tx: drawerTx, mode: 'restore' })}
                onOpenUploadEvidence={() => setDrawerUploadOpen(true)}
                onInspectEvidence={(ev) => setDrawerInspectEvidence(ev)}
                onLinkExistingEvidence={async (ev) => {
                  if (!activeWorkspace || !firebaseUser) return;
                  await linkEvidenceToTransaction({
                    workspaceId: activeWorkspace.id,
                    actorUid: firebaseUser.uid,
                    actorName,
                    evidence: ev,
                    transaction: drawerTx,
                  });
                  await openDetailDrawer(drawerTx);
                  await loadTransactions();
                }}
                onUnlinkEvidence={async (ev) => {
                  if (!activeWorkspace || !firebaseUser) return;
                  await unlinkEvidenceFromTransaction({
                    workspaceId: activeWorkspace.id,
                    actorUid: firebaseUser.uid,
                    actorName,
                    evidence: ev,
                    transaction: drawerTx,
                  });
                  await openDetailDrawer(drawerTx);
                  await loadTransactions();
                }}
                onChecklistChanged={(nextItems) => {
                  setDrawerChecklist(nextItems);
                  if (activeWorkspace) {
                    void fetchTransactionActivityEvents(activeWorkspace.id, drawerTx.id)
                      .then(setDrawerEvents)
                      .catch(() => {});
                  }
                }}
              />
            </div>
          </div>
        </div>
      )}

      {activeWorkspace && firebaseUser && drawerTx && (
        <>
          <EvidenceUploadModal
            open={drawerUploadOpen}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            availableTransactions={[drawerTx]}
            defaultTransactionId={drawerTx.id}
            onClose={() => setDrawerUploadOpen(false)}
            onUploaded={() => {
              notify({ variant: 'success', title: 'Evidence uploaded & linked' });
              void openDetailDrawer(drawerTx);
              void loadTransactions();
            }}
          />
          <EvidenceDetailModal
            open={Boolean(drawerInspectEvidence)}
            evidence={drawerInspectEvidence}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            transactions={[drawerTx]}
            canUpdate={can('evidence:update')}
            canLink={can('evidence:link')}
            canRecheck={can('evidence:recheck_integrity')}
            canArchive={can('evidence:archive')}
            canRestore={can('evidence:restore')}
            onClose={() => setDrawerInspectEvidence(null)}
            onUpdated={(updated) => {
              setDrawerInspectEvidence(updated);
              void openDetailDrawer(drawerTx);
              void loadTransactions();
            }}
          />
        </>
      )}
    </AppShell>
  );
};
