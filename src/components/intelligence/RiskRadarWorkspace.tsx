import React, { useState, useEffect, useMemo, useCallback } from 'react';
import { Link } from 'react-router-dom';
import {
  Radar,
  AlertTriangle,
  AlertOctagon,
  CheckCircle2,
  Clock,
  Search,
  RefreshCw,
  ShieldCheck,
  FileText,
  DollarSign,
  Truck,
  Repeat,
  MessageSquareWarning,
  TrendingUp,
  X,
  History,
  Check,
  Eye,
  SlidersHorizontal,
  Layers
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import type {
  RiskRadarFinding,
  RiskRadarScanResult,
  RiskCategory,
  RiskSeverity,
  RiskFindingStatus,
  RiskFindingReviewAction,
  RiskConfidence
} from '../../types/riskRadar';
import {
  executeRiskRadarScan,
  getRiskRadarFindings,
  getFindingReviewHistory,
  applyRiskFindingReviewAction,
  getAllowedActionsForStatus,
  type RiskRadarPersistenceAdapter
} from '../../services/intelligence/riskRadarService';
import { PrimaryButton, SecondaryButton } from '../ui/Button';

export interface RiskRadarWorkspaceProps {
  previewMode?: boolean;
  previewWorkspaceId?: string;
  persistenceAdapter?: RiskRadarPersistenceAdapter;
}

const CATEGORY_META: Record<
  RiskCategory,
  { label: string; icon: React.ElementType; color: string; bgColor: string; borderColor: string }
> = {
  duplicate_payment: {
    label: 'Duplicate Payment',
    icon: Repeat,
    color: 'text-amber-800',
    bgColor: 'bg-amber-50',
    borderColor: 'border-amber-200'
  },
  unusual_refund: {
    label: 'Unusual Refund',
    icon: DollarSign,
    color: 'text-rose-800',
    bgColor: 'bg-rose-50',
    borderColor: 'border-rose-200'
  },
  delivery_failure: {
    label: 'Delivery Failure',
    icon: Truck,
    color: 'text-orange-800',
    bgColor: 'bg-orange-50',
    borderColor: 'border-orange-200'
  },
  amount_inconsistency: {
    label: 'Amount Inconsistency',
    icon: FileText,
    color: 'text-purple-800',
    bgColor: 'bg-purple-50',
    borderColor: 'border-purple-200'
  },
  lifecycle_anomaly: {
    label: 'Lifecycle Anomaly',
    icon: AlertOctagon,
    color: 'text-red-800',
    bgColor: 'bg-red-50',
    borderColor: 'border-red-200'
  },
  complaint_pattern: {
    label: 'Complaint Pattern',
    icon: MessageSquareWarning,
    color: 'text-amber-800',
    bgColor: 'bg-amber-50',
    borderColor: 'border-amber-200'
  },
  operational_inconsistency: {
    label: 'Operational Inconsistency',
    icon: SlidersHorizontal,
    color: 'text-indigo-800',
    bgColor: 'bg-indigo-50',
    borderColor: 'border-indigo-200'
  },
  historical_baseline: {
    label: 'Historical Baseline Outlier',
    icon: TrendingUp,
    color: 'text-blue-800',
    bgColor: 'bg-blue-50',
    borderColor: 'border-blue-200'
  }
};

const SEVERITY_BADGE_STYLE: Record<RiskSeverity, { label: string; badge: string; dot: string }> = {
  critical: {
    label: 'Critical',
    badge: 'border-red-200 bg-red-50 text-red-800',
    dot: 'bg-red-500'
  },
  high: {
    label: 'High',
    badge: 'border-amber-200 bg-amber-50 text-amber-800',
    dot: 'bg-amber-500'
  },
  medium: {
    label: 'Medium',
    badge: 'border-blue-200 bg-blue-50 text-blue-800',
    dot: 'bg-blue-500'
  },
  low: {
    label: 'Low',
    badge: 'border-neutral-200 bg-neutral-100 text-neutral-700',
    dot: 'bg-neutral-400'
  }
};

const CONFIDENCE_BADGE_STYLE: Record<RiskConfidence, { label: string; badge: string }> = {
  strong_evidence: {
    label: 'Strong Evidence',
    badge: 'border-emerald-200 bg-emerald-50 text-emerald-800'
  },
  moderate_evidence: {
    label: 'Moderate Evidence',
    badge: 'border-sky-200 bg-sky-50 text-sky-800'
  },
  weak_evidence: {
    label: 'Weak Evidence',
    badge: 'border-neutral-200 bg-neutral-50 text-neutral-700'
  },
  insufficient_information: {
    label: 'Insufficient Info',
    badge: 'border-neutral-200 bg-neutral-50 text-neutral-500'
  }
};

const STATUS_BADGE_STYLE: Record<RiskFindingStatus, { label: string; badge: string }> = {
  open: {
    label: 'Open Anomaly',
    badge: 'border-amber-300 bg-amber-50 text-amber-800 font-medium'
  },
  acknowledged: {
    label: 'Acknowledged',
    badge: 'border-blue-300 bg-blue-50 text-blue-800'
  },
  under_review: {
    label: 'Under Review',
    badge: 'border-indigo-300 bg-indigo-50 text-indigo-800 font-medium'
  },
  confirmed_anomaly: {
    label: 'Confirmed Anomaly',
    badge: 'border-red-300 bg-red-50 text-red-800 font-semibold'
  },
  false_positive: {
    label: 'False Positive',
    badge: 'border-neutral-300 bg-neutral-100 text-neutral-600'
  },
  resolved: {
    label: 'Resolved',
    badge: 'border-emerald-300 bg-emerald-50 text-emerald-800'
  }
};

const REVIEW_ACTION_OPTIONS: Array<{ key: RiskFindingReviewAction['action']; label: string }> = [
  { key: 'acknowledge', label: 'Acknowledge' },
  { key: 'mark_under_review', label: 'Under Review' },
  { key: 'confirm_anomaly', label: 'Confirm Anomaly' },
  { key: 'resolve', label: 'Resolve' },
  { key: 'mark_false_positive', label: 'False Positive' },
  { key: 'reopen', label: 'Reopen' }
];

function formatMoneyAmount(value: number, currency?: string): string {
  const iso = currency && /^[A-Z]{3}$/.test(currency) ? currency : 'USD';
  try {
    return new Intl.NumberFormat('en-US', {
      style: 'currency',
      currency: iso,
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    }).format(value);
  } catch {
    return `${value.toFixed(2)} ${iso}`;
  }
}

export const RiskRadarWorkspace: React.FC<RiskRadarWorkspaceProps> = ({
  previewMode = false,
  previewWorkspaceId = 'ws_dev_preview_feature_i',
  persistenceAdapter
}) => {
  const { activeWorkspace, activeRole, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();

  const [findings, setFindings] = useState<RiskRadarFinding[]>([]);
  const [lastScan, setLastScan] = useState<RiskRadarScanResult | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [scanning, setScanning] = useState<boolean>(false);
  const [scanMessage, setScanMessage] = useState<{ tone: 'success' | 'warning' | 'error'; text: string } | null>(null);
  const [selectedFinding, setSelectedFinding] = useState<RiskRadarFinding | null>(null);

  // Filters state
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedCategory, setSelectedCategory] = useState<string>('all');
  const [selectedSeverity, setSelectedSeverity] = useState<string>('all');
  const [selectedStatus, setSelectedStatus] = useState<string>('active');
  const [sortBy, setSortBy] = useState<'detectedAt' | 'severity' | 'confidence'>('severity');
  const [sortDirection, setSortDirection] = useState<'asc' | 'desc'>('desc');

  // Review Form in Modal
  const [reviewAction, setReviewAction] = useState<RiskFindingReviewAction['action']>('acknowledge');
  const [reviewNotes, setReviewNotes] = useState<string>('');
  const [submittingReview, setSubmittingReview] = useState<boolean>(false);
  const [reviewError, setReviewError] = useState<string | null>(null);

  const workspaceId = previewMode ? previewWorkspaceId : activeWorkspace?.id || '';
  const canRunScan = previewMode ? true : can('intelligence:run');
  const canReview = previewMode ? true : can('intelligence:review');
  const actorUid = previewMode ? 'usr_preview_analyst' : firebaseUser?.uid || '';
  const actorName = previewMode
    ? 'Preview Analyst'
    : userProfile?.displayName || firebaseUser?.displayName || 'Workspace Analyst';
  const actorRole = previewMode ? 'analyst' : activeRole || 'viewer';

  const loadFindingsData = useCallback(
    async (forceRefresh = false) => {
      if (!workspaceId) {
        setFindings([]);
        setLastScan(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setLoadError(null);
      try {
        const res = await getRiskRadarFindings(workspaceId, undefined, {
          userUid: actorUid,
          forceRefresh,
          persistence: persistenceAdapter
        });
        setFindings(res.findings);
        setLastScan(res.lastScan);
        if (res.truncated) {
          setScanMessage({
            tone: 'warning',
            text: 'Displayed findings reached the initial page-read cap. Run an expanded scan to load remaining records.'
          });
        }
      } catch (err: unknown) {
        const message = err instanceof Error ? err.message : 'Unable to load workspace risk findings.';
        setLoadError(message);
      } finally {
        setLoading(false);
      }
    },
    [workspaceId, actorUid, persistenceAdapter]
  );

  useEffect(() => {
    loadFindingsData(false);
  }, [loadFindingsData]);

  // Execute manual scan (never silently injects synthetic fixtures into real workspaces)
  const handleRunScan = async (expandPageBudget = false) => {
    if (!canRunScan) {
      setScanMessage({
        tone: 'error',
        text: 'Permission denied: Your workspace role does not allow running Risk Radar scans.'
      });
      return;
    }
    if (!workspaceId) {
      setScanMessage({
        tone: 'error',
        text: 'Select an active workspace before running a Risk Radar scan.'
      });
      return;
    }
    setScanning(true);
    setScanMessage(null);
    setLoadError(null);
    try {
      const scanUser = {
        uid: actorUid,
        displayName: actorName,
        role: actorRole
      };
      const res = await executeRiskRadarScan(workspaceId, scanUser, {
        maxPagesPerCollection: expandPageBudget ? 50 : undefined,
        persistence: persistenceAdapter
      });
      setLastScan(res);
      if (res.status === 'failed') {
        setScanMessage({
          tone: 'error',
          text: res.errorMessage || 'Risk Radar scan failed.'
        });
      } else {
        setFindings(res.findings);
        if (res.status === 'partial') {
          setScanMessage({
            tone: 'warning',
            text:
              res.partialReason ||
              `Partial scan completed (${res.transactionsScanned} transactions, ${res.evidenceScanned} evidence items). Expand scan budget to inspect remaining pages.`
          });
        } else {
          setScanMessage({
            tone: 'success',
            text: `Scan complete: ${res.findingsDetected} operational findings detected across ${res.transactionsScanned} transactions and ${res.evidenceScanned} evidence records in ${res.scanDurationMs}ms.`
          });
        }
      }
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to complete risk scan.';
      setScanMessage({ tone: 'error', text: message });
    } finally {
      setScanning(false);
    }
  };

  // Filtered and sorted findings
  const filteredFindings = useMemo(() => {
    let result = [...findings];

    if (searchQuery.trim()) {
      const q = searchQuery.toLowerCase().trim();
      result = result.filter(
        (f) =>
          f.title.toLowerCase().includes(q) ||
          f.explanation.toLowerCase().includes(q) ||
          f.ruleId.toLowerCase().includes(q) ||
          f.category.toLowerCase().includes(q) ||
          f.supportingRecords.some(
            (r) => r.reference.toLowerCase().includes(q) || r.label.toLowerCase().includes(q)
          )
      );
    }

    if (selectedCategory !== 'all') {
      result = result.filter((f) => f.category === selectedCategory);
    }

    if (selectedSeverity !== 'all') {
      result = result.filter((f) => f.severity === selectedSeverity);
    }

    if (selectedStatus === 'active') {
      result = result.filter(
        (f) =>
          f.status === 'open' ||
          f.status === 'acknowledged' ||
          f.status === 'under_review' ||
          f.status === 'confirmed_anomaly'
      );
    } else if (selectedStatus !== 'all') {
      result = result.filter((f) => f.status === selectedStatus);
    }

    const sortMultiplier = sortDirection === 'asc' ? 1 : -1;
    const severityRank: Record<RiskSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    const confidenceRank: Record<RiskConfidence, number> = {
      strong_evidence: 4,
      moderate_evidence: 3,
      weak_evidence: 2,
      insufficient_information: 1
    };

    result.sort((a, b) => {
      if (sortBy === 'severity') {
        return (severityRank[a.severity] - severityRank[b.severity]) * sortMultiplier;
      }
      if (sortBy === 'confidence') {
        return (confidenceRank[a.confidence] - confidenceRank[b.confidence]) * sortMultiplier;
      }
      return (new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime()) * sortMultiplier;
    });

    return result;
  }, [findings, searchQuery, selectedCategory, selectedSeverity, selectedStatus, sortBy, sortDirection]);

  // KPI calculations
  const kpiStats = useMemo(() => {
    const active = findings.filter(
      (f) =>
        f.status === 'open' ||
        f.status === 'acknowledged' ||
        f.status === 'under_review' ||
        f.status === 'confirmed_anomaly'
    );
    const criticalCount = active.filter((f) => f.severity === 'critical').length;
    const highCount = active.filter((f) => f.severity === 'high').length;
    const underReview = findings.filter((f) => f.status === 'under_review').length;
    const confirmed = findings.filter((f) => f.status === 'confirmed_anomaly').length;
    const resolved = findings.filter((f) => f.status === 'resolved' || f.status === 'false_positive').length;

    return {
      activeCount: active.length,
      criticalCount,
      highCount,
      underReviewCount: underReview,
      confirmedCount: confirmed,
      resolvedCount: resolved
    };
  }, [findings]);

  const allowedModalActions = useMemo(() => {
    if (!selectedFinding) return [];
    return getAllowedActionsForStatus(selectedFinding.status);
  }, [selectedFinding]);

  // Submit Review Decision
  const handleSubmitReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFinding) return;

    if (!canReview) {
      setReviewError('Access denied: Your workspace role is read-only for review decisions.');
      return;
    }

    const allowed = getAllowedActionsForStatus(selectedFinding.status);
    if (!allowed.includes(reviewAction)) {
      setReviewError(
        `Action "${reviewAction.replace(/_/g, ' ')}" is not permitted from status "${selectedFinding.status}".`
      );
      return;
    }

    setSubmittingReview(true);
    setReviewError(null);

    try {
      const reviewUser = {
        uid: actorUid,
        displayName: actorName,
        role: actorRole
      };

      const updated = await applyRiskFindingReviewAction(
        workspaceId,
        selectedFinding.id,
        reviewAction,
        reviewUser,
        reviewNotes,
        {
          expectedStatus: selectedFinding.status,
          expectedVersion: selectedFinding.version ?? 0,
          persistence: persistenceAdapter
        }
      );

      setFindings((prev) => prev.map((f) => (f.id === updated.id ? updated : f)));
      setSelectedFinding(updated);
      const nextAllowed = getAllowedActionsForStatus(updated.status);
      if (nextAllowed.length > 0) {
        setReviewAction(nextAllowed[0]);
      }
      setReviewNotes('');
      setScanMessage({
        tone: 'success',
        text: `Decision recorded: Finding marked as ${STATUS_BADGE_STYLE[updated.status].label}.`
      });
    } catch (err: unknown) {
      const message = err instanceof Error ? err.message : 'Failed to submit review action.';
      setReviewError(message);
    } finally {
      setSubmittingReview(false);
    }
  };

  return (
    <div className="space-y-6" data-testid="risk-radar-workspace">
      {/* Top Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 border-b border-neutral-200 pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="p-2 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg">
              <Radar className="w-5 h-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="text-xl font-semibold text-neutral-900 tracking-tight flex items-center gap-2">
                Explainable Business Risk Radar
              </h1>
              <p className="text-sm text-neutral-600 mt-0.5">
                Deterministic operational anomaly detection, contradictory transaction patterns, and verifiable risk evidence.
              </p>
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {lastScan?.status === 'partial' && canRunScan && (
            <SecondaryButton
              size="sm"
              onClick={() => handleRunScan(true)}
              disabled={scanning}
              className="text-xs border-amber-300 text-amber-900 bg-amber-50 hover:bg-amber-100"
            >
              Load Remaining Pages
            </SecondaryButton>
          )}

          <PrimaryButton
            size="sm"
            loading={scanning}
            onClick={() => handleRunScan(false)}
            disabled={!canRunScan}
            className="text-xs bg-rose-700 hover:bg-rose-800 text-white"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${scanning ? 'animate-spin' : ''}`} aria-hidden="true" />
            Run Detection Scan
          </PrimaryButton>
        </div>
      </div>

      {/* Load Error Banner */}
      {loadError && (
        <div
          role="alert"
          className="p-3.5 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center justify-between"
        >
          <div className="flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => loadFindingsData(true)}
            className="text-red-900 font-medium underline ml-4 shrink-0"
          >
            Retry
          </button>
        </div>
      )}

      {/* Scan Feedback Banner */}
      {scanMessage && (
        <div
          role={scanMessage.tone === 'error' ? 'alert' : 'status'}
          className={`p-3.5 rounded-lg border text-xs flex items-center justify-between ${
            scanMessage.tone === 'error'
              ? 'bg-red-50 border-red-200 text-red-900'
              : scanMessage.tone === 'warning'
              ? 'bg-amber-50 border-amber-200 text-amber-950'
              : 'bg-neutral-50 border-neutral-200 text-neutral-800'
          }`}
        >
          <div className="flex items-center gap-2">
            {scanMessage.tone === 'error' ? (
              <AlertOctagon className="w-4 h-4 text-red-600 shrink-0" aria-hidden="true" />
            ) : scanMessage.tone === 'warning' ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" aria-hidden="true" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" aria-hidden="true" />
            )}
            <span>{scanMessage.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setScanMessage(null)}
            className="text-neutral-600 hover:text-neutral-900 text-xs ml-4 shrink-0"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* KPI Overview Strip */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3.5">
        <div className="bg-white border border-neutral-200 rounded-lg p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-neutral-500 mb-1">
            <span>Active Anomalies</span>
            <AlertTriangle className="w-4 h-4 text-rose-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-neutral-900 tracking-tight" data-testid="kpi-active-count">
            {kpiStats.activeCount}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1 flex items-center gap-1.5">
            <span className="font-semibold text-rose-700">{kpiStats.criticalCount} Critical</span>
            <span>•</span>
            <span className="font-semibold text-amber-700">{kpiStats.highCount} High</span>
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-neutral-500 mb-1">
            <span>Under Review</span>
            <Clock className="w-4 h-4 text-indigo-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-neutral-900 tracking-tight">
            {kpiStats.underReviewCount}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">
            Investigation in progress
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-neutral-500 mb-1">
            <span>Confirmed Anomalies</span>
            <AlertOctagon className="w-4 h-4 text-red-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-neutral-900 tracking-tight">
            {kpiStats.confirmedCount}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">
            Human verified issues
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3.5 shadow-xs">
          <div className="flex items-center justify-between text-xs text-neutral-500 mb-1">
            <span>Resolved / FP</span>
            <ShieldCheck className="w-4 h-4 text-emerald-600" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-neutral-900 tracking-tight">
            {kpiStats.resolvedCount}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">
            Addressed &amp; closed
          </div>
        </div>

        <div className="bg-white border border-neutral-200 rounded-lg p-3.5 shadow-xs col-span-2 sm:col-span-1">
          <div className="flex items-center justify-between text-xs text-neutral-500 mb-1">
            <span>Records Scanned</span>
            <Layers className="w-4 h-4 text-neutral-500" aria-hidden="true" />
          </div>
          <div className="text-2xl font-bold text-neutral-900 tracking-tight">
            {(lastScan?.transactionsScanned || 0) + (lastScan?.evidenceScanned || 0)}
          </div>
          <div className="text-[11px] text-neutral-500 mt-1">
            {lastScan?.status === 'partial'
              ? 'Partial coverage (page limit)'
              : lastScan?.status === 'failed'
              ? 'Last scan failed'
              : lastScan?.scannedAt
              ? `Last: ${new Date(lastScan.scannedAt).toLocaleTimeString()}`
              : 'No scans run yet'}
          </div>
        </div>
      </div>

      {/* Filter and Search Bar */}
      <div className="bg-white border border-neutral-200 rounded-lg p-4 space-y-3 shadow-xs">
        <div className="flex flex-col md:flex-row gap-3">
          {/* Search Box */}
          <div className="relative flex-1">
            <Search className="w-4 h-4 text-neutral-400 absolute left-3 top-3" aria-hidden="true" />
            <input
              type="text"
              aria-label="Search risk findings"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search anomalies by title, rule ID, reference, customer..."
              className="w-full pl-9 pr-8 py-2 text-xs border border-neutral-300 rounded-md bg-neutral-50/50 focus:bg-white focus:outline-none focus:ring-1 focus:ring-neutral-900"
            />
            {searchQuery && (
              <button
                type="button"
                aria-label="Clear search query"
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-2.5 text-neutral-400 hover:text-neutral-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          {/* Filter Dropdowns */}
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter by category"
              value={selectedCategory}
              onChange={(e) => setSelectedCategory(e.target.value)}
              className="text-xs border border-neutral-300 rounded-md px-2.5 py-2 bg-white text-neutral-800 focus:outline-none focus:ring-1 focus:ring-neutral-900"
            >
              <option value="all">All Categories</option>
              <option value="duplicate_payment">Duplicate Payments</option>
              <option value="unusual_refund">Unusual Refunds</option>
              <option value="delivery_failure">Delivery Failures</option>
              <option value="amount_inconsistency">Amount Inconsistencies</option>
              <option value="lifecycle_anomaly">Lifecycle Anomalies</option>
              <option value="complaint_pattern">Complaint Patterns</option>
              <option value="historical_baseline">Historical Baseline</option>
            </select>

            <select
              aria-label="Filter by severity"
              value={selectedSeverity}
              onChange={(e) => setSelectedSeverity(e.target.value)}
              className="text-xs border border-neutral-300 rounded-md px-2.5 py-2 bg-white text-neutral-800 focus:outline-none focus:ring-1 focus:ring-neutral-900"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="low">Low</option>
            </select>

            <select
              aria-label="Filter by status"
              value={selectedStatus}
              onChange={(e) => setSelectedStatus(e.target.value)}
              className="text-xs border border-neutral-300 rounded-md px-2.5 py-2 bg-white text-neutral-800 focus:outline-none focus:ring-1 focus:ring-neutral-900"
            >
              <option value="active">Active Only</option>
              <option value="all">All Statuses</option>
              <option value="open">Open</option>
              <option value="acknowledged">Acknowledged</option>
              <option value="under_review">Under Review</option>
              <option value="confirmed_anomaly">Confirmed Anomaly</option>
              <option value="resolved">Resolved</option>
              <option value="false_positive">False Positive</option>
            </select>

            <select
              aria-label="Sort findings"
              value={`${sortBy}_${sortDirection}`}
              onChange={(e) => {
                const [sb, sd] = e.target.value.split('_');
                setSortBy(sb as 'detectedAt' | 'severity' | 'confidence');
                setSortDirection(sd as 'asc' | 'desc');
              }}
              className="text-xs border border-neutral-300 rounded-md px-2.5 py-2 bg-white text-neutral-800 focus:outline-none focus:ring-1 focus:ring-neutral-900"
            >
              <option value="severity_desc">Severity (High to Low)</option>
              <option value="confidence_desc">Confidence (Highest)</option>
              <option value="detectedAt_desc">Newest First</option>
              <option value="detectedAt_asc">Oldest First</option>
            </select>
          </div>
        </div>

        {/* Active Filters Summary */}
        <div className="flex items-center justify-between text-xs text-neutral-500 pt-1 border-t border-neutral-100">
          <div>
            Showing <span className="font-semibold text-neutral-800">{filteredFindings.length}</span> of{' '}
            <span className="font-semibold text-neutral-800">{findings.length}</span> detected findings
          </div>
          {(selectedCategory !== 'all' || selectedSeverity !== 'all' || selectedStatus !== 'active' || searchQuery) && (
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('all');
                setSelectedSeverity('all');
                setSelectedStatus('active');
                setSearchQuery('');
              }}
              className="text-rose-700 hover:text-rose-900 font-medium text-xs flex items-center gap-1"
            >
              <X className="w-3 h-3" /> Clear filters
            </button>
          )}
        </div>
      </div>

      {/* Findings List */}
      {loading ? (
        <div className="p-12 text-center bg-white border border-neutral-200 rounded-lg">
          <RefreshCw className="w-6 h-6 animate-spin text-neutral-400 mx-auto mb-2" aria-hidden="true" />
          <p className="text-xs text-neutral-600">Evaluating workspace records with deterministic risk rules...</p>
        </div>
      ) : filteredFindings.length === 0 ? (
        <div className="p-12 text-center bg-white border border-neutral-200 rounded-lg" data-testid="risk-radar-empty">
          <ShieldCheck className="w-10 h-10 text-emerald-600 mx-auto mb-3" aria-hidden="true" />
          <h3 className="text-sm font-semibold text-neutral-900 mb-1">
            {findings.length === 0 ? 'No Operational Anomalies Detected' : 'No Findings Match Criteria'}
          </h3>
          <p className="text-xs text-neutral-600 max-w-md mx-auto">
            {findings.length === 0
              ? 'No operational anomalies have been recorded for this workspace. Run a detection scan to evaluate current transactions, evidence, and complaints.'
              : 'Try clearing your search query or broadening the category, severity, or status filters.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {filteredFindings.map((finding) => {
            const catMeta = CATEGORY_META[finding.category] || CATEGORY_META.operational_inconsistency;
            const CatIcon = catMeta.icon;
            const sevMeta = SEVERITY_BADGE_STYLE[finding.severity];
            const confMeta = CONFIDENCE_BADGE_STYLE[finding.confidence];
            const statMeta = STATUS_BADGE_STYLE[finding.status];
            const graphTarget =
              finding.transactionIds.length > 0
                ? previewMode
                  ? `/__dev/feature-f-preview?focus=${encodeURIComponent(finding.transactionIds[0])}`
                  : `/app/graph?focus=${encodeURIComponent(finding.transactionIds[0])}`
                : null;

            return (
              <div
                key={finding.id}
                data-testid={`risk-finding-${finding.id}`}
                className="bg-white border border-neutral-200 rounded-lg p-5 shadow-2xs hover:border-neutral-300 transition-colors"
              >
                {/* Finding Header Badges */}
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-1.5 text-xs px-2.5 py-1 rounded-md border font-medium ${catMeta.bgColor} ${catMeta.color} ${catMeta.borderColor}`}
                    >
                      <CatIcon className="w-3.5 h-3.5" aria-hidden="true" />
                      {catMeta.label}
                    </span>

                    <span
                      className={`inline-flex items-center gap-1.5 text-xs px-2 py-0.5 rounded border font-medium ${sevMeta.badge}`}
                    >
                      <span className={`w-1.5 h-1.5 rounded-full ${sevMeta.dot}`} />
                      {sevMeta.label} Severity
                    </span>

                    <span className={`text-xs px-2 py-0.5 rounded border ${confMeta.badge}`}>
                      {confMeta.label}
                    </span>

                    <span className={`text-xs px-2.5 py-0.5 rounded border ${statMeta.badge}`}>
                      {statMeta.label}
                    </span>
                  </div>

                  <div className="text-[11px] text-neutral-400 font-mono">
                    {finding.ruleId} • v{finding.ruleVersion}
                  </div>
                </div>

                {/* Title & Explanation */}
                <h3 className="text-sm font-semibold text-neutral-900 tracking-tight mb-1.5">
                  {finding.title}
                </h3>
                <p className="text-xs text-neutral-700 leading-relaxed mb-3">
                  {finding.explanation}
                </p>

                {/* Trigger Condition Code Block */}
                <div className="bg-neutral-50 border border-neutral-200/80 rounded p-2 text-[11px] font-mono text-neutral-700 mb-3 flex items-center justify-between gap-2">
                  <span className="truncate">
                    <span className="text-neutral-400 font-sans mr-2">Condition:</span>
                    {finding.triggerCondition}
                  </span>
                  <span className="text-neutral-400 text-[10px] ml-2 shrink-0">
                    Observed: {new Date(finding.detectedAt).toLocaleDateString()}
                  </span>
                </div>

                {/* Baseline Box if Present */}
                {finding.baselineInfo && (
                  <div className="p-2.5 bg-blue-50/70 border border-blue-200 rounded mb-3 text-xs text-blue-900">
                    <div className="font-semibold flex items-center gap-1.5 mb-1">
                      <TrendingUp className="w-3.5 h-3.5 text-blue-700" aria-hidden="true" />
                      Statistical Baseline Context ({finding.baselineInfo.currency || 'USD'})
                    </div>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] mt-1.5">
                      <div>
                        <span className="text-blue-700">Metric:</span> {finding.baselineInfo.metricName}
                      </div>
                      <div>
                        <span className="text-blue-700">Sample Size:</span> {finding.baselineInfo.sampleSize} peer records
                      </div>
                      <div>
                        <span className="text-blue-700">Baseline Mean:</span>{' '}
                        {formatMoneyAmount(finding.baselineInfo.baselineValue, finding.baselineInfo.currency)}
                      </div>
                      <div>
                        <span className="text-blue-700">Observed Value:</span>{' '}
                        {formatMoneyAmount(finding.baselineInfo.observedValue, finding.baselineInfo.currency)}
                      </div>
                    </div>
                  </div>
                )}

                {/* Supporting Records & Actions Footer */}
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t border-neutral-100">
                  <div className="flex flex-wrap items-center gap-1.5 text-xs text-neutral-500">
                    <span className="font-medium text-neutral-700">Records involved:</span>
                    {finding.supportingRecords.map((rec) => (
                      <span
                        key={rec.id}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded bg-neutral-100 border border-neutral-200 text-neutral-800 text-[11px] font-mono"
                        title={rec.label}
                      >
                        {rec.reference}
                      </span>
                    ))}
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {graphTarget && (
                      <Link
                        to={graphTarget}
                        className="text-xs text-neutral-600 hover:text-neutral-900 flex items-center gap-1 px-2 py-1 rounded hover:bg-neutral-100 transition-colors"
                      >
                        <Radar className="w-3 h-3 text-rose-600" aria-hidden="true" />
                        Graph View
                      </Link>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setSelectedFinding(finding);
                        const initialAllowed = getAllowedActionsForStatus(finding.status);
                        setReviewAction(initialAllowed[0] || 'acknowledge');
                        setReviewNotes('');
                        setReviewError(null);
                        void getFindingReviewHistory(workspaceId, finding, {
                          persistence: persistenceAdapter
                        }).then((mergedHistory) => {
                          setSelectedFinding((prev) =>
                            prev && prev.id === finding.id
                              ? { ...prev, reviewHistory: mergedHistory }
                              : prev
                          );
                        });
                      }}
                      className="text-xs bg-neutral-900 hover:bg-neutral-800 text-white font-medium px-3 py-1.5 rounded flex items-center gap-1.5 transition-colors"
                    >
                      <Eye className="w-3 h-3" aria-hidden="true" />
                      Investigate &amp; Review
                    </button>
                  </div>
                </div>

                {/* Review Notes Preview if present */}
                {finding.reviewNotes && (
                  <div className="mt-3 text-[11px] text-neutral-600 bg-neutral-50 border-l-2 border-indigo-400 p-2 rounded-r">
                    <span className="font-semibold text-neutral-800">Review Note ({finding.reviewerName}):</span>{' '}
                    {finding.reviewNotes}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* Review & Investigation Modal */}
      {selectedFinding && (
        <div
          className="fixed inset-0 z-50 bg-neutral-900/40 backdrop-blur-xs flex items-center justify-center p-4 overflow-y-auto"
          data-testid="risk-finding-modal"
          role="dialog"
          aria-modal="true"
          aria-labelledby="risk-finding-modal-title"
        >
          <div className="bg-white rounded-xl shadow-xl border border-neutral-200 w-full max-w-2xl max-h-[90vh] flex flex-col overflow-hidden">
            {/* Modal Header */}
            <div className="p-5 border-b border-neutral-200 flex items-start justify-between bg-neutral-50/50">
              <div>
                <div className="flex flex-wrap items-center gap-2 mb-1.5">
                  <span
                    className={`text-xs px-2 py-0.5 rounded border font-medium ${
                      SEVERITY_BADGE_STYLE[selectedFinding.severity].badge
                    }`}
                  >
                    {SEVERITY_BADGE_STYLE[selectedFinding.severity].label} Severity
                  </span>
                  <span className="text-xs text-neutral-500 font-mono">
                    {selectedFinding.ruleId} • v{selectedFinding.ruleVersion}
                  </span>
                  <span
                    className={`text-xs px-2 py-0.5 rounded border ${
                      STATUS_BADGE_STYLE[selectedFinding.status].badge
                    }`}
                  >
                    {STATUS_BADGE_STYLE[selectedFinding.status].label}
                  </span>
                </div>
                <h2 id="risk-finding-modal-title" className="text-base font-semibold text-neutral-900">
                  {selectedFinding.title}
                </h2>
              </div>
              <button
                type="button"
                aria-label="Close finding investigation dialog"
                onClick={() => setSelectedFinding(null)}
                className="p-1 rounded text-neutral-400 hover:text-neutral-700 hover:bg-neutral-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Scrollable Body */}
            <div className="p-5 overflow-y-auto space-y-4 text-xs">
              {/* Explanation & Guidance */}
              <div className="bg-neutral-50 p-3.5 rounded-lg border border-neutral-200 space-y-2">
                <div className="font-semibold text-neutral-800">Anomaly Analysis</div>
                <p className="text-neutral-700 leading-relaxed">{selectedFinding.explanation}</p>
                <div className="pt-2 border-t border-neutral-200/80">
                  <span className="font-medium text-neutral-800">Investigation Guidance: </span>
                  <span className="text-neutral-600">{selectedFinding.investigationGuidance}</span>
                </div>
              </div>

              {/* Supporting Records List */}
              <div>
                <div className="font-semibold text-neutral-800 mb-2 flex items-center gap-1.5">
                  <FileText className="w-4 h-4 text-neutral-500" aria-hidden="true" />
                  Supporting Evidence &amp; Records ({selectedFinding.supportingRecords.length})
                </div>
                <div className="space-y-2">
                  {selectedFinding.supportingRecords.map((rec) => (
                    <div
                      key={rec.id}
                      className="border border-neutral-200 rounded-lg p-3 bg-white space-y-1.5"
                    >
                      <div className="flex items-center justify-between font-medium text-neutral-900">
                        <span>{rec.label}</span>
                        <span className="text-[11px] font-mono text-neutral-500">{rec.reference}</span>
                      </div>
                      {rec.fieldMatches && Object.keys(rec.fieldMatches).length > 0 && (
                        <div className="grid grid-cols-2 gap-2 text-[11px] text-neutral-600 pt-1 border-t border-neutral-100">
                          {Object.entries(rec.fieldMatches).map(([k, v]) => (
                            <div key={k} className="truncate">
                              <span className="text-neutral-400">{k}:</span>{' '}
                              <span className="font-mono text-neutral-800">{String(v ?? 'N/A')}</span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Audit Review Trail */}
              <div>
                <div className="font-semibold text-neutral-800 mb-2 flex items-center gap-1.5">
                  <History className="w-4 h-4 text-neutral-500" aria-hidden="true" />
                  Review Audit History ({selectedFinding.reviewHistory?.length || 0})
                </div>
                {!selectedFinding.reviewHistory || selectedFinding.reviewHistory.length === 0 ? (
                  <p className="text-neutral-500 italic bg-neutral-50 p-2.5 rounded border border-neutral-200">
                    No review actions recorded yet. Finding is currently open.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {selectedFinding.reviewHistory.map((h) => (
                      <div
                        key={h.id}
                        className="p-2.5 bg-neutral-50 border border-neutral-200 rounded text-[11px] space-y-1"
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-semibold text-neutral-800">
                            {h.reviewerName} •{' '}
                            <span className="text-indigo-700 capitalize">
                              {h.action.replace(/_/g, ' ')}
                            </span>
                          </span>
                          <span className="text-neutral-400">
                            {new Date(h.timestamp).toLocaleString()}
                          </span>
                        </div>
                        {h.notes && <p className="text-neutral-600 italic">&ldquo;{h.notes}&rdquo;</p>}
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Human Review Decision Form */}
              <div className="pt-3 border-t border-neutral-200">
                <div className="font-semibold text-neutral-800 mb-2">Record Review Decision</div>

                {!canReview ? (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded text-amber-800 text-xs">
                    Your current workspace role ({actorRole}) is read-only for Risk Radar reviews. Review decisions require analyst, member, manager, or admin permissions.
                  </div>
                ) : (
                  <form onSubmit={handleSubmitReview} className="space-y-3">
                    {reviewError && (
                      <div role="alert" className="p-2 bg-red-50 border border-red-200 text-red-700 rounded text-xs">
                        {reviewError}
                      </div>
                    )}

                    <div>
                      <span className="block text-xs font-medium text-neutral-700 mb-1">
                        Select Review Action:
                      </span>
                      <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                        {REVIEW_ACTION_OPTIONS.map((opt) => {
                          const isAllowed = allowedModalActions.includes(opt.key);
                          return (
                            <button
                              key={opt.key}
                              type="button"
                              disabled={!isAllowed}
                              aria-disabled={!isAllowed}
                              title={
                                isAllowed
                                  ? opt.label
                                  : `Not available from current status (${selectedFinding.status})`
                              }
                              onClick={() => setReviewAction(opt.key)}
                              className={`px-2.5 py-1.5 rounded border text-xs font-medium transition-colors ${
                                !isAllowed
                                  ? 'bg-neutral-100 border-neutral-200 text-neutral-400 cursor-not-allowed opacity-60'
                                  : reviewAction === opt.key
                                  ? 'bg-neutral-900 border-neutral-900 text-white'
                                  : 'bg-white border-neutral-300 text-neutral-700 hover:bg-neutral-50'
                              }`}
                            >
                              {opt.label}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div>
                      <label htmlFor="risk-review-notes" className="block text-xs font-medium text-neutral-700 mb-1">
                        Reviewer Rationale &amp; Notes:
                      </label>
                      <textarea
                        id="risk-review-notes"
                        rows={2}
                        value={reviewNotes}
                        onChange={(e) => setReviewNotes(e.target.value)}
                        placeholder="Explain findings, accounting amendments, or resolution details..."
                        className="w-full text-xs p-2 border border-neutral-300 rounded focus:outline-none focus:ring-1 focus:ring-neutral-900"
                      />
                    </div>

                    <div className="flex justify-end gap-2 pt-1">
                      <SecondaryButton
                        size="sm"
                        type="button"
                        onClick={() => setSelectedFinding(null)}
                        className="text-xs"
                      >
                        Close
                      </SecondaryButton>
                      <PrimaryButton
                        size="sm"
                        type="submit"
                        loading={submittingReview}
                        disabled={!allowedModalActions.includes(reviewAction)}
                        className="text-xs bg-rose-700 hover:bg-rose-800 text-white"
                      >
                        <Check className="w-3.5 h-3.5" aria-hidden="true" />
                        Submit Decision
                      </PrimaryButton>
                    </div>
                  </form>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
