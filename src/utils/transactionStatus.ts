import type {
  DeliveryStatus,
  PaymentStatus,
  TransactionStatus,
} from '../types/transaction';
import type { TransactionCategory } from '../types/workspace';

export type StatusTone = 'neutral' | 'info' | 'success' | 'warning' | 'error';

export interface StatusMetadata<T extends string> {
  value: T;
  label: string;
  tone: StatusTone;
  description: string;
}

export const PAYMENT_STATUS_META: Record<PaymentStatus, StatusMetadata<PaymentStatus>> = {
  unpaid: {
    value: 'unpaid',
    label: 'Unpaid',
    tone: 'neutral',
    description: 'No payment funds recorded yet.',
  },
  pending: {
    value: 'pending',
    label: 'Payment Pending',
    tone: 'warning',
    description: 'Payment initiated or awaiting settlement.',
  },
  partially_paid: {
    value: 'partially_paid',
    label: 'Partially Paid',
    tone: 'info',
    description: 'Deposit or partial installment received.',
  },
  paid: {
    value: 'paid',
    label: 'Paid',
    tone: 'success',
    description: 'Full invoice amount captured or settled.',
  },
  partially_refunded: {
    value: 'partially_refunded',
    label: 'Partially Refunded',
    tone: 'warning',
    description: 'Partial credit or refund issued back to buyer.',
  },
  refunded: {
    value: 'refunded',
    label: 'Refunded',
    tone: 'neutral',
    description: 'Full settlement returned to customer.',
  },
  failed: {
    value: 'failed',
    label: 'Payment Failed',
    tone: 'error',
    description: 'Payment authorization or transfer failed.',
  },
};

export const DELIVERY_STATUS_META: Record<DeliveryStatus, StatusMetadata<DeliveryStatus>> = {
  not_applicable: {
    value: 'not_applicable',
    label: 'Not Applicable',
    tone: 'neutral',
    description: 'Service or intangible scope without shipping.',
  },
  pending: {
    value: 'pending',
    label: 'Fulfillment Pending',
    tone: 'neutral',
    description: 'Order queued for dispatch or handoff.',
  },
  processing: {
    value: 'processing',
    label: 'Processing',
    tone: 'info',
    description: 'Order being packed or deliverable prepared.',
  },
  shipped: {
    value: 'shipped',
    label: 'Shipped',
    tone: 'info',
    description: 'Handed to carrier or dispatched digitally.',
  },
  delivered: {
    value: 'delivered',
    label: 'Delivered',
    tone: 'success',
    description: 'Arrival or client handoff recorded.',
  },
  failed: {
    value: 'failed',
    label: 'Delivery Failed',
    tone: 'error',
    description: 'Carrier attempt unsuccessful or undeliverable.',
  },
  returned: {
    value: 'returned',
    label: 'Returned',
    tone: 'warning',
    description: 'Parcel or deliverable returned to sender.',
  },
};

export const TRANSACTION_STATUS_META: Record<
  TransactionStatus,
  StatusMetadata<TransactionStatus>
> = {
  draft: {
    value: 'draft',
    label: 'Draft',
    tone: 'neutral',
    description: 'Record prepared internally before confirmation.',
  },
  open: {
    value: 'open',
    label: 'Open',
    tone: 'info',
    description: 'Active transaction lifecycle in progress.',
  },
  completed: {
    value: 'completed',
    label: 'Completed',
    tone: 'success',
    description: 'Explicitly verified and closed by operator.',
  },
  disputed: {
    value: 'disputed',
    label: 'Disputed',
    tone: 'error',
    description: 'Customer claim, chargeback, or disagreement raised.',
  },
  cancelled: {
    value: 'cancelled',
    label: 'Cancelled',
    tone: 'neutral',
    description: 'Terminal cancelled transaction record.',
  },
};

export const PAYMENT_STATUS_TRANSITIONS: Record<PaymentStatus, PaymentStatus[]> = {
  unpaid: ['unpaid', 'pending', 'partially_paid', 'paid', 'failed'],
  pending: ['pending', 'partially_paid', 'paid', 'failed', 'unpaid'],
  partially_paid: ['partially_paid', 'paid', 'partially_refunded', 'refunded', 'failed'],
  paid: ['paid', 'partially_refunded', 'refunded'],
  partially_refunded: ['partially_refunded', 'refunded', 'paid'],
  refunded: ['refunded'],
  failed: ['failed', 'pending', 'partially_paid', 'paid', 'unpaid'],
};

export const DELIVERY_STATUS_TRANSITIONS: Record<DeliveryStatus, DeliveryStatus[]> = {
  not_applicable: ['not_applicable', 'pending', 'processing', 'delivered'],
  pending: ['pending', 'processing', 'shipped', 'delivered', 'failed', 'not_applicable'],
  processing: ['processing', 'shipped', 'delivered', 'failed', 'returned'],
  shipped: ['shipped', 'delivered', 'failed', 'returned'],
  delivered: ['delivered', 'returned'],
  failed: ['failed', 'pending', 'processing', 'shipped', 'returned'],
  returned: ['returned', 'pending', 'processing'],
};

export const TRANSACTION_STATUS_TRANSITIONS: Record<TransactionStatus, TransactionStatus[]> = {
  draft: ['draft', 'open', 'completed', 'cancelled'],
  open: ['open', 'draft', 'completed', 'disputed', 'cancelled'],
  completed: ['completed', 'disputed', 'open'],
  disputed: ['disputed', 'open', 'completed', 'cancelled'],
  cancelled: ['cancelled'],
};

export function isValidPaymentTransition(from: PaymentStatus, to: PaymentStatus): boolean {
  return PAYMENT_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isValidDeliveryTransition(from: DeliveryStatus, to: DeliveryStatus): boolean {
  return DELIVERY_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export function isValidTransactionTransition(
  from: TransactionStatus,
  to: TransactionStatus
): boolean {
  return TRANSACTION_STATUS_TRANSITIONS[from]?.includes(to) ?? false;
}

export interface StatusConsistencyResult {
  valid: boolean;
  blockingError?: string;
  warnings: string[];
}

/**
 * Validates combinations across independent payment, delivery, and transaction statuses.
 * Never automatically marks a transaction as completed when payment/delivery changes.
 */
export function evaluateStatusConsistency(
  paymentStatus: PaymentStatus,
  deliveryStatus: DeliveryStatus,
  transactionStatus: TransactionStatus,
  category?: TransactionCategory
): StatusConsistencyResult {
  const warnings: string[] = [];

  if (transactionStatus === 'completed' && paymentStatus === 'failed') {
    return {
      valid: false,
      blockingError:
        'A transaction cannot be marked Completed while Payment Status is Failed.',
      warnings,
    };
  }

  if (transactionStatus === 'completed' && deliveryStatus === 'failed') {
    return {
      valid: false,
      blockingError:
        'A transaction cannot be marked Completed while Delivery Status is Failed.',
      warnings,
    };
  }

  if (transactionStatus === 'completed' && paymentStatus === 'unpaid') {
    warnings.push(
      'Transaction is marked Completed while payment remains Unpaid. Verify settlement evidence.'
    );
  }

  if (
    category === 'physical_goods' &&
    transactionStatus === 'completed' &&
    deliveryStatus !== 'delivered'
  ) {
    warnings.push(
      'Physical goods transaction is Completed without Delivered fulfillment status.'
    );
  }

  return {
    valid: true,
    warnings,
  };
}
