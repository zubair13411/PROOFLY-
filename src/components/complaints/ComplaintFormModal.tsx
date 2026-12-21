import React, { useEffect, useState } from 'react';
import { Modal } from '../ui/Modal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';
import type {
  ComplaintCategory,
  ComplaintFormInput,
  ComplaintPriority,
  ComplaintRecord,
  ComplaintStatus,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import type { WorkspaceMemberRecord } from '../../types/workspace';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  validateComplaintInput,
} from '../../utils/complaintIntelligence';
import { listWorkspaceMembers } from '../../services/workspace/workspaceService';

interface ComplaintFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  workspaceId: string;
  initialComplaint?: ComplaintRecord | null;
  defaultTransactionId?: string;
  availableTransactions: TransactionRecord[];
  canAssign: boolean;
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: ComplaintFormInput, assigneeName: string | null) => Promise<void>;
}

const CATEGORY_OPTIONS = (Object.keys(COMPLAINT_CATEGORY_LABELS) as ComplaintCategory[]).map(
  (k) => ({ value: k, label: COMPLAINT_CATEGORY_LABELS[k] })
);

const STATUS_OPTIONS = (Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map((k) => ({
  value: k,
  label: COMPLAINT_STATUS_LABELS[k],
}));

const PRIORITY_OPTIONS = (Object.keys(COMPLAINT_PRIORITY_LABELS) as ComplaintPriority[]).map(
  (k) => ({ value: k, label: COMPLAINT_PRIORITY_LABELS[k] })
);

function buildInitial(
  mode: 'create' | 'edit',
  complaint?: ComplaintRecord | null,
  defaultTxId = ''
): ComplaintFormInput {
  const todayIso = new Date().toISOString().slice(0, 10);
  if (mode === 'edit' && complaint) {
    return {
      transactionId: complaint.transactionId ?? '',
      title: complaint.title,
      description: complaint.description,
      category: complaint.category,
      status: complaint.status,
      priority: complaint.priority,
      reportedAt: complaint.reportedAt || todayIso,
      customerReference: complaint.customerReference ?? '',
      assignedTo: complaint.assignedTo ?? '',
      resolutionSummary: complaint.resolutionSummary ?? '',
    };
  }
  return {
    transactionId: defaultTxId,
    title: '',
    description: '',
    category: 'order_dispute',
    status: 'open',
    priority: 'medium',
    reportedAt: todayIso,
    customerReference: '',
    assignedTo: '',
    resolutionSummary: '',
  };
}

export const ComplaintFormModal: React.FC<ComplaintFormModalProps> = ({
  open,
  mode,
  workspaceId,
  initialComplaint,
  defaultTransactionId = '',
  availableTransactions,
  canAssign,
  saving,
  onClose,
  onSubmit,
}) => {
  const [form, setForm] = useState<ComplaintFormInput>(() =>
    buildInitial(mode, initialComplaint, defaultTransactionId)
  );
  const [errors, setErrors] = useState<Partial<Record<keyof ComplaintFormInput, string>>>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);

  useEffect(() => {
    if (!open) return;
    setForm(buildInitial(mode, initialComplaint, defaultTransactionId));
    setErrors({});
    setSubmitError(null);
    if (workspaceId) {
      void listWorkspaceMembers(workspaceId)
        .then(setMembers)
        .catch(() => setMembers([]));
    }
  }, [open, mode, initialComplaint, defaultTransactionId, workspaceId]);

  const setField = <K extends keyof ComplaintFormInput>(key: K, value: ComplaintFormInput[K]) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined }));
    setSubmitError(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const check = validateComplaintInput(form);
    if (!check.valid) {
      setErrors(check.errors);
      return;
    }
    setSubmitError(null);
    const chosenMember = members.find((m) => m.uid === form.assignedTo);
    const assigneeName = form.assignedTo
      ? (chosenMember?.displayName ?? initialComplaint?.assignedToName ?? 'Team Member')
      : null;

    try {
      await onSubmit(form, assigneeName);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to save complaint.');
    }
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'Record Customer Complaint' : 'Update Complaint Record'}
      description="Track buyer complaints linked to a transaction or recorded unlinked for triage. Status indicators track documentation readiness only."
    >
      <form
        onSubmit={(e) => void handleSave(e)}
        noValidate
        className="space-y-4 max-h-[68vh] overflow-y-auto pr-1"
      >
        <TextInput
          label="Complaint title"
          required
          value={form.title}
          onChange={(e) => setField('title', e.target.value)}
          placeholder="e.g., Buyer reports parcel arrived damaged or missing item"
          error={errors.title}
        />

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Linked Transaction (optional)"
            value={form.transactionId}
            onChange={(e) => setField('transactionId', e.target.value)}
            options={[
              { value: '', label: 'Unlinked complaint — attach transaction later' },
              ...availableTransactions
                .filter((tx) => !tx.isArchived)
                .map((tx) => ({
                  value: tx.id,
                  label: `${tx.transactionReference} · ${tx.customerName}`,
                })),
            ]}
          />
          <TextInput
            label="Reported date"
            type="date"
            required
            value={form.reportedAt}
            onChange={(e) => setField('reportedAt', e.target.value)}
            error={errors.reportedAt}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <Select
            label="Category"
            required
            value={form.category}
            onChange={(e) => setField('category', e.target.value as ComplaintCategory)}
            options={CATEGORY_OPTIONS}
            error={errors.category}
          />
          <Select
            label="Priority"
            required
            value={form.priority}
            onChange={(e) => setField('priority', e.target.value as ComplaintPriority)}
            options={PRIORITY_OPTIONS}
            error={errors.priority}
          />
          <Select
            label="Status"
            required
            value={form.status}
            onChange={(e) => setField('status', e.target.value as ComplaintStatus)}
            options={STATUS_OPTIONS}
            error={errors.status}
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <TextInput
            label="Customer / ticket reference (optional)"
            value={form.customerReference}
            onChange={(e) => setField('customerReference', e.target.value)}
            placeholder="e.g., CASE-4410 or buyer handle"
            error={errors.customerReference}
          />
          <div>
            <Select
              label="Assigned Team Member"
              disabled={!canAssign}
              value={form.assignedTo}
              onChange={(e) => setField('assignedTo', e.target.value)}
              options={[
                { value: '', label: 'Unassigned' },
                ...members.map((m) => ({
                  value: m.uid,
                  label: `${m.displayName} (${m.role})`,
                })),
              ]}
            />
            {!canAssign && (
              <p className="mt-1 text-[11px] text-slate">
                Complaint assignment requires Owner, Admin, or Manager role.
              </p>
            )}
          </div>
        </div>

        <TextAreaInput
          label="Complaint description"
          required
          value={form.description}
          onChange={(e) => setField('description', e.target.value)}
          placeholder="Document what the customer reported, relevant dates, and requested outcome."
          error={errors.description}
          className="min-h-[84px]"
        />

        {(form.status === 'resolved' || form.status === 'closed' || form.resolutionSummary) && (
          <TextAreaInput
            label={`Resolution summary${
              form.status === 'resolved' || form.status === 'closed' ? ' *' : ' (optional)'
            }`}
            required={form.status === 'resolved' || form.status === 'closed'}
            value={form.resolutionSummary}
            onChange={(e) => setField('resolutionSummary', e.target.value)}
            placeholder="Summarize how the complaint was resolved or why it was closed."
            error={errors.resolutionSummary}
            className="min-h-[72px]"
          />
        )}

        {submitError && (
          <p
            role="alert"
            className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] px-3 py-2 text-xs font-medium text-[#8C2323]"
          >
            {submitError}
          </p>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-neutral-border pt-4">
          <SecondaryButton onClick={onClose} disabled={saving}>
            Cancel
          </SecondaryButton>
          <PrimaryButton type="submit" loading={saving}>
            {mode === 'create' ? 'Record Complaint' : 'Save Complaint'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
};
