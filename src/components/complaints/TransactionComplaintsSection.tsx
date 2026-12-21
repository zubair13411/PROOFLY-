import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Edit3,
  ExternalLink,
  Link2,
  MessageSquareWarning,
  Plus,
  Unlink,
} from 'lucide-react';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type {
  ComplaintFormInput,
  ComplaintRecord,
  EvidenceMatchResult,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  evaluateComplaintIntelligence,
} from '../../utils/complaintIntelligence';
import {
  createComplaint,
  linkEvidenceToComplaint,
  unlinkEvidenceFromComplaint,
  updateComplaint,
} from '../../services/intelligence/complaintService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { ComplaintFormModal } from './ComplaintFormModal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { useToast } from '../ui/Toast';

interface TransactionComplaintsSectionProps {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transaction: TransactionRecord;
  complaints: ComplaintRecord[];
  linkedEvidence: EvidenceRecord[];
  checklistItems: ChecklistItemRecord[];
  conflictSuggestions?: EvidenceMatchResult[];
  loading?: boolean;
  canCreate: boolean;
  canUpdate: boolean;
  canAssign: boolean;
  onChanged: () => void;
}

const SEVERITY_CLASS: Record<'critical' | 'high' | 'medium' | 'low', string> = {
  critical: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  high: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  medium: 'border-neutral-border bg-ivory text-ink',
  low: 'border-neutral-border bg-ivory-elevated text-slate',
};

export const TransactionComplaintsSection: React.FC<TransactionComplaintsSectionProps> = ({
  workspaceId,
  actorUid,
  actorName,
  transaction,
  complaints,
  linkedEvidence,
  checklistItems,
  conflictSuggestions = [],
  loading = false,
  canCreate,
  canUpdate,
  canAssign,
  onChanged,
}) => {
  const { notify } = useToast();

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editing, setEditing] = useState<ComplaintRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [attachSelection, setAttachSelection] = useState<Record<string, string>>({});
  const [linkingId, setLinkingId] = useState<string | null>(null);

  const handleSubmit = async (input: ComplaintFormInput, assigneeName: string | null) => {
    setSaving(true);
    try {
      if (modalMode === 'create') {
        await createComplaint({
          workspaceId,
          actorUid,
          actorName,
          canAssign,
          assigneeName,
          input,
        });
        notify({ variant: 'success', title: 'Complaint recorded' });
      } else if (editing) {
        await updateComplaint({
          workspaceId,
          existing: editing,
          actorUid,
          actorName,
          canAssign,
          assigneeName,
          input,
        });
        notify({ variant: 'success', title: 'Complaint updated' });
      }
      onChanged();
    } finally {
      setSaving(false);
    }
  };

  const handleAttachEvidence = async (complaint: ComplaintRecord) => {
    const evId = attachSelection[complaint.id];
    if (!evId) return;
    setLinkingId(complaint.id);
    try {
      await linkEvidenceToComplaint({
        workspaceId,
        complaint,
        evidenceId: evId,
        actorUid,
        actorName,
      });
      setAttachSelection((prev) => ({ ...prev, [complaint.id]: '' }));
      notify({ variant: 'success', title: 'Evidence attached to complaint' });
      onChanged();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not attach evidence',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setLinkingId(null);
    }
  };

  const handleDetachEvidence = async (complaint: ComplaintRecord, evidenceId: string) => {
    setLinkingId(complaint.id);
    try {
      await unlinkEvidenceFromComplaint({
        workspaceId,
        complaint,
        evidenceId,
        actorUid,
        actorName,
      });
      notify({ variant: 'info', title: 'Evidence detached from complaint' });
      onChanged();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not detach evidence',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setLinkingId(null);
    }
  };

  return (
    <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <MessageSquareWarning className="h-4 w-4 text-brass-text" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Linked Complaints &amp; Readiness Indicators ({complaints.length})
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate">
            Customer complaints associated with {transaction.transactionReference}. Readiness
            indicators check documentation completeness only—never legal fault or liability.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/app/complaints"
            className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-neutral-border bg-ivory px-3 text-xs font-medium text-ink hover:bg-ivory-elevated"
          >
            All Complaints
            <ExternalLink className="h-3 w-3" aria-hidden="true" />
          </Link>
          {canCreate && !transaction.isArchived && (
            <PrimaryButton
              size="sm"
              onClick={() => {
                setModalMode('create');
                setEditing(null);
                setModalOpen(true);
              }}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Log Complaint
            </PrimaryButton>
          )}
        </div>
      </div>

      {loading ? (
        <p className="text-xs text-slate">Loading transaction complaints...</p>
      ) : complaints.length === 0 ? (
        <p className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate">
          No complaints are currently linked to this transaction.
        </p>
      ) : (
        <div className="space-y-4">
          {complaints.map((cmp) => {
            const attachedRecords = linkedEvidence.filter((ev) =>
              cmp.linkedEvidenceIds.includes(ev.id)
            );
            const attachable = linkedEvidence.filter(
              (ev) => !ev.isArchived && !cmp.linkedEvidenceIds.includes(ev.id)
            );
            const indicators = evaluateComplaintIntelligence({
              complaint: cmp,
              linkedTransaction: transaction,
              complaintEvidence: attachedRecords,
              transactionEvidence: linkedEvidence,
              transactionChecklist: checklistItems,
              conflictSuggestions,
            });

            return (
              <article
                key={cmp.id}
                className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-4 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate">
                      <span className="font-mono font-semibold text-ink uppercase">
                        {COMPLAINT_STATUS_LABELS[cmp.status]}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>Priority: {COMPLAINT_PRIORITY_LABELS[cmp.priority]}</span>
                      <span aria-hidden="true">·</span>
                      <span>{COMPLAINT_CATEGORY_LABELS[cmp.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono">Reported {cmp.reportedAt}</span>
                    </div>
                    <h4 className="text-sm font-semibold text-ink">{cmp.title}</h4>
                    <p className="text-xs text-slate leading-relaxed">{cmp.description}</p>
                  </div>

                  {canUpdate && (
                    <SecondaryButton
                      size="sm"
                      onClick={() => {
                        setModalMode('edit');
                        setEditing(cmp);
                        setModalOpen(true);
                      }}
                    >
                      <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                      Update
                    </SecondaryButton>
                  )}
                </div>

                {/* Deterministic Workflow Indicators */}
                {indicators.length > 0 && (
                  <div className="space-y-1.5">
                    {indicators.map((ind) => (
                      <div
                        key={ind.code}
                        className={`rounded-[4px] border px-3 py-2 text-xs flex items-start gap-2 ${SEVERITY_CLASS[ind.severity]}`}
                      >
                        <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" aria-hidden="true" />
                        <div>
                          <span className="font-semibold">{ind.title}:</span> {ind.explanation}{' '}
                          <span className="font-medium">Next: {ind.recommendedNextStep}</span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}

                {/* Linked Complaint Evidence */}
                <div className="border-t border-neutral-border pt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-slate font-medium">
                      Supporting evidence ({cmp.linkedEvidenceIds.length}):
                    </span>
                    {cmp.linkedEvidenceIds.length === 0 ? (
                      <span className="text-slate">None attached directly</span>
                    ) : (
                      cmp.linkedEvidenceIds.map((evId) => {
                        const ev = linkedEvidence.find((e) => e.id === evId);
                        return (
                          <span
                            key={evId}
                            className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-0.5 font-mono text-[11px] text-ink"
                          >
                            {ev ? ev.originalFileName : evId}
                            {canUpdate && (
                              <button
                                type="button"
                                aria-label={`Detach ${ev ? ev.originalFileName : evId}`}
                                disabled={linkingId === cmp.id}
                                onClick={() => void handleDetachEvidence(cmp, evId)}
                                className="text-slate hover:text-[#8C2323] cursor-pointer"
                              >
                                <Unlink className="h-3 w-3" aria-hidden="true" />
                              </button>
                            )}
                          </span>
                        );
                      })
                    )}
                  </div>

                  {canUpdate && attachable.length > 0 && (
                    <div className="flex items-center gap-1.5">
                      <select
                        aria-label={`Attach evidence to complaint ${cmp.title}`}
                        value={attachSelection[cmp.id] ?? ''}
                        onChange={(e) =>
                          setAttachSelection((prev) => ({ ...prev, [cmp.id]: e.target.value }))
                        }
                        className="h-8 rounded-[4px] border border-neutral-border bg-white px-2 text-xs text-ink"
                      >
                        <option value="">Attach vault file...</option>
                        {attachable.map((ev) => (
                          <option key={ev.id} value={ev.id}>
                            {ev.originalFileName}
                          </option>
                        ))}
                      </select>
                      <SecondaryButton
                        size="sm"
                        loading={linkingId === cmp.id}
                        disabled={!attachSelection[cmp.id]}
                        onClick={() => void handleAttachEvidence(cmp)}
                      >
                        <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Attach
                      </SecondaryButton>
                    </div>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      )}

      <ComplaintFormModal
        open={modalOpen}
        mode={modalMode}
        workspaceId={workspaceId}
        initialComplaint={editing}
        defaultTransactionId={transaction.id}
        availableTransactions={[transaction]}
        canAssign={canAssign}
        saving={saving}
        onClose={() => setModalOpen(false)}
        onSubmit={handleSubmit}
      />
    </section>
  );
};
