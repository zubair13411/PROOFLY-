import React, { useState } from 'react';
import {
  Archive,
  Edit3,
  Eye,
  FileText,
  FlaskConical,
  FolderLock,
  Link2,
  Plus,
  RotateCcw,
  ShieldAlert,
  Unlink,
} from 'lucide-react';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord, EvidenceRelationshipRecord } from '../../types/intelligence';
import type { TransactionRecord, WorkspaceActivityEvent } from '../../types/transaction';
import { formatMinorCurrency, minorToMajorString } from '../../utils/money';
import { formatFileSize } from '../../utils/evidenceValidation';
import { buildTransactionTimelineEvents } from '../../utils/transactionTimeline';
import {
  DeliveryStatusBadge,
  PaymentStatusBadge,
  TransactionStatusBadge,
} from './StatusBadge';
import { computeTransactionAging } from '../../utils/transactionLifecycle';
import {
  EvidenceCategoryBadge,
  EvidenceIntegrityBadge,
  EvidenceReviewBadge,
} from '../evidence/EvidenceStatusBadges';
import { TransactionChecklistSection } from '../checklists/TransactionChecklistSection';
import { EvidenceMatchingPanel } from '../intelligence/EvidenceMatchingPanel';
import { EvidenceRelationshipGraph } from '../intelligence/EvidenceRelationshipGraph';
import { TransactionTimelineSection } from '../intelligence/TransactionTimelineSection';
import { TransactionComplaintsSection } from '../complaints/TransactionComplaintsSection';
import { DisputeReadinessSimulator } from '../intelligence/DisputeReadinessSimulator';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { CopyFeedback } from '../ui/CopyFeedback';
import { useWorkspace } from '../../context/WorkspaceContext';
import { fetchComplaintsForTransaction } from '../../services/intelligence/complaintService';
import { fetchRelationshipsForTransaction } from '../../services/intelligence/relationshipService';

interface TransactionDetailViewProps {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transaction: TransactionRecord;
  activityEvents: WorkspaceActivityEvent[];
  linkedEvidence: EvidenceRecord[];
  linkableEvidenceOptions: EvidenceRecord[];
  checklistItems: ChecklistItemRecord[];
  loadingEvents?: boolean;
  loadingEvidence?: boolean;
  loadingChecklist?: boolean;
  canEdit: boolean;
  canArchive: boolean;
  canRestore: boolean;
  canUploadEvidence: boolean;
  canLinkEvidence: boolean;
  canManageChecklist: boolean;
  onEdit: () => void;
  onArchive: () => void;
  onRestore: () => void;
  onOpenUploadEvidence: () => void;
  onInspectEvidence: (ev: EvidenceRecord) => void;
  onLinkExistingEvidence: (ev: EvidenceRecord) => Promise<void>;
  onUnlinkEvidence: (ev: EvidenceRecord) => Promise<void>;
  onChecklistChanged: (nextItems: ChecklistItemRecord[]) => void;
}

export const TransactionDetailView: React.FC<TransactionDetailViewProps> = ({
  workspaceId,
  actorUid,
  actorName,
  transaction,
  activityEvents,
  linkedEvidence,
  linkableEvidenceOptions,
  checklistItems,
  loadingEvents = false,
  loadingEvidence = false,
  loadingChecklist = false,
  canEdit,
  canArchive,
  canRestore,
  canUploadEvidence,
  canLinkEvidence,
  canManageChecklist,
  onEdit,
  onArchive,
  onRestore,
  onOpenUploadEvidence,
  onInspectEvidence,
  onLinkExistingEvidence,
  onUnlinkEvidence,
  onChecklistChanged,
}) => {
  const { can } = useWorkspace();
  const isTerminalCancelled = transaction.transactionStatus === 'cancelled';
  const editableNow = canEdit && !transaction.isArchived && !isTerminalCancelled;

  const [selectedExistingEvidenceId, setSelectedExistingEvidenceId] = useState('');
  const [linkingBusy, setLinkingBusy] = useState(false);
  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [relationships, setRelationships] = useState<EvidenceRelationshipRecord[]>([]);
  const [loadingIntel, setLoadingIntel] = useState(true);
  const [intelRefreshTick, setIntelRefreshTick] = useState(0);
  const [showSimulator, setShowSimulator] = useState(false);

  React.useEffect(() => {
    let active = true;
    if (!workspaceId || !transaction.id) return;
    setLoadingIntel(true);
    Promise.all([
      fetchComplaintsForTransaction(workspaceId, transaction.id).catch(() => []),
      fetchRelationshipsForTransaction(workspaceId, transaction.id).catch(() => []),
    ])
      .then(([cmpList, relList]) => {
        if (!active) return;
        setComplaints(cmpList);
        setRelationships(relList);
      })
      .finally(() => {
        if (active) setLoadingIntel(false);
      });
    return () => {
      active = false;
    };
  }, [workspaceId, transaction.id, transaction.updatedAt, intelRefreshTick]);

  const timelineEvents = React.useMemo(
    () =>
      buildTransactionTimelineEvents({
        transaction,
        activityEvents,
        linkedEvidence,
        checklistItems,
        complaints,
        relationships,
      }),
    [transaction, activityEvents, linkedEvidence, checklistItems, complaints, relationships]
  );

  const handleAttachExisting = async () => {
    const target = linkableEvidenceOptions.find((ev) => ev.id === selectedExistingEvidenceId);
    if (!target) return;
    setLinkingBusy(true);
    try {
      await onLinkExistingEvidence(target);
      setSelectedExistingEvidenceId('');
    } finally {
      setLinkingBusy(false);
    }
  };

  return (
    <div className="space-y-6">
      {/* Header Summary */}
      <div className="rounded-[6px] border border-neutral-border bg-white p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono text-sm font-semibold text-ink">
                {transaction.transactionReference}
              </span>
              <CopyFeedback value={transaction.transactionReference} label="Copy Ref" />
              <TransactionStatusBadge
                status={transaction.transactionStatus}
                isArchived={transaction.isArchived}
              />
            </div>
            <h2 className="mt-2 font-display text-lg font-semibold text-ink">
              {transaction.productOrService}
            </h2>
            <p className="mt-1 text-xs text-slate">
              Customer: <span className="font-medium text-ink">{transaction.customerName}</span> ·
              Order Date: <span className="font-mono">{transaction.orderDate}</span>
            </p>
          </div>

          <div className="text-left sm:text-right">
            <div className="text-xs text-slate">Total Amount</div>
            <div className="mt-0.5 font-display text-2xl font-bold text-ink font-tabular">
              {formatMinorCurrency(transaction.totalAmountMinor, transaction.currency)}
            </div>
            <div className="text-[11px] font-mono text-slate">
              {transaction.quantity} ×{' '}
              {formatMinorCurrency(transaction.unitPriceMinor, transaction.currency)} ({transaction.currency})
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-neutral-border pt-4">
          <div className="flex flex-wrap items-center gap-2 flex-1">
            <PaymentStatusBadge status={transaction.paymentStatus} />
            <DeliveryStatusBadge status={transaction.deliveryStatus} />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {editableNow && (
              <PrimaryButton size="sm" onClick={onEdit}>
                <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                Edit Record
              </PrimaryButton>
            )}
            {!transaction.isArchived && canArchive && (
              <SecondaryButton size="sm" onClick={onArchive}>
                <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                Archive
              </SecondaryButton>
            )}
            {transaction.isArchived && canRestore && (
              <PrimaryButton size="sm" onClick={onRestore}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Restore
              </PrimaryButton>
            )}
          </div>
        </div>

        {transaction.isArchived && (
          <p className="mt-3 rounded-[4px] border border-neutral-border bg-ivory px-3 py-2 text-xs text-slate">
            This record is soft-archived ({transaction.archivedAt?.slice(0, 10) ?? 'archived'}).
            Restore it before editing fields or changing statuses.
          </p>
        )}
        {!transaction.isArchived && isTerminalCancelled && (
          <p className="mt-3 rounded-[4px] border border-neutral-border bg-ivory px-3 py-2 text-xs text-slate">
            Cancelled transactions are terminal and locked against edits to preserve audit integrity.
          </p>
        )}
      </div>

      {/* Operational Aging & Deadline Monitor */}
      {(() => {
        const aging = computeTransactionAging(transaction);
        return (
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <span className={`inline-flex items-center justify-center h-8 w-8 rounded-[4px] font-mono text-xs font-bold ${
                  aging.status === 'overdue' ? 'bg-[#FBECEC] text-[#8C2323] border border-[#E8C1C1]' :
                  aging.status === 'warning' ? 'bg-[#FCF6EC] text-[#8C6D23] border border-[#E8D9B9]' :
                  aging.status === 'normal' ? 'bg-[#EBF5EE] text-[#236839] border border-[#C6E4D1]' :
                  'bg-ivory-elevated text-slate border border-neutral-border'
                }`}>
                  {aging.ageDays}d
                </span>
                <div>
                  <div className="text-xs font-semibold text-ink flex items-center gap-2">
                    Operational Aging Monitor
                    <span className={`inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-mono font-medium ${
                      aging.status === 'overdue' ? 'bg-[#FBECEC] text-[#8C2323] border border-[#E8C1C1]' :
                      aging.status === 'warning' ? 'bg-[#FCF6EC] text-[#8C6D23] border border-[#E8D9B9]' :
                      aging.status === 'normal' ? 'bg-[#EBF5EE] text-[#236839] border border-[#C6E4D1]' :
                      'bg-ivory-elevated text-slate border border-neutral-border'
                    }`}>
                      {aging.label}
                    </span>
                  </div>
                  <p className="mt-0.5 text-[11px] text-slate">
                    {aging.description} (Thresholds — Normal: 0–6d, Warning: 7–13d, Overdue: 14+d)
                  </p>
                </div>
              </div>
              <div className="text-right text-[11px] font-mono text-slate">
                Order Date: {transaction.orderDate || 'Unspecified'}
              </div>
            </div>
          </div>
        );
      })()}

      {/* Customer & Commercial Details */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="rounded-[6px] border border-neutral-border bg-white p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
            Counterparty & Contact
          </h3>
          <dl className="mt-3 space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Customer Name</dt>
              <dd className="font-medium text-ink text-right">{transaction.customerName}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Email</dt>
              <dd className="font-mono text-ink text-right">
                {transaction.customerEmail || 'Not recorded'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Phone</dt>
              <dd className="font-mono text-ink text-right">
                {transaction.customerPhone || 'Not recorded'}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Payment Method</dt>
              <dd className="text-ink text-right">
                {transaction.paymentMethod || 'Not specified'}
              </dd>
            </div>
          </dl>
        </div>

        <div className="rounded-[6px] border border-neutral-border bg-white p-5">
          <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
            Ledger Integrity & Monetary Audit
          </h3>
          <dl className="mt-3 space-y-2.5 text-xs">
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Category</dt>
              <dd className="font-medium text-ink capitalize">
                {transaction.transactionCategory.replace('_', ' ')}
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Unit Price (Major / Minor)</dt>
              <dd className="font-mono text-ink">
                {minorToMajorString(transaction.unitPriceMinor, transaction.currency)}{' '}
                {transaction.currency} ({transaction.unitPriceMinor} minor)
              </dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Linked Evidence Files</dt>
              <dd className="font-mono text-ink">{linkedEvidence.length}</dd>
            </div>
            <div className="flex justify-between gap-2">
              <dt className="text-slate">Created / Updated</dt>
              <dd className="font-mono text-ink">
                {transaction.createdAt.slice(0, 10)} · {transaction.updatedAt.slice(0, 10)}
              </dd>
            </div>
            {(transaction.orderReference ||
              transaction.invoiceNumber ||
              transaction.paymentReference ||
              transaction.courierTrackingNumber) && (
              <div className="border-t border-neutral-border pt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate">
                {transaction.orderReference && (
                  <span>
                    Order: <span className="font-mono text-ink">{transaction.orderReference}</span>
                  </span>
                )}
                {transaction.invoiceNumber && (
                  <span>
                    Invoice: <span className="font-mono text-ink">{transaction.invoiceNumber}</span>
                  </span>
                )}
                {transaction.paymentReference && (
                  <span>
                    Payment: <span className="font-mono text-ink">{transaction.paymentReference}</span>
                  </span>
                )}
                {transaction.courierTrackingNumber && (
                  <span>
                    Tracking:{' '}
                    <span className="font-mono text-ink">{transaction.courierTrackingNumber}</span>
                  </span>
                )}
              </div>
            )}
          </dl>
        </div>
      </div>

      {(transaction.description || transaction.notes) && (
        <div className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
          {transaction.description && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                Order Description
              </h3>
              <p className="mt-1.5 text-sm text-ink leading-relaxed whitespace-pre-wrap">
                {transaction.description}
              </p>
            </div>
          )}
          {transaction.notes && (
            <div>
              <h3 className="text-xs font-semibold uppercase tracking-wider text-slate">
                Internal Notes
              </h3>
              <p className="mt-1.5 text-sm text-slate leading-relaxed whitespace-pre-wrap">
                {transaction.notes}
              </p>
            </div>
          )}
        </div>
      )}

      {/* Linked Evidence Vault Attachments (Live Prompt 05) */}
      <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="flex items-center gap-2">
              <FolderLock className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                Linked Evidence Vault Files ({linkedEvidence.length})
              </h3>
            </div>
            <p className="mt-1 text-xs text-slate">
              Private workspace documents bound to {transaction.transactionReference} with SHA-256
              integrity digests.
            </p>
          </div>
          {canUploadEvidence && !transaction.isArchived && (
            <PrimaryButton size="sm" onClick={onOpenUploadEvidence}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Upload Evidence
            </PrimaryButton>
          )}
        </div>

        {loadingEvidence ? (
          <p className="text-xs text-slate">Loading linked Evidence Vault files...</p>
        ) : linkedEvidence.length === 0 ? (
          <p className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate">
            No evidence files are linked to this transaction yet. Upload a new document or link an
            existing workspace file below.
          </p>
        ) : (
          <ul className="divide-y divide-neutral-border">
            {linkedEvidence.map((ev) => (
              <li
                key={ev.id}
                className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onInspectEvidence(ev)}
                      className="font-medium text-ink hover:underline text-left break-all cursor-pointer"
                    >
                      {ev.originalFileName}
                    </button>
                    <EvidenceCategoryBadge category={ev.category} />
                    <EvidenceReviewBadge status={ev.reviewStatus} />
                    <EvidenceIntegrityBadge status={ev.integrityStatus} />
                  </div>
                  <div className="font-mono text-[11px] text-slate">
                    {formatFileSize(ev.fileSizeBytes)} · SHA-256:{' '}
                    {ev.sha256 ? `${ev.sha256.slice(0, 12)}...` : 'unavailable'}
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <SecondaryButton size="sm" onClick={() => onInspectEvidence(ev)}>
                    <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                    Inspect
                  </SecondaryButton>
                  {canLinkEvidence && !transaction.isArchived && (
                    <SecondaryButton
                      size="sm"
                      onClick={() => void onUnlinkEvidence(ev)}
                    >
                      <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                      Unlink
                    </SecondaryButton>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}

        {canLinkEvidence && !transaction.isArchived && linkableEvidenceOptions.length > 0 && (
          <div className="border-t border-neutral-border pt-3 flex flex-wrap items-end gap-2">
            <div className="flex-1 min-w-[220px]">
              <label
                htmlFor="tx-link-existing-evidence"
                className="block text-xs font-medium text-ink mb-1"
              >
                Link existing Evidence Vault file
              </label>
              <select
                id="tx-link-existing-evidence"
                value={selectedExistingEvidenceId}
                onChange={(e) => setSelectedExistingEvidenceId(e.target.value)}
                className="w-full h-9 rounded-[4px] border border-neutral-border bg-white px-3 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-brass"
              >
                <option value="">Choose an unlinked or workspace file...</option>
                {linkableEvidenceOptions.map((ev) => (
                  <option key={ev.id} value={ev.id}>
                    {ev.originalFileName} ({formatFileSize(ev.fileSizeBytes)})
                  </option>
                ))}
              </select>
            </div>
            <SecondaryButton
              size="sm"
              loading={linkingBusy}
              disabled={!selectedExistingEvidenceId}
              onClick={() => void handleAttachExisting()}
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              Link File
            </SecondaryButton>
          </div>
        )}
      </section>

      {/* Transaction Evidence Checklist (Live Prompt 05) */}
      <TransactionChecklistSection
        workspaceId={workspaceId}
        actorUid={actorUid}
        actorName={actorName}
        transaction={transaction}
        items={checklistItems}
        linkedEvidence={linkedEvidence}
        loading={loadingChecklist}
        canManage={canManageChecklist}
        onChanged={onChecklistChanged}
        onInspectEvidence={onInspectEvidence}
      />

      {/* Prompt 06 Deterministic Evidence Matching & Connected Relationships */}
      <EvidenceMatchingPanel
        workspaceId={workspaceId}
        actorUid={actorUid}
        actorName={actorName}
        transaction={transaction}
        transactionsById={{ [transaction.id]: transaction }}
        evidenceById={Object.fromEntries(
          [...linkedEvidence, ...linkableEvidenceOptions].map((ev) => [ev.id, ev])
        )}
        canSuggest={can('intelligence:suggest')}
        canConfirm={can('relationships:confirm')}
        canReject={can('suggestions:reject')}
        onChanged={() => setIntelRefreshTick((n) => n + 1)}
      />

      <EvidenceRelationshipGraph
        workspaceId={workspaceId}
        actorUid={actorUid}
        actorName={actorName}
        scopeType="transaction"
        transaction={transaction}
        availableEvidence={[...linkedEvidence, ...linkableEvidenceOptions]}
        availableTransactions={[transaction]}
        availableComplaints={complaints}
        canManage={can('relationships:confirm')}
        onInspectEvidence={onInspectEvidence}
        onChanged={() => setIntelRefreshTick((n) => n + 1)}
      />

      {/* Prompt 06 Transaction Complaints & Readiness Indicators */}
      <TransactionComplaintsSection
        workspaceId={workspaceId}
        actorUid={actorUid}
        actorName={actorName}
        transaction={transaction}
        complaints={complaints}
        linkedEvidence={linkedEvidence}
        checklistItems={checklistItems}
        loading={loadingIntel}
        canCreate={can('complaints:create')}
        canUpdate={can('complaints:update')}
        canAssign={can('complaints:assign')}
        onChanged={() => setIntelRefreshTick((n) => n + 1)}
      />

      {/* Prompt 06 Unified Transaction Timeline */}
      <TransactionTimelineSection
        events={timelineEvents}
        loading={loadingEvents || loadingEvidence || loadingChecklist || loadingIntel}
        transactionReference={transaction.transactionReference}
      />

      {/* Dispute Preparation & External Sharing Studio */}
      <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            {transaction.transactionStatus === 'disputed' ? (
              <ShieldAlert className="h-4 w-4 text-[#8C2323]" aria-hidden="true" />
            ) : (
              <FileText className="h-4 w-4 text-brass-text" aria-hidden="true" />
            )}
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Dispute Preparation &amp; Sharing Studio
            </h3>
          </div>
          <span className="rounded-[3px] border border-[#C6DEC9] bg-[#EEF7F0] px-2 py-0.5 text-[11px] font-mono text-[#1C5332]">
            Ready
          </span>
        </div>
        <p className="mt-2 text-xs text-slate leading-relaxed">
          Compile an audited dispute defense dossier for{' '}
          <span className="font-mono font-medium text-ink">
            {transaction.transactionReference}
          </span>{' '}
          or issue a time-limited, revocable external link for auditors and counterparties.
        </p>
        <div className="mt-3.5 flex flex-wrap gap-2.5">
          {can('intelligence:read') && (
            <SecondaryButton
              size="sm"
              onClick={() => setShowSimulator((v) => !v)}
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              {showSimulator ? 'Hide Readiness Simulator' : 'Run Dispute Readiness Simulator'}
            </SecondaryButton>
          )}
          {can('intelligence:read') && (
            <SecondaryButton
              size="sm"
              to={`/app/intelligence?tab=simulator&transactionId=${encodeURIComponent(
                transaction.id
              )}`}
            >
              <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
              Open in Intelligence Hub
            </SecondaryButton>
          )}
          {can('reports:read') && (
            <PrimaryButton
              size="sm"
              to={`/app/reports?transactionId=${encodeURIComponent(
                transaction.id
              )}&type=dispute_packet`}
            >
              <FileText className="h-3.5 w-3.5" aria-hidden="true" />
              Open in Report Studio
            </PrimaryButton>
          )}
          {can('shares:create') && (
            <SecondaryButton
              size="sm"
              to={`/app/settings/sharing?transactionId=${encodeURIComponent(transaction.id)}`}
            >
              <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
              Create External Share Link
            </SecondaryButton>
          )}
        </div>
      </div>

      {showSimulator && can('intelligence:read') && (
        <DisputeReadinessSimulator
          lockedTargetMode="transaction"
          initialTransactionId={transaction.id}
          preloadedTransaction={transaction}
          preloadedChecklistItems={checklistItems}
          preloadedLinkedEvidence={linkedEvidence}
          preloadedUnlinkedEvidence={linkableEvidenceOptions.filter(
            (ev) => ev.transactionIds.length === 0
          )}
          preloadedComplaints={complaints}
        />
      )}
    </div>
  );
};
