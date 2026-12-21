import {
  collection,
  doc,
  documentId,
  getDoc,
  getDocs,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import {
  DEFAULT_CHECKLIST_CONCURRENCY,
  fetchAllFirestoreCollectionDocs,
  mapWithConcurrency,
  type PaginateCursorResult,
} from '../firebase/pagination';
import type { PermissionKey, WorkspaceRole } from '../../types/auth';
import type {
  ChecklistItemRecord,
  ChecklistItemStatus,
  ChecklistProgressSummary,
  EvidenceCategory,
  EvidenceRecord,
} from '../../types/evidence';
import type {
  ComplaintRecord,
  EvidenceMatchResult,
  MissingEvidenceAlert,
  MissingEvidenceSeverity,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../../types/workspace';
import { calculateChecklistProgress, canSetChecklistItemStatus } from '../../utils/checklistTemplates';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_STATUS_LABELS,
  evaluateComplaintIntelligence,
  isComplaintUnresolved,
} from '../../utils/complaintIntelligence';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';
import { EVIDENCE_CATEGORY_LABELS } from '../../utils/evidenceValidation';
import {
  evaluateTransactionMissingEvidence,
} from '../../utils/missingEvidenceIntelligence';
import { canAccessWorkspace, hasPermission } from '../../utils/permissions';
import { mapChecklistDoc } from '../checklists/checklistService';
import { mapEvidenceDoc } from '../evidence/evidenceService';
import { mapTransactionDoc } from '../transactions/transactionService';
import { mapComplaintDoc } from './complaintService';
import { fetchMatchingSuggestions } from './matchingService';

export const DISPUTE_READINESS_RULESET_VERSION = '1.0.0';

export const DISPUTE_READINESS_DISCLAIMER =
  'Deterministic documentation-readiness simulation only. PROOFLY checks workspace record completeness, checklist status, and SHA-256 integrity signals—never legal advice, liability, authenticity proof, or dispute win probabilities.';

export const ALL_EVIDENCE_CATEGORIES: readonly EvidenceCategory[] = [
  'invoice',
  'receipt',
  'payment_proof',
  'waybill',
  'delivery_confirmation',
  'customer_message',
  'refund_proof',
  'contract',
  'photo_proof',
  'other',
] as const;

export type DisputeAssessmentScope = 'transaction' | 'complaint' | 'combined';

export type DisputeReadinessStatus =
  | 'documentation_complete'
  | 'needs_attention'
  | 'critical_gaps'
  | 'incomplete_assessment'
  | 'insufficient_data';

export type DisputeFindingSeverity = MissingEvidenceSeverity;

export type DisputeFindingSource =
  | 'missing_evidence_engine'
  | 'complaint_intelligence'
  | 'matching_engine'
  | 'integrity_ledger'
  | 'status_proof_rules'
  | 'checklist_metrics'
  | 'data_completeness';

export interface DisputeFindingRecordRefs {
  transactionId?: string;
  transactionReference?: string;
  complaintId?: string;
  checklistItemId?: string;
  evidenceId?: string;
  matchingSuggestionId?: string;
}

export interface DisputeReadinessFinding {
  findingId: string;
  ruleId: string;
  ruleVersion: string;
  source: DisputeFindingSource;
  severity: DisputeFindingSeverity;
  title: string;
  explanation: string;
  recommendedAction: string;
  category?: EvidenceCategory;
  recordRefs: DisputeFindingRecordRefs;
}

export interface EvidenceCoverageItem {
  category: EvidenceCategory;
  label: string;
  linkedVerifiedCount: number;
  linkedPendingReviewCount: number;
  linkedRejectedCount: number;
  hashMismatchCount: number;
  unlinkedWorkspaceCandidateCount: number;
  plannedHypotheticalCount: number;
  status: 'verified' | 'pending_review' | 'conflict' | 'planned_only' | 'missing';
}

export interface ChecklistReadinessSummary extends ChecklistProgressSummary {
  hasChecklist: boolean;
  isTruncatedOrPartial: boolean;
}

export interface SourceCompletenessInfo {
  isComplete: boolean;
  hasPermissionLimits: boolean;
  warnings: string[];
  failedModules: string[];
  evaluatedCounts: {
    transactions: number;
    evidence: number;
    checklists: number;
    complaints: number;
    matchingSuggestions: number;
  };
}

export interface DisputeRecommendation {
  id: string;
  priority: DisputeFindingSeverity;
  action: string;
  relatedFindingIds: string[];
  targetRoute?: string;
}

export interface DisputeReadinessAssessment {
  rulesetVersion: string;
  workspaceId: string;
  scope: DisputeAssessmentScope;
  status: DisputeReadinessStatus;
  statusLabel: string;
  statusSummary: string;
  disclaimer: string;
  targetTransaction: TransactionRecord | null;
  targetComplaints: ComplaintRecord[];
  checklistSummary: ChecklistReadinessSummary;
  evidenceCoverage: EvidenceCoverageItem[];
  findings: DisputeReadinessFinding[];
  severityCounts: Record<DisputeFindingSeverity, number>;
  recommendations: DisputeRecommendation[];
  sourceCompleteness: SourceCompletenessInfo;
  crossWorkspaceRejectedCount: number;
  isSimulated: boolean;
}

export interface PlannedHypotheticalEvidenceItem {
  id: string;
  category: EvidenceCategory;
  label: string;
  targetScope: 'transaction' | 'complaint';
}

export interface ProposedChecklistChange {
  checklistItemId: string;
  proposedStatus: ChecklistItemStatus;
}

export interface DisputeReadinessScenarioInput {
  id: string;
  workspaceId: string;
  targetTransactionId: string | null;
  targetComplaintId: string | null;
  hypotheticallyLinkedEvidenceIds: string[];
  plannedHypotheticalEvidence: PlannedHypotheticalEvidenceItem[];
  proposedChecklistChanges: ProposedChecklistChange[];
  acknowledgedConflictIds: string[];
}

export interface ScenarioComparisonResult {
  scenarioId: string;
  isValidForTarget: boolean;
  invalidationReason?: string;
  baseline: DisputeReadinessAssessment;
  projected: DisputeReadinessAssessment;
  addedFindings: DisputeReadinessFinding[];
  removedFindings: DisputeReadinessFinding[];
  unchangedFindings: DisputeReadinessFinding[];
  assumptions: string[];
  limitations: string[];
  isPersisted: false;
}

export interface DisputeReadinessInput {
  workspaceId: string;
  transaction: TransactionRecord | null;
  complaints?: ComplaintRecord[];
  checklistItems?: ChecklistItemRecord[];
  linkedEvidence?: EvidenceRecord[];
  complaintEvidence?: EvidenceRecord[];
  knownEvidenceById?: ReadonlyMap<string, EvidenceRecord>;
  workspaceUnlinkedEvidence?: EvidenceRecord[];
  conflictSuggestions?: EvidenceMatchResult[];
  sourceCompleteness?: Partial<SourceCompletenessInfo>;
  /** Internal flag used only by simulateDisputeReadinessScenario */
  _plannedHypotheticalEvidence?: PlannedHypotheticalEvidenceItem[];
  _isSimulated?: boolean;
}

const SEVERITY_ORDER: Record<DisputeFindingSeverity, number> = {
  critical: 0,
  high: 1,
  medium: 2,
  low: 3,
};

const PAYMENT_PROOF_CATEGORIES: ReadonlySet<EvidenceCategory> = new Set([
  'payment_proof',
  'receipt',
]);

const REFUND_PROOF_CATEGORIES: ReadonlySet<EvidenceCategory> = new Set([
  'refund_proof',
  'payment_proof',
  'receipt',
]);

const DELIVERY_PROOF_CATEGORIES: ReadonlySet<EvidenceCategory> = new Set([
  'waybill',
  'delivery_confirmation',
]);

function normRef(value: string | undefined | null): string {
  return (value ?? '').trim().toUpperCase();
}

function mapMissingAlertRuleId(alert: MissingEvidenceAlert): string {
  switch (alert.findingType) {
    case 'completed_without_evidence':
      return 'DR-CHK-NOPROOF';
    case 'archived_linked_evidence':
      return 'DR-CHK-ARCHIVED';
    case 'unrelated_transaction_link':
      return 'DR-CHK-UNREL';
    case 'evidence_awaiting_linkage':
      return 'DR-CHK-AWAIT';
    case 'missing_required':
      return 'DR-CHK-REQ';
    case 'incomplete_documentation':
      return alert.id.startsWith('miss_uninit_') ? 'DR-CHK-UNINIT' : 'DR-CHK-PENDREV';
    case 'conflicting_records':
      if (alert.id.startsWith('conf_hash_')) return 'DR-INT-001';
      if (alert.id.startsWith('conf_curr_')) return 'DR-CONF-CURR';
      return 'DR-MATCH-CONFLICT';
    default:
      return 'DR-CHK-INFO';
  }
}

function mapMissingAlertSource(alert: MissingEvidenceAlert): DisputeFindingSource {
  if (alert.findingType === 'conflicting_records') {
    if (alert.id.startsWith('conf_hash_')) return 'integrity_ledger';
    if (alert.id.startsWith('conf_sug_')) return 'matching_engine';
  }
  return 'missing_evidence_engine';
}

export function createEmptyScenario(params: {
  workspaceId: string;
  targetTransactionId: string | null;
  targetComplaintId: string | null;
}): DisputeReadinessScenarioInput {
  return {
    id: `scn_${Date.now().toString(36)}`,
    workspaceId: params.workspaceId,
    targetTransactionId: params.targetTransactionId,
    targetComplaintId: params.targetComplaintId,
    hypotheticallyLinkedEvidenceIds: [],
    plannedHypotheticalEvidence: [],
    proposedChecklistChanges: [],
    acknowledgedConflictIds: [],
  };
}

function buildEmptyCoverage(
  planned: PlannedHypotheticalEvidenceItem[] = []
): EvidenceCoverageItem[] {
  return ALL_EVIDENCE_CATEGORIES.map((category) => {
    const plannedCount = planned.filter((p) => p.category === category).length;
    return {
      category,
      label: EVIDENCE_CATEGORY_LABELS[category],
      linkedVerifiedCount: 0,
      linkedPendingReviewCount: 0,
      linkedRejectedCount: 0,
      hashMismatchCount: 0,
      unlinkedWorkspaceCandidateCount: 0,
      plannedHypotheticalCount: plannedCount,
      status: plannedCount > 0 ? 'planned_only' : 'missing',
    };
  });
}

function buildSeverityCounts(
  findings: readonly DisputeReadinessFinding[]
): Record<DisputeFindingSeverity, number> {
  const counts: Record<DisputeFindingSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const f of findings) {
    counts[f.severity] += 1;
  }
  return counts;
}

function buildTargetRoute(
  finding: DisputeReadinessFinding,
  workspaceId: string
): string | undefined {
  void workspaceId;
  const refs = finding.recordRefs;
  if (finding.ruleId === 'DR-MATCH-CONFLICT') {
    return '/app/intelligence';
  }
  if (finding.ruleId === 'DR-INT-001' || finding.ruleId === 'DR-INT-UNAVAIL') {
    return '/app/integrity';
  }
  if (refs.transactionId) {
    return `/app/transactions/${encodeURIComponent(refs.transactionId)}`;
  }
  if (refs.complaintId) {
    return `/app/complaints?id=${encodeURIComponent(refs.complaintId)}`;
  }
  return undefined;
}

function buildRecommendations(
  findings: readonly DisputeReadinessFinding[],
  workspaceId: string
): DisputeRecommendation[] {
  const recs: DisputeRecommendation[] = [];
  const seenActions = new Set<string>();

  for (const f of findings) {
    if (f.severity === 'low' && recs.length >= 6) continue;
    const key = `${f.ruleId}::${f.recommendedAction}`;
    if (seenActions.has(key)) {
      const existing = recs.find((r) => `${f.ruleId}::${r.action}` === key);
      if (existing && !existing.relatedFindingIds.includes(f.findingId)) {
        existing.relatedFindingIds.push(f.findingId);
      }
      continue;
    }
    seenActions.add(key);
    recs.push({
      id: `rec_${f.findingId}`,
      priority: f.severity,
      action: f.recommendedAction,
      relatedFindingIds: [f.findingId],
      targetRoute: buildTargetRoute(f, workspaceId),
    });
  }

  return recs.sort((a, b) => SEVERITY_ORDER[a.priority] - SEVERITY_ORDER[b.priority]);
}

/**
 * Pure deterministic Dispute Readiness assessment engine.
 * Combines PROOFLY's Missing Evidence Intelligence, Complaint Intelligence,
 * Evidence Matching conflict checks, SHA-256 Integrity status, and Status-vs-Proof rules.
 */
export function evaluateDisputeReadiness(
  input: DisputeReadinessInput
): DisputeReadinessAssessment {
  const {
    workspaceId,
    transaction: rawTransaction,
    complaints: rawComplaints = [],
    checklistItems: rawChecklistItems = [],
    linkedEvidence: rawLinkedEvidence = [],
    complaintEvidence: rawComplaintEvidence = [],
    knownEvidenceById: rawKnownEvidenceById,
    workspaceUnlinkedEvidence: rawUnlinkedEvidence = [],
    conflictSuggestions: rawConflictSuggestions = [],
    sourceCompleteness: rawCompleteness,
    _plannedHypotheticalEvidence = [],
    _isSimulated = false,
  } = input;

  let crossWorkspaceRejectedCount = 0;

  const targetTransaction =
    rawTransaction && rawTransaction.workspaceId === workspaceId
      ? rawTransaction
      : (rawTransaction ? (crossWorkspaceRejectedCount += 1, null) : null);

  const complaints = rawComplaints.filter((c) => {
    if (c.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    return true;
  });

  const checklistItems = rawChecklistItems.filter((item) => {
    if (item.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    if (targetTransaction && item.transactionId !== targetTransaction.id) {
      return false;
    }
    return true;
  });

  const linkedEvidence = rawLinkedEvidence.filter((ev) => {
    if (ev.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    return true;
  });

  const complaintEvidence = rawComplaintEvidence.filter((ev) => {
    if (ev.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    return true;
  });

  const knownEvidenceById = new Map<string, EvidenceRecord>();
  if (rawKnownEvidenceById) {
    for (const [id, ev] of rawKnownEvidenceById.entries()) {
      if (ev.workspaceId === workspaceId) {
        knownEvidenceById.set(id, ev);
      } else {
        crossWorkspaceRejectedCount += 1;
      }
    }
  }
  for (const ev of [...linkedEvidence, ...complaintEvidence]) {
    knownEvidenceById.set(ev.id, ev);
  }

  const workspaceUnlinkedEvidence = rawUnlinkedEvidence.filter((ev) => {
    if (ev.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    return true;
  });

  const conflictSuggestions = rawConflictSuggestions.filter((s) => {
    if (s.workspaceId !== workspaceId) {
      crossWorkspaceRejectedCount += 1;
      return false;
    }
    return true;
  });

  const scope: DisputeAssessmentScope =
    targetTransaction && complaints.length > 0
      ? 'combined'
      : complaints.length > 0 && !targetTransaction
        ? 'complaint'
        : 'transaction';

  const baseWarnings = [...(rawCompleteness?.warnings ?? [])];
  if (crossWorkspaceRejectedCount > 0) {
    baseWarnings.push(
      `Excluded ${crossWorkspaceRejectedCount} cross-workspace record(s) outside tenant boundary '${workspaceId}'.`
    );
  }
  const failedModules = [...(rawCompleteness?.failedModules ?? [])];
  const hasPermissionLimits = Boolean(rawCompleteness?.hasPermissionLimits);
  const isSourceComplete =
    rawCompleteness?.isComplete !== undefined
      ? rawCompleteness.isComplete && failedModules.length === 0 && !hasPermissionLimits
      : failedModules.length === 0 && !hasPermissionLimits;

  const sourceCompleteness: SourceCompletenessInfo = {
    isComplete: isSourceComplete,
    hasPermissionLimits,
    warnings: baseWarnings,
    failedModules,
    evaluatedCounts: rawCompleteness?.evaluatedCounts ?? {
      transactions: targetTransaction ? 1 : 0,
      evidence: new Set([...linkedEvidence, ...complaintEvidence].map((e) => e.id)).size,
      checklists: checklistItems.length,
      complaints: complaints.length,
      matchingSuggestions: conflictSuggestions.length,
    },
  };

  // Insufficient data / missing or archived primary target
  if (!targetTransaction && complaints.length === 0) {
    const findings: DisputeReadinessFinding[] = [];
    if (!isSourceComplete) {
      findings.push({
        findingId: 'DR-DATA-PARTIAL:no_target',
        ruleId: 'DR-DATA-PARTIAL',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'data_completeness',
        severity: 'high',
        title: 'Assessment data could not be loaded completely',
        explanation:
          baseWarnings.join(' ') ||
          'Required workspace records failed to load or exceeded permission bounds.',
        recommendedAction: 'Retry loading workspace data or verify module read permissions.',
        recordRefs: {},
      });
    }
    return {
      rulesetVersion: DISPUTE_READINESS_RULESET_VERSION,
      workspaceId,
      scope,
      status: !isSourceComplete ? 'incomplete_assessment' : 'insufficient_data',
      statusLabel: !isSourceComplete ? 'Incomplete Assessment' : 'Insufficient Data',
      statusSummary: !isSourceComplete
        ? 'Underlying workspace queries failed or returned partial data; readiness cannot be finalized.'
        : 'Select an active transaction or complaint record to run a deterministic dispute readiness assessment.',
      disclaimer: DISPUTE_READINESS_DISCLAIMER,
      targetTransaction: null,
      targetComplaints: [],
      checklistSummary: {
        hasChecklist: false,
        totalItems: 0,
        totalRequired: 0,
        completedRequired: 0,
        missingRequiredCount: 0,
        linkedPendingReviewCount: 0,
        notApplicableCount: 0,
        completenessPercent: null,
        isTruncatedOrPartial: !isSourceComplete,
      },
      evidenceCoverage: buildEmptyCoverage(_plannedHypotheticalEvidence),
      findings,
      severityCounts: buildSeverityCounts(findings),
      recommendations: buildRecommendations(findings, workspaceId),
      sourceCompleteness,
      crossWorkspaceRejectedCount,
      isSimulated: _isSimulated,
    };
  }

  if (targetTransaction?.isArchived && complaints.length === 0) {
    const archivedFinding: DisputeReadinessFinding = {
      findingId: `DR-DATA-ARCHIVED:${targetTransaction.id}`,
      ruleId: 'DR-DATA-ARCHIVED',
      ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
      source: 'data_completeness',
      severity: 'medium',
      title: 'Target transaction is soft-archived',
      explanation: `Transaction ${targetTransaction.transactionReference} is archived and cannot be evaluated as active dispute-ready documentation.`,
      recommendedAction: 'Restore the transaction if active dispute preparation is needed.',
      recordRefs: {
        transactionId: targetTransaction.id,
        transactionReference: targetTransaction.transactionReference,
      },
    };
    return {
      rulesetVersion: DISPUTE_READINESS_RULESET_VERSION,
      workspaceId,
      scope,
      status: 'insufficient_data',
      statusLabel: 'Archived Record',
      statusSummary: `Transaction ${targetTransaction.transactionReference} is archived. Restore it before active dispute readiness checks.`,
      disclaimer: DISPUTE_READINESS_DISCLAIMER,
      targetTransaction,
      targetComplaints: [],
      checklistSummary: {
        hasChecklist: false,
        totalItems: 0,
        totalRequired: 0,
        completedRequired: 0,
        missingRequiredCount: 0,
        linkedPendingReviewCount: 0,
        notApplicableCount: 0,
        completenessPercent: null,
        isTruncatedOrPartial: !isSourceComplete,
      },
      evidenceCoverage: buildEmptyCoverage(_plannedHypotheticalEvidence),
      findings: [archivedFinding],
      severityCounts: buildSeverityCounts([archivedFinding]),
      recommendations: buildRecommendations([archivedFinding], workspaceId),
      sourceCompleteness,
      crossWorkspaceRejectedCount,
      isSimulated: _isSimulated,
    };
  }

  const findingsMap = new Map<string, DisputeReadinessFinding>();
  const addFinding = (finding: DisputeReadinessFinding) => {
    if (!findingsMap.has(finding.findingId)) {
      findingsMap.set(finding.findingId, finding);
    }
  };

  // 1. Source completeness warnings become explicit findings (never silent clean)
  if (!isSourceComplete) {
    addFinding({
      findingId: `DR-DATA-PARTIAL:${targetTransaction?.id ?? complaints[0]?.id ?? 'workspace'}`,
      ruleId: 'DR-DATA-PARTIAL',
      ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
      source: 'data_completeness',
      severity: 'high',
      title: 'Partial source data — assessment cannot certify full readiness',
      explanation:
        baseWarnings.length > 0
          ? baseWarnings.join(' ')
          : `Failed or restricted module(s): ${failedModules.join(', ') || 'unknown'}.`,
      recommendedAction: 'Retry data loading or verify workspace read access for all modules.',
      recordRefs: {
        transactionId: targetTransaction?.id,
        transactionReference: targetTransaction?.transactionReference,
        complaintId: complaints[0]?.id,
      },
    });
  }

  // 2. Transaction Missing Evidence Intelligence + Checklist + Status-vs-Proof + Integrity
  const activeTxEvidence = linkedEvidence.filter((e) => !e.isArchived);
  const allScopeEvidenceMap = new Map<string, EvidenceRecord>();
  for (const ev of [...activeTxEvidence, ...complaintEvidence.filter((e) => !e.isArchived)]) {
    allScopeEvidenceMap.set(ev.id, ev);
  }
  const allScopeActiveEvidence = Array.from(allScopeEvidenceMap.values());

  let hasChecklistGap = false;
  let hasIntegrityOrConflictFinding = false;

  if (targetTransaction && !targetTransaction.isArchived) {
    const missingAlerts = evaluateTransactionMissingEvidence({
      transaction: targetTransaction,
      checklistItems,
      linkedEvidence,
      knownEvidenceById,
      workspaceUnlinkedEvidence,
      conflictSuggestions,
    });

    for (const alert of missingAlerts) {
      if (alert.findingType === 'recently_resolved') continue;
      const ruleId = mapMissingAlertRuleId(alert);
      if (
        alert.findingType === 'missing_required' ||
        alert.findingType === 'completed_without_evidence' ||
        alert.findingType === 'incomplete_documentation' ||
        alert.findingType === 'archived_linked_evidence' ||
        alert.findingType === 'unrelated_transaction_link' ||
        alert.findingType === 'evidence_awaiting_linkage'
      ) {
        hasChecklistGap = true;
      }
      if (alert.findingType === 'conflicting_records') {
        hasIntegrityOrConflictFinding = true;
      }

      addFinding({
        findingId: `${ruleId}:${alert.id}`,
        ruleId,
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: mapMissingAlertSource(alert),
        severity: alert.severity,
        title: alert.title,
        explanation:
          ruleId === 'DR-INT-001'
            ? `${alert.explanation} Byte digest mismatch indicates stored file bytes changed since upload—this is an integrity alert, not proof of fraud.`
            : alert.explanation,
        recommendedAction: alert.recommendedAction,
        category: alert.category,
        recordRefs: {
          transactionId: targetTransaction.id,
          transactionReference: targetTransaction.transactionReference,
          checklistItemId: alert.checklistItemId,
          evidenceId: alert.evidenceId,
          matchingSuggestionId: alert.id.startsWith('conf_sug_')
            ? alert.id.slice('conf_sug_'.length)
            : undefined,
        },
      });
    }

    // 2b. Status vs Proof rules (explicit separation: payment/delivery status !== proof)
    const usableTxEvidence = activeTxEvidence.filter(
      (ev) => ev.reviewStatus !== 'rejected' && ev.integrityStatus !== 'hash_mismatch'
    );
    const txSeverity: DisputeFindingSeverity =
      targetTransaction.transactionStatus === 'disputed' ? 'critical' : 'high';

    if (
      targetTransaction.paymentStatus === 'paid' ||
      targetTransaction.paymentStatus === 'partially_paid'
    ) {
      const hasPaymentProof = usableTxEvidence.some((ev) =>
        PAYMENT_PROOF_CATEGORIES.has(ev.category)
      );
      if (!hasPaymentProof) {
        addFinding({
          findingId: `DR-PAY-001:${targetTransaction.id}`,
          ruleId: 'DR-PAY-001',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: txSeverity,
          title: `Payment status '${targetTransaction.paymentStatus.replace('_', ' ')}' without payment proof`,
          explanation: `${targetTransaction.transactionReference} is marked '${targetTransaction.paymentStatus.replace('_', ' ')}', but no active payment proof or receipt is linked. Ledger status alone does not substantiate settlement.`,
          recommendedAction:
            'Upload or link gateway capture logs, bank transfer proof, or settled payment receipt.',
          category: 'payment_proof',
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
          },
        });
      }
    }

    if (targetTransaction.paymentStatus === 'refunded') {
      const hasRefundProof = usableTxEvidence.some((ev) =>
        REFUND_PROOF_CATEGORIES.has(ev.category)
      );
      if (!hasRefundProof) {
        addFinding({
          findingId: `DR-REFUND-001:${targetTransaction.id}`,
          ruleId: 'DR-REFUND-001',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: txSeverity,
          title: 'Refunded status without refund documentation',
          explanation: `${targetTransaction.transactionReference} is marked 'refunded', but no active refund proof or reversal receipt is linked.`,
          recommendedAction:
            'Upload or link the processor refund receipt or remittance confirmation.',
          category: 'refund_proof',
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
          },
        });
      }
    }

    if (targetTransaction.deliveryStatus === 'delivered') {
      const hasDeliveryConf = usableTxEvidence.some(
        (ev) => ev.category === 'delivery_confirmation'
      );
      if (!hasDeliveryConf) {
        addFinding({
          findingId: `DR-DLV-001:${targetTransaction.id}`,
          ruleId: 'DR-DLV-001',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: txSeverity,
          title: 'Delivered status without delivery confirmation (POD)',
          explanation: `${targetTransaction.transactionReference} is marked 'delivered', but no active delivery confirmation / POD is linked. Delivery status alone does not prove handoff.`,
          recommendedAction:
            'Upload or link carrier delivery confirmation, signed POD, or digital access log.',
          category: 'delivery_confirmation',
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
          },
        });
      }
    } else if (targetTransaction.deliveryStatus === 'shipped') {
      const hasAnyShippingProof = usableTxEvidence.some((ev) =>
        DELIVERY_PROOF_CATEGORIES.has(ev.category)
      );
      if (!hasAnyShippingProof) {
        addFinding({
          findingId: `DR-DLV-002:${targetTransaction.id}`,
          ruleId: 'DR-DLV-002',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: txSeverity,
          title: 'Shipped status without courier waybill or dispatch record',
          explanation: `${targetTransaction.transactionReference} is marked 'shipped', but no active waybill or delivery proof is attached.`,
          recommendedAction:
            'Upload or link the carrier waybill / dispatch label showing tracking details.',
          category: 'waybill',
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
          },
        });
      }
    }

    // 2c. Additional identifier & tracking consistency checks on linked evidence
    for (const ev of activeTxEvidence) {
      const refs = ev.referenceIdentifiers;
      if (
        refs?.courierTrackingNumber &&
        targetTransaction.courierTrackingNumber &&
        normRef(refs.courierTrackingNumber) !== normRef(targetTransaction.courierTrackingNumber)
      ) {
        hasIntegrityOrConflictFinding = true;
        addFinding({
          findingId: `DR-CONF-ID:track:${targetTransaction.id}:${ev.id}`,
          ruleId: 'DR-CONF-ID',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: 'critical',
          title: `Tracking number conflict on ${ev.originalFileName}`,
          explanation: `Evidence tracking '${refs.courierTrackingNumber}' conflicts with transaction tracking '${targetTransaction.courierTrackingNumber}'.`,
          recommendedAction:
            'Confirm whether this document belongs to another shipment or update the conflicting identifier.',
          category: ev.category,
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
            evidenceId: ev.id,
          },
        });
      }

      if (
        refs?.invoiceNumber &&
        targetTransaction.invoiceNumber &&
        normRef(refs.invoiceNumber) !== normRef(targetTransaction.invoiceNumber)
      ) {
        hasIntegrityOrConflictFinding = true;
        addFinding({
          findingId: `DR-CONF-ID:inv:${targetTransaction.id}:${ev.id}`,
          ruleId: 'DR-CONF-ID',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: 'critical',
          title: `Invoice number conflict on ${ev.originalFileName}`,
          explanation: `Evidence invoice '${refs.invoiceNumber}' conflicts with transaction invoice '${targetTransaction.invoiceNumber}'.`,
          recommendedAction:
            'Verify invoice reference alignment before including this record in a dispute packet.',
          category: ev.category,
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
            evidenceId: ev.id,
          },
        });
      }

      if (
        typeof refs?.amountMinor === 'number' &&
        Number.isFinite(refs.amountMinor) &&
        refs.amountMinor !== targetTransaction.totalAmountMinor &&
        (!refs.currency ||
          normRef(refs.currency) === normRef(targetTransaction.currency))
      ) {
        hasIntegrityOrConflictFinding = true;
        addFinding({
          findingId: `DR-CONF-ID:amt:${targetTransaction.id}:${ev.id}`,
          ruleId: 'DR-CONF-ID',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'status_proof_rules',
          severity: 'high',
          title: `Amount difference on ${ev.originalFileName}`,
          explanation: `Evidence amount (${refs.amountMinor} minor) differs from transaction total (${targetTransaction.totalAmountMinor} minor).`,
          recommendedAction:
            'Confirm whether the document reflects a partial payment, fee adjustment, or mismatched order.',
          category: ev.category,
          recordRefs: {
            transactionId: targetTransaction.id,
            transactionReference: targetTransaction.transactionReference,
            evidenceId: ev.id,
          },
        });
      }
    }

    if (
      targetTransaction.transactionCategory === 'physical_goods' &&
      (targetTransaction.deliveryStatus === 'shipped' ||
        targetTransaction.deliveryStatus === 'delivered') &&
      !targetTransaction.courierTrackingNumber &&
      targetTransaction.transactionStatus !== 'cancelled'
    ) {
      addFinding({
        findingId: `DR-REF-TRACK:${targetTransaction.id}`,
        ruleId: 'DR-REF-TRACK',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'status_proof_rules',
        severity: targetTransaction.transactionStatus === 'disputed' ? 'medium' : 'low',
        title: 'Missing courier tracking number on physical shipment',
        explanation: `${targetTransaction.transactionReference} shows '${targetTransaction.deliveryStatus}' physical goods without a recorded courier tracking number.`,
        recommendedAction: 'Record the carrier tracking number on the transaction metadata.',
        recordRefs: {
          transactionId: targetTransaction.id,
          transactionReference: targetTransaction.transactionReference,
        },
      });
    }
  }

  // 3. Integrity & Review status across all active evidence in scope (tx + complaints)
  for (const ev of allScopeActiveEvidence) {
    if (
      ev.integrityStatus === 'hash_mismatch' &&
      !Array.from(findingsMap.values()).some(
        (f) => f.ruleId === 'DR-INT-001' && f.recordRefs.evidenceId === ev.id
      )
    ) {
      hasIntegrityOrConflictFinding = true;
      addFinding({
        findingId: `DR-INT-001:${ev.id}`,
        ruleId: 'DR-INT-001',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'integrity_ledger',
        severity: 'critical',
        title: `SHA-256 byte mismatch on ${ev.originalFileName}`,
        explanation: `Stored bytes for "${ev.originalFileName}" do not match the SHA-256 digest recorded at upload. Byte mismatch indicates file changes or corruption—not proof of fraud.`,
        recommendedAction:
          'Inspect the file in Integrity Ledger and upload an intact replacement if corrupted.',
        category: ev.category,
        recordRefs: {
          transactionId: targetTransaction?.id,
          transactionReference: targetTransaction?.transactionReference,
          evidenceId: ev.id,
        },
      });
    } else if (
      ev.integrityStatus === 'unavailable' ||
      ev.integrityStatus === 'pending' ||
      !ev.sha256
    ) {
      addFinding({
        findingId: `DR-INT-UNAVAIL:${ev.id}`,
        ruleId: 'DR-INT-UNAVAIL',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'integrity_ledger',
        severity: 'medium',
        title: `SHA-256 integrity status ${ev.integrityStatus} on ${ev.originalFileName}`,
        explanation: `Baseline digest verification is '${ev.integrityStatus}' for "${ev.originalFileName}".`,
        recommendedAction: 'Run a SHA-256 integrity re-check in the File Integrity module.',
        category: ev.category,
        recordRefs: {
          transactionId: targetTransaction?.id,
          transactionReference: targetTransaction?.transactionReference,
          evidenceId: ev.id,
        },
      });
    }

    if (ev.reviewStatus === 'rejected') {
      addFinding({
        findingId: `DR-REV-REJECTED:${ev.id}`,
        ruleId: 'DR-REV-REJECTED',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'integrity_ledger',
        severity: 'high',
        title: `Rejected evidence attached: ${ev.originalFileName}`,
        explanation: `"${ev.originalFileName}" has review status 'rejected' and should not be relied upon as active supporting documentation.`,
        recommendedAction: 'Replace or detach the rejected file and upload verified proof.',
        category: ev.category,
        recordRefs: {
          transactionId: targetTransaction?.id,
          transactionReference: targetTransaction?.transactionReference,
          evidenceId: ev.id,
        },
      });
    } else if (ev.reviewStatus === 'pending_review') {
      addFinding({
        findingId: `DR-REV-PENDING:${ev.id}`,
        ruleId: 'DR-REV-PENDING',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'integrity_ledger',
        severity: 'medium',
        title: `Evidence awaiting human review: ${ev.originalFileName}`,
        explanation: `"${ev.originalFileName}" is still in 'pending_review' status and has not been verified by an authorized reviewer.`,
        recommendedAction: 'Inspect the document and mark it Verified if accurate.',
        category: ev.category,
        recordRefs: {
          transactionId: targetTransaction?.id,
          transactionReference: targetTransaction?.transactionReference,
          evidenceId: ev.id,
        },
      });
    }
  }

  // 4. Complaint Intelligence Integration + Deduplication
  for (const cmp of complaints) {
    const cmpDirectEvidence = allScopeActiveEvidence.filter((ev) =>
      cmp.linkedEvidenceIds.includes(ev.id)
    );
    const cmpIndicators = evaluateComplaintIntelligence({
      complaint: cmp,
      linkedTransaction: targetTransaction,
      complaintEvidence: cmpDirectEvidence,
      transactionEvidence: activeTxEvidence,
      transactionChecklist: checklistItems,
      conflictSuggestions,
    });

    for (const ind of cmpIndicators) {
      // Deduplicate overlapping checklist & conflict findings when transaction was already assessed
      if (
        ind.code === 'unresolved_checklist_requirements' &&
        targetTransaction &&
        hasChecklistGap
      ) {
        continue;
      }
      if (
        ind.code === 'conflicting_associated_records' &&
        hasIntegrityOrConflictFinding
      ) {
        continue;
      }

      const ruleMap: Record<typeof ind.code, string> = {
        unlinked_transaction: 'DR-CMP-UNLINKED',
        no_supporting_evidence: 'DR-CMP-NOPROOF',
        payment_complaint_missing_payment_proof: 'DR-CMP-PAY',
        delivery_complaint_missing_delivery_proof: 'DR-CMP-DLV',
        unresolved_checklist_requirements: 'DR-CMP-CHK',
        conflicting_associated_records: 'DR-CMP-CONFLICT',
      };
      const ruleId = ruleMap[ind.code];
      const categoryHint: EvidenceCategory | undefined =
        ind.code === 'payment_complaint_missing_payment_proof'
          ? 'payment_proof'
          : ind.code === 'delivery_complaint_missing_delivery_proof'
            ? 'delivery_confirmation'
            : undefined;

      addFinding({
        findingId: `${ruleId}:${cmp.id}`,
        ruleId,
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'complaint_intelligence',
        severity: ind.severity,
        title: `${ind.title} (${cmp.title})`,
        explanation: ind.explanation,
        recommendedAction: ind.recommendedNextStep,
        category: categoryHint,
        recordRefs: {
          complaintId: cmp.id,
          transactionId: targetTransaction?.id ?? cmp.transactionId ?? undefined,
          transactionReference:
            targetTransaction?.transactionReference ?? cmp.transactionReference,
        },
      });
    }

    // Also flag archived evidence referenced directly by this complaint
    for (const evId of cmp.linkedEvidenceIds) {
      const evRecord = knownEvidenceById.get(evId);
      if (evRecord?.isArchived) {
        addFinding({
          findingId: `DR-CMP-ARCHIVED:${cmp.id}:${evId}`,
          ruleId: 'DR-CMP-ARCHIVED',
          ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
          source: 'complaint_intelligence',
          severity: 'high',
          title: `Archived evidence attached to complaint "${cmp.title}"`,
          explanation: `Evidence "${evRecord.originalFileName}" is soft-archived while linked to complaint "${cmp.title}".`,
          recommendedAction: 'Restore the archived evidence file or attach an active replacement.',
          category: evRecord.category,
          recordRefs: {
            complaintId: cmp.id,
            evidenceId: evId,
            transactionId: targetTransaction?.id ?? cmp.transactionId ?? undefined,
            transactionReference:
              targetTransaction?.transactionReference ?? cmp.transactionReference,
          },
        });
      }
    }

    if (isComplaintUnresolved(cmp.status)) {
      addFinding({
        findingId: `DR-CMP-OPEN:${cmp.id}`,
        ruleId: 'DR-CMP-OPEN',
        ruleVersion: DISPUTE_READINESS_RULESET_VERSION,
        source: 'complaint_intelligence',
        severity:
          cmp.priority === 'critical' || cmp.priority === 'high' ? 'high' : 'medium',
        title: `Unresolved ${COMPLAINT_CATEGORY_LABELS[cmp.category]} complaint (${COMPLAINT_STATUS_LABELS[cmp.status]})`,
        explanation: `Complaint "${cmp.title}" remains in '${COMPLAINT_STATUS_LABELS[cmp.status]}' status without a recorded resolution summary.`,
        recommendedAction:
          'Review attached documentation, respond to the customer workflow, and record resolution summary once closed.',
        recordRefs: {
          complaintId: cmp.id,
          transactionId: targetTransaction?.id ?? cmp.transactionId ?? undefined,
          transactionReference:
            targetTransaction?.transactionReference ?? cmp.transactionReference,
        },
      });
    }
  }

  // 5. Evidence Coverage Table (explicitly separates verified, pending, mismatch, unlinked, planned)
  const coverageMap = new Map<EvidenceCategory, EvidenceCoverageItem>();
  for (const item of buildEmptyCoverage(_plannedHypotheticalEvidence)) {
    coverageMap.set(item.category, item);
  }
  for (const ev of allScopeActiveEvidence) {
    const entry = coverageMap.get(ev.category);
    if (!entry) continue;
    if (ev.integrityStatus === 'hash_mismatch') {
      entry.hashMismatchCount += 1;
    } else if (ev.reviewStatus === 'rejected') {
      entry.linkedRejectedCount += 1;
    } else if (ev.reviewStatus === 'verified') {
      entry.linkedVerifiedCount += 1;
    } else {
      entry.linkedPendingReviewCount += 1;
    }
  }
  for (const unlinked of workspaceUnlinkedEvidence) {
    if (unlinked.isArchived) continue;
    if (allScopeEvidenceMap.has(unlinked.id)) continue;
    const entry = coverageMap.get(unlinked.category);
    if (entry) {
      entry.unlinkedWorkspaceCandidateCount += 1;
    }
  }
  for (const entry of coverageMap.values()) {
    if (entry.hashMismatchCount > 0) {
      entry.status = 'conflict';
    } else if (entry.linkedVerifiedCount > 0) {
      entry.status = 'verified';
    } else if (entry.linkedPendingReviewCount > 0) {
      entry.status = 'pending_review';
    } else if (entry.plannedHypotheticalCount > 0) {
      entry.status = 'planned_only';
    } else {
      entry.status = 'missing';
    }
  }
  const evidenceCoverage = Array.from(coverageMap.values());

  // 6. Checklist Completeness (explicit denominator excluding optional & not_applicable)
  const rawProgress = calculateChecklistProgress(checklistItems);
  const checklistSummary: ChecklistReadinessSummary = {
    hasChecklist: checklistItems.length > 0,
    ...rawProgress,
    isTruncatedOrPartial: !isSourceComplete,
  };

  // 7. Sort findings & classify overall status honestly
  const findings = Array.from(findingsMap.values()).sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity]
  );
  const severityCounts = buildSeverityCounts(findings);

  let status: DisputeReadinessStatus;
  let statusLabel: string;
  let statusSummary: string;

  if (!isSourceComplete) {
    status = 'incomplete_assessment';
    statusLabel = 'Incomplete Assessment';
    statusSummary =
      'One or more required workspace modules failed to load completely or hit access/pagination bounds. Readiness cannot be certified clean.';
  } else if (severityCounts.critical > 0 || severityCounts.high > 0) {
    status = 'critical_gaps';
    statusLabel = severityCounts.critical > 0 ? 'Critical Gaps Detected' : 'Action Required (High Gaps)';
    statusSummary = `${severityCounts.critical} critical and ${severityCounts.high} high-priority documentation gap(s) or conflict(s) identified under ruleset v${DISPUTE_READINESS_RULESET_VERSION}.`;
  } else if (severityCounts.medium > 0 || severityCounts.low > 0) {
    status = 'needs_attention';
    statusLabel = 'Needs Attention';
    statusSummary = `No critical blockers detected, but ${severityCounts.medium} medium and ${severityCounts.low} low-priority review item(s) remain open.`;
  } else {
    status = 'documentation_complete';
    statusLabel = 'No Configured Gaps Found';
    statusSummary =
      'All configured deterministic checklist, status-proof, integrity, and complaint checks passed with no open gaps detected.';
  }

  return {
    rulesetVersion: DISPUTE_READINESS_RULESET_VERSION,
    workspaceId,
    scope,
    status,
    statusLabel,
    statusSummary,
    disclaimer: DISPUTE_READINESS_DISCLAIMER,
    targetTransaction,
    targetComplaints: complaints,
    checklistSummary,
    evidenceCoverage,
    findings,
    severityCounts,
    recommendations: buildRecommendations(findings, workspaceId),
    sourceCompleteness,
    crossWorkspaceRejectedCount,
    isSimulated: _isSimulated,
  };
}

function cloneRecord<T>(obj: T): T {
  return JSON.parse(JSON.stringify(obj)) as T;
}

/**
 * Pure non-destructive What-If Scenario Simulator.
 * Never mutates baseline inputs and never writes to Firestore.
 */
export function simulateDisputeReadinessScenario(params: {
  baselineInput: DisputeReadinessInput;
  scenario: DisputeReadinessScenarioInput;
  baselineAssessment?: DisputeReadinessAssessment;
}): ScenarioComparisonResult {
  const { baselineInput, scenario } = params;
  const baseline = params.baselineAssessment ?? evaluateDisputeReadiness(baselineInput);

  const expectedTxId = baselineInput.transaction?.id ?? null;
  const baselineComplaintIds = new Set((baselineInput.complaints ?? []).map((c) => c.id));
  const targetMismatch =
    scenario.workspaceId !== baselineInput.workspaceId ||
    scenario.targetTransactionId !== expectedTxId ||
    (scenario.targetComplaintId !== null &&
      !baselineComplaintIds.has(scenario.targetComplaintId)) ||
    (expectedTxId === null &&
      scenario.targetComplaintId === null &&
      baselineComplaintIds.size > 0);

  if (targetMismatch) {
    return {
      scenarioId: scenario.id,
      isValidForTarget: false,
      invalidationReason:
        'Scenario workspace or target record no longer matches the active assessment target and was invalidated.',
      baseline,
      projected: baseline,
      addedFindings: [],
      removedFindings: [],
      unchangedFindings: baseline.findings,
      assumptions: [],
      limitations: ['Scenario invalidated because workspace or target record changed.'],
      isPersisted: false,
    };
  }

  const assumptions: string[] = [];
  const limitations: string[] = [
    'What-if scenario simulation is read-only and never saved to Firestore or Evidence Vault.',
  ];

  // Deep clone input records to guarantee zero mutation of baseline state
  const simTx = baselineInput.transaction ? cloneRecord(baselineInput.transaction) : null;
  const simComplaints = cloneRecord(baselineInput.complaints ?? []);
  const simChecklists = cloneRecord(baselineInput.checklistItems ?? []);
  const simLinkedEvidence = cloneRecord(baselineInput.linkedEvidence ?? []);
  const simComplaintEvidence = cloneRecord(baselineInput.complaintEvidence ?? []);
  const simUnlinkedEvidence = cloneRecord(baselineInput.workspaceUnlinkedEvidence ?? []);
  const simConflicts = cloneRecord(baselineInput.conflictSuggestions ?? []);
  const simKnownMap = new Map<string, EvidenceRecord>();
  if (baselineInput.knownEvidenceById) {
    for (const [k, v] of baselineInput.knownEvidenceById.entries()) {
      simKnownMap.set(k, cloneRecord(v));
    }
  }
  for (const ev of [...simLinkedEvidence, ...simComplaintEvidence, ...simUnlinkedEvidence]) {
    simKnownMap.set(ev.id, ev);
  }

  // 1. Hypothetically link existing unlinked workspace evidence
  for (const evId of Array.from(new Set(scenario.hypotheticallyLinkedEvidenceIds))) {
    const candidate =
      simUnlinkedEvidence.find((e) => e.id === evId) ?? simKnownMap.get(evId);
    if (!candidate || candidate.workspaceId !== baselineInput.workspaceId || candidate.isArchived) {
      limitations.push(
        `Ignored unlinked candidate '${evId}' because it is missing, archived, or outside workspace '${baselineInput.workspaceId}'.`
      );
      continue;
    }

    const clonedEv = cloneRecord(candidate);
    if (simTx && !clonedEv.transactionIds.includes(simTx.id)) {
      clonedEv.transactionIds = [...clonedEv.transactionIds, simTx.id];
      clonedEv.primaryTransactionId = clonedEv.primaryTransactionId ?? simTx.id;
    }
    if (!simLinkedEvidence.some((e) => e.id === clonedEv.id) && simTx) {
      simLinkedEvidence.push(clonedEv);
    }

    // Also hypothetically attach to unlinked complaint if in complaint-only or combined mode
    for (const cmp of simComplaints) {
      if (!cmp.linkedEvidenceIds.includes(clonedEv.id)) {
        cmp.linkedEvidenceIds.push(clonedEv.id);
      }
    }
    if (!simComplaintEvidence.some((e) => e.id === clonedEv.id) && simComplaints.length > 0) {
      simComplaintEvidence.push(clonedEv);
    }

    // Attach to matching missing checklist items as linked_pending_review
    for (const chk of simChecklists) {
      if (
        chk.category === clonedEv.category &&
        chk.status === 'missing' &&
        !chk.linkedEvidenceIds.includes(clonedEv.id)
      ) {
        chk.linkedEvidenceIds.push(clonedEv.id);
        chk.status = 'linked_pending_review';
      }
    }

    assumptions.push(
      `Assumes existing vault file "${clonedEv.originalFileName}" (${EVIDENCE_CATEGORY_LABELS[clonedEv.category]}) is explicitly confirmed and linked by an authorized member.`
    );
  }

  // 2. Apply proposed checklist status changes (strictly gated by canSetChecklistItemStatus!)
  for (const change of scenario.proposedChecklistChanges) {
    const item = simChecklists.find((c) => c.id === change.checklistItemId);
    if (!item) continue;
    const statusCheck = canSetChecklistItemStatus(item, change.proposedStatus);
    if (!statusCheck.allowed) {
      limitations.push(
        `Cannot simulate marking "${item.title}" as '${change.proposedStatus}': ${statusCheck.reason}`
      );
      continue;
    }
    item.status = change.proposedStatus;
    if (change.proposedStatus === 'completed') {
      item.completedAt = item.completedAt ?? '2026-01-01T00:00:00.000Z';
    }
    assumptions.push(
      `Assumes checklist item "${item.title}" is reviewed and set to '${change.proposedStatus.replace(/_/g, ' ')}'.`
    );
  }

  // 3. Evaluate hypothetical state before planned unuploaded items
  const prePlannedAssessment = evaluateDisputeReadiness({
    workspaceId: baselineInput.workspaceId,
    transaction: simTx,
    complaints: simComplaints,
    checklistItems: simChecklists,
    linkedEvidence: simLinkedEvidence,
    complaintEvidence: simComplaintEvidence,
    knownEvidenceById: simKnownMap,
    workspaceUnlinkedEvidence: simUnlinkedEvidence.filter(
      (ev) => !scenario.hypotheticallyLinkedEvidenceIds.includes(ev.id)
    ),
    conflictSuggestions: simConflicts,
    sourceCompleteness: baselineInput.sourceCompleteness,
    _plannedHypotheticalEvidence: scenario.plannedHypotheticalEvidence,
    _isSimulated: true,
  });

  // 4. Planned hypothetical future evidence: strictly marks missing-proof findings addressed IF uploaded,
  //    WITHOUT fabricating uploaded EvidenceRecord objects or faking verified checklist completion!
  const plannedCategories = new Set(scenario.plannedHypotheticalEvidence.map((p) => p.category));
  const plannedLabels = scenario.plannedHypotheticalEvidence.map(
    (p) => `${p.label} (${EVIDENCE_CATEGORY_LABELS[p.category]})`
  );

  if (scenario.plannedHypotheticalEvidence.length > 0) {
    assumptions.push(
      `Assumes planned future upload(s) (${plannedLabels.join(', ')}) will be uploaded, pass SHA-256 hashing, and complete human review.`
    );
    limitations.push(
      'Planned future evidence is unuploaded and unverified; checklist completion percentage and verified file counts only reflect actual or existing workspace files.'
    );
  }

  // Acknowledge conflicts (cannot remove conflicts!)
  for (const conflictId of scenario.acknowledgedConflictIds) {
    const matched = prePlannedAssessment.findings.find((f) => f.findingId === conflictId);
    if (matched) {
      assumptions.push(
        `Operator noted conflict "${matched.title}" for review; deterministic conflicts remain active until resolved in the underlying records.`
      );
    }
  }

  const PLANNED_ADDRESSABLE_RULES = new Set([
    'DR-CHK-REQ',
    'DR-CHK-AWAIT',
    'DR-PAY-001',
    'DR-REFUND-001',
    'DR-DLV-001',
    'DR-DLV-002',
    'DR-CMP-NOPROOF',
    'DR-CMP-PAY',
    'DR-CMP-DLV',
  ]);

  const projectedFindings = prePlannedAssessment.findings.filter((f) => {
    if (!PLANNED_ADDRESSABLE_RULES.has(f.ruleId)) {
      return true;
    }
    if (f.ruleId === 'DR-CMP-NOPROOF') {
      return scenario.plannedHypotheticalEvidence.length === 0;
    }
    if (f.category && plannedCategories.has(f.category)) {
      return false;
    }
    if (
      f.ruleId === 'DR-PAY-001' &&
      (plannedCategories.has('payment_proof') || plannedCategories.has('receipt'))
    ) {
      return false;
    }
    if (
      f.ruleId === 'DR-REFUND-001' &&
      (plannedCategories.has('refund_proof') ||
        plannedCategories.has('payment_proof') ||
        plannedCategories.has('receipt'))
    ) {
      return false;
    }
    if (
      f.ruleId === 'DR-DLV-001' &&
      plannedCategories.has('delivery_confirmation')
    ) {
      return false;
    }
    if (
      f.ruleId === 'DR-DLV-002' &&
      (plannedCategories.has('waybill') || plannedCategories.has('delivery_confirmation'))
    ) {
      return false;
    }
    if (
      f.ruleId === 'DR-CMP-PAY' &&
      (plannedCategories.has('payment_proof') ||
        plannedCategories.has('receipt') ||
        plannedCategories.has('refund_proof'))
    ) {
      return false;
    }
    if (
      f.ruleId === 'DR-CMP-DLV' &&
      (plannedCategories.has('waybill') || plannedCategories.has('delivery_confirmation'))
    ) {
      return false;
    }
    return true;
  });

  const projectedSeverityCounts = buildSeverityCounts(projectedFindings);
  let projectedStatus = prePlannedAssessment.status;
  let projectedStatusLabel = prePlannedAssessment.statusLabel;
  let projectedStatusSummary = prePlannedAssessment.statusSummary;

  if (!prePlannedAssessment.sourceCompleteness.isComplete) {
    projectedStatus = 'incomplete_assessment';
    projectedStatusLabel = 'Incomplete Assessment (Simulated)';
  } else if (projectedSeverityCounts.critical > 0 || projectedSeverityCounts.high > 0) {
    projectedStatus = 'critical_gaps';
    projectedStatusLabel =
      projectedSeverityCounts.critical > 0
        ? 'Critical Gaps Remain (Simulated)'
        : 'High Gaps Remain (Simulated)';
    projectedStatusSummary = `Projected state has ${projectedSeverityCounts.critical} critical and ${projectedSeverityCounts.high} high finding(s) remaining.`;
  } else if (projectedSeverityCounts.medium > 0 || projectedSeverityCounts.low > 0) {
    projectedStatus = 'needs_attention';
    projectedStatusLabel = 'Needs Attention (Simulated)';
    projectedStatusSummary = `Projected state clears critical/high blockers, leaving ${projectedSeverityCounts.medium} medium and ${projectedSeverityCounts.low} low review item(s).`;
  } else if (scenario.plannedHypotheticalEvidence.length > 0) {
    projectedStatus = 'needs_attention';
    projectedStatusLabel = 'Gaps Addressed Pending Real Upload';
    projectedStatusSummary =
      'Selected missing-evidence gaps would be addressed once planned files are uploaded to the Evidence Vault and human-verified.';
  } else {
    projectedStatus = 'documentation_complete';
    projectedStatusLabel = 'Projected: No Configured Gaps';
    projectedStatusSummary =
      'Under simulated existing-file linkages and checklist confirmations, no configured gaps remain.';
  }

  const projected: DisputeReadinessAssessment = {
    ...prePlannedAssessment,
    status: projectedStatus,
    statusLabel: projectedStatusLabel,
    statusSummary: projectedStatusSummary,
    findings: projectedFindings,
    severityCounts: projectedSeverityCounts,
    recommendations: buildRecommendations(projectedFindings, baselineInput.workspaceId),
    isSimulated: true,
  };

  const baselineIds = new Set(baseline.findings.map((f) => f.findingId));
  const projectedIds = new Set(projected.findings.map((f) => f.findingId));

  const removedFindings = baseline.findings.filter((f) => !projectedIds.has(f.findingId));
  const addedFindings = projected.findings.filter((f) => !baselineIds.has(f.findingId));
  const unchangedFindings = projected.findings.filter((f) => baselineIds.has(f.findingId));

  return {
    scenarioId: scenario.id,
    isValidForTarget: true,
    baseline,
    projected,
    addedFindings,
    removedFindings,
    unchangedFindings,
    assumptions,
    limitations,
    isPersisted: false,
  };
}

// ---------------------------------------------------------------------------
// Authorized Read-Only Workspace Data Loader
// ---------------------------------------------------------------------------

export interface DisputeReadinessLoaders {
  fetchTransactions?: (workspaceId: string) => Promise<PaginateCursorResult<TransactionRecord>>;
  fetchEvidence?: (workspaceId: string) => Promise<PaginateCursorResult<EvidenceRecord>>;
  fetchComplaints?: (workspaceId: string) => Promise<PaginateCursorResult<ComplaintRecord>>;
  fetchTransactionChecklists?: (
    workspaceId: string,
    transactionId: string
  ) => Promise<ChecklistItemRecord[]>;
  fetchConflictSuggestions?: (workspaceId: string) => Promise<EvidenceMatchResult[]>;
}

export interface WorkspaceSimulatorDataset {
  workspaceId: string;
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  complaints: ComplaintRecord[];
  checklistsByTransactionId: Record<string, ChecklistItemRecord[]>;
  conflictSuggestions: EvidenceMatchResult[];
  sourceCompleteness: SourceCompletenessInfo;
}

export async function loadDisputeReadinessWorkspaceDataset(params: {
  workspaceId: string;
  role: WorkspaceRole | null | undefined;
  workspaceStatus?: WorkspaceStatus | null;
  memberStatus?: WorkspaceMemberStatus | null;
  permissionChecker?: (permission: PermissionKey) => boolean;
  loaders?: DisputeReadinessLoaders;
  targetTransactionId?: string | null;
}): Promise<WorkspaceSimulatorDataset> {
  const {
    workspaceId,
    role,
    workspaceStatus = 'active',
    memberStatus = 'active',
    permissionChecker,
    loaders,
    targetTransactionId,
  } = params;

  if (!canAccessWorkspace(workspaceStatus, memberStatus)) {
    throw new Error('Workspace access is unavailable for this account or workspace status.');
  }

  const canCheck = (perm: PermissionKey) =>
    permissionChecker ? permissionChecker(perm) : hasPermission(role, perm);

  if (!canCheck('intelligence:read')) {
    throw new Error(
      `Permission denied: role '${role ?? 'none'}' lacks 'intelligence:read' for Dispute Readiness Simulator.`
    );
  }

  if (isDemoWorkspace(workspaceId)) {
    const snap = demoRepository.getSnapshot();
    const transactions = demoRepository
      .queryTransactions({ archivedScope: 'active' })
      .items.concat(
        targetTransactionId
          ? snap.transactions.filter((t) => t.isArchived && t.id === targetTransactionId)
          : []
      );
    const evidence = demoRepository.queryEvidence({ archivedScope: 'all' }).items;
    const complaints = demoRepository.listComplaints();
    const checklistsByTransactionId: Record<string, ChecklistItemRecord[]> = {};
    for (const tx of transactions) {
      checklistsByTransactionId[tx.id] = demoRepository.listTransactionChecklists(tx.id);
    }
    const conflictSuggestions = demoRepository
      .listMatches()
      .filter((m) => m.matchingStatus === 'conflict');

    return {
      workspaceId,
      transactions,
      evidence,
      complaints,
      checklistsByTransactionId,
      conflictSuggestions,
      sourceCompleteness: {
        isComplete: true,
        hasPermissionLimits: false,
        warnings: [],
        failedModules: [],
        evaluatedCounts: {
          transactions: transactions.length,
          evidence: evidence.length,
          checklists: Object.values(checklistsByTransactionId).reduce(
            (sum, arr) => sum + arr.length,
            0
          ),
          complaints: complaints.length,
          matchingSuggestions: conflictSuggestions.length,
        },
      },
    };
  }

  const warnings: string[] = [];
  const failedModules: string[] = [];
  let hasPermissionLimits = false;
  let isPartial = false;

  const canTx = canCheck('transactions:read');
  const canEv = canCheck('evidence:read');
  const canCmp = canCheck('complaints:read');

  if (!canTx) {
    hasPermissionLimits = true;
    failedModules.push('transactions');
    warnings.push("Missing 'transactions:read' permission; transaction ledger could not be loaded.");
  }
  if (!canEv) {
    hasPermissionLimits = true;
    failedModules.push('evidence');
    warnings.push("Missing 'evidence:read' permission; Evidence Vault could not be loaded.");
  }
  if (!canCmp) {
    hasPermissionLimits = true;
    failedModules.push('complaints');
    warnings.push("Missing 'complaints:read' permission; complaints could not be loaded.");
  }

  const defaultFetchTx = (wsId: string) =>
    fetchAllFirestoreCollectionDocs<TransactionRecord>({
      collectionRef: collection(db, 'workspaces', wsId, 'transactions'),
      orderByField: 'orderDate',
      direction: 'desc',
      extraConstraints: [where('isArchived', '==', false)],
      mapDoc: (id, data) => mapTransactionDoc(wsId, id, data),
      getId: (item) => item.id,
      pageSize: 100,
      maxPages: 25,
      resourceLabel: 'transactions',
    });

  const defaultFetchEv = (wsId: string) =>
    fetchAllFirestoreCollectionDocs<EvidenceRecord>({
      collectionRef: collection(db, 'workspaces', wsId, 'evidence'),
      orderByField: documentId(),
      direction: 'asc',
      mapDoc: (id, data) => mapEvidenceDoc(wsId, id, data),
      getId: (item) => item.id,
      pageSize: 150,
      maxPages: 25,
      resourceLabel: 'evidence',
    });

  const defaultFetchCmp = (wsId: string) =>
    fetchAllFirestoreCollectionDocs<ComplaintRecord>({
      collectionRef: collection(db, 'workspaces', wsId, 'complaints'),
      orderByField: 'updatedAt',
      direction: 'desc',
      mapDoc: (id, data) => mapComplaintDoc(wsId, id, data),
      getId: (item) => item.id,
      pageSize: 100,
      maxPages: 25,
      resourceLabel: 'complaints',
    });

  const defaultFetchChecklist = async (
    wsId: string,
    txId: string
  ): Promise<ChecklistItemRecord[]> => {
    const snap = await getDocs(
      query(
        collection(db, 'workspaces', wsId, 'transactions', txId, 'checklists'),
        orderBy('createdAt', 'asc')
      )
    );
    return snap.docs.map((d) => mapChecklistDoc(wsId, txId, d.id, d.data()));
  };

  const defaultFetchConflicts = (wsId: string) =>
    fetchMatchingSuggestions({
      workspaceId: wsId,
      statusFilter: 'conflict',
      maxItems: 50,
    });

  let transactions: TransactionRecord[] = [];
  let evidence: EvidenceRecord[] = [];
  let complaints: ComplaintRecord[] = [];
  let conflictSuggestions: EvidenceMatchResult[] = [];
  const checklistsByTransactionId: Record<string, ChecklistItemRecord[]> = {};

  await Promise.all([
    canTx
      ? (loaders?.fetchTransactions ?? defaultFetchTx)(workspaceId)
          .then((res) => {
            transactions = res.items.filter((t) => t.workspaceId === workspaceId);
            if (res.isPartial) {
              isPartial = true;
              if (res.warning) warnings.push(res.warning);
            }
          })
          .catch((err) => {
            isPartial = true;
            failedModules.push('transactions');
            warnings.push(
              `Transactions query failed: ${err instanceof Error ? err.message : 'Unknown error'}`
            );
          })
      : Promise.resolve(),

    canEv
      ? (loaders?.fetchEvidence ?? defaultFetchEv)(workspaceId)
          .then((res) => {
            evidence = res.items.filter((e) => e.workspaceId === workspaceId);
            if (res.isPartial) {
              isPartial = true;
              if (res.warning) warnings.push(res.warning);
            }
          })
          .catch((err) => {
            isPartial = true;
            failedModules.push('evidence');
            warnings.push(
              `Evidence Vault query failed: ${err instanceof Error ? err.message : 'Unknown error'}`
            );
          })
      : Promise.resolve(),

    canCmp
      ? (loaders?.fetchComplaints ?? defaultFetchCmp)(workspaceId)
          .then((res) => {
            complaints = res.items.filter((c) => c.workspaceId === workspaceId);
            if (res.isPartial) {
              isPartial = true;
              if (res.warning) warnings.push(res.warning);
            }
          })
          .catch((err) => {
            isPartial = true;
            failedModules.push('complaints');
            warnings.push(
              `Complaints query failed: ${err instanceof Error ? err.message : 'Unknown error'}`
            );
          })
      : Promise.resolve(),

    (loaders?.fetchConflictSuggestions ?? defaultFetchConflicts)(workspaceId)
      .then((res) => {
        conflictSuggestions = res.filter((s) => s.workspaceId === workspaceId);
      })
      .catch((err) => {
        isPartial = true;
        failedModules.push('matchingSuggestions');
        warnings.push(
          `Matching conflicts query failed: ${err instanceof Error ? err.message : 'Unknown error'}`
        );
      }),
  ]);

  // If a specific targetTransactionId was requested and wasn't in the active page (e.g., archived), try direct read
  if (
    canTx &&
    targetTransactionId &&
    !transactions.some((t) => t.id === targetTransactionId) &&
    !loaders?.fetchTransactions
  ) {
    try {
      const snap = await getDoc(
        doc(db, 'workspaces', workspaceId, 'transactions', targetTransactionId)
      );
      if (snap.exists()) {
        transactions.push(mapTransactionDoc(workspaceId, snap.id, snap.data()));
      }
    } catch (err) {
      isPartial = true;
      failedModules.push('targetTransaction');
      warnings.push(
        `Target transaction lookup failed: ${err instanceof Error ? err.message : 'Unknown error'}`
      );
    }
  }

  const checklistTargetIds = Array.from(
    new Set([
      ...(targetTransactionId ? [targetTransactionId] : []),
      ...transactions.slice(0, 60).map((t) => t.id),
    ])
  ).filter(Boolean);

  if (canTx && checklistTargetIds.length > 0) {
    const fetchChk = loaders?.fetchTransactionChecklists ?? defaultFetchChecklist;
    await mapWithConcurrency(checklistTargetIds, DEFAULT_CHECKLIST_CONCURRENCY, async (txId) => {
      try {
        const items = await fetchChk(workspaceId, txId);
        checklistsByTransactionId[txId] = items.filter((i) => i.workspaceId === workspaceId);
      } catch (err) {
        isPartial = true;
        if (!failedModules.includes('checklists')) failedModules.push('checklists');
        warnings.push(
          `Checklist query failed for ${txId}: ${err instanceof Error ? err.message : 'Unknown error'}`
        );
      }
    });
  }

  const totalChecklists = Object.values(checklistsByTransactionId).reduce(
    (sum, arr) => sum + arr.length,
    0
  );

  return {
    workspaceId,
    transactions,
    evidence,
    complaints,
    checklistsByTransactionId,
    conflictSuggestions,
    sourceCompleteness: {
      isComplete: !isPartial && failedModules.length === 0 && !hasPermissionLimits,
      hasPermissionLimits,
      warnings,
      failedModules,
      evaluatedCounts: {
        transactions: transactions.length,
        evidence: evidence.length,
        checklists: totalChecklists,
        complaints: complaints.length,
        matchingSuggestions: conflictSuggestions.length,
      },
    },
  };
}

export function buildDisputeInputFromDataset(params: {
  dataset: WorkspaceSimulatorDataset;
  selectedTransactionId: string | null;
  selectedComplaintId: string | null;
}): DisputeReadinessInput {
  const { dataset, selectedTransactionId, selectedComplaintId } = params;

  const selectedComplaint = selectedComplaintId
    ? dataset.complaints.find((c) => c.id === selectedComplaintId) ?? null
    : null;

  const effectiveTxId =
    selectedTransactionId ?? selectedComplaint?.transactionId ?? null;

  const transaction = effectiveTxId
    ? dataset.transactions.find((t) => t.id === effectiveTxId) ?? null
    : null;

  let complaints: ComplaintRecord[] = [];
  if (selectedComplaint) {
    complaints = [selectedComplaint];
  } else if (transaction) {
    complaints = dataset.complaints.filter((c) => c.transactionId === transaction.id);
  }

  const knownEvidenceById = new Map<string, EvidenceRecord>();
  for (const ev of dataset.evidence) {
    knownEvidenceById.set(ev.id, ev);
  }

  const linkedEvidence = transaction
    ? dataset.evidence.filter((ev) => ev.transactionIds.includes(transaction.id))
    : [];

  const complaintEvidenceIds = new Set(complaints.flatMap((c) => c.linkedEvidenceIds));
  const complaintEvidence = dataset.evidence.filter((ev) =>
    complaintEvidenceIds.has(ev.id)
  );

  const workspaceUnlinkedEvidence = dataset.evidence.filter(
    (ev) => !ev.isArchived && ev.transactionIds.length === 0
  );

  const checklistItems = transaction
    ? dataset.checklistsByTransactionId[transaction.id] ?? []
    : [];

  return {
    workspaceId: dataset.workspaceId,
    transaction,
    complaints,
    checklistItems,
    linkedEvidence,
    complaintEvidence,
    knownEvidenceById,
    workspaceUnlinkedEvidence,
    conflictSuggestions: dataset.conflictSuggestions,
    sourceCompleteness: dataset.sourceCompleteness,
  };
}
