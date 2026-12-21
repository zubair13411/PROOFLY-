import React from 'react';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Clock,
  FileEdit,
  MinusCircle,
  RotateCcw,
  Truck,
  XCircle,
} from 'lucide-react';
import type {
  DeliveryStatus,
  PaymentStatus,
  TransactionStatus,
} from '../../types/transaction';
import {
  DELIVERY_STATUS_META,
  PAYMENT_STATUS_META,
  TRANSACTION_STATUS_META,
  type StatusTone,
} from '../../utils/transactionStatus';

const toneClasses: Record<StatusTone, string> = {
  neutral: 'border-neutral-border bg-ivory-elevated text-charcoal',
  info: 'border-[#C3D4E3] bg-[#ECF2F7] text-[#1D4463]',
  success: 'border-[#C4DEC9] bg-[#EAF3ED] text-[#1C5332]',
  warning: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  error: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
};

function renderToneIcon(tone: StatusTone, kind: 'payment' | 'delivery' | 'transaction') {
  const cls = 'h-3 w-3 shrink-0';
  if (kind === 'delivery' && tone === 'info') {
    return <Truck className={cls} aria-hidden="true" />;
  }
  switch (tone) {
    case 'success':
      return <CheckCircle2 className={cls} aria-hidden="true" />;
    case 'warning':
      return <Clock className={cls} aria-hidden="true" />;
    case 'error':
      return <AlertTriangle className={cls} aria-hidden="true" />;
    case 'info':
      return <FileEdit className={cls} aria-hidden="true" />;
    default:
      return <MinusCircle className={cls} aria-hidden="true" />;
  }
}

export const PaymentStatusBadge: React.FC<{ status: PaymentStatus }> = ({ status }) => {
  const meta = PAYMENT_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${toneClasses[meta.tone]}`}
    >
      {status === 'refunded' ? (
        <RotateCcw className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        renderToneIcon(meta.tone, 'payment')
      )}
      <span>{meta.label}</span>
    </span>
  );
};

export const DeliveryStatusBadge: React.FC<{ status: DeliveryStatus }> = ({ status }) => {
  const meta = DELIVERY_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${toneClasses[meta.tone]}`}
    >
      {renderToneIcon(meta.tone, 'delivery')}
      <span>{meta.label}</span>
    </span>
  );
};

export const TransactionStatusBadge: React.FC<{
  status: TransactionStatus;
  isArchived?: boolean;
}> = ({ status, isArchived = false }) => {
  if (isArchived) {
    return (
      <span className="inline-flex items-center gap-1.5 rounded-[4px] border border-neutral-border bg-ivory px-2 py-0.5 text-[11px] font-medium text-slate whitespace-nowrap">
        <Archive className="h-3 w-3 shrink-0" aria-hidden="true" />
        <span>Archived ({TRANSACTION_STATUS_META[status].label})</span>
      </span>
    );
  }
  const meta = TRANSACTION_STATUS_META[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2 py-0.5 text-[11px] font-medium whitespace-nowrap ${toneClasses[meta.tone]}`}
    >
      {status === 'cancelled' ? (
        <XCircle className="h-3 w-3 shrink-0" aria-hidden="true" />
      ) : (
        renderToneIcon(meta.tone, 'transaction')
      )}
      <span>{meta.label}</span>
    </span>
  );
};
