import React, { useCallback, useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { Activity, AlertTriangle, ArrowRight, RotateCcw } from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  fetchTransactionTimeline,
  fetchWorkspaceTimelineOverview,
  type WorkspaceTimelineOverview,
} from '../../services/intelligence/timelineService';
import type { TimelineEvent } from '../../types/intelligence';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { TransactionTimelineSection } from '../../components/intelligence/TransactionTimelineSection';
import { SecondaryButton } from '../../components/ui/Button';
import { Select } from '../../components/ui/FormControls';

export const TimelinePage: React.FC = () => {
  const { activeWorkspace } = useWorkspace();
  const [searchParams, setSearchParams] = useSearchParams();

  const [overview, setOverview] = useState<WorkspaceTimelineOverview | null>(null);
  const [selectedTxId, setSelectedTxId] = useState<string>(
    () => searchParams.get('transactionId') ?? ''
  );
  const [txEvents, setTxEvents] = useState<TimelineEvent[]>([]);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [loadingTxTimeline, setLoadingTxTimeline] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadOverview = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoadingOverview(true);
    setError(null);
    try {
      const res = await fetchWorkspaceTimelineOverview(activeWorkspace.id);
      setOverview(res);
      setSelectedTxId((prev) => prev || res.recentTransactions[0]?.id || '');
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoadingOverview(false);
    }
  }, [activeWorkspace]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (!activeWorkspace || !selectedTxId) {
      setTxEvents([]);
      return;
    }
    let active = true;
    setLoadingTxTimeline(true);
    fetchTransactionTimeline(activeWorkspace.id, selectedTxId)
      .then((list) => {
        if (active) setTxEvents(list);
      })
      .catch(() => {
        if (active) setTxEvents([]);
      })
      .finally(() => {
        if (active) setLoadingTxTimeline(false);
      });
    return () => {
      active = false;
    };
  }, [activeWorkspace, selectedTxId]);

  const selectedTx = overview?.recentTransactions.find((t) => t.id === selectedTxId) ?? null;

  return (
    <AppShell
      title="Unified Transaction Timeline"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Chronological Audit & Timestamp Provenance`
          : undefined
      }
      actions={
        <SecondaryButton to="/app/transactions" size="sm">
          Open Transactions Ledger
        </SecondaryButton>
      }
    >
      <div className="space-y-6">
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </span>
            <SecondaryButton size="sm" onClick={() => void loadOverview()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {/* Transaction Selector */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-4 flex flex-wrap items-end justify-between gap-4">
          <div className="w-full sm:w-96">
            <Select
              label="Inspect Unified Timeline for Transaction"
              value={selectedTxId}
              onChange={(e) => {
                const next = e.target.value;
                setSelectedTxId(next);
                setSearchParams(next ? { transactionId: next } : {});
              }}
              options={
                overview && overview.recentTransactions.length > 0
                  ? overview.recentTransactions.map((tx) => ({
                      value: tx.id,
                      label: `${tx.transactionReference} · ${tx.customerName} (${tx.orderDate})`,
                    }))
                  : [{ value: '', label: 'No active transactions available' }]
              }
            />
          </div>
          {selectedTx && (
            <Link
              to={`/app/transactions/${selectedTx.id}`}
              className="inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-neutral-border bg-ivory px-3.5 text-xs font-medium text-ink hover:bg-ivory-elevated"
            >
              Open Full Transaction Record
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          )}
        </section>

        {loadingOverview ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
            Loading workspace timeline...
          </div>
        ) : !overview || overview.recentTransactions.length === 0 ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center max-w-lg mx-auto space-y-3">
            <Activity className="mx-auto h-7 w-7 text-brass-text" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-ink">
              No transactions recorded yet
            </h2>
            <p className="text-xs text-slate leading-relaxed">
              Create a transaction to inspect its unified chronological timeline of recorded order,
              payment, delivery, evidence, checklist, and complaint events.
            </p>
            <SecondaryButton to="/app/transactions" size="sm">
              Go to Transactions
            </SecondaryButton>
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            <div className="lg:col-span-2">
              <TransactionTimelineSection
                events={txEvents}
                loading={loadingTxTimeline}
                transactionReference={selectedTx?.transactionReference}
              />
            </div>

            <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden h-fit">
              <div className="border-b border-neutral-border px-5 py-4">
                <h2 className="font-display text-sm font-semibold text-ink">
                  Workspace Activity Feed
                </h2>
                <p className="text-xs text-slate">
                  Latest 30 recorded audit events across all workspace modules
                </p>
              </div>
              {overview.workspaceEvents.length === 0 ? (
                <div className="p-5 text-xs text-slate">No recorded workspace activity events.</div>
              ) : (
                <ul className="divide-y divide-neutral-border max-h-[540px] overflow-y-auto">
                  {overview.workspaceEvents.map((evt) => (
                    <li key={evt.id} className="px-5 py-3 text-xs space-y-1">
                      <p className="font-medium text-ink leading-snug">{evt.summary}</p>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate">
                        <span>{evt.actorName}</span>
                        <span className="font-mono">
                          {evt.createdAt.slice(0, 16).replace('T', ' ')}
                        </span>
                      </div>
                      {evt.transactionId && (
                        <div>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedTxId(evt.transactionId!);
                              setSearchParams({ transactionId: evt.transactionId! });
                            }}
                            className="font-mono text-[11px] text-brass-text hover:underline cursor-pointer"
                          >
                            Filter to {evt.transactionReference ?? evt.transactionId}
                          </button>
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        )}
      </div>
    </AppShell>
  );
};
