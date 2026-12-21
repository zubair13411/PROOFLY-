import type { TransactionRecord } from '../types/transaction';

export type OperationalAgingStatus = 'normal' | 'warning' | 'overdue' | 'resolved' | 'not_monitored';

export interface TransactionAgingInfo {
  status: OperationalAgingStatus;
  ageDays: number;
  label: string;
  badgeVariant: 'success' | 'warning' | 'danger' | 'neutral';
  description: string;
}

export const WARNING_THRESHOLD_DAYS = 7;
export const OVERDUE_THRESHOLD_DAYS = 14;

export function computeTransactionAging(
  tx: TransactionRecord,
  nowMs: number = Date.now()
): TransactionAgingInfo {
  if (
    tx.isArchived ||
    tx.transactionStatus === 'completed' ||
    tx.transactionStatus === 'cancelled'
  ) {
    return {
      status: 'resolved',
      ageDays: 0,
      label:
        tx.transactionStatus === 'completed'
          ? 'Completed'
          : tx.transactionStatus === 'cancelled'
          ? 'Cancelled'
          : 'Archived',
      badgeVariant: 'neutral',
      description: 'Transaction is resolved, cancelled, or archived.',
    };
  }

  const baseDateStr = tx.orderDate || tx.createdAt;
  const baseTime = new Date(baseDateStr).getTime();
  const validTime = Number.isNaN(baseTime) ? new Date(tx.createdAt).getTime() : baseTime;
  const diffMs = Math.max(0, nowMs - (Number.isNaN(validTime) ? nowMs : validTime));
  const ageDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));

  if (ageDays >= OVERDUE_THRESHOLD_DAYS) {
    return {
      status: 'overdue',
      ageDays,
      label: `${ageDays}d · Overdue`,
      badgeVariant: 'danger',
      description: 'Requires urgent review (14+ days active aging).',
    };
  } else if (ageDays >= WARNING_THRESHOLD_DAYS) {
    return {
      status: 'warning',
      ageDays,
      label: `${ageDays}d · Warning`,
      badgeVariant: 'warning',
      description: 'Requires operational attention (7–13 days active aging).',
    };
  } else {
    return {
      status: 'normal',
      ageDays,
      label: `${ageDays}d · Normal`,
      badgeVariant: 'success',
      description: 'Normal operational aging (0–6 days).',
    };
  }
}
