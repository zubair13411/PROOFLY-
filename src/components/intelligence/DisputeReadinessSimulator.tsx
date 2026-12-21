import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  FilePlus2,
  FlaskConical,
  Info,
  Link2,
  ListChecks,
  Plus,
  RotateCcw,
  ShieldAlert,
  Trash2,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import type {
  ChecklistItemRecord,
  ChecklistItemStatus,
  EvidenceCategory,
  EvidenceRecord,
} from '../../types/evidence';
import type { ComplaintRecord, EvidenceMatchResult } from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import { canSetChecklistItemStatus } from '../../utils/checklistTemplates';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_STATUS_LABELS,
} from '../../utils/complaintIntelligence';
import { EVIDENCE_CATEGORY_LABELS } from '../../utils/evidenceValidation';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import {
  ALL_EVIDENCE_CATEGORIES,
  DISPUTE_READINESS_DISCLAIMER,
  DISPUTE_READINESS_RULESET_VERSION,
  buildDisputeInputFromDataset,
  createEmptyScenario,
  evaluateDisputeReadiness,
  loadDisputeReadinessWorkspaceDataset,
  simulateDisputeReadinessScenario,
  type DisputeFindingSeverity,
  type DisputeReadinessAssessment,
  type DisputeReadinessFinding,
  type DisputeReadinessInput,
  type DisputeReadinessScenarioInput,
  type DisputeReadinessStatus,
  type WorkspaceSimulatorDataset,
} from '../../services/intelligence/disputeReadinessSimulator';
import { PrimaryButton, SecondaryButton } from '../ui/Button';

const SEVERITY_BADGE_STYLE: Record<DisputeFindingSeverity, string> = {
  critical: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  high: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  medium: 'border-neutral-border bg-ivory text-ink',
  low: 'border-neutral-border bg-ivory-elevated text-slate',
};

const READINESS_STATUS_STYLE: Record<DisputeReadinessStatus, string> = {
  documentation_complete: 'border-[#B8D4BE] bg-[#EDF5EF] text-[#1F542D]',
  needs_attention: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  critical_gaps: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  incomplete_assessment: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  insufficient_data: 'border-neutral-border bg-ivory-elevated text-slate',
};

export interface DisputeReadinessSimulatorProps {
  /** Optional pre-selected transaction ID (e.g. from URL query or TransactionDetailView) */
  initialTransactionId?: string | null;
  /** Optional pre-selected complaint ID (e.g. from URL query or ComplaintsPage) */
  initialComplaintId?: string | null;
  /** When embedded on a specific transaction or complaint page, hides global target switcher */
  lockedTargetMode?: 'transaction' | 'complaint';
  /** Optional preloaded records for instant embedded evaluation without redundant fetches */
  preloadedTransaction?: TransactionRecord | null;
  preloadedChecklistItems?: ChecklistItemRecord[];
  preloadedLinkedEvidence?: EvidenceRecord[];
  preloadedUnlinkedEvidence?: EvidenceRecord[];
  preloadedComplaints?: ComplaintRecord[];
  preloadedConflictSuggestions?: EvidenceMatchResult[];
  /** Optional callback when user changes selected transaction/complaint in standalone mode */
  onTargetChange?: (txId: string | null, cmpId: string | null) => void;
}

export const DisputeReadinessSimulator: React.FC<DisputeReadinessSimulatorProps> = ({
  initialTransactionId = null,
  initialComplaintId = null,
  lockedTargetMode,
  preloadedTransaction = null,
  preloadedChecklistItems,
  preloadedLinkedEvidence,
  preloadedUnlinkedEvidence,
  preloadedComplaints,
  preloadedConflictSuggestions,
  onTargetChange,
}) => {
  const { activeWorkspace, activeMembership, activeRole, can } = useWorkspace();

  const [dataset, setDataset] = useState<WorkspaceSimulatorDataset | null>(null);
  const [loading, setLoading] = useState<boolean>(!preloadedTransaction);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [selectedTxId, setSelectedTxId] = useState<string | null>(initialTransactionId);
  const [selectedCmpId, setSelectedCmpId] = useState<string | null>(initialComplaintId);

  const [severityFilter, setSeverityFilter] = useState<DisputeFindingSeverity | 'all'>('all');
  const [expandedFindingIds, setExpandedFindingIds] = useState<Set<string>>(new Set());

  const [plannedCategory, setPlannedCategory] = useState<EvidenceCategory>('payment_proof');
  const [plannedLabel, setPlannedLabel] = useState<string>('');

  const [scenario, setScenario] = useState<DisputeReadinessScenarioInput>(() =>
    createEmptyScenario({
      workspaceId: activeWorkspace?.id ?? '',
      targetTransactionId: initialTransactionId,
      targetComplaintId: initialComplaintId,
    })
  );

  // Sync external initial target changes cleanly and reset scenario on target/workspace switch
  useEffect(() => {
    setSelectedTxId(initialTransactionId ?? null);
  }, [initialTransactionId]);

  useEffect(() => {
    setSelectedCmpId(initialComplaintId ?? null);
  }, [initialComplaintId]);

  const loadDataset = useCallback(async () => {
    if (!activeWorkspace || !activeRole) return;
    setLoading(true);
    setLoadError(null);
    try {
      const loaded = await loadDisputeReadinessWorkspaceDataset({
        workspaceId: activeWorkspace.id,
        role: activeRole,
        workspaceStatus: activeWorkspace.status,
        memberStatus: activeMembership?.status ?? 'active',
        permissionChecker: can,
        targetTransactionId: selectedTxId ?? initialTransactionId,
      });
      setDataset(loaded);

      if (!lockedTargetMode && !selectedTxId && !selectedCmpId) {
        const firstActiveTx =
          loaded.transactions.find((t) => t.transactionStatus === 'disputed') ??
          loaded.transactions[0] ??
          null;
        if (firstActiveTx) {
          setSelectedTxId(firstActiveTx.id);
        } else if (loaded.complaints[0]) {
          setSelectedCmpId(loaded.complaints[0].id);
        }
      }
    } catch (err) {
      setLoadError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [
    activeWorkspace,
    activeRole,
    activeMembership?.status,
    can,
    selectedTxId,
    selectedCmpId,
    initialTransactionId,
    lockedTargetMode,
  ]);

  useEffect(() => {
    void loadDataset();
    // Load once per workspace or explicit refresh; target selection switches inside loaded dataset
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeWorkspace?.id, activeRole]);

  // Reset scenario whenever workspace or target record changes
  useEffect(() => {
    setScenario(
      createEmptyScenario({
        workspaceId: activeWorkspace?.id ?? '',
        targetTransactionId: selectedTxId ?? preloadedTransaction?.id ?? null,
        targetComplaintId: selectedCmpId ?? null,
      })
    );
    setExpandedFindingIds(new Set());
  }, [activeWorkspace?.id, selectedTxId, selectedCmpId, preloadedTransaction?.id]);

  // Build baseline input either from live loaded dataset or preloaded props fallback
  const baselineInput: DisputeReadinessInput | null = useMemo(() => {
    if (!activeWorkspace) return null;

    if (dataset) {
      const built = buildDisputeInputFromDataset({
        dataset,
        selectedTransactionId:
          lockedTargetMode === 'complaint' ? null : selectedTxId ?? preloadedTransaction?.id ?? null,
        selectedComplaintId:
          lockedTargetMode === 'transaction' ? null : selectedCmpId,
      });

      // If embedded props supplied fresher local state for the locked transaction, merge them cleanly
      if (preloadedTransaction && !built.transaction) {
        built.transaction = preloadedTransaction;
      }
      if (lockedTargetMode === 'transaction' && preloadedTransaction) {
        built.transaction = preloadedTransaction;
        if (preloadedChecklistItems) built.checklistItems = preloadedChecklistItems;
        if (preloadedLinkedEvidence) built.linkedEvidence = preloadedLinkedEvidence;
        if (preloadedComplaints) built.complaints = preloadedComplaints;
      }
      return built;
    }

    if (preloadedTransaction || preloadedComplaints?.length) {
      return {
        workspaceId: activeWorkspace.id,
        transaction: preloadedTransaction,
        complaints: preloadedComplaints ?? [],
        checklistItems: preloadedChecklistItems ?? [],
        linkedEvidence: preloadedLinkedEvidence ?? [],
        workspaceUnlinkedEvidence: preloadedUnlinkedEvidence ?? [],
        conflictSuggestions: preloadedConflictSuggestions ?? [],
      };
    }

    return null;
  }, [
    activeWorkspace,
    dataset,
    lockedTargetMode,
    selectedTxId,
    selectedCmpId,
    preloadedTransaction,
    preloadedChecklistItems,
    preloadedLinkedEvidence,
    preloadedUnlinkedEvidence,
    preloadedComplaints,
    preloadedConflictSuggestions,
  ]);

  const baselineAssessment: DisputeReadinessAssessment | null = useMemo(() => {
    if (!baselineInput) return null;
    return evaluateDisputeReadiness(baselineInput);
  }, [baselineInput]);

  const hasActiveScenarioChanges =
    scenario.hypotheticallyLinkedEvidenceIds.length > 0 ||
    scenario.plannedHypotheticalEvidence.length > 0 ||
    scenario.proposedChecklistChanges.length > 0 ||
    scenario.acknowledgedConflictIds.length > 0;

  const scenarioComparison = useMemo(() => {
    if (!baselineInput || !baselineAssessment || !hasActiveScenarioChanges) {
      return null;
    }
    return simulateDisputeReadinessScenario({
      baselineInput,
      baselineAssessment,
      scenario: {
        ...scenario,
        targetTransactionId: baselineInput.transaction?.id ?? null,
      },
    });
  }, [baselineInput, baselineAssessment, scenario, hasActiveScenarioChanges]);

  const displayedAssessment =
    scenarioComparison && scenarioComparison.isValidForTarget
      ? scenarioComparison.projected
      : baselineAssessment;

  const filteredFindings = useMemo(() => {
    if (!displayedAssessment) return [];
    if (severityFilter === 'all') return displayedAssessment.findings;
    return displayedAssessment.findings.filter((f) => f.severity === severityFilter);
  }, [displayedAssessment, severityFilter]);

  const toggleExpandedFinding = (id: string) => {
    setExpandedFindingIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleSelectTransaction = (txId: string) => {
    const nextTx = txId || null;
    setSelectedTxId(nextTx);
    setSelectedCmpId(null);
    onTargetChange?.(nextTx, null);
  };

  const handleSelectComplaint = (cmpId: string) => {
    const nextCmp = cmpId || null;
    setSelectedCmpId(nextCmp);
    if (nextCmp) {
      const cmp = dataset?.complaints.find((c) => c.id === nextCmp);
      const linkedTx = cmp?.transactionId ?? null;
      setSelectedTxId(linkedTx);
      onTargetChange?.(linkedTx, nextCmp);
    } else {
      onTargetChange?.(selectedTxId, null);
    }
  };

  const handleToggleHypotheticalLink = (evidenceId: string) => {
    setScenario((prev) => {
      const exists = prev.hypotheticallyLinkedEvidenceIds.includes(evidenceId);
      return {
        ...prev,
        hypotheticallyLinkedEvidenceIds: exists
          ? prev.hypotheticallyLinkedEvidenceIds.filter((id) => id !== evidenceId)
          : [...prev.hypotheticallyLinkedEvidenceIds, evidenceId],
      };
    });
  };

  const handleAddPlannedEvidence = (e: React.FormEvent) => {
    e.preventDefault();
    const cleanLabel =
      plannedLabel.trim() || `${EVIDENCE_CATEGORY_LABELS[plannedCategory]} (planned upload)`;
    setScenario((prev) => ({
      ...prev,
      plannedHypotheticalEvidence: [
        ...prev.plannedHypotheticalEvidence,
        {
          id: `plan_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
          category: plannedCategory,
          label: cleanLabel.slice(0, 120),
          targetScope: baselineInput?.transaction ? 'transaction' : 'complaint',
        },
      ],
    }));
    setPlannedLabel('');
  };

  const handleRemovePlannedEvidence = (planId: string) => {
    setScenario((prev) => ({
      ...prev,
      plannedHypotheticalEvidence: prev.plannedHypotheticalEvidence.filter(
        (p) => p.id !== planId
      ),
    }));
  };

  const handleChecklistSimulationChange = (
    checklistItemId: string,
    proposedStatus: ChecklistItemStatus | ''
  ) => {
    setScenario((prev) => {
      const filtered = prev.proposedChecklistChanges.filter(
        (c) => c.checklistItemId !== checklistItemId
      );
      if (!proposedStatus) {
        return { ...prev, proposedChecklistChanges: filtered };
      }
      return {
        ...prev,
        proposedChecklistChanges: [...filtered, { checklistItemId, proposedStatus }],
      };
    });
  };

  const handleToggleConflictNote = (findingId: string) => {
    setScenario((prev) => {
      const exists = prev.acknowledgedConflictIds.includes(findingId);
      return {
        ...prev,
        acknowledgedConflictIds: exists
          ? prev.acknowledgedConflictIds.filter((id) => id !== findingId)
          : [...prev.acknowledgedConflictIds, findingId],
      };
    });
  };

  const handleResetScenario = () => {
    setScenario(
      createEmptyScenario({
        workspaceId: activeWorkspace?.id ?? '',
        targetTransactionId: baselineInput?.transaction?.id ?? selectedTxId ?? null,
        targetComplaintId: selectedCmpId ?? null,
      })
    );
  };

  const unlinkedOptions = baselineInput?.workspaceUnlinkedEvidence ?? [];
  const checklistItemsForSim = baselineInput?.checklistItems ?? [];

  // Calculate which checklist items can hypothetically be completed in current simulation
  const simulatedLinkedIdsByChecklist = useMemo(() => {
    const map = new Map<string, string[]>();
    const hypEvidence = unlinkedOptions.filter((ev) =>
      scenario.hypotheticallyLinkedEvidenceIds.includes(ev.id)
    );
    for (const item of checklistItemsForSim) {
      const extraIds = hypEvidence
        .filter((ev) => ev.category === item.category)
        .map((ev) => ev.id);
      map.set(item.id, Array.from(new Set([...item.linkedEvidenceIds, ...extraIds])));
    }
    return map;
  }, [checklistItemsForSim, unlinkedOptions, scenario.hypotheticallyLinkedEvidenceIds]);

  return (
    <div className="space-y-6" data-testid="dispute-readiness-simulator">
      {/* Mandatory Deterministic & Non-Legal Disclaimer */}
      <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated px-4 py-3 text-xs text-slate flex items-start gap-2.5">
        <Info className="h-4 w-4 text-brass-text mt-0.5 shrink-0" aria-hidden="true" />
        <div className="space-y-0.5">
          <p className="font-medium text-ink">
            Rule-Based Dispute Readiness Simulator · Ruleset v{DISPUTE_READINESS_RULESET_VERSION}
          </p>
          <p>{DISPUTE_READINESS_DISCLAIMER}</p>
        </div>
      </div>

      {/* Target Selection Bar (shown in standalone mode) */}
      {!lockedTargetMode && (
        <section
          aria-label="Simulation target selector"
          className="rounded-[6px] border border-neutral-border bg-white p-4 space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-sm font-semibold text-ink">
                Assessment Target
              </h2>
              <p className="text-xs text-slate">
                Evaluate a transaction (including associated complaints) or inspect a linked or unlinked complaint directly.
              </p>
            </div>
            <SecondaryButton size="sm" loading={loading} onClick={() => void loadDataset()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Refresh Data
            </SecondaryButton>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div>
              <label
                htmlFor="sim-select-transaction"
                className="block text-xs font-medium text-ink mb-1"
              >
                Transaction Record
              </label>
              <select
                id="sim-select-transaction"
                value={selectedTxId ?? ''}
                onChange={(e) => handleSelectTransaction(e.target.value)}
                className="w-full h-10 rounded-[4px] border border-neutral-border bg-white px-3 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-brass"
              >
                <option value="">None (complaint-only or choose transaction)</option>
                {(dataset?.transactions ?? []).map((tx) => (
                  <option key={tx.id} value={tx.id}>
                    {tx.transactionReference} · {tx.customerName} ({tx.transactionStatus} /{' '}
                    {tx.paymentStatus} / {tx.deliveryStatus})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label
                htmlFor="sim-select-complaint"
                className="block text-xs font-medium text-ink mb-1"
              >
                Complaint Record (Linked or Unlinked)
              </label>
              <select
                id="sim-select-complaint"
                value={selectedCmpId ?? ''}
                onChange={(e) => handleSelectComplaint(e.target.value)}
                className="w-full h-10 rounded-[4px] border border-neutral-border bg-white px-3 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-brass"
              >
                <option value="">All complaints linked to selected transaction</option>
                {(dataset?.complaints ?? []).map((cmp) => (
                  <option key={cmp.id} value={cmp.id}>
                    {cmp.title} · {COMPLAINT_STATUS_LABELS[cmp.status]} (
                    {cmp.transactionReference ?? 'Unlinked'})
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>
      )}

      {loadError && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
        >
          <div className="flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{loadError}</span>
          </div>
          <SecondaryButton size="sm" onClick={() => void loadDataset()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </SecondaryButton>
        </div>
      )}

      {loading && !displayedAssessment ? (
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
          Loading workspace records for deterministic readiness evaluation...
        </div>
      ) : (
        displayedAssessment &&
        baselineAssessment && (
          <>
            {/* 1. Readiness Overview & Baseline vs Projected Comparison */}
            <section
              aria-label="Dispute readiness assessment summary"
              className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-4 border-b border-neutral-border pb-4">
                <div className="space-y-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={`rounded-[3px] border px-2 py-0.5 text-[11px] font-mono uppercase font-semibold ${
                        READINESS_STATUS_STYLE[displayedAssessment.status]
                      }`}
                    >
                      {displayedAssessment.statusLabel}
                    </span>
                    {displayedAssessment.isSimulated && (
                      <span className="rounded-[3px] border border-[#EAD5A6] bg-[#FCF4E3] px-2 py-0.5 text-[11px] font-mono uppercase font-semibold text-[#7B4E00]">
                        Simulated · Not Saved
                      </span>
                    )}
                    <span className="text-xs text-slate font-mono">
                      Scope: {displayedAssessment.scope}
                    </span>
                  </div>
                  <h3 className="font-display text-base font-semibold text-ink">
                    {displayedAssessment.targetTransaction
                      ? `${displayedAssessment.targetTransaction.transactionReference} · ${displayedAssessment.targetTransaction.customerName}`
                      : displayedAssessment.targetComplaints[0]
                        ? `Complaint: ${displayedAssessment.targetComplaints[0].title}`
                        : 'No Active Target Selected'}
                  </h3>
                  <p className="text-xs text-slate leading-relaxed">
                    {displayedAssessment.statusSummary}
                  </p>
                </div>

                {displayedAssessment.targetTransaction && (
                  <div className="text-left sm:text-right text-xs space-y-1 shrink-0">
                    <div className="text-slate">Transaction States</div>
                    <div className="font-mono text-ink">
                      {displayedAssessment.targetTransaction.transactionStatus} ·{' '}
                      {displayedAssessment.targetTransaction.paymentStatus} ·{' '}
                      {displayedAssessment.targetTransaction.deliveryStatus}
                    </div>
                  </div>
                )}
              </div>

              {/* Key Readiness Counters */}
              <div className="grid grid-cols-2 md:grid-cols-5 gap-3 text-xs">
                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                  <div className="text-slate">Checklist Required</div>
                  <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                    {displayedAssessment.checklistSummary.completenessPercent !== null
                      ? `${displayedAssessment.checklistSummary.completenessPercent}%`
                      : 'N/A'}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate font-tabular">
                    {displayedAssessment.checklistSummary.hasChecklist
                      ? `${displayedAssessment.checklistSummary.completedRequired}/${displayedAssessment.checklistSummary.totalRequired} required`
                      : 'Not initialized'}
                  </div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                  <div className="text-slate">Critical Blockers</div>
                  <div className="mt-1 font-display text-xl font-bold text-[#8C2323] font-tabular">
                    {displayedAssessment.severityCounts.critical}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate">
                    Conflicts / disputed gaps
                  </div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                  <div className="text-slate">High Findings</div>
                  <div className="mt-1 font-display text-xl font-bold text-[#7B4E00] font-tabular">
                    {displayedAssessment.severityCounts.high}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate">
                    Core proof or status gaps
                  </div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                  <div className="text-slate">Medium / Review</div>
                  <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                    {displayedAssessment.severityCounts.medium}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate">
                    Pending verification
                  </div>
                </div>

                <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3">
                  <div className="text-slate">Linked Complaints</div>
                  <div className="mt-1 font-display text-xl font-bold text-ink font-tabular">
                    {displayedAssessment.targetComplaints.length}
                  </div>
                  <div className="mt-0.5 text-[11px] text-slate">
                    Associated claim records
                  </div>
                </div>
              </div>

              <p className="text-[11px] text-slate">
                Checklist completeness measures required items only (excluding optional and N/A items) and is not a legal win probability.
              </p>

              {/* Baseline vs Projected Diff Summary when Scenario is Active */}
              {scenarioComparison && (
                <div className="rounded-[4px] border border-[#EAD5A6] bg-[#FCF4E3]/60 p-4 space-y-3 text-xs">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 font-semibold text-ink">
                      <FlaskConical className="h-4 w-4 text-brass-text" aria-hidden="true" />
                      <span>Baseline vs. Projected Comparison (Not Persisted)</span>
                    </div>
                    <SecondaryButton size="sm" onClick={handleResetScenario}>
                      <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                      Reset Scenario
                    </SecondaryButton>
                  </div>

                  {!scenarioComparison.isValidForTarget ? (
                    <p className="text-[#8C2323]">{scenarioComparison.invalidationReason}</p>
                  ) : (
                    <>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <div className="rounded-[4px] border border-neutral-border bg-white p-3">
                          <div className="text-[11px] font-mono uppercase text-slate">
                            Baseline (Current Firestore State)
                          </div>
                          <div className="mt-1 font-semibold text-ink">
                            {scenarioComparison.baseline.statusLabel}
                          </div>
                          <div className="mt-1 text-slate font-tabular">
                            {scenarioComparison.baseline.findings.length} finding(s) ·{' '}
                            {scenarioComparison.baseline.checklistSummary.completenessPercent ?? 'N/A'}% required checklist
                          </div>
                        </div>
                        <div className="rounded-[4px] border border-neutral-border bg-white p-3">
                          <div className="text-[11px] font-mono uppercase text-brass-text">
                            Projected (What-If Scenario)
                          </div>
                          <div className="mt-1 font-semibold text-ink">
                            {scenarioComparison.projected.statusLabel}
                          </div>
                          <div className="mt-1 text-slate font-tabular">
                            {scenarioComparison.projected.findings.length} finding(s) ·{' '}
                            {scenarioComparison.projected.checklistSummary.completenessPercent ?? 'N/A'}% required checklist
                          </div>
                        </div>
                      </div>

                      <div className="grid grid-cols-1 md:grid-cols-3 gap-3 text-[11px]">
                        <div>
                          <div className="font-semibold text-[#1F542D]">
                            Addressed in Scenario ({scenarioComparison.removedFindings.length})
                          </div>
                          {scenarioComparison.removedFindings.length === 0 ? (
                            <p className="text-slate mt-1">None yet.</p>
                          ) : (
                            <ul className="mt-1 space-y-1 text-ink">
                              {scenarioComparison.removedFindings.map((f) => (
                                <li key={f.findingId}>· {f.title}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <div className="font-semibold text-ink">
                            Unchanged ({scenarioComparison.unchangedFindings.length})
                          </div>
                          {scenarioComparison.unchangedFindings.length === 0 ? (
                            <p className="text-slate mt-1">None remaining.</p>
                          ) : (
                            <ul className="mt-1 space-y-1 text-slate">
                              {scenarioComparison.unchangedFindings.slice(0, 6).map((f) => (
                                <li key={f.findingId}>· {f.title}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                        <div>
                          <div className="font-semibold text-[#7B4E00]">
                            New / Exposed ({scenarioComparison.addedFindings.length})
                          </div>
                          {scenarioComparison.addedFindings.length === 0 ? (
                            <p className="text-slate mt-1">No new findings introduced.</p>
                          ) : (
                            <ul className="mt-1 space-y-1 text-[#7B4E00]">
                              {scenarioComparison.addedFindings.map((f) => (
                                <li key={f.findingId}>· {f.title}</li>
                              ))}
                            </ul>
                          )}
                        </div>
                      </div>

                      {(scenarioComparison.assumptions.length > 0 ||
                        scenarioComparison.limitations.length > 0) && (
                        <div className="border-t border-[#EAD5A6] pt-2.5 space-y-1 text-[11px] text-slate">
                          {scenarioComparison.assumptions.map((a, idx) => (
                            <div key={`asm_${idx}`}>Assumption: {a}</div>
                          ))}
                          {scenarioComparison.limitations.map((lim, idx) => (
                            <div key={`lim_${idx}`} className="text-[#7B4E00]">
                              Limitation: {lim}
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}
            </section>

            {/* 2. Interactive What-If Scenario Controls */}
            <section
              aria-label="What-if scenario simulator controls"
              className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
            >
              <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink flex items-center gap-2">
                    <FlaskConical className="h-4 w-4 text-brass-text" aria-hidden="true" />
                    What-If Scenario Simulator (Read-Only)
                  </h3>
                  <p className="text-xs text-slate">
                    Preview the effect of linking existing unlinked vault files, planning future uploads, or reviewing checklist items without saving changes.
                  </p>
                </div>
                {hasActiveScenarioChanges && (
                  <SecondaryButton size="sm" onClick={handleResetScenario}>
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    Reset Scenario
                  </SecondaryButton>
                )}
              </div>

              <div className="p-5 grid grid-cols-1 lg:grid-cols-3 gap-6 text-xs">
                {/* A. Hypothetically link existing unlinked workspace evidence */}
                <div className="space-y-2.5">
                  <div className="font-semibold text-ink flex items-center gap-1.5">
                    <Link2 className="h-3.5 w-3.5 text-brass-text" aria-hidden="true" />
                    Link Existing Unlinked Evidence
                  </div>
                  <p className="text-slate">
                    Test attaching existing workspace vault files that are not yet linked to a transaction. Conflicts and SHA-256 mismatches remain flagged.
                  </p>
                  {unlinkedOptions.length === 0 ? (
                    <p className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 text-slate">
                      No unlinked active Evidence Vault files available in this workspace.
                    </p>
                  ) : (
                    <ul className="max-h-48 overflow-y-auto divide-y divide-neutral-border rounded-[4px] border border-neutral-border">
                      {unlinkedOptions.slice(0, 20).map((ev) => {
                        const checked = scenario.hypotheticallyLinkedEvidenceIds.includes(ev.id);
                        return (
                          <li key={ev.id} className="p-2.5 flex items-start gap-2 hover:bg-ivory/50">
                            <input
                              id={`sim-link-${ev.id}`}
                              type="checkbox"
                              checked={checked}
                              onChange={() => handleToggleHypotheticalLink(ev.id)}
                              className="mt-0.5 h-4 w-4 accent-ink cursor-pointer"
                            />
                            <label
                              htmlFor={`sim-link-${ev.id}`}
                              className="min-w-0 flex-1 cursor-pointer"
                            >
                              <div className="font-medium text-ink truncate">
                                {ev.originalFileName}
                              </div>
                              <div className="text-[11px] text-slate">
                                {EVIDENCE_CATEGORY_LABELS[ev.category]} · {ev.reviewStatus} ·{' '}
                                {ev.integrityStatus}
                              </div>
                            </label>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                {/* B. Plan hypothetical future evidence (unuploaded/unverified) */}
                <div className="space-y-2.5">
                  <div className="font-semibold text-ink flex items-center gap-1.5">
                    <FilePlus2 className="h-3.5 w-3.5 text-brass-text" aria-hidden="true" />
                    Plan Hypothetical Future Evidence
                  </div>
                  <p className="text-slate">
                    Preview missing-category impact for future uploads. Marked strictly as unuploaded and unverified.
                  </p>
                  <form onSubmit={handleAddPlannedEvidence} className="space-y-2">
                    <label htmlFor="sim-planned-cat" className="sr-only">
                      Planned evidence category
                    </label>
                    <select
                      id="sim-planned-cat"
                      value={plannedCategory}
                      onChange={(e) => setPlannedCategory(e.target.value as EvidenceCategory)}
                      className="w-full h-9 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs text-ink"
                    >
                      {ALL_EVIDENCE_CATEGORIES.map((cat) => (
                        <option key={cat} value={cat}>
                          {EVIDENCE_CATEGORY_LABELS[cat]}
                        </option>
                      ))}
                    </select>
                    <div className="flex gap-2">
                      <input
                        type="text"
                        aria-label="Planned evidence note"
                        value={plannedLabel}
                        onChange={(e) => setPlannedLabel(e.target.value)}
                        placeholder="Optional label (e.g. Carrier POD PDF)"
                        className="flex-1 h-9 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs text-ink"
                      />
                      <PrimaryButton type="submit" size="sm">
                        <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                        Add
                      </PrimaryButton>
                    </div>
                  </form>

                  {scenario.plannedHypotheticalEvidence.length > 0 && (
                    <ul className="divide-y divide-neutral-border rounded-[4px] border border-neutral-border bg-ivory-elevated">
                      {scenario.plannedHypotheticalEvidence.map((item) => (
                        <li
                          key={item.id}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-ink truncate">{item.label}</div>
                            <div className="text-[11px] text-[#7B4E00]">
                              {EVIDENCE_CATEGORY_LABELS[item.category]} · Unuploaded / Unverified
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleRemovePlannedEvidence(item.id)}
                            aria-label={`Remove planned ${item.label}`}
                            className="p-1.5 text-slate hover:text-[#8C2323] cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* C. Proposed Checklist Corrections */}
                <div className="space-y-2.5">
                  <div className="font-semibold text-ink flex items-center gap-1.5">
                    <ListChecks className="h-3.5 w-3.5 text-brass-text" aria-hidden="true" />
                    Preview Checklist Review Changes
                  </div>
                  <p className="text-slate">
                    Items cannot be simulated as Completed unless linked evidence exists (actual or hypothetically linked above).
                  </p>
                  {checklistItemsForSim.length === 0 ? (
                    <p className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 text-slate">
                      No initialized checklist items on this target.
                    </p>
                  ) : (
                    <ul className="max-h-48 overflow-y-auto divide-y divide-neutral-border rounded-[4px] border border-neutral-border">
                      {checklistItemsForSim.map((item) => {
                        const simLinked = simulatedLinkedIdsByChecklist.get(item.id) ?? [];
                        const canComplete = canSetChecklistItemStatus(
                          { linkedEvidenceIds: simLinked, required: item.required },
                          'completed'
                        ).allowed;
                        const currentProposed =
                          scenario.proposedChecklistChanges.find(
                            (c) => c.checklistItemId === item.id
                          )?.proposedStatus ?? '';

                        return (
                          <li key={item.id} className="p-2.5 space-y-1.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-ink truncate">{item.title}</span>
                              <span className="font-mono text-[10px] text-slate shrink-0">
                                {item.status}
                              </span>
                            </div>
                            <select
                              aria-label={`Simulate checklist status for ${item.title}`}
                              value={currentProposed}
                              onChange={(e) =>
                                handleChecklistSimulationChange(
                                  item.id,
                                  e.target.value as ChecklistItemStatus | ''
                                )
                              }
                              className="w-full h-8 rounded-[4px] border border-neutral-border bg-white px-2 text-xs text-ink"
                            >
                              <option value="">Keep current ({item.status})</option>
                              <option value="completed" disabled={!canComplete}>
                                Completed {canComplete ? '' : '(requires linked evidence)'}
                              </option>
                              <option value="not_applicable">Not Applicable</option>
                              <option value="missing">Missing</option>
                            </select>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>
              </div>
            </section>

            {/* 3. Unified Findings List */}
            <section
              aria-label="Deterministic dispute readiness findings"
              className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
            >
              <div className="border-b border-neutral-border px-5 py-4 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-display text-sm font-semibold text-ink">
                    Deterministic Findings ({filteredFindings.length})
                  </h3>
                  <p className="text-xs text-slate">
                    Traceable rule evaluations with source records and recommended remediation actions.
                  </p>
                </div>

                <div className="flex items-center gap-1 p-1 rounded-[4px] border border-neutral-border bg-ivory-elevated text-xs">
                  {(['all', 'critical', 'high', 'medium', 'low'] as const).map((sev) => (
                    <button
                      key={sev}
                      type="button"
                      onClick={() => setSeverityFilter(sev)}
                      className={`px-2.5 py-1 rounded-[3px] capitalize whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        severityFilter === sev
                          ? 'bg-white text-ink font-semibold border border-neutral-border'
                          : 'text-slate hover:text-ink'
                      }`}
                    >
                      {sev}
                    </button>
                  ))}
                </div>
              </div>

              {filteredFindings.length === 0 ? (
                <div className="p-6 text-xs text-slate flex items-center gap-2">
                  <CheckCircle2 className="h-4 w-4 text-[#1F542D]" aria-hidden="true" />
                  <span>
                    {displayedAssessment.findings.length === 0
                      ? 'No configured documentation gaps or integrity conflicts found in the evaluated scope.'
                      : `No findings match the '${severityFilter}' severity filter.`}
                  </span>
                </div>
              ) : (
                <ul className="divide-y divide-neutral-border">
                  {filteredFindings.map((finding: DisputeReadinessFinding) => {
                    const expanded = expandedFindingIds.has(finding.findingId);
                    const isConflictRule =
                      finding.ruleId === 'DR-INT-001' ||
                      finding.ruleId === 'DR-MATCH-CONFLICT' ||
                      finding.ruleId === 'DR-CONF-CURR' ||
                      finding.ruleId === 'DR-CONF-ID' ||
                      finding.ruleId === 'DR-CMP-CONFLICT';
                    const isConflictNoted = scenario.acknowledgedConflictIds.includes(
                      finding.findingId
                    );

                    return (
                      <li key={finding.findingId} className="px-5 py-4 text-xs space-y-2">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div className="min-w-0 space-y-1 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span
                                className={`rounded-[3px] border px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${
                                  SEVERITY_BADGE_STYLE[finding.severity]
                                }`}
                              >
                                {finding.severity}
                              </span>
                              <span className="font-mono text-[11px] font-semibold text-brass-text">
                                {finding.ruleId}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-semibold text-ink">{finding.title}</span>
                            </div>
                            <p className="text-slate leading-relaxed">{finding.explanation}</p>
                            <p className="text-ink">
                              <span className="font-medium">Recommended action:</span>{' '}
                              {finding.recommendedAction}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-2 shrink-0">
                            {isConflictRule && (
                              <SecondaryButton
                                size="sm"
                                onClick={() => handleToggleConflictNote(finding.findingId)}
                              >
                                <ShieldAlert className="h-3.5 w-3.5" aria-hidden="true" />
                                {isConflictNoted ? 'Conflict Noted' : 'Note for Review'}
                              </SecondaryButton>
                            )}
                            <SecondaryButton
                              size="sm"
                              onClick={() => toggleExpandedFinding(finding.findingId)}
                            >
                              {expanded ? (
                                <>
                                  <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                                  Hide Details
                                </>
                              ) : (
                                <>
                                  <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                                  Rule Trace
                                </>
                              )}
                            </SecondaryButton>
                          </div>
                        </div>

                        {expanded && (
                          <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 space-y-1.5 text-[11px] text-slate">
                            <div>
                              Rule ID: <span className="font-mono text-ink">{finding.ruleId}</span> ·
                              Version: <span className="font-mono text-ink">v{finding.ruleVersion}</span> ·
                              Source: <span className="font-mono text-ink">{finding.source}</span>
                            </div>
                            <div className="flex flex-wrap gap-3">
                              {finding.recordRefs.transactionId && (
                                <Link
                                  to={`/app/transactions/${encodeURIComponent(
                                    finding.recordRefs.transactionId
                                  )}`}
                                  className="inline-flex items-center gap-1 font-mono text-brass-text hover:underline"
                                >
                                  Transaction:{' '}
                                  {finding.recordRefs.transactionReference ??
                                    finding.recordRefs.transactionId}
                                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                </Link>
                              )}
                              {finding.recordRefs.evidenceId && (
                                <span className="font-mono text-ink">
                                  Evidence ID: {finding.recordRefs.evidenceId}
                                </span>
                              )}
                              {finding.recordRefs.checklistItemId && (
                                <span className="font-mono text-ink">
                                  Checklist ID: {finding.recordRefs.checklistItemId}
                                </span>
                              )}
                              {finding.recordRefs.complaintId && (
                                <Link
                                  to={`/app/complaints?id=${encodeURIComponent(
                                    finding.recordRefs.complaintId
                                  )}`}
                                  className="inline-flex items-center gap-1 font-mono text-brass-text hover:underline"
                                >
                                  Complaint: {finding.recordRefs.complaintId}
                                  <ArrowRight className="h-3 w-3" aria-hidden="true" />
                                </Link>
                              )}
                            </div>
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>

            {/* 4. Evidence Coverage Matrix */}
            <section
              aria-label="Evidence category coverage matrix"
              className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
            >
              <div className="border-b border-neutral-border px-5 py-4">
                <h3 className="font-display text-sm font-semibold text-ink">
                  Evidence Category Coverage
                </h3>
                <p className="text-xs text-slate">
                  Separates verified vault files, pending review items, SHA-256 conflicts, unlinked candidates, and unuploaded planned placeholders.
                </p>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="border-b border-neutral-border bg-ivory-elevated text-slate">
                      <th className="px-4 py-2.5 font-medium">Category</th>
                      <th className="px-4 py-2.5 font-medium text-right">Verified</th>
                      <th className="px-4 py-2.5 font-medium text-right">Pending Review</th>
                      <th className="px-4 py-2.5 font-medium text-right">Mismatch / Rejected</th>
                      <th className="px-4 py-2.5 font-medium text-right">Unlinked Vault</th>
                      <th className="px-4 py-2.5 font-medium text-right">Planned (Unuploaded)</th>
                      <th className="px-4 py-2.5 font-medium">Coverage State</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border">
                    {displayedAssessment.evidenceCoverage.map((row) => (
                      <tr key={row.category} className="hover:bg-ivory/40">
                        <td className="px-4 py-2.5 font-medium text-ink">{row.label}</td>
                        <td className="px-4 py-2.5 text-right font-mono font-tabular text-ink">
                          {row.linkedVerifiedCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-tabular text-slate">
                          {row.linkedPendingReviewCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-tabular text-[#8C2323]">
                          {row.hashMismatchCount + row.linkedRejectedCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-tabular text-slate">
                          {row.unlinkedWorkspaceCandidateCount}
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono font-tabular text-[#7B4E00]">
                          {row.plannedHypotheticalCount}
                        </td>
                        <td className="px-4 py-2.5 font-mono text-[11px]">
                          {row.status === 'conflict' ? (
                            <span className="text-[#8C2323] font-semibold">Conflict</span>
                          ) : row.status === 'verified' ? (
                            <span className="text-[#1F542D] font-semibold">Verified</span>
                          ) : row.status === 'pending_review' ? (
                            <span className="text-[#7B4E00]">Pending Review</span>
                          ) : row.status === 'planned_only' ? (
                            <span className="text-[#7B4E00]">Planned Only (Unuploaded)</span>
                          ) : (
                            <span className="text-slate">None</span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>

            {/* 5. Complaint Readiness Context (when complaints exist in scope) */}
            {displayedAssessment.targetComplaints.length > 0 && (
              <section
                aria-label="Associated complaint readiness context"
                className="rounded-[6px] border border-neutral-border bg-white overflow-hidden"
              >
                <div className="border-b border-neutral-border px-5 py-4">
                  <h3 className="font-display text-sm font-semibold text-ink">
                    Associated Complaint Readiness ({displayedAssessment.targetComplaints.length})
                  </h3>
                  <p className="text-xs text-slate">
                    Complaint status, transaction linkage, and attached evidence evaluated alongside transaction records.
                  </p>
                </div>
                <ul className="divide-y divide-neutral-border text-xs">
                  {displayedAssessment.targetComplaints.map((cmp) => (
                    <li
                      key={cmp.id}
                      className="px-5 py-3.5 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono text-[11px] font-semibold uppercase text-ink">
                            {COMPLAINT_STATUS_LABELS[cmp.status]}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{COMPLAINT_CATEGORY_LABELS[cmp.category]}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-medium text-ink">{cmp.title}</span>
                        </div>
                        <p className="text-slate">
                          {cmp.transactionReference
                            ? `Linked to ${cmp.transactionReference}`
                            : 'Unlinked complaint'}{' '}
                          · {cmp.linkedEvidenceIds.length} directly attached file(s) · Reported{' '}
                          <span className="font-mono">{cmp.reportedAt}</span>
                        </p>
                      </div>
                      <Link
                        to={`/app/complaints?id=${encodeURIComponent(cmp.id)}`}
                        className="inline-flex h-8 shrink-0 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory"
                      >
                        Open Complaint
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            {/* 6. Source Completeness & Limitations Footer */}
            <footer className="rounded-[6px] border border-neutral-border bg-ivory-elevated px-4 py-3 text-[11px] text-slate space-y-1">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  Data completeness:{' '}
                  <strong className="text-ink">
                    {displayedAssessment.sourceCompleteness.isComplete ? 'Complete' : 'Partial / Limited'}
                  </strong>{' '}
                  · Evaluated {displayedAssessment.sourceCompleteness.evaluatedCounts.transactions} transaction(s),{' '}
                  {displayedAssessment.sourceCompleteness.evaluatedCounts.evidence} evidence file(s),{' '}
                  {displayedAssessment.sourceCompleteness.evaluatedCounts.checklists} checklist item(s),{' '}
                  {displayedAssessment.sourceCompleteness.evaluatedCounts.complaints} complaint(s)
                </span>
                <span className="font-mono">
                  Simulation persistence: disabled (read-only)
                </span>
              </div>
              {displayedAssessment.sourceCompleteness.warnings.map((w, idx) => (
                <div key={`src_warn_${idx}`} className="text-[#7B4E00]">
                  Warning: {w}
                </div>
              ))}
            </footer>
          </>
        )
      )}
    </div>
  );
};
