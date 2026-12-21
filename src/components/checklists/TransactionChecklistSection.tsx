import React, { useMemo, useState } from 'react';
import { CheckCircle2, ListChecks, Plus, Sparkles, Unlink } from 'lucide-react';
import type {
  ChecklistItemRecord,
  EvidenceCategory,
  EvidenceRecord,
} from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import { calculateChecklistProgress, canSetChecklistItemStatus } from '../../utils/checklistTemplates';
import { EVIDENCE_CATEGORY_LABELS } from '../../utils/evidenceValidation';
import {
  addCustomChecklistItem,
  initializeChecklistFromTemplate,
  linkEvidenceToChecklistItem,
  unlinkEvidenceFromChecklistItem,
  updateChecklistItemStatus,
} from '../../services/checklists/checklistService';
import { ChecklistStatusBadge, EvidenceCategoryBadge } from '../evidence/EvidenceStatusBadges';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Checkbox, Select, TextAreaInput, TextInput } from '../ui/FormControls';
import { useToast } from '../ui/Toast';

interface TransactionChecklistSectionProps {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transaction: TransactionRecord;
  items: ChecklistItemRecord[];
  linkedEvidence: EvidenceRecord[];
  loading?: boolean;
  canManage: boolean;
  onChanged: (nextItems: ChecklistItemRecord[]) => void;
  onInspectEvidence?: (ev: EvidenceRecord) => void;
}

const CATEGORY_OPTIONS = (Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map(
  (key) => ({
    value: key,
    label: EVIDENCE_CATEGORY_LABELS[key],
  })
);

export const TransactionChecklistSection: React.FC<TransactionChecklistSectionProps> = ({
  workspaceId,
  actorUid,
  actorName,
  transaction,
  items,
  linkedEvidence,
  loading = false,
  canManage,
  onChanged,
  onInspectEvidence,
}) => {
  const { notify } = useToast();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [initializing, setInitializing] = useState(false);
  const [showCustomForm, setShowCustomForm] = useState(false);

  const [customTitle, setCustomTitle] = useState('');
  const [customDescription, setCustomDescription] = useState('');
  const [customCategory, setCustomCategory] = useState<EvidenceCategory>('other');
  const [customRequired, setCustomRequired] = useState(true);
  const [addingCustom, setAddingCustom] = useState(false);

  const progress = useMemo(() => calculateChecklistProgress(items), [items]);
  const evidenceMap = useMemo(() => {
    const map = new Map<string, EvidenceRecord>();
    for (const ev of linkedEvidence) {
      map.set(ev.id, ev);
    }
    return map;
  }, [linkedEvidence]);

  const handleInitializeTemplate = async () => {
    setInitializing(true);
    try {
      const created = await initializeChecklistFromTemplate({
        workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        transactionCategory: transaction.transactionCategory,
        actorUid,
        actorName,
      });
      onChanged(created);
      notify({
        variant: 'success',
        title: 'Evidence checklist initialized',
        description: `Loaded ${created.length} items for ${transaction.transactionCategory.replace('_', ' ')}.`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Initialization failed',
        description: err instanceof Error ? err.message : 'Unable to create checklist.',
      });
    } finally {
      setInitializing(false);
    }
  };

  const handleAddCustomItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setAddingCustom(true);
    try {
      const updated = await addCustomChecklistItem({
        workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        title: customTitle,
        description: customDescription,
        required: customRequired,
        category: customCategory,
        actorUid,
        actorName,
      });
      setCustomTitle('');
      setCustomDescription('');
      setShowCustomForm(false);
      onChanged(updated);
      notify({ variant: 'success', title: 'Checklist requirement added' });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to add item',
        description: err instanceof Error ? err.message : 'Validation failed.',
      });
    } finally {
      setAddingCustom(false);
    }
  };

  const handleAttachEvidence = async (item: ChecklistItemRecord, evidenceId: string) => {
    if (!evidenceId) return;
    setBusyId(item.id);
    try {
      const updated = await linkEvidenceToChecklistItem({
        workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        item,
        evidenceId,
        actorUid,
        actorName,
      });
      onChanged(updated);
      notify({ variant: 'success', title: 'Evidence attached to checklist item' });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Attach failed',
        description: err instanceof Error ? err.message : 'Could not attach evidence.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleDetachEvidence = async (item: ChecklistItemRecord, evidenceId: string) => {
    setBusyId(item.id);
    try {
      const updated = await unlinkEvidenceFromChecklistItem({
        workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        item,
        evidenceId,
        actorUid,
        actorName,
      });
      onChanged(updated);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Detach failed',
        description: err instanceof Error ? err.message : 'Could not detach evidence.',
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleStatusChange = async (
    item: ChecklistItemRecord,
    nextStatus: ChecklistItemRecord['status']
  ) => {
    const check = canSetChecklistItemStatus(item, nextStatus);
    if (!check.allowed) {
      notify({
        variant: 'info',
        title: 'Evidence required first',
        description: check.reason,
      });
      return;
    }
    setBusyId(item.id);
    try {
      const updated = await updateChecklistItemStatus({
        workspaceId,
        transactionId: transaction.id,
        transactionReference: transaction.transactionReference,
        item,
        nextStatus,
        actorUid,
        actorName,
      });
      onChanged(updated);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Status update failed',
        description: err instanceof Error ? err.message : 'Could not update checklist status.',
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <ListChecks className="h-4 w-4 text-brass-text" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Transaction Evidence Checklist
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate">
            {items.length === 0
              ? 'No checklist items initialized for this transaction yet.'
              : progress.completenessPercent !== null
                ? `${progress.completedRequired} of ${progress.totalRequired} required proofs completed (${progress.completenessPercent}%) · ${progress.missingRequiredCount} missing`
                : 'Only optional checklist items exist on this record.'}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canManage && items.length === 0 && (
            <PrimaryButton
              size="sm"
              loading={initializing}
              onClick={() => void handleInitializeTemplate()}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              Initialize Default Checklist
            </PrimaryButton>
          )}
          {canManage && (
            <SecondaryButton
              size="sm"
              onClick={() => setShowCustomForm((prev) => !prev)}
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Requirement
            </SecondaryButton>
          )}
        </div>
      </div>

      {items.length > 0 && progress.completenessPercent !== null && (
        <div className="h-2 w-full overflow-hidden rounded-[2px] border border-neutral-border bg-ivory">
          <div
            className="h-full bg-[#1C5332] transition-all duration-200"
            style={{ width: `${progress.completenessPercent}%` }}
          />
        </div>
      )}

      {showCustomForm && canManage && (
        <form
          onSubmit={(e) => void handleAddCustomItem(e)}
          className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <TextInput
              label="Requirement Title"
              required
              placeholder="e.g., Customs Clearance Receipt"
              value={customTitle}
              onChange={(e) => setCustomTitle(e.target.value)}
            />
            <Select
              label="Expected Category"
              value={customCategory}
              onChange={(e) => setCustomCategory(e.target.value as EvidenceCategory)}
              options={CATEGORY_OPTIONS}
            />
          </div>
          <TextAreaInput
            label="Guidance"
            placeholder="Optional guidance on what file fulfills this item."
            value={customDescription}
            onChange={(e) => setCustomDescription(e.target.value)}
            className="min-h-[64px]"
          />
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Checkbox
              label="Required for transaction completeness"
              checked={customRequired}
              onChange={(e) => setCustomRequired(e.target.checked)}
            />
            <div className="flex items-center gap-2">
              <SecondaryButton size="sm" type="button" onClick={() => setShowCustomForm(false)}>
                Cancel
              </SecondaryButton>
              <PrimaryButton size="sm" type="submit" loading={addingCustom}>
                Save Requirement
              </PrimaryButton>
            </div>
          </div>
        </form>
      )}

      {loading ? (
        <p className="text-xs text-slate">Loading transaction checklist...</p>
      ) : items.length === 0 ? (
        <p className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate leading-relaxed">
          Initialize the recommended checklist for{' '}
          <span className="font-semibold text-ink capitalize">
            {transaction.transactionCategory.replace('_', ' ')}
          </span>{' '}
          to track missing invoices, payment proofs, and delivery confirmations deterministically.
        </p>
      ) : (
        <ul className="divide-y divide-neutral-border">
          {items.map((item) => {
            const attachableEvidence = linkedEvidence.filter(
              (ev) => !item.linkedEvidenceIds.includes(ev.id)
            );
            const canComplete = canSetChecklistItemStatus(item, 'completed');
            return (
              <li key={item.id} className="py-4 space-y-2.5">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium text-ink">{item.title}</span>
                      <span className="rounded-[2px] border border-neutral-border bg-ivory px-1.5 py-0.5 font-mono text-[10px] text-slate">
                        {item.required ? 'REQUIRED' : 'OPTIONAL'}
                      </span>
                      <EvidenceCategoryBadge category={item.category} />
                      <ChecklistStatusBadge status={item.status} />
                    </div>
                    {item.description && (
                      <p className="mt-1 text-xs text-slate">{item.description}</p>
                    )}
                  </div>

                  {canManage && (
                    <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                      {item.status !== 'completed' && (
                        <SecondaryButton
                          size="sm"
                          disabled={busyId === item.id || !canComplete.allowed}
                          onClick={() => void handleStatusChange(item, 'completed')}
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Mark Completed
                        </SecondaryButton>
                      )}
                      {item.status !== 'not_applicable' && (
                        <SecondaryButton
                          size="sm"
                          disabled={busyId === item.id}
                          onClick={() => void handleStatusChange(item, 'not_applicable')}
                        >
                          N/A
                        </SecondaryButton>
                      )}
                      {(item.status === 'completed' || item.status === 'not_applicable') && (
                        <SecondaryButton
                          size="sm"
                          disabled={busyId === item.id}
                          onClick={() =>
                            void handleStatusChange(
                              item,
                              item.linkedEvidenceIds.length > 0 ? 'linked_pending_review' : 'missing'
                            )
                          }
                        >
                          Reopen
                        </SecondaryButton>
                      )}
                    </div>
                  )}
                </div>

                {/* Attached Evidence Chips */}
                <div className="flex flex-wrap items-center gap-2">
                  {item.linkedEvidenceIds.length === 0 ? (
                    <span className="text-[11px] text-slate">
                      No evidence attached yet. Link a transaction evidence file below before marking completed.
                    </span>
                  ) : (
                    item.linkedEvidenceIds.map((evId) => {
                      const ev = evidenceMap.get(evId);
                      return (
                        <div
                          key={evId}
                          className="inline-flex items-center gap-1.5 rounded-[3px] border border-neutral-border bg-ivory px-2 py-1 text-[11px]"
                        >
                          <button
                            type="button"
                            onClick={() => ev && onInspectEvidence?.(ev)}
                            className="font-medium text-ink hover:underline cursor-pointer"
                          >
                            {ev ? ev.originalFileName : evId}
                          </button>
                          {canManage && (
                            <button
                              type="button"
                              aria-label={`Detach ${ev?.originalFileName ?? evId}`}
                              disabled={busyId === item.id}
                              onClick={() => void handleDetachEvidence(item, evId)}
                              className="text-slate hover:text-[#8C2323] cursor-pointer"
                            >
                              <Unlink className="h-3 w-3" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      );
                    })
                  )}

                  {canManage && attachableEvidence.length > 0 && (
                    <select
                      aria-label={`Attach transaction evidence to ${item.title}`}
                      value=""
                      disabled={busyId === item.id}
                      onChange={(e) => void handleAttachEvidence(item, e.target.value)}
                      className="h-7 rounded-[3px] border border-neutral-border bg-white px-2 text-[11px] text-ink focus:outline-none focus:ring-2 focus:ring-brass"
                    >
                      <option value="">+ Attach linked file...</option>
                      {attachableEvidence.map((ev) => (
                        <option key={ev.id} value={ev.id}>
                          {ev.originalFileName} ({EVIDENCE_CATEGORY_LABELS[ev.category]})
                        </option>
                      ))}
                    </select>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
