import React from 'react';
import type {
  ChecklistItemStatus,
  EvidenceCategory,
  EvidenceIntegrityStatus,
  EvidenceReviewStatus,
} from '../../types/evidence';
import { EVIDENCE_CATEGORY_LABELS } from '../../utils/evidenceValidation';

export const EvidenceCategoryBadge: React.FC<{ category: EvidenceCategory }> = ({ category }) => (
  <span className="inline-flex items-center rounded-[3px] border border-neutral-border bg-ivory px-2 py-0.5 text-[11px] font-medium text-ink whitespace-nowrap">
    {EVIDENCE_CATEGORY_LABELS[category] ?? category}
  </span>
);

const REVIEW_STYLES: Record<EvidenceReviewStatus, { label: string; cls: string }> = {
  pending_review: {
    label: 'Pending Review',
    cls: 'border-[#D7C49E] bg-[#FBF6EB] text-[#78571E]',
  },
  verified: {
    label: 'Verified',
    cls: 'border-[#B8D7C3] bg-[#EDF7F0] text-[#1C5332]',
  },
  rejected: {
    label: 'Rejected',
    cls: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  },
  archived: {
    label: 'Archived',
    cls: 'border-neutral-border bg-ivory text-slate',
  },
};

export const EvidenceReviewBadge: React.FC<{ status: EvidenceReviewStatus }> = ({ status }) => {
  const cfg = REVIEW_STYLES[status] ?? REVIEW_STYLES.pending_review;
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
};

const INTEGRITY_STYLES: Record<EvidenceIntegrityStatus, { label: string; cls: string }> = {
  pending: {
    label: 'Pending',
    cls: 'border-neutral-border bg-ivory text-slate',
  },
  hash_recorded: {
    label: 'Hash Recorded',
    cls: 'border-[#BFC9D1] bg-[#EEF2F5] text-[#202A32]',
  },
  hash_matches: {
    label: 'Hash Matches',
    cls: 'border-[#B8D7C3] bg-[#EDF7F0] text-[#1C5332]',
  },
  hash_mismatch: {
    label: 'Hash Mismatch',
    cls: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  },
  unavailable: {
    label: 'Hash Unavailable',
    cls: 'border-neutral-border bg-ivory text-slate',
  },
};

export const EvidenceIntegrityBadge: React.FC<{ status: EvidenceIntegrityStatus }> = ({
  status,
}) => {
  const cfg = INTEGRITY_STYLES[status] ?? INTEGRITY_STYLES.unavailable;
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-medium whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
};

const CHECKLIST_STYLES: Record<ChecklistItemStatus, { label: string; cls: string }> = {
  missing: {
    label: 'Missing Proof',
    cls: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  },
  linked_pending_review: {
    label: 'Linked · Pending Review',
    cls: 'border-[#D7C49E] bg-[#FBF6EB] text-[#78571E]',
  },
  completed: {
    label: 'Completed',
    cls: 'border-[#B8D7C3] bg-[#EDF7F0] text-[#1C5332]',
  },
  not_applicable: {
    label: 'Not Applicable',
    cls: 'border-neutral-border bg-ivory text-slate',
  },
};

export const ChecklistStatusBadge: React.FC<{ status: ChecklistItemStatus }> = ({ status }) => {
  const cfg = CHECKLIST_STYLES[status] ?? CHECKLIST_STYLES.missing;
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
};

export const EvidenceArtifactOriginBadge: React.FC<{
  isRedactedDerivative?: boolean;
  redactionVersion?: number;
}> = ({ isRedactedDerivative, redactionVersion }) => {
  if (isRedactedDerivative) {
    return (
      <span
        data-testid="artifact-badge-redacted"
        className="inline-flex items-center rounded-[3px] border border-[#9EC5B2] bg-[#E8F5EE] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#134E2E] whitespace-nowrap"
      >
        REDACTED DERIVATIVE{typeof redactionVersion === 'number' ? ` v${redactionVersion}` : ''}
      </span>
    );
  }
  return (
    <span
      data-testid="artifact-badge-original"
      className="inline-flex items-center rounded-[3px] border border-[#D4C7A3] bg-[#FAF6EA] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide text-[#6A5114] whitespace-nowrap"
    >
      ORIGINAL EVIDENCE
    </span>
  );
};

export const RedactionVerificationBadge: React.FC<{
  status?: string | null;
}> = ({ status }) => {
  if (!status) return null;
  const map: Record<string, { label: string; cls: string }> = {
    verified_redacted: {
      label: 'VERIFIED REDACTED',
      cls: 'border-[#9EC5B2] bg-[#E8F5EE] text-[#134E2E]',
    },
    partial_warning: {
      label: 'PARTIAL COVERAGE WARNING',
      cls: 'border-[#D7C49E] bg-[#FBF6EB] text-[#78571E]',
    },
    unverified: {
      label: 'UNVERIFIED',
      cls: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
    },
    failed: {
      label: 'VERIFICATION FAILED',
      cls: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
    },
    pending: {
      label: 'PENDING VERIFICATION',
      cls: 'border-neutral-border bg-ivory text-slate',
    },
  };
  const cfg = map[status] ?? map.pending;
  return (
    <span
      className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide whitespace-nowrap ${cfg.cls}`}
    >
      {cfg.label}
    </span>
  );
};

