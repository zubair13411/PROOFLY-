import React, { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  Archive,
  CheckCircle2,
  Download,
  ExternalLink,
  FileCheck,
  FileSpreadsheet,
  FileText,
  Filter,
  RefreshCw,
  Search,
  Shield,
  X,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import { useToast } from '../../components/ui/Toast';
import type {
  DatePreset,
  GeneratedReportRecord,
  ReportDataPayload,
  ReportFilterCriteria,
  ReportType,
} from '../../types/reports';
import {
  generateReportPayload,
  getDefaultReportTitle,
} from '../../services/reports/reportGenerator';
import {
  archiveWorkspaceReport,
  listWorkspaceReports,
  saveGeneratedReportSnapshot,
} from '../../services/reports/reportService';
import { downloadReportCsv } from '../../utils/csvExport';
import { downloadReportPdf } from '../../utils/pdfExport';
import { minorToMajorString } from '../../utils/money';
import {
  EvidenceArtifactOriginBadge,
  RedactionVerificationBadge,
} from '../../components/evidence/EvidenceStatusBadges';

const REPORT_TYPE_OPTIONS: Array<{
  type: ReportType;
  title: string;
  description: string;
  badge: string;
}> = [
  {
    type: 'transaction_dossier',
    title: 'Transaction Evidence Dossier',
    description:
      'Complete transaction records, attached evidence documents, and checklist coverage for audit or compliance.',
    badge: 'Audited Dossier',
  },
  {
    type: 'dispute_packet',
    title: 'Dispute & Chargeback Defense Packet',
    description:
      'Focused packet highlighting delivery proofs, customer communication, payment records, and complaint timeline.',
    badge: 'Dispute Ready',
  },
  {
    type: 'evidence_inventory',
    title: 'Evidence Vault Inventory',
    description:
      'Comprehensive manifest of all vault files, categories, review statuses, and recorded SHA-256 digests.',
    badge: 'Vault Manifest',
  },
  {
    type: 'complaints_summary',
    title: 'Customer Complaints & Claims Summary',
    description:
      'Structured report of customer complaints, severity levels, disputed amounts, and resolution status.',
    badge: 'Claims Log',
  },
  {
    type: 'integrity_audit',
    title: 'Cryptographic Hash Integrity Audit',
    description:
      'Audit ledger of baseline SHA-256 digests, verification timestamps, and byte-consistency statuses.',
    badge: 'SHA-256 Ledger',
  },
  {
    type: 'analytics_summary',
    title: 'Operational Analytics & Coverage Report',
    description:
      'Aggregated transaction volumes, status distributions, evidence coverage percentage, and risk metrics.',
    badge: 'Executive Summary',
  },
];

const VALID_REPORT_TYPES = new Set<ReportType>(REPORT_TYPE_OPTIONS.map((o) => o.type));

export const ReportsPage: React.FC = () => {
  const { activeWorkspace, can } = useWorkspace();
  const { userProfile, firebaseUser } = useAuth();
  const { notify } = useToast();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<'studio' | 'history'>('studio');

  // Studio State
  const [selectedType, setSelectedType] = useState<ReportType>('transaction_dossier');
  const [datePreset, setDatePreset] = useState<DatePreset>('30d');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');
  const [counterparty, setCounterparty] = useState('');
  const [txStatus, setTxStatus] = useState('all');
  const [paymentStatus, setPaymentStatus] = useState('all');
  const [deliveryStatus, setDeliveryStatus] = useState('all');
  const [evidenceCategory, setEvidenceCategory] = useState('all');
  const [reviewStatus, setReviewStatus] = useState('all');
  const [artifactOriginFilter, setArtifactOriginFilter] = useState<
    'all' | 'redacted_only' | 'originals_only'
  >('all');
  const [scopedTransactionIds, setScopedTransactionIds] = useState<string[]>([]);
  const [includeAi, setIncludeAi] = useState(true);
  const [customTitle, setCustomTitle] = useState('');

  // Generation & Payload
  const [isGenerating, setIsGenerating] = useState(false);
  const [isDownloadingPdf, setIsDownloadingPdf] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [lastFilterCriteria, setLastFilterCriteria] = useState<ReportFilterCriteria | null>(null);
  const [currentPayload, setCurrentPayload] = useState<ReportDataPayload | null>(null);

  // History State
  const [savedReports, setSavedReports] = useState<GeneratedReportRecord[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(false);
  const [historySearch, setHistorySearch] = useState('');
  const [historyActionId, setHistoryActionId] = useState<string | null>(null);

  const canCreate = can('reports:create');

  // Hydrate studio filters from query params (e.g., from TransactionDetailView)
  useEffect(() => {
    const qpTxId = searchParams.get('transactionId')?.trim();
    const qpType = searchParams.get('type') as ReportType | null;
    if (qpType && VALID_REPORT_TYPES.has(qpType)) {
      setSelectedType(qpType);
    }
    if (qpTxId) {
      setScopedTransactionIds([qpTxId]);
      setDatePreset('all');
      if (!qpType) {
        setSelectedType('dispute_packet');
      }
      setActiveTab('studio');
    }
  }, [searchParams]);

  const loadHistory = async () => {
    if (!activeWorkspace) return;
    setLoadingHistory(true);
    try {
      const records = await listWorkspaceReports(activeWorkspace.id);
      setSavedReports(records);
    } catch {
      notify({ variant: 'error', title: 'Failed to load report snapshots.' });
    } finally {
      setLoadingHistory(false);
    }
  };

  useEffect(() => {
    if (activeTab === 'history') {
      void loadHistory();
    }
  }, [activeTab, activeWorkspace?.id]);

  const buildCurrentCriteria = (): ReportFilterCriteria => ({
    datePreset,
    startDate: startDate || undefined,
    endDate: endDate || undefined,
    transactionIds: scopedTransactionIds.length > 0 ? scopedTransactionIds : undefined,
    counterpartyName: counterparty.trim() || undefined,
    transactionStatus: txStatus !== 'all' ? txStatus : undefined,
    paymentStatus: paymentStatus !== 'all' ? paymentStatus : undefined,
    deliveryStatus: deliveryStatus !== 'all' ? deliveryStatus : undefined,
    evidenceCategory: evidenceCategory !== 'all' ? evidenceCategory : undefined,
    reviewStatus: reviewStatus !== 'all' ? reviewStatus : undefined,
    artifactOriginFilter: artifactOriginFilter !== 'all' ? artifactOriginFilter : undefined,
    includeAiSuggestions: includeAi,
    includeTimeline: true,
    includeChecklists: true,
    includeComplaints: true,
    includeIntegrityHistory: true,
  });

  const handleGenerate = async (override?: {
    reportType?: ReportType;
    filterCriteria?: ReportFilterCriteria;
    title?: string;
  }) => {
    if (!activeWorkspace) return;
    setIsGenerating(true);

    const targetType = override?.reportType ?? selectedType;
    const filterCriteria = override?.filterCriteria ?? buildCurrentCriteria();
    const targetTitle = override?.title ?? (customTitle.trim() || undefined);

    try {
      const payload = await generateReportPayload({
        workspaceId: activeWorkspace.id,
        workspaceName: activeWorkspace.name,
        workspaceSlug: activeWorkspace.slug,
        currency: activeWorkspace.currency || 'USD',
        actorUid: firebaseUser?.uid || 'user',
        actorName: userProfile?.displayName || firebaseUser?.displayName || 'Member',
        reportType: targetType,
        filterCriteria,
        customTitle: targetTitle,
      });

      setLastFilterCriteria(filterCriteria);
      setCurrentPayload(payload);
      setActiveTab('studio');
      notify({
        variant: 'success',
        title: `Report ${payload.reportNumber} generated successfully.`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: err instanceof Error ? err.message : 'Report generation failed.',
      });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadPdf = async (payloadToExport = currentPayload) => {
    if (!payloadToExport) return;
    setIsDownloadingPdf(true);
    try {
      await downloadReportPdf(payloadToExport);
      notify({ variant: 'success', title: 'PDF downloaded successfully.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to render PDF document.' });
    } finally {
      setIsDownloadingPdf(false);
    }
  };

  const handleDownloadCsv = (payloadToExport = currentPayload) => {
    if (!payloadToExport) return;
    try {
      downloadReportCsv(payloadToExport);
      notify({ variant: 'success', title: 'CSV downloaded with formula-injection protection.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to generate CSV export.' });
    }
  };

  const handleSaveSnapshot = async () => {
    if (!currentPayload || !activeWorkspace || !canCreate) return;
    setIsSaving(true);
    try {
      const saved = await saveGeneratedReportSnapshot({
        workspaceId: activeWorkspace.id,
        payload: currentPayload,
        format: 'both',
        filterCriteria: lastFilterCriteria ?? buildCurrentCriteria(),
        actorUid: firebaseUser?.uid || 'user',
        actorName: userProfile?.displayName || firebaseUser?.displayName || 'Member',
      });
      setSavedReports((prev) => [saved, ...prev.filter((item) => item.id !== saved.id)]);
      notify({ variant: 'success', title: 'Report snapshot archived in workspace history.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to save snapshot.' });
    } finally {
      setIsSaving(false);
    }
  };

  const buildPayloadFromHistoryRecord = async (record: GeneratedReportRecord) => {
    if (!activeWorkspace) return null;
    const saved = record.filterCriteria ?? {};
    const criteria: ReportFilterCriteria = {
      datePreset: saved.datePreset ?? 'all',
      startDate: saved.startDate,
      endDate: saved.endDate,
      transactionIds: saved.transactionIds,
      counterpartyName: saved.counterpartyName,
      transactionStatus: saved.transactionStatus,
      paymentStatus: saved.paymentStatus,
      deliveryStatus: saved.deliveryStatus,
      evidenceCategory: saved.evidenceCategory,
      reviewStatus: saved.reviewStatus,
      artifactOriginFilter: saved.artifactOriginFilter,
      includeAiSuggestions: saved.includeAiSuggestions ?? true,
      includeTimeline: saved.includeTimeline ?? true,
      includeChecklists: saved.includeChecklists ?? true,
      includeComplaints: saved.includeComplaints ?? true,
      includeIntegrityHistory: saved.includeIntegrityHistory ?? true,
    };

    return generateReportPayload({
      workspaceId: activeWorkspace.id,
      workspaceName: activeWorkspace.name,
      workspaceSlug: activeWorkspace.slug,
      currency: activeWorkspace.currency || 'USD',
      actorUid: firebaseUser?.uid || 'user',
      actorName: userProfile?.displayName || firebaseUser?.displayName || 'Member',
      reportType: record.reportType,
      filterCriteria: criteria,
      customTitle: record.title,
    });
  };

  const handleHistoryAction = async (
    record: GeneratedReportRecord,
    action: 'open' | 'pdf' | 'csv'
  ) => {
    setHistoryActionId(record.id);
    try {
      const payload = await buildPayloadFromHistoryRecord(record);
      if (!payload) return;

      if (action === 'open') {
        setSelectedType(record.reportType);
        setCustomTitle(record.title);
        setCurrentPayload(payload);
        setActiveTab('studio');
        notify({ variant: 'info', title: `Loaded ${record.reportNumber} into Report Studio.` });
      } else if (action === 'pdf') {
        await handleDownloadPdf(payload);
      } else {
        handleDownloadCsv(payload);
      }
    } catch {
      notify({ variant: 'error', title: 'Failed to compile report snapshot for export.' });
    } finally {
      setHistoryActionId(null);
    }
  };

  const handleArchive = async (reportId: string) => {
    if (!activeWorkspace) return;
    try {
      await archiveWorkspaceReport(activeWorkspace.id, reportId);
      setSavedReports((prev) => prev.filter((r) => r.id !== reportId));
      notify({ variant: 'success', title: 'Report snapshot removed from view.' });
    } catch {
      notify({ variant: 'error', title: 'Failed to archive snapshot.' });
    }
  };

  const clearScopedTransactions = () => {
    setScopedTransactionIds([]);
    if (searchParams.has('transactionId')) {
      const next = new URLSearchParams(searchParams);
      next.delete('transactionId');
      setSearchParams(next, { replace: true });
    }
  };

  const filteredHistory = savedReports.filter((r) => {
    if (!historySearch.trim()) return true;
    const q = historySearch.toLowerCase();
    return (
      r.reportNumber.toLowerCase().includes(q) ||
      r.title.toLowerCase().includes(q) ||
      r.createdByName.toLowerCase().includes(q)
    );
  });

  return (
    <AppShell
      title="Reports & Export Engine"
      subtitle="Generate audited dossiers, export cryptographic manifests, and review snapshot history"
      actions={
        <div className="flex items-center gap-2">
          <div className="inline-flex rounded-[4px] border border-neutral-border bg-ivory-elevated p-0.5">
            <button
              type="button"
              onClick={() => setActiveTab('studio')}
              className={`rounded-[3px] px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'studio'
                  ? 'bg-ink text-ivory shadow-xs'
                  : 'text-slate hover:text-ink'
              }`}
            >
              Report Studio
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('history')}
              className={`rounded-[3px] px-3 py-1 text-xs font-medium transition-colors cursor-pointer ${
                activeTab === 'history'
                  ? 'bg-ink text-ivory shadow-xs'
                  : 'text-slate hover:text-ink'
              }`}
            >
              Export History
            </button>
          </div>
        </div>
      }
    >
      {activeTab === 'studio' ? (
        <div className="space-y-6">
          {/* STEP 1: REPORT CONFIGURATION CARD */}
          <div className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border/60 pb-3">
              <div>
                <h2 className="font-display text-base font-semibold text-ink">
                  1. Select Report Framework
                </h2>
                <p className="text-xs text-slate">
                  Choose the objective and level of detail required for this report.
                </p>
              </div>
              <span className="font-mono text-[11px] text-brass-text bg-ivory border border-neutral-border px-2 py-0.5 rounded-[3px]">
                Deterministic Facts + Labeled AI
              </span>
            </div>

            {scopedTransactionIds.length > 0 && (
              <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-brass/40 bg-ivory-elevated px-3.5 py-2.5 text-xs">
                <div>
                  <span className="font-semibold text-ink">Single-Transaction Scope Active:</span>{' '}
                  <span className="font-mono text-brass-text">
                    {scopedTransactionIds.join(', ')}
                  </span>
                </div>
                <button
                  type="button"
                  onClick={clearScopedTransactions}
                  className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-0.5 text-[11px] font-medium text-ink hover:bg-ivory cursor-pointer"
                >
                  <X className="h-3 w-3" aria-hidden="true" />
                  Clear Tx Scope
                </button>
              </div>
            )}

            {/* Type Cards Grid */}
            <div className="mt-4 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
              {REPORT_TYPE_OPTIONS.map((opt) => {
                const isSelected = selectedType === opt.type;
                return (
                  <button
                    key={opt.type}
                    type="button"
                    onClick={() => {
                      setSelectedType(opt.type);
                      setCustomTitle(getDefaultReportTitle(opt.type));
                    }}
                    className={`text-left p-3.5 rounded-[4px] border transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-ink bg-ivory-elevated ring-1 ring-ink/10'
                        : 'border-neutral-border bg-white hover:border-slate/40 hover:bg-ivory/50'
                    }`}
                  >
                    <div className="flex items-center justify-between">
                      <span className="font-mono text-[10px] text-brass-text font-semibold uppercase tracking-wider">
                        {opt.badge}
                      </span>
                      {isSelected && <CheckCircle2 className="h-4 w-4 text-ink" />}
                    </div>
                    <div className="mt-1 font-display text-sm font-semibold text-ink">
                      {opt.title}
                    </div>
                    <div className="mt-1 text-xs text-slate leading-relaxed">
                      {opt.description}
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Title Customization */}
            <div className="mt-4 pt-3 border-t border-neutral-border/60 flex flex-col sm:flex-row gap-3 items-start sm:items-center">
              <label
                htmlFor="report-custom-title"
                className="text-xs font-medium text-slate whitespace-nowrap"
              >
                Report Title:
              </label>
              <input
                id="report-custom-title"
                type="text"
                value={customTitle}
                onChange={(e) => setCustomTitle(e.target.value)}
                placeholder={getDefaultReportTitle(selectedType)}
                className="w-full sm:flex-1 rounded-[4px] border border-neutral-border bg-ivory-elevated px-3 py-1.5 text-xs text-ink focus:border-ink focus:bg-white focus:outline-none"
              />
            </div>

            {/* STEP 2: FILTERS & PARAMETERS */}
            <div className="mt-6 pt-4 border-t border-neutral-border/60">
              <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate mb-3">
                <Filter className="h-3.5 w-3.5" aria-hidden="true" />
                <span>2. Filter Scope &amp; Criteria</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {/* Date Preset */}
                <div>
                  <label
                    htmlFor="report-date-preset"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Timeframe Preset
                  </label>
                  <select
                    id="report-date-preset"
                    value={datePreset}
                    onChange={(e) => setDatePreset(e.target.value as DatePreset)}
                    disabled={scopedTransactionIds.length > 0}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink disabled:opacity-60"
                  >
                    <option value="7d">Last 7 Days</option>
                    <option value="30d">Last 30 Days</option>
                    <option value="90d">Last 90 Days</option>
                    <option value="1y">Last 12 Months</option>
                    <option value="all">All Recorded History</option>
                    <option value="custom">Custom Date Range</option>
                  </select>
                </div>

                {/* Counterparty Search */}
                <div>
                  <label
                    htmlFor="report-counterparty"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Counterparty Filter
                  </label>
                  <input
                    id="report-counterparty"
                    type="text"
                    value={counterparty}
                    onChange={(e) => setCounterparty(e.target.value)}
                    disabled={scopedTransactionIds.length > 0}
                    placeholder="Customer / buyer name"
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink disabled:opacity-60"
                  />
                </div>

                {/* Transaction Status */}
                <div>
                  <label
                    htmlFor="report-tx-status"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Transaction Status
                  </label>
                  <select
                    id="report-tx-status"
                    value={txStatus}
                    onChange={(e) => setTxStatus(e.target.value)}
                    disabled={scopedTransactionIds.length > 0}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink disabled:opacity-60"
                  >
                    <option value="all">All Statuses</option>
                    <option value="draft">Draft</option>
                    <option value="open">Open</option>
                    <option value="completed">Completed</option>
                    <option value="disputed">Disputed</option>
                    <option value="cancelled">Cancelled</option>
                  </select>
                </div>

                {/* Payment Status */}
                <div>
                  <label
                    htmlFor="report-payment-status"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Payment Status
                  </label>
                  <select
                    id="report-payment-status"
                    value={paymentStatus}
                    onChange={(e) => setPaymentStatus(e.target.value)}
                    disabled={scopedTransactionIds.length > 0}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink disabled:opacity-60"
                  >
                    <option value="all">All Payment States</option>
                    <option value="paid">Paid</option>
                    <option value="unpaid">Unpaid</option>
                    <option value="partially_paid">Partially Paid</option>
                    <option value="refunded">Refunded</option>
                    <option value="partially_refunded">Partially Refunded</option>
                  </select>
                </div>

                {/* Delivery Status */}
                <div>
                  <label
                    htmlFor="report-delivery-status"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Delivery Status
                  </label>
                  <select
                    id="report-delivery-status"
                    value={deliveryStatus}
                    onChange={(e) => setDeliveryStatus(e.target.value)}
                    disabled={scopedTransactionIds.length > 0}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink disabled:opacity-60"
                  >
                    <option value="all">All Delivery States</option>
                    <option value="not_applicable">Not Applicable</option>
                    <option value="pending">Pending Dispatch</option>
                    <option value="processing">Processing</option>
                    <option value="shipped">Shipped / In Transit</option>
                    <option value="delivered">Delivered</option>
                    <option value="failed">Failed</option>
                    <option value="returned">Returned</option>
                  </select>
                </div>

                {/* Evidence Category */}
                <div>
                  <label
                    htmlFor="report-evidence-category"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Evidence Category
                  </label>
                  <select
                    id="report-evidence-category"
                    value={evidenceCategory}
                    onChange={(e) => setEvidenceCategory(e.target.value)}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink"
                  >
                    <option value="all">All Categories</option>
                    <option value="invoice">Invoice</option>
                    <option value="payment_proof">Payment Proof</option>
                    <option value="delivery_confirmation">Delivery Confirmation</option>
                    <option value="waybill">Waybill</option>
                    <option value="contract">Contract</option>
                    <option value="communication">Communication</option>
                    <option value="other">Other</option>
                  </select>
                </div>

                {/* Review Status */}
                <div>
                  <label
                    htmlFor="report-review-status"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Evidence Review Status
                  </label>
                  <select
                    id="report-review-status"
                    value={reviewStatus}
                    onChange={(e) => setReviewStatus(e.target.value)}
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink"
                  >
                    <option value="all">All Review States</option>
                    <option value="verified">Verified</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>

                {/* Artifact Privacy Scope */}
                <div>
                  <label
                    htmlFor="report-artifact-origin"
                    className="block text-[11px] font-medium text-slate mb-1"
                  >
                    Artifact Privacy Scope
                  </label>
                  <select
                    id="report-artifact-origin"
                    value={artifactOriginFilter}
                    onChange={(e) =>
                      setArtifactOriginFilter(
                        e.target.value as 'all' | 'redacted_only' | 'originals_only'
                      )
                    }
                    className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink focus:outline-none focus:border-ink"
                  >
                    <option value="all">All Artifacts (Originals + Redacted)</option>
                    <option value="redacted_only">Redacted Derivatives Only</option>
                    <option value="originals_only">Original Evidence Only</option>
                  </select>
                </div>
              </div>

              {datePreset === 'custom' && scopedTransactionIds.length === 0 && (
                <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 p-2.5 rounded-[4px] bg-ivory-elevated border border-neutral-border">
                  <div>
                    <label
                      htmlFor="report-start-date"
                      className="block text-[11px] font-medium text-slate mb-1"
                    >
                      Start Date
                    </label>
                    <input
                      id="report-start-date"
                      type="date"
                      value={startDate}
                      onChange={(e) => setStartDate(e.target.value)}
                      className="w-full rounded-[4px] border border-neutral-border bg-white px-2.5 py-1 text-xs text-ink"
                    />
                  </div>
                  <div>
                    <label
                      htmlFor="report-end-date"
                      className="block text-[11px] font-medium text-slate mb-1"
                    >
                      End Date
                    </label>
                    <input
                      id="report-end-date"
                      type="date"
                      value={endDate}
                      onChange={(e) => setEndDate(e.target.value)}
                      className="w-full rounded-[4px] border border-neutral-border bg-white px-2.5 py-1 text-xs text-ink"
                    />
                  </div>
                </div>
              )}

              {/* Toggles */}
              <div className="mt-4 flex flex-wrap items-center gap-4 text-xs text-ink">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={includeAi}
                    onChange={(e) => setIncludeAi(e.target.checked)}
                    className="rounded border-neutral-border text-ink focus:ring-ink"
                  />
                  <span>Include AI Suggestions (Clearly labeled as machine-generated)</span>
                </label>
              </div>

              {/* Generate Trigger */}
              <div className="mt-5 flex justify-end">
                <PrimaryButton
                  onClick={() => void handleGenerate()}
                  disabled={isGenerating}
                  size="md"
                >
                  {isGenerating ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin mr-1.5" />
                      Compiling Audit Records...
                    </>
                  ) : (
                    <>
                      <FileCheck className="h-4 w-4 mr-1.5" />
                      Generate &amp; Preview Report
                    </>
                  )}
                </PrimaryButton>
              </div>
            </div>
          </div>

          {/* STEP 3: LIVE PREVIEW & EXPORT ACTIONS */}
          {currentPayload && (
            <div className="rounded-[6px] border border-neutral-border bg-white shadow-xs overflow-hidden">
              {/* Report Header Bar */}
              <div className="bg-ink p-4 sm:p-5 text-ivory flex flex-col md:flex-row md:items-center justify-between gap-4">
                <div>
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-semibold px-2 py-0.5 rounded-[3px] bg-ivory/15 text-brass">
                      {currentPayload.reportNumber}
                    </span>
                    <span className="text-xs text-ivory/70">
                      Generated:{' '}
                      {new Date(currentPayload.generatedAt).toLocaleString('en-US', {
                        hour12: false,
                      })}
                    </span>
                  </div>
                  <h3 className="mt-1 font-display text-lg font-semibold text-white">
                    {currentPayload.title}
                  </h3>
                  <p className="text-xs text-ivory/70">
                    Workspace: {currentPayload.workspaceName} ({currentPayload.workspaceSlug}) ·
                    Operator: {currentPayload.generatedByName}
                  </p>
                </div>

                {/* Export Buttons */}
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    disabled={isDownloadingPdf}
                    onClick={() => void handleDownloadPdf(currentPayload)}
                    className="inline-flex items-center gap-1.5 rounded-[4px] bg-white px-3 py-1.5 text-xs font-semibold text-ink shadow-xs hover:bg-ivory transition-colors disabled:opacity-60 cursor-pointer"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {isDownloadingPdf ? 'Rendering PDF...' : 'Export PDF'}
                  </button>
                  <button
                    type="button"
                    onClick={() => handleDownloadCsv(currentPayload)}
                    className="inline-flex items-center gap-1.5 rounded-[4px] bg-ivory/20 px-3 py-1.5 text-xs font-semibold text-white border border-white/20 hover:bg-ivory/30 transition-colors cursor-pointer"
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Export CSV
                  </button>
                  {canCreate && (
                    <button
                      type="button"
                      onClick={() => void handleSaveSnapshot()}
                      disabled={
                        isSaving || currentPayload.completeness?.isComplete === false
                      }
                      title={
                        currentPayload.completeness?.isComplete === false
                          ? 'Incomplete reports cannot be archived as completed snapshots'
                          : undefined
                      }
                      className="inline-flex items-center gap-1.5 rounded-[4px] bg-brass px-3 py-1.5 text-xs font-semibold text-ink shadow-xs hover:bg-brass-light transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Archive className="h-3.5 w-3.5" />
                      {isSaving ? 'Archiving...' : 'Save Snapshot'}
                    </button>
                  )}
                </div>
              </div>

              {currentPayload.completeness?.isPartial && (
                <div className="border-b border-amber-300 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <span className="font-semibold">Incomplete Report Data Warning: </span>
                  {currentPayload.completeness.warnings.join(' ') ||
                    'Safety pagination limits were reached before full dataset retrieval completed.'}
                </div>
              )}

              {/* KPI Strip */}
              <div className="grid grid-cols-2 sm:grid-cols-4 divide-x divide-neutral-border/60 border-b border-neutral-border bg-ivory-elevated">
                <div className="p-3.5">
                  <div className="text-[11px] font-medium text-slate">Transactions</div>
                  <div className="mt-0.5 font-display text-lg font-semibold text-ink">
                    {currentPayload.counts.transactions}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] font-medium text-slate">Total Volume</div>
                  <div className="mt-0.5 font-display text-lg font-semibold text-ink">
                    {currentPayload.currency}{' '}
                    {minorToMajorString(
                      currentPayload.financials.totalVolumeMinor,
                      currentPayload.currency
                    )}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] font-medium text-slate">Evidence Files</div>
                  <div className="mt-0.5 font-display text-lg font-semibold text-ink">
                    {currentPayload.counts.evidenceFiles}
                  </div>
                </div>
                <div className="p-3.5">
                  <div className="text-[11px] font-medium text-slate">Hash Health</div>
                  <div className="mt-0.5 font-display text-sm font-semibold text-ink flex items-center gap-1.5">
                    <span className="text-green-700">
                      {currentPayload.counts.integrityMatches} Match
                    </span>
                    <span>/</span>
                    <span
                      className={
                        currentPayload.counts.integrityMismatches > 0
                          ? 'text-red-700'
                          : 'text-slate'
                      }
                    >
                      {currentPayload.counts.integrityMismatches} Flagged
                    </span>
                  </div>
                </div>
              </div>

              {/* Executive Summary Box */}
              <div className="p-4 sm:p-5 border-b border-neutral-border">
                <h4 className="text-xs font-semibold uppercase tracking-wider text-slate">
                  Executive Summary
                </h4>
                <p className="mt-1.5 text-xs text-ink leading-relaxed">
                  {currentPayload.executiveSummary}
                </p>
                <div className="mt-2 text-[11px] text-slate italic">
                  Filter scope: {currentPayload.filterSummary}
                </div>
              </div>

              {/* Preview Tables Section */}
              <div className="p-4 sm:p-5 space-y-6">
                {/* Transactions Preview */}
                <div>
                  <h4 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                    <span>Transactions ({currentPayload.transactions.length})</span>
                    <span className="text-xs text-slate font-normal">
                      Showing up to 25 items in preview
                    </span>
                  </h4>

                  <div className="mt-2.5 overflow-x-auto rounded-[4px] border border-neutral-border">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-ivory border-b border-neutral-border text-slate font-medium">
                        <tr>
                          <th className="py-2 px-3">Reference</th>
                          <th className="py-2 px-3">Date</th>
                          <th className="py-2 px-3">Counterparty</th>
                          <th className="py-2 px-3">Status</th>
                          <th className="py-2 px-3 text-right">Amount</th>
                          <th className="py-2 px-3 text-center">Evidence</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-neutral-border/60">
                        {currentPayload.transactions.slice(0, 25).map((tx) => (
                          <tr key={tx.id} className="hover:bg-ivory/40">
                            <td className="py-2 px-3 font-mono font-medium text-ink">
                              {tx.reference}
                            </td>
                            <td className="py-2 px-3 text-slate">{tx.orderDate}</td>
                            <td className="py-2 px-3 font-medium text-ink">{tx.customerName}</td>
                            <td className="py-2 px-3">
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-[2px] bg-ivory border border-neutral-border text-slate">
                                {tx.transactionStatus} / {tx.paymentStatus}
                              </span>
                            </td>
                            <td className="py-2 px-3 text-right font-semibold text-ink">
                              {tx.currency}{' '}
                              {minorToMajorString(tx.totalAmountMinor, tx.currency)}
                            </td>
                            <td className="py-2 px-3 text-center">
                              <span className="font-mono text-[10px] px-1.5 py-0.5 rounded-[2px] bg-ivory-elevated text-ink">
                                {tx.evidenceCount} files
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>

                {currentPayload.evidenceInventory.length > 0 && (
                  <div>
                    <h4 className="font-display text-sm font-semibold text-ink flex items-center justify-between">
                      <span>Evidence Artifacts ({currentPayload.evidenceInventory.length})</span>
                      <span className="text-xs text-slate font-normal">
                        Showing up to 25 items in preview
                      </span>
                    </h4>
                    <div className="mt-2.5 overflow-x-auto rounded-[4px] border border-neutral-border">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-ivory border-b border-neutral-border text-slate font-medium">
                          <tr>
                            <th className="py-2 px-3">File Name</th>
                            <th className="py-2 px-3">Artifact Origin</th>
                            <th className="py-2 px-3">Category</th>
                            <th className="py-2 px-3">Integrity</th>
                            <th className="py-2 px-3">SHA-256 Prefix</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-neutral-border/60">
                          {currentPayload.evidenceInventory.slice(0, 25).map((ev) => (
                            <tr key={ev.id} className="hover:bg-ivory/40">
                              <td className="py-2 px-3 font-medium text-ink">
                                <div>{ev.fileName}</div>
                                {ev.isRedactedDerivative && ev.originalEvidenceId && (
                                  <div className="font-mono text-[10px] text-slate">
                                    Derived from {ev.originalEvidenceId}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3">
                                <div className="flex flex-wrap gap-1">
                                  <EvidenceArtifactOriginBadge
                                    isRedactedDerivative={ev.isRedactedDerivative}
                                    redactionVersion={ev.redactionVersion ?? undefined}
                                  />
                                  {ev.isRedactedDerivative && ev.redactionVerificationStatus && (
                                    <RedactionVerificationBadge
                                      status={ev.redactionVerificationStatus}
                                    />
                                  )}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-slate">
                                {ev.category.replace(/_/g, ' ')}
                              </td>
                              <td className="py-2 px-3 font-mono text-[10px] text-ink">
                                {ev.integrityStatus}
                              </td>
                              <td className="py-2 px-3 font-mono text-[10px] text-slate">
                                {ev.sha256 ? `${ev.sha256.slice(0, 16)}...` : '—'}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}

                {/* Limitations & Disclaimers Banner */}
                <div className="rounded-[4px] border border-neutral-border bg-ivory p-4 text-xs text-slate space-y-2">
                  <div className="flex items-center gap-2 font-semibold text-ink">
                    <Shield className="h-4 w-4 text-brass-text" />
                    <span>Audit Assurances &amp; Point-in-Time Limitations</span>
                  </div>
                  {currentPayload.limitations.map((lim, idx) => (
                    <p key={idx} className="leading-relaxed">
                      • {lim}
                    </p>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      ) : (
        /* TAB 2: EXPORT HISTORY & SAVED SNAPSHOTS */
        <div className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1 max-w-sm">
              <Search className="absolute left-3 top-2.5 h-3.5 w-3.5 text-slate" />
              <input
                type="text"
                value={historySearch}
                onChange={(e) => setHistorySearch(e.target.value)}
                placeholder="Search report number, title..."
                className="w-full rounded-[4px] border border-neutral-border bg-white pl-9 pr-3 py-1.5 text-xs text-ink placeholder:text-slate focus:border-ink focus:outline-none"
              />
            </div>
            <SecondaryButton onClick={() => void loadHistory()} size="sm">
              <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loadingHistory ? 'animate-spin' : ''}`} />
              Refresh Snapshots
            </SecondaryButton>
          </div>

          <div className="rounded-[6px] border border-neutral-border bg-white overflow-hidden shadow-xs">
            {filteredHistory.length === 0 ? (
              <div className="p-8 text-center text-xs text-slate">
                <FileText className="h-8 w-8 text-slate/40 mx-auto mb-2" />
                <p className="font-medium text-ink">No saved report snapshots found.</p>
                <p className="mt-1">
                  Generate a report in the Report Studio and click &ldquo;Save Snapshot&rdquo; to
                  archive point-in-time audit records.
                </p>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-ivory border-b border-neutral-border text-slate font-medium">
                    <tr>
                      <th className="py-2.5 px-3">Report Number</th>
                      <th className="py-2.5 px-3">Title &amp; Type</th>
                      <th className="py-2.5 px-3">Scope Summary</th>
                      <th className="py-2.5 px-3">Records</th>
                      <th className="py-2.5 px-3">Archived By</th>
                      <th className="py-2.5 px-3">Date</th>
                      <th className="py-2.5 px-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border/60">
                    {filteredHistory.map((r) => {
                      const rowBusy = historyActionId === r.id;
                      return (
                        <tr key={r.id} className="hover:bg-ivory/40">
                          <td className="py-2.5 px-3 font-mono font-medium text-ink">
                            {r.reportNumber}
                          </td>
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-ink">{r.title}</div>
                            <div className="font-mono text-[10px] text-slate uppercase">
                              {r.reportType.replace(/_/g, ' ')}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-slate max-w-xs truncate">
                            {r.description || r.summary}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-[11px] text-ink">
                            {r.recordCounts.transactions} tx / {r.recordCounts.evidence} ev
                          </td>
                          <td className="py-2.5 px-3 text-slate">{r.createdByName}</td>
                          <td className="py-2.5 px-3 text-slate">
                            {new Date(r.createdAt).toLocaleDateString()}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="inline-flex items-center gap-1.5">
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleHistoryAction(r, 'open')}
                                className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] font-medium text-ink hover:bg-ivory disabled:opacity-50 cursor-pointer"
                                title="Open in Report Studio"
                              >
                                <ExternalLink className="h-3 w-3" />
                                Open
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleHistoryAction(r, 'pdf')}
                                className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] font-medium text-ink hover:bg-ivory disabled:opacity-50 cursor-pointer"
                                title="Download PDF"
                              >
                                <Download className="h-3 w-3" />
                                PDF
                              </button>
                              <button
                                type="button"
                                disabled={rowBusy}
                                onClick={() => void handleHistoryAction(r, 'csv')}
                                className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] font-medium text-ink hover:bg-ivory disabled:opacity-50 cursor-pointer"
                                title="Download CSV"
                              >
                                <FileSpreadsheet className="h-3 w-3" />
                                CSV
                              </button>
                              <button
                                type="button"
                                onClick={() => void handleArchive(r.id)}
                                className="text-slate hover:text-red-700 transition-colors p-1 cursor-pointer"
                                title="Archive snapshot"
                                aria-label={`Archive ${r.reportNumber}`}
                              >
                                <Archive className="h-3.5 w-3.5" />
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
        </div>
      )}
    </AppShell>
  );
};
