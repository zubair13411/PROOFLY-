import React from 'react';
import { Archive, RotateCcw } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import type { TransactionRecord } from '../../types/transaction';

interface ArchiveConfirmModalProps {
  open: boolean;
  mode: 'archive' | 'restore';
  transaction: TransactionRecord | null;
  loading: boolean;
  onClose: () => void;
  onConfirm: () => void;
}

export const ArchiveConfirmModal: React.FC<ArchiveConfirmModalProps> = ({
  open,
  mode,
  transaction,
  loading,
  onClose,
  onConfirm,
}) => {
  if (!transaction) return null;

  const isArchive = mode === 'archive';

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={
        isArchive
          ? `Archive ${transaction.transactionReference}?`
          : `Restore ${transaction.transactionReference}?`
      }
      description={
        isArchive
          ? 'Soft archiving keeps the canonical record and audit log intact while hiding it from active default views.'
          : 'Restoring moves this transaction back into your active workspace ledger.'
      }
      footer={
        <>
          <SecondaryButton onClick={onClose} disabled={loading}>
            Cancel
          </SecondaryButton>
          <PrimaryButton onClick={onConfirm} loading={loading}>
            {isArchive ? (
              <>
                <Archive className="h-4 w-4" aria-hidden="true" />
                Confirm Soft Archive
              </>
            ) : (
              <>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Restore Transaction
              </>
            )}
          </PrimaryButton>
        </>
      }
    >
      <div className="space-y-3 text-xs leading-relaxed text-slate">
        <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3.5">
          <div className="font-mono font-semibold text-ink">
            {transaction.transactionReference}
          </div>
          <div className="mt-1 text-slate">
            {transaction.customerName} · {transaction.productOrService}
          </div>
        </div>
        {isArchive ? (
          <p>
            PROOFLY never permanently deletes commercial records through ordinary UI actions. An
            archived record remains locked against edits until an authorized Manager, Admin, or
            Owner restores it.
          </p>
        ) : (
          <p>
            Restoring this record makes it visible in active queries again and logs a{' '}
            <span className="font-mono text-ink">transaction.restored</span> entry in your workspace
            activity log.
          </p>
        )}
      </div>
    </Modal>
  );
};
