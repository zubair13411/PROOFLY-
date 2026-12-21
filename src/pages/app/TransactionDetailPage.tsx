import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, AlertTriangle, RotateCcw } from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  archiveTransaction,
  fetchRecentTransactionsForDuplicateCheck,
  fetchTransactionActivityEvents,
  getTransactionById,
  restoreTransaction,
  updateTransaction,
} from '../../services/transactions/transactionService';
import {
  fetchEvidenceForTransaction,
  fetchLinkableWorkspaceEvidence,
  linkEvidenceToTransaction,
  unlinkEvidenceFromTransaction,
} from '../../services/evidence/evidenceService';
import { getTransactionChecklist } from '../../services/checklists/checklistService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type {
  TransactionFormInput,
  TransactionRecord,
  WorkspaceActivityEvent,
} from '../../types/transaction';
import { TransactionDetailView } from '../../components/transactions/TransactionDetailView';
import { TransactionFormModal } from '../../components/transactions/TransactionFormModal';
import { ArchiveConfirmModal } from '../../components/transactions/ArchiveConfirmModal';
import { EvidenceUploadModal } from '../../components/evidence/EvidenceUploadModal';
import { EvidenceDetailModal } from '../../components/evidence/EvidenceDetailModal';
import { SecondaryButton } from '../../components/ui/Button';
import { LoadingIndicator } from '../../components/common/CommonPrimitives';
import { useToast } from '../../components/ui/Toast';

export const TransactionDetailPage: React.FC = () => {
  const { transactionId } = useParams<{ transactionId: string }>();
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const [transaction, setTransaction] = useState<TransactionRecord | null>(null);
  const [activityEvents, setActivityEvents] = useState<WorkspaceActivityEvent[]>([]);
  const [linkedEvidence, setLinkedEvidence] = useState<EvidenceRecord[]>([]);
  const [linkableEvidenceOptions, setLinkableEvidenceOptions] = useState<EvidenceRecord[]>([]);
  const [checklistItems, setChecklistItems] = useState<ChecklistItemRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [editOpen, setEditOpen] = useState(false);
  const [savingEdit, setSavingEdit] = useState(false);
  const [dupCandidates, setDupCandidates] = useState<TransactionRecord[]>([]);

  const [archiveMode, setArchiveMode] = useState<'archive' | 'restore' | null>(null);
  const [archiving, setArchiving] = useState(false);

  const [uploadOpen, setUploadOpen] = useState(false);
  const [inspectedEvidence, setInspectedEvidence] = useState<EvidenceRecord | null>(null);

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';

  const loadRecord = useCallback(async () => {
    if (!activeWorkspace || !transactionId) return;
    setLoading(true);
    setError(null);
    try {
      const [tx, events, evList, allWorkspaceEv, chkItems] = await Promise.all([
        getTransactionById(activeWorkspace.id, transactionId),
        fetchTransactionActivityEvents(activeWorkspace.id, transactionId),
        fetchEvidenceForTransaction(activeWorkspace.id, transactionId),
        fetchLinkableWorkspaceEvidence(activeWorkspace.id).catch(() => []),
        getTransactionChecklist(activeWorkspace.id, transactionId).catch(() => []),
      ]);
      setTransaction(tx);
      setActivityEvents(events);
      setLinkedEvidence(evList);
      setLinkableEvidenceOptions(
        allWorkspaceEv.filter((ev) => !ev.transactionIds.includes(transactionId))
      );
      setChecklistItems(chkItems);
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, transactionId]);

  useEffect(() => {
    void loadRecord();
  }, [loadRecord]);

  const handleOpenEdit = async () => {
    setEditOpen(true);
    if (!activeWorkspace) return;
    try {
      const recent = await fetchRecentTransactionsForDuplicateCheck(activeWorkspace.id);
      setDupCandidates(recent);
    } catch {
      setDupCandidates([]);
    }
  };

  const handleEditSubmit = async (input: TransactionFormInput) => {
    if (!activeWorkspace || !firebaseUser || !transaction) return;
    setSavingEdit(true);
    try {
      const updated = await updateTransaction({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName,
        existing: transaction,
        input,
      });
      setTransaction(updated);
      notify({ variant: 'success', title: `Saved changes to ${updated.transactionReference}` });
      await loadRecord();
    } finally {
      setSavingEdit(false);
    }
  };

  const handleArchiveConfirm = async () => {
    if (!activeWorkspace || !firebaseUser || !transaction || !archiveMode) return;
    setArchiving(true);
    try {
      const updated =
        archiveMode === 'archive'
          ? await archiveTransaction({
              workspaceId: activeWorkspace.id,
              actorUid: firebaseUser.uid,
              actorName,
              transaction,
            })
          : await restoreTransaction({
              workspaceId: activeWorkspace.id,
              actorUid: firebaseUser.uid,
              actorName,
              transaction,
            });
      setTransaction(updated);
      setArchiveMode(null);
      notify({
        variant: 'success',
        title:
          archiveMode === 'archive'
            ? `Archived ${updated.transactionReference}`
            : `Restored ${updated.transactionReference}`,
      });
      await loadRecord();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Action failed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setArchiving(false);
    }
  };

  const handleLinkExistingEvidence = async (ev: EvidenceRecord) => {
    if (!activeWorkspace || !firebaseUser || !transaction) return;
    try {
      await linkEvidenceToTransaction({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName,
        evidence: ev,
        transaction,
      });
      notify({ variant: 'success', title: `Linked ${ev.originalFileName}` });
      await loadRecord();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Link failed',
        description: toFriendlyFirestoreMessage(err),
      });
    }
  };

  const handleUnlinkEvidence = async (ev: EvidenceRecord) => {
    if (!activeWorkspace || !firebaseUser || !transaction) return;
    try {
      await unlinkEvidenceFromTransaction({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName,
        evidence: ev,
        transaction,
      });
      notify({ variant: 'info', title: `Unlinked ${ev.originalFileName}` });
      await loadRecord();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unlink failed',
        description: toFriendlyFirestoreMessage(err),
      });
    }
  };

  return (
    <AppShell
      title={transaction ? `Transaction ${transaction.transactionReference}` : 'Transaction Detail'}
      subtitle={activeWorkspace ? `${activeWorkspace.name} · Canonical Record` : undefined}
      actions={
        <Link
          to="/app/transactions"
          className="inline-flex h-9 items-center gap-1.5 rounded-[4px] border border-neutral-border bg-white px-3 text-xs font-medium text-ink hover:bg-ivory-elevated"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Back to Ledger
        </Link>
      }
    >
      {loading ? (
        <LoadingIndicator label="Loading transaction record..." />
      ) : error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-5 text-xs text-[#8C2323]"
        >
          <div className="flex items-start gap-2.5">
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <span>{error}</span>
          </div>
          <SecondaryButton size="sm" onClick={() => void loadRecord()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </SecondaryButton>
        </div>
      ) : !transaction ? (
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center">
          <h2 className="font-display text-base font-semibold text-ink">
            Transaction record not found
          </h2>
          <p className="mt-1 text-xs text-slate">
            This record does not exist in the active workspace or you lack access to it.
          </p>
          <div className="mt-5">
            <SecondaryButton to="/app/transactions" size="sm">
              Return to Transactions
            </SecondaryButton>
          </div>
        </div>
      ) : (
        <TransactionDetailView
          workspaceId={activeWorkspace?.id ?? ''}
          actorUid={firebaseUser?.uid ?? ''}
          actorName={actorName}
          transaction={transaction}
          activityEvents={activityEvents}
          linkedEvidence={linkedEvidence}
          linkableEvidenceOptions={linkableEvidenceOptions}
          checklistItems={checklistItems}
          canEdit={can('transactions:update')}
          canArchive={can('transactions:archive')}
          canRestore={can('transactions:restore')}
          canUploadEvidence={can('evidence:upload')}
          canLinkEvidence={can('evidence:link')}
          canManageChecklist={can('checklists:manage')}
          onEdit={() => void handleOpenEdit()}
          onArchive={() => setArchiveMode('archive')}
          onRestore={() => setArchiveMode('restore')}
          onOpenUploadEvidence={() => setUploadOpen(true)}
          onInspectEvidence={(ev) => setInspectedEvidence(ev)}
          onLinkExistingEvidence={handleLinkExistingEvidence}
          onUnlinkEvidence={handleUnlinkEvidence}
          onChecklistChanged={(nextItems) => {
            setChecklistItems(nextItems);
            void fetchTransactionActivityEvents(activeWorkspace?.id ?? '', transaction.id)
              .then(setActivityEvents)
              .catch(() => {});
          }}
        />
      )}

      {activeWorkspace && firebaseUser && transaction && (
        <>
          <TransactionFormModal
            open={editOpen}
            mode="edit"
            initialTransaction={transaction}
            defaultCurrency={activeWorkspace.currency}
            defaultPrefix={activeWorkspace.referencePrefix}
            defaultCategory={activeWorkspace.defaultTransactionCategory}
            existingTransactionsForDupCheck={dupCandidates}
            saving={savingEdit}
            onClose={() => setEditOpen(false)}
            onSubmit={handleEditSubmit}
          />
          <ArchiveConfirmModal
            open={Boolean(archiveMode)}
            mode={archiveMode ?? 'archive'}
            transaction={transaction}
            loading={archiving}
            onClose={() => setArchiveMode(null)}
            onConfirm={() => void handleArchiveConfirm()}
          />
          <EvidenceUploadModal
            open={uploadOpen}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            availableTransactions={[transaction]}
            defaultTransactionId={transaction.id}
            onClose={() => setUploadOpen(false)}
            onUploaded={() => {
              notify({ variant: 'success', title: 'Evidence uploaded & linked' });
              void loadRecord();
            }}
          />
          <EvidenceDetailModal
            open={Boolean(inspectedEvidence)}
            evidence={inspectedEvidence}
            workspaceId={activeWorkspace.id}
            actorUid={firebaseUser.uid}
            actorName={actorName}
            transactions={[transaction]}
            canUpdate={can('evidence:update')}
            canLink={can('evidence:link')}
            canRecheck={can('evidence:recheck_integrity')}
            canArchive={can('evidence:archive')}
            canRestore={can('evidence:restore')}
            onClose={() => setInspectedEvidence(null)}
            onUpdated={(updated) => {
              setInspectedEvidence(updated);
              void loadRecord();
            }}
          />
        </>
      )}
    </AppShell>
  );
};
