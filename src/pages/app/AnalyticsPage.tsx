import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  FileCheck,
  FileSpreadsheet,
  Filter,
  RefreshCw,
  Shield,
  ShieldAlert,
  TrendingUp,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { SecondaryButton } from '../../components/ui/Button';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useToast } from '../../components/ui/Toast';
import type { AnalyticsTimeFilter, WorkspaceAnalyticsData } from '../../types/analytics';
import type { DatePreset } from '../../types/reports';
import { fetchWorkspaceAnalytics } from '../../services/analytics/analyticsService';
import { downloadAnalyticsSummaryCsv } from '../../utils/csvExport';
import { minorToMajorString } from '../../utils/money';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export const AnalyticsPage: React.FC = () => {
  const { activeWorkspace } = useWorkspace();
  const { notify } = useToast();

  const [preset, setPreset] = useState<DatePreset>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [isLoading, setIsLoading] = useState(true);
  const [data, setData] = useState<WorkspaceAnalyticsData | null>(null);
  const reqIdRef = React.useRef(0);

  const loadAnalytics = async (overrides?: {
    preset?: DatePreset;
    startDate?: string;
    endDate?: string;
  }) => {
    if (!activeWorkspace) return;
    const reqId = ++reqIdRef.current;
    const effectivePreset = overrides?.preset ?? preset;
    const effectiveStart = overrides?.startDate !== undefined ? overrides.startDate : startDate;
    const effectiveEnd = overrides?.endDate !== undefined ? overrides.endDate : endDate;

    setIsLoading(true);
    try {
      const filter: AnalyticsTimeFilter = {
        preset: effectivePreset,
        startDate: effectivePreset === 'custom' ? effectiveStart || undefined : undefined,
        endDate: effectivePreset === 'custom' ? effectiveEnd || undefined : undefined,
      };
      const result = await fetchWorkspaceAnalytics({
        workspaceId: activeWorkspace.id,
        currency: activeWorkspace.currency || 'USD',
        filter,
      });
      if (reqId === reqIdRef.current) {
        setData(result);
      }
    } catch {
      if (reqId === reqIdRef.current) {
        notify({ variant: 'error', title: 'Failed to calculate analytics metrics.' });
      }
    } finally {
      if (reqId === reqIdRef.current) {
        setIsLoading(false);
      }
    }
  };

  useEffect(() => {
    if (preset === 'custom' && !startDate && !endDate) return;
    void loadAnalytics();
  }, [activeWorkspace?.id, preset]);

  const handleExportCsv = () => {
    if (!data) return;
    try {
      downloadAnalyticsSummaryCsv(data);
      notify({ variant: 'success', title: 'Analytics summary CSV downloaded.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to generate analytics CSV.' });
    }
  };

  return (
    <AppShell
      title="Workspace Analytics & Intelligence"
      subtitle="Operational performance, evidence coverage, dispute exposure, and cryptographic verification metrics"
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {/* Preset Buttons */}
          <div className="inline-flex rounded-[4px] border border-neutral-border bg-ivory-elevated p-0.5">
            {(['7d', '30d', '90d', '1y', 'all', 'custom'] as DatePreset[]).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => setPreset(p)}
                className={`rounded-[3px] px-2.5 py-1 text-xs font-medium uppercase transition-colors cursor-pointer ${
                  preset === p
                    ? 'bg-ink text-ivory shadow-xs'
                    : 'text-slate hover:text-ink'
                }`}
              >
                {p}
              </button>
            ))}
          </div>

          <SecondaryButton onClick={() => void loadAnalytics()} size="sm">
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${isLoading ? 'animate-spin' : ''}`} />
            Refresh
          </SecondaryButton>

          {data && data.hasData && (
            <SecondaryButton onClick={handleExportCsv} size="sm">
              <FileSpreadsheet className="h-3.5 w-3.5 mr-1" />
              Export CSV
            </SecondaryButton>
          )}
        </div>
      }
    >
      {preset === 'custom' && (
        <div className="mb-5 rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs flex flex-wrap items-end gap-3">
          <div>
            <label
              htmlFor="analytics-start-date"
              className="block text-[11px] font-medium text-slate mb-1"
            >
              Start Date
            </label>
            <input
              id="analytics-start-date"
              type="date"
              value={startDate}
              onChange={(e) => setStartDate(e.target.value)}
              className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1 text-xs text-ink"
            />
          </div>
          <div>
            <label
              htmlFor="analytics-end-date"
              className="block text-[11px] font-medium text-slate mb-1"
            >
              End Date
            </label>
            <input
              id="analytics-end-date"
              type="date"
              value={endDate}
              onChange={(e) => setEndDate(e.target.value)}
              className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1 text-xs text-ink"
            />
          </div>
          <SecondaryButton
            size="sm"
            onClick={() => void loadAnalytics({ preset: 'custom', startDate, endDate })}
          >
            <Filter className="h-3.5 w-3.5 mr-1" />
            Apply Date Range
          </SecondaryButton>
        </div>
      )}

      {isLoading ? (
        <div className="rounded-[6px] border border-neutral-border bg-white p-12 text-center text-xs text-slate">
          <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-ink" />
          <p className="font-medium text-ink">Aggregating workspace intelligence...</p>
        </div>
      ) : !data || !data.hasData ? (
        <div className="rounded-[6px] border border-dashed border-neutral-border bg-white p-12 text-center text-xs text-slate max-w-xl mx-auto">
          <BarChart3 className="h-10 w-10 text-slate/40 mx-auto mb-3" />
          <h3 className="font-display text-base font-semibold text-ink">
            No transaction records in this timeframe
          </h3>
          <p className="mt-1 text-slate leading-relaxed">
            There are no recorded transactions, evidence uploads, or complaints in the selected window ({data?.filterDescription || preset}).
          </p>
          <div className="mt-4">
            <button
              type="button"
              onClick={() => setPreset('all')}
              className="inline-flex items-center gap-1.5 rounded-[4px] bg-ink px-3 py-1.5 text-xs font-semibold text-ivory shadow-xs hover:bg-slate transition-colors"
            >
              View All History
            </button>
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {data.completeness?.isPartial && (
            <div className="rounded-[6px] border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-900 flex items-start gap-2.5">
              <AlertTriangle className="h-4 w-4 shrink-0 text-amber-700 mt-0.5" />
              <div>
                <p className="font-semibold">Partial Analytics Dataset</p>
                <p className="mt-0.5 leading-relaxed">
                  {data.completeness.warnings.join(' ') ||
                    'Safety pagination limits were reached before all records could be loaded.'}
                </p>
              </div>
            </div>
          )}

          {/* TOP KPI GRID */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* KPI 1: Cumulative Volume */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate font-medium">
                <span>Transaction Volume</span>
                <TrendingUp className="h-4 w-4 text-brass-text" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-ink">
                {data.currency} {minorToMajorString(data.overview.totalVolumeMinor, data.currency)}
              </div>
              <div className="mt-1 text-[11px] text-slate">
                Avg Value: {data.currency} {minorToMajorString(data.overview.averageTransactionValueMinor, data.currency)}
              </div>
            </div>

            {/* KPI 2: Total Transactions */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate font-medium">
                <span>Transactions</span>
                <Clock className="h-4 w-4 text-slate" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-ink">
                {data.overview.totalTransactions}
              </div>
              <div className="mt-1 text-[11px] text-slate flex items-center gap-2">
                <span className="text-green-700">{data.overview.completedTransactions} completed</span>
                <span>·</span>
                <span className={data.overview.disputedTransactions > 0 ? 'text-red-700' : 'text-slate'}>
                  {data.overview.disputedTransactions} disputed
                </span>
              </div>
            </div>

            {/* KPI 3: Evidence Coverage */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate font-medium">
                <span>Evidence Coverage</span>
                <FileCheck className="h-4 w-4 text-green-700" />
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-ink">
                {data.evidenceCoverage.coveragePercentage}%
              </div>
              <div className="mt-1 text-[11px] text-slate">
                {data.evidenceCoverage.transactionsWithEvidence} of {data.overview.totalTransactions} tx with attached files
              </div>
            </div>

            {/* KPI 4: Cryptographic Hash Health */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs">
              <div className="flex items-center justify-between text-xs text-slate font-medium">
                <span>SHA-256 Hash Health</span>
                {data.integrity.mismatches > 0 ? (
                  <ShieldAlert className="h-4 w-4 text-red-700" />
                ) : (
                  <Shield className="h-4 w-4 text-brass-text" />
                )}
              </div>
              <div className="mt-2 font-display text-2xl font-bold text-ink flex items-center gap-1.5">
                <span className="text-green-700">{data.integrity.matches} Match</span>
              </div>
              <div className="mt-1 text-[11px] text-slate">
                {data.integrity.mismatches > 0 ? (
                  <span className="text-red-700 font-semibold">
                    {data.integrity.mismatches} mismatch detected!
                  </span>
                ) : (
                  <span>{data.integrity.notYetChecked} unchecked baseline files</span>
                )}
              </div>
            </div>
          </div>

          {isDemoWorkspace(activeWorkspace?.id) && (() => {
            const breakdown = demoRepository.getVittoreRevenueBreakdown();
            return (
              <section
                aria-label="VITTORE revenue recognition and settlement breakdown"
                className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs space-y-4"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-ink">
                      VITTORE Revenue Recognition &amp; Settlement Breakdown (BDT)
                    </h3>
                    <p className="text-xs text-slate">
                      Separates valid invoiced revenue from excluded failed payments (VIT-TXN-004, VIT-TXN-010) and tracks partial settlements.
                    </p>
                  </div>
                  <span className="rounded-[3px] border border-neutral-border bg-ivory px-2.5 py-1 text-[11px] font-mono text-ink">
                    Demo Ledger Audited
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
                  <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                    <div className="text-[11px] text-slate">Gross Order Invoiced</div>
                    <div className="mt-1 font-display text-base font-bold text-ink font-tabular">
                      BDT {minorToMajorString(breakdown.grossOrderInvoicedMinor, 'BDT')}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC]/60 p-3">
                    <div className="text-[11px] text-[#8C2323]">Excluded Failed Payments</div>
                    <div className="mt-1 font-display text-base font-bold text-[#8C2323] font-tabular">
                      BDT {minorToMajorString(breakdown.excludedFailedPaymentsMinor, 'BDT')}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-white p-3">
                    <div className="text-[11px] text-slate">Valid Invoiced Revenue</div>
                    <div className="mt-1 font-display text-base font-bold text-ink font-tabular">
                      BDT {minorToMajorString(breakdown.validInvoicedRevenueMinor, 'BDT')}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-[#C6DEC9] bg-[#E8F5EE]/50 p-3">
                    <div className="text-[11px] text-[#134E2E]">Collected Cash</div>
                    <div className="mt-1 font-display text-base font-bold text-[#134E2E] font-tabular">
                      BDT {minorToMajorString(breakdown.collectedCashMinor, 'BDT')}
                    </div>
                  </div>
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                    <div className="text-[11px] text-slate">Net After Refunds</div>
                    <div className="mt-1 font-display text-base font-bold text-ink font-tabular">
                      BDT {minorToMajorString(breakdown.netCollectedMinor, 'BDT')}
                    </div>
                  </div>
                </div>

                {breakdown.partialSettlementCases.length > 0 && (
                  <div className="rounded-[4px] border border-amber-200 bg-amber-50/50 p-3.5 text-xs space-y-1.5">
                    <div className="font-semibold text-amber-950">
                      Partial Settlement Tracking ({breakdown.partialSettlementCases.length} order)
                    </div>
                    {breakdown.partialSettlementCases.map((p) => (
                      <div key={p.transactionId} className="flex flex-wrap items-center justify-between gap-2 text-amber-900">
                        <span>
                          <strong className="font-mono">{p.transactionId}</strong> · {p.customerName}
                        </span>
                        <span className="font-mono font-tabular">
                          Invoiced BDT {minorToMajorString(p.invoicedMinor, 'BDT')} · Received BDT {minorToMajorString(p.receivedMinor, 'BDT')} · Shortfall BDT {minorToMajorString(p.shortfallMinor, 'BDT')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })()}

          {/* ROW 2: STATUS DISTRIBUTIONS & MISSING PROOF */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Payment Status Breakdown */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs">
              <h3 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                <span>Payment Settlement Breakdown</span>
                <span className="font-sans text-xs text-slate font-normal tracking-normal">
                  {data.overview.totalTransactions} total transactions
                </span>
              </h3>

              <div className="mt-4 space-y-3">
                {data.distributions.payment.map((item) => (
                  <div key={item.key} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="font-medium text-ink">{item.label}</span>
                      <span className="text-slate font-mono">
                        {item.count} ({item.percentage}%)
                        {item.volumeMinor !== undefined && ` · ${data.currency} ${minorToMajorString(item.volumeMinor, data.currency)}`}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-ivory overflow-hidden">
                      <div
                        className={`h-full rounded-full ${
                          item.key === 'paid'
                            ? 'bg-green-700'
                            : item.key === 'refunded'
                            ? 'bg-red-700'
                            : item.key === 'partially_paid'
                            ? 'bg-amber-600'
                            : 'bg-slate/40'
                        }`}
                        style={{ width: `${Math.min(100, Math.max(3, item.percentage))}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Missing Proof Intelligence Breakdown */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs">
              <h3 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                <span>Missing Proof Risk Intelligence</span>
                <span className="font-mono text-xs text-brass-text font-semibold">
                  {data.missingEvidence.totalMissingItems} Missing Items
                </span>
              </h3>

              <p className="mt-1 text-xs text-slate">
                Required transaction checklist documents missing before processor dispute windows close.
              </p>

              <div className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-[4px] border border-red-200 bg-red-50/50 p-2.5 text-center">
                  <div className="text-[10px] uppercase font-bold text-red-800">Critical</div>
                  <div className="mt-1 font-display text-xl font-bold text-red-900">
                    {data.missingEvidence.criticalCount}
                  </div>
                  <div className="text-[10px] text-red-700">Disputed Tx</div>
                </div>

                <div className="rounded-[4px] border border-amber-200 bg-amber-50/50 p-2.5 text-center">
                  <div className="text-[10px] uppercase font-bold text-amber-800">High</div>
                  <div className="mt-1 font-display text-xl font-bold text-amber-900">
                    {data.missingEvidence.highCount}
                  </div>
                  <div className="text-[10px] text-amber-700">Required Items</div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-2.5 text-center">
                  <div className="text-[10px] uppercase font-bold text-slate">Medium</div>
                  <div className="mt-1 font-display text-xl font-bold text-ink">
                    {data.missingEvidence.mediumCount}
                  </div>
                  <div className="text-[10px] text-slate">Secondary Proof</div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-2.5 text-center">
                  <div className="text-[10px] uppercase font-bold text-slate">Low</div>
                  <div className="mt-1 font-display text-xl font-bold text-ink">
                    {data.missingEvidence.lowCount}
                  </div>
                  <div className="text-[10px] text-slate">Optional Files</div>
                </div>
              </div>

              {/* Review status breakdown */}
              <div className="mt-5 pt-3 border-t border-neutral-border/60">
                <div className="flex items-center justify-between text-xs text-slate mb-2">
                  <span>Vault Review Status</span>
                  <span>{data.evidenceCoverage.verifiedPercentage}% Verified</span>
                </div>
                <div className="grid grid-cols-3 gap-2 text-center text-xs">
                  <div className="rounded-[3px] bg-green-50 text-green-800 py-1 font-medium">
                    {data.reviewStatus.verified} Verified
                  </div>
                  <div className="rounded-[3px] bg-amber-50 text-amber-800 py-1 font-medium">
                    {data.reviewStatus.pendingReview} Pending
                  </div>
                  <div className="rounded-[3px] bg-red-50 text-red-800 py-1 font-medium">
                    {data.reviewStatus.rejected} Rejected
                  </div>
                </div>
              </div>
            </div>
          </div>

          {/* ROW 3: COMPLAINTS & TIME SERIES */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
            {/* Complaints Tracking */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs">
              <h3 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                <span>Buyer Complaints & Claims</span>
                <span className="font-mono text-xs text-ink font-semibold">
                  {data.complaints.totalComplaints} Logged
                </span>
              </h3>

              <div className="mt-3 grid grid-cols-2 sm:grid-cols-3 gap-3">
                <div className="p-3 rounded-[4px] bg-ivory-elevated border border-neutral-border">
                  <div className="text-[10px] uppercase font-medium text-slate">Open Disputes</div>
                  <div className="mt-1 font-display text-lg font-bold text-ink">
                    {data.complaints.openCount}
                  </div>
                </div>
                <div className="p-3 rounded-[4px] bg-ivory-elevated border border-neutral-border">
                  <div className="text-[10px] uppercase font-medium text-slate">Under Review</div>
                  <div className="mt-1 font-display text-lg font-bold text-ink">
                    {data.complaints.underReviewCount}
                  </div>
                </div>
                <div className="p-3 rounded-[4px] bg-ivory-elevated border border-neutral-border">
                  <div className="text-[10px] uppercase font-medium text-slate">Resolution Rate</div>
                  <div className="mt-1 font-display text-lg font-bold text-green-700">
                    {data.complaints.resolutionRate}%
                  </div>
                </div>
              </div>

              <div className="mt-4 pt-3 border-t border-neutral-border/60 flex items-center justify-between text-xs">
                <span className="text-slate">Total Disputed Value at Risk:</span>
                <span className="font-semibold text-red-700">
                  {data.currency} {minorToMajorString(data.complaints.totalDisputedAmountMinor, data.currency)}
                </span>
              </div>
            </div>

            {/* Activity Velocity */}
            <div className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs">
              <h3 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                <span>Recent Activity Timeline</span>
                <span className="text-xs text-slate">Daily Transaction Activity</span>
              </h3>

              <div className="mt-4">
                {data.timeSeries.length === 0 ? (
                  <p className="text-xs text-slate py-6 text-center">
                    No time-series distribution available for this window.
                  </p>
                ) : (
                  <div className="space-y-2">
                    <div className="h-32 flex items-end gap-1.5 pt-4">
                      {data.timeSeries.slice(-14).map((pt) => {
                        const maxTx = Math.max(1, ...data.timeSeries.map((t) => t.transactionCount));
                        const heightPct = Math.round((pt.transactionCount / maxTx) * 100);
                        return (
                          <div
                            key={pt.date}
                            className="flex-1 flex flex-col items-center gap-1 group relative"
                          >
                            <div
                              className="w-full bg-ink rounded-t-[2px] transition-all group-hover:bg-brass-text"
                              style={{ height: `${Math.max(6, heightPct)}%` }}
                              title={`${pt.date}: ${pt.transactionCount} transactions, ${data.currency} ${minorToMajorString(pt.volumeMinor, data.currency)}`}
                            />
                            <span className="text-[9px] font-mono text-slate truncate w-full text-center">
                              {pt.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                    <div className="text-[10px] text-slate text-center pt-2">
                      Hover over bars to inspect daily transactions and volume.
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </AppShell>
  );
};
