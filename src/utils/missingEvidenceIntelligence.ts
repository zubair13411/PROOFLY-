import type { ChecklistItemRecord, EvidenceCategory, EvidenceRecord } from '../types/evidence';
import type {
  EvidenceMatchResult,
  MissingEvidenceAlert,
  MissingEvidenceSeverity,
} from '../types/intelligence';
import type { TransactionRecord } from '../types/transaction';

export interface MissingEvidenceBusinessRules {
  highPriorityCategories: ReadonlySet<EvidenceCategory>;
  treatDisputedTransactionMissingAsCritical: boolean;
}

export const DEFAULT_MISSING_EVIDENCE_RULES: MissingEvidenceBusinessRules = {
  highPriorityCategories: new Set<EvidenceCategory>([
    'payment_proof',
    'delivery_confirmation',
    'waybill',
  ]),
  treatDisputedTransactionMissingAsCritical: true,
};

export function classifyMissingEvidenceSeverity(params: {
  findingType: MissingEvidenceAlert['findingType'];
  required: boolean;
  category?: EvidenceCategory;
  transactionStatus: TransactionRecord['transactionStatus'];
  rules?: MissingEvidenceBusinessRules;
}): { severity: MissingEvidenceSeverity; reason: string } {
  const rules = params.rules ?? DEFAULT_MISSING_EVIDENCE_RULES;

  if (params.findingType === 'conflicting_records') {
    return {
      severity: 'critical',
      reason: 'Conflicting identifiers or SHA-256 byte mismatch requires immediate human verification.',
    };
  }
  if (params.findingType === 'completed_without_evidence') {
    return {
      severity: 'high',
      reason: 'Checklist item is marked completed without an attached Evidence Vault file.',
    };
  }
  if (params.findingType === 'unrelated_transaction_link') {
    return {
      severity: 'high',
      reason: 'Evidence attachment references a file not properly linked to this transaction.',
    };
  }
  if (params.findingType === 'archived_linked_evidence') {
    return {
      severity: params.required ? 'high' : 'medium',
      reason: 'Linked evidence record has been soft-archived and is unavailable for active proof.',
    };
  }
  if (params.findingType === 'evidence_awaiting_linkage') {
    return {
      severity: params.required ? 'medium' : 'low',
      reason: 'Matching category evidence exists in the workspace or transaction but is not attached to the checklist item.',
    };
  }
  if (params.findingType === 'recently_resolved') {
    return {
      severity: 'low',
      reason: 'Required checklist item was recently resolved with linked evidence.',
    };
  }

  // Missing required or incomplete documentation
  if (!params.required) {
    return {
      severity: 'low',
      reason: 'Optional supporting proof is missing and does not block required completeness.',
    };
  }

  if (rules.treatDisputedTransactionMissingAsCritical && params.transactionStatus === 'disputed') {
    return {
      severity: 'critical',
      reason: 'Transaction is marked disputed while required checklist documentation is missing.',
    };
  }

  if (params.category && rules.highPriorityCategories.has(params.category)) {
    return {
      severity: 'high',
      reason: `Required ${params.category.replace('_', ' ')} is a core fulfillment or settlement proof.`,
    };
  }

  if (params.transactionStatus === 'draft') {
    return {
      severity: 'low',
      reason: 'Transaction is still in draft status prior to active commercial completion.',
    };
  }

  return {
    severity: 'medium',
    reason: 'Required commercial documentation is incomplete for an active transaction.',
  };
}

export function evaluateTransactionMissingEvidence(params: {
  transaction: TransactionRecord;
  checklistItems: ChecklistItemRecord[];
  linkedEvidence: EvidenceRecord[];
  /** Optional archived/external records known by ID for integrity/archive checks. */
  knownEvidenceById?: ReadonlyMap<string, EvidenceRecord>;
  /** Bounded list of unlinked workspace evidence to surface awaiting-linkage candidates. */
  workspaceUnlinkedEvidence?: EvidenceRecord[];
  /** Optional active conflict matching suggestions for this transaction. */
  conflictSuggestions?: EvidenceMatchResult[];
  rules?: MissingEvidenceBusinessRules;
}): MissingEvidenceAlert[] {
  const {
    transaction,
    checklistItems,
    linkedEvidence,
    knownEvidenceById,
    workspaceUnlinkedEvidence = [],
    conflictSuggestions = [],
    rules,
  } = params;

  if (transaction.isArchived) {
    return [];
  }

  const alerts: MissingEvidenceAlert[] = [];
  const linkedMap = new Map<string, EvidenceRecord>();
  for (const ev of linkedEvidence) {
    linkedMap.set(ev.id, ev);
  }

  // 1. Check uninitialized checklist on non-draft, non-cancelled active transaction
  if (checklistItems.length === 0 && transaction.transactionStatus !== 'cancelled') {
    const sev = classifyMissingEvidenceSeverity({
      findingType: 'incomplete_documentation',
      required: transaction.transactionStatus !== 'draft',
      transactionStatus: transaction.transactionStatus,
      rules,
    });
    alerts.push({
      id: `miss_uninit_${transaction.id}`,
      workspaceId: transaction.workspaceId,
      transactionId: transaction.id,
      transactionReference: transaction.transactionReference,
      transactionStatus: transaction.transactionStatus,
      orderDate: transaction.orderDate,
      findingType: 'incomplete_documentation',
      severity: sev.severity,
      severityReason: sev.reason,
      title: 'Evidence checklist not initialized',
      explanation: `No category checklist has been initialized yet for ${transaction.transactionReference}.`,
      recommendedAction: 'Initialize the recommended checklist template on this transaction.',
    });
  }

  // 2. Evaluate each checklist item deterministically
  for (const item of checklistItems) {
    if (item.status === 'not_applicable') continue;

    // 2a. Integrity breach: completed without any linked evidence
    if (item.status === 'completed' && item.linkedEvidenceIds.length === 0) {
      const sev = classifyMissingEvidenceSeverity({
        findingType: 'completed_without_evidence',
        required: item.required,
        category: item.category,
        transactionStatus: transaction.transactionStatus,
        rules,
      });
      alerts.push({
        id: `miss_noproof_${item.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        checklistItemId: item.id,
        findingType: 'completed_without_evidence',
        category: item.category,
        severity: sev.severity,
        severityReason: sev.reason,
        title: `Checklist completed without evidence: ${item.title}`,
        explanation: `"${item.title}" is marked completed, but 0 evidence files are linked to it.`,
        recommendedAction: 'Attach supporting Evidence Vault file(s) or reopen the checklist item.',
      });
      continue;
    }

    // 2b. Check linked evidence validity (archived or unrelated transaction)
    for (const evId of item.linkedEvidenceIds) {
      const evRecord = linkedMap.get(evId) ?? knownEvidenceById?.get(evId);
      if (evRecord?.isArchived) {
        const sev = classifyMissingEvidenceSeverity({
          findingType: 'archived_linked_evidence',
          required: item.required,
          category: item.category,
          transactionStatus: transaction.transactionStatus,
          rules,
        });
        alerts.push({
          id: `miss_archived_${item.id}_${evId}`,
          workspaceId: transaction.workspaceId,
          transactionId: transaction.id,
          transactionReference: transaction.transactionReference,
          transactionStatus: transaction.transactionStatus,
          orderDate: transaction.orderDate,
          checklistItemId: item.id,
          evidenceId: evId,
          findingType: 'archived_linked_evidence',
          category: item.category,
          severity: sev.severity,
          severityReason: sev.reason,
          title: `Archived evidence attached to "${item.title}"`,
          explanation: `Evidence "${evRecord.originalFileName}" is soft-archived while referenced by "${item.title}".`,
          recommendedAction: 'Restore the archived file or attach an active replacement record.',
        });
      } else if (evRecord && !evRecord.transactionIds.includes(transaction.id)) {
        const sev = classifyMissingEvidenceSeverity({
          findingType: 'unrelated_transaction_link',
          required: item.required,
          category: item.category,
          transactionStatus: transaction.transactionStatus,
          rules,
        });
        alerts.push({
          id: `miss_unrelated_${item.id}_${evId}`,
          workspaceId: transaction.workspaceId,
          transactionId: transaction.id,
          transactionReference: transaction.transactionReference,
          transactionStatus: transaction.transactionStatus,
          orderDate: transaction.orderDate,
          checklistItemId: item.id,
          evidenceId: evId,
          findingType: 'unrelated_transaction_link',
          category: item.category,
          severity: sev.severity,
          severityReason: sev.reason,
          title: `Mismatched transaction link on "${item.title}"`,
          explanation: `Evidence "${evRecord.originalFileName}" is referenced on this checklist item but is not linked to transaction ${transaction.transactionReference}.`,
          recommendedAction: 'Verify the file belongs to this transaction and link or detach it.',
        });
      }
    }

    // 2c. Missing item check + awaiting linkage check
    if (item.status === 'missing') {
      const txLevelCandidate = linkedEvidence.find(
        (ev) => !ev.isArchived && ev.category === item.category && !item.linkedEvidenceIds.includes(ev.id)
      );
      const workspaceCandidate = workspaceUnlinkedEvidence.find(
        (ev) =>
          ev.workspaceId === transaction.workspaceId &&
          !ev.isArchived &&
          ev.category === item.category
      );

      if (txLevelCandidate || workspaceCandidate) {
        const candidate = txLevelCandidate ?? workspaceCandidate!;
        const sev = classifyMissingEvidenceSeverity({
          findingType: 'evidence_awaiting_linkage',
          required: item.required,
          category: item.category,
          transactionStatus: transaction.transactionStatus,
          rules,
        });
        alerts.push({
          id: `miss_await_${item.id}`,
          workspaceId: transaction.workspaceId,
          transactionId: transaction.id,
          transactionReference: transaction.transactionReference,
          transactionStatus: transaction.transactionStatus,
          orderDate: transaction.orderDate,
          checklistItemId: item.id,
          evidenceId: candidate.id,
          findingType: 'evidence_awaiting_linkage',
          category: item.category,
          severity: sev.severity,
          severityReason: sev.reason,
          title: `Evidence awaiting linkage for "${item.title}"`,
          explanation: txLevelCandidate
            ? `"${candidate.originalFileName}" is already linked to ${transaction.transactionReference} and matches category ${item.category.replace('_', ' ')}.`
            : `Unlinked vault file "${candidate.originalFileName}" matches category ${item.category.replace('_', ' ')} and may fulfill this requirement.`,
          recommendedAction: txLevelCandidate
            ? 'Attach the transaction evidence file to this checklist item.'
            : 'Review and confirm whether this Evidence Vault file belongs to this transaction.',
        });
      } else {
        const sev = classifyMissingEvidenceSeverity({
          findingType: 'missing_required',
          required: item.required,
          category: item.category,
          transactionStatus: transaction.transactionStatus,
          rules,
        });
        alerts.push({
          id: `miss_req_${item.id}`,
          workspaceId: transaction.workspaceId,
          transactionId: transaction.id,
          transactionReference: transaction.transactionReference,
          transactionStatus: transaction.transactionStatus,
          orderDate: transaction.orderDate,
          checklistItemId: item.id,
          findingType: 'missing_required',
          category: item.category,
          severity: sev.severity,
          severityReason: sev.reason,
          title: `${item.required ? 'Missing required' : 'Optional missing'}: ${item.title}`,
          explanation: `No ${item.category.replace('_', ' ')} evidence is attached to "${item.title}".`,
          recommendedAction: 'Upload or link supporting evidence in the Evidence Vault.',
        });
      }
    } else if (item.status === 'linked_pending_review') {
      const sev = classifyMissingEvidenceSeverity({
        findingType: 'incomplete_documentation',
        required: item.required,
        category: item.category,
        transactionStatus: transaction.transactionStatus,
        rules,
      });
      alerts.push({
        id: `miss_pendrev_${item.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        checklistItemId: item.id,
        findingType: 'incomplete_documentation',
        category: item.category,
        severity: sev.severity,
        severityReason: sev.reason,
        title: `Awaiting human completion: ${item.title}`,
        explanation: `Evidence is attached to "${item.title}", but an authorized member has not marked it completed yet.`,
        recommendedAction: 'Inspect the attached evidence and mark the item Completed if sufficient.',
      });
    } else if (item.status === 'completed' && item.completedAt) {
      alerts.push({
        id: `res_${item.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        checklistItemId: item.id,
        findingType: 'recently_resolved',
        category: item.category,
        severity: 'low',
        severityReason: 'Checklist item was completed with linked evidence.',
        title: `Resolved: ${item.title}`,
        explanation: `Completed with ${item.linkedEvidenceIds.length} linked file(s).`,
        recommendedAction: 'No immediate action required.',
        resolvedAt: item.completedAt,
      });
    }
  }

  // 3. Conflicting records check: SHA-256 mismatch or active conflict suggestions or identifier mismatch
  for (const ev of linkedEvidence) {
    if (ev.integrityStatus === 'hash_mismatch') {
      const sev = classifyMissingEvidenceSeverity({
        findingType: 'conflicting_records',
        required: true,
        category: ev.category,
        transactionStatus: transaction.transactionStatus,
        rules,
      });
      alerts.push({
        id: `conf_hash_${transaction.id}_${ev.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        evidenceId: ev.id,
        findingType: 'conflicting_records',
        category: ev.category,
        severity: sev.severity,
        severityReason: sev.reason,
        title: `SHA-256 byte mismatch on ${ev.originalFileName}`,
        explanation: `Stored bytes for "${ev.originalFileName}" no longer match the SHA-256 digest recorded at upload.`,
        recommendedAction: 'Inspect the file and upload an intact replacement record if corrupted.',
      });
    }
    if (
      ev.referenceIdentifiers?.currency &&
      ev.referenceIdentifiers.currency.toUpperCase() !== transaction.currency.toUpperCase()
    ) {
      const sev = classifyMissingEvidenceSeverity({
        findingType: 'conflicting_records',
        required: true,
        category: ev.category,
        transactionStatus: transaction.transactionStatus,
        rules,
      });
      alerts.push({
        id: `conf_curr_${transaction.id}_${ev.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        evidenceId: ev.id,
        findingType: 'conflicting_records',
        category: ev.category,
        severity: sev.severity,
        severityReason: sev.reason,
        title: `Currency conflict on ${ev.originalFileName}`,
        explanation: `Evidence currency (${ev.referenceIdentifiers.currency}) differs from ${transaction.transactionReference} currency (${transaction.currency}).`,
        recommendedAction: 'Verify whether this evidence belongs to a different transaction.',
      });
    }
  }

  for (const sug of conflictSuggestions) {
    if (sug.candidateTransactionId === transaction.id && sug.matchingStatus === 'conflict') {
      const sev = classifyMissingEvidenceSeverity({
        findingType: 'conflicting_records',
        required: true,
        transactionStatus: transaction.transactionStatus,
        rules,
      });
      alerts.push({
        id: `conf_sug_${sug.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionStatus: transaction.transactionStatus,
        orderDate: transaction.orderDate,
        evidenceId: sug.evidenceId,
        findingType: 'conflicting_records',
        severity: sev.severity,
        severityReason: sev.reason,
        title: `Conflicting matching candidate for ${transaction.transactionReference}`,
        explanation: sug.explanation,
        recommendedAction: 'Review the conflicting signals in the Evidence Matching panel.',
      });
    }
  }

  return alerts;
}
