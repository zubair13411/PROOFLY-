import type {
  DuplicateWarningSignal,
  TransactionFormInput,
  TransactionRecord,
} from '../types/transaction';
import {
  calculateLineTotalMinor,
  isValidCurrencyCode,
  majorToMinor,
} from './money';
import {
  evaluateStatusConsistency,
  DELIVERY_STATUS_META,
  PAYMENT_STATUS_META,
  TRANSACTION_STATUS_META,
} from './transactionStatus';

// Synchronized verbatim with firebase-blueprint.json bounds & patterns
export const BLUEPRINT_LIMITS = {
  ID_MIN: 4,
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  SLUG_PATTERN: /^[a-z0-9-]+$/,
  WORKSPACE_NAME_MIN: 2,
  WORKSPACE_NAME_MAX: 100,
  DISPLAY_NAME_MIN: 2,
  DISPLAY_NAME_MAX: 80,
  REFERENCE_PREFIX_MIN: 2,
  REFERENCE_PREFIX_MAX: 8,
  REFERENCE_PREFIX_PATTERN: /^[A-Z0-9]+$/,
  TX_REF_MIN: 3,
  TX_REF_MAX: 40,
  TX_REF_PATTERN: /^[A-Z0-9_-]+$/,
  CUSTOMER_NAME_MIN: 2,
  CUSTOMER_NAME_MAX: 120,
  CUSTOMER_EMAIL_MAX: 254,
  CUSTOMER_PHONE_MAX: 32,
  PRODUCT_MIN: 2,
  PRODUCT_MAX: 160,
  DESCRIPTION_MAX: 1000,
  PAYMENT_METHOD_MAX: 60,
  NOTES_MAX: 2000,
  OPTIONAL_REF_MAX: 80,
  ORDER_DATE_PATTERN: /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/,
  CURRENCY_PATTERN: /^[A-Z]{3}$/,
  UNIT_PRICE_MINOR_MAX: 100_000_000_000,
  TOTAL_AMOUNT_MINOR_MAX: 1_000_000_000_000,
} as const;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_PATTERN = /^[+0-9()\-\s.]{6,32}$/;

/**
 * Prevents open-redirect vulnerabilities on login/signup redirect query parameters.
 */
export function sanitizeRedirectPath(rawRedirect: string | null | undefined): string {
  if (!rawRedirect) return '/app';
  const trimmed = rawRedirect.trim();
  if (!trimmed.startsWith('/')) return '/app';
  if (trimmed.startsWith('//') || trimmed.startsWith('/\\')) return '/app';
  if (trimmed.includes('://')) return '/app';
  if (trimmed === '/login' || trimmed === '/signup' || trimmed === '/forgot-password') {
    return '/app';
  }
  return trimmed;
}

export function slugifyWorkspaceName(name: string): string {
  const base = name
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64);
  return base.length >= 2 ? base : 'workspace';
}

export function generateTransactionReference(
  prefix: string,
  orderDateIso: string,
  randomTag?: string
): string {
  const cleanPrefix = prefix
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 8) || 'TX';
  const year = /^\d{4}/.test(orderDateIso)
    ? orderDateIso.slice(0, 4)
    : String(new Date().getUTCFullYear());
  const suffix =
    randomTag ??
    Math.random().toString(36).toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 5).padEnd(5, '0');
  return `${cleanPrefix}-${year}-${suffix}`.slice(0, BLUEPRINT_LIMITS.TX_REF_MAX);
}

export function isValidIsoDateString(value: string): boolean {
  if (!BLUEPRINT_LIMITS.ORDER_DATE_PATTERN.test(value)) return false;
  const parsed = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime())) return false;
  return parsed.toISOString().slice(0, 10) === value;
}

export type TransactionValidationErrors = Partial<
  Record<keyof TransactionFormInput | 'statusConsistency', string>
>;

export function validateTransactionInput(input: TransactionFormInput): {
  valid: boolean;
  errors: TransactionValidationErrors;
  computed?: {
    normalizedReference: string;
    quantityNumber: number;
    unitPriceMinor: number;
    totalAmountMinor: number;
    currency: string;
  };
} {
  const errors: TransactionValidationErrors = {};

  const normalizedRef = input.transactionReference.trim().toUpperCase();
  if (
    normalizedRef.length < BLUEPRINT_LIMITS.TX_REF_MIN ||
    normalizedRef.length > BLUEPRINT_LIMITS.TX_REF_MAX ||
    !BLUEPRINT_LIMITS.TX_REF_PATTERN.test(normalizedRef)
  ) {
    errors.transactionReference =
      'Reference must be 3–40 uppercase letters, digits, hyphens, or underscores.';
  }

  const customerName = input.customerName.trim();
  if (
    customerName.length < BLUEPRINT_LIMITS.CUSTOMER_NAME_MIN ||
    customerName.length > BLUEPRINT_LIMITS.CUSTOMER_NAME_MAX
  ) {
    errors.customerName = 'Customer name must be between 2 and 120 characters.';
  }

  const email = input.customerEmail.trim();
  if (email && (!EMAIL_PATTERN.test(email) || email.length > BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX)) {
    errors.customerEmail = 'Enter a valid customer email address (max 254 characters).';
  }

  const phone = input.customerPhone.trim();
  if (phone && (!PHONE_PATTERN.test(phone) || phone.length > BLUEPRINT_LIMITS.CUSTOMER_PHONE_MAX)) {
    errors.customerPhone = 'Phone number must be 6–32 valid telephone characters.';
  }

  const optionalRefFields: Array<
    keyof Pick<
      TransactionFormInput,
      | 'orderReference'
      | 'invoiceNumber'
      | 'paymentReference'
      | 'courierTrackingNumber'
      | 'customerReference'
      | 'sellerReference'
    >
  > = [
    'orderReference',
    'invoiceNumber',
    'paymentReference',
    'courierTrackingNumber',
    'customerReference',
    'sellerReference',
  ];
  for (const field of optionalRefFields) {
    const val = input[field]?.trim() ?? '';
    if (val.length > BLUEPRINT_LIMITS.OPTIONAL_REF_MAX) {
      errors[field] = `Reference cannot exceed ${BLUEPRINT_LIMITS.OPTIONAL_REF_MAX} characters.`;
    }
  }

  const product = input.productOrService.trim();
  if (
    product.length < BLUEPRINT_LIMITS.PRODUCT_MIN ||
    product.length > BLUEPRINT_LIMITS.PRODUCT_MAX
  ) {
    errors.productOrService = 'Product or service name must be 2–160 characters.';
  }

  if (input.description.trim().length > BLUEPRINT_LIMITS.DESCRIPTION_MAX) {
    errors.description = 'Description cannot exceed 1,000 characters.';
  }

  if (input.paymentMethod.trim().length > BLUEPRINT_LIMITS.PAYMENT_METHOD_MAX) {
    errors.paymentMethod = 'Payment method cannot exceed 60 characters.';
  }

  if (input.notes.trim().length > BLUEPRINT_LIMITS.NOTES_MAX) {
    errors.notes = 'Notes cannot exceed 2,000 characters.';
  }

  const currency = input.currency.trim().toUpperCase();
  if (!isValidCurrencyCode(currency)) {
    errors.currency = 'Select a supported 3-letter ISO currency code.';
  }

  const qty = Number(input.quantity);
  if (!Number.isFinite(qty) || qty <= 0 || qty > 1_000_000) {
    errors.quantity = 'Quantity must be a positive number up to 1,000,000.';
  }

  const unitPriceMinor = majorToMinor(input.unitPriceMajor, currency || 'USD');
  if (
    unitPriceMinor === null ||
    unitPriceMinor < 0 ||
    unitPriceMinor > BLUEPRINT_LIMITS.UNIT_PRICE_MINOR_MAX
  ) {
    errors.unitPriceMajor = 'Enter a valid non-negative unit price within supported limits.';
  }

  if (!isValidIsoDateString(input.orderDate.trim())) {
    errors.orderDate = 'Enter a valid order date in YYYY-MM-DD format.';
  }

  if (!(input.paymentStatus in PAYMENT_STATUS_META)) {
    errors.paymentStatus = 'Invalid payment status.';
  }
  if (!(input.deliveryStatus in DELIVERY_STATUS_META)) {
    errors.deliveryStatus = 'Invalid delivery status.';
  }
  if (!(input.transactionStatus in TRANSACTION_STATUS_META)) {
    errors.transactionStatus = 'Invalid transaction status.';
  }

  const consistency = evaluateStatusConsistency(
    input.paymentStatus,
    input.deliveryStatus,
    input.transactionStatus,
    input.transactionCategory
  );
  if (!consistency.valid && consistency.blockingError) {
    errors.statusConsistency = consistency.blockingError;
  }

  if (Object.keys(errors).length > 0 || unitPriceMinor === null) {
    return { valid: false, errors };
  }

  let totalAmountMinor: number;
  try {
    totalAmountMinor = calculateLineTotalMinor(qty, unitPriceMinor);
  } catch {
    return {
      valid: false,
      errors: { ...errors, unitPriceMajor: 'Computed total amount exceeds supported limits.' },
    };
  }
  if (totalAmountMinor > BLUEPRINT_LIMITS.TOTAL_AMOUNT_MINOR_MAX) {
    return {
      valid: false,
      errors: { ...errors, unitPriceMajor: 'Computed total amount exceeds supported limits.' },
    };
  }

  return {
    valid: true,
    errors,
    computed: {
      normalizedReference: normalizedRef,
      quantityNumber: qty,
      unitPriceMinor,
      totalAmountMinor,
      currency,
    },
  };
}

export function detectLikelyDuplicateTransactions(
  candidate: {
    id?: string;
    transactionReference: string;
    customerName: string;
    orderDate: string;
    totalAmountMinor: number;
    currency: string;
  },
  existingRecords: TransactionRecord[]
): DuplicateWarningSignal[] {
  const refNorm = candidate.transactionReference.trim().toUpperCase();
  const custNorm = candidate.customerName.trim().toLowerCase();
  const signals: DuplicateWarningSignal[] = [];

  for (const record of existingRecords) {
    if (candidate.id && record.id === candidate.id) continue;
    if (record.isArchived) continue;

    const recordRefNorm = record.transactionReference.trim().toUpperCase();
    const recordCustNorm = record.customerName.trim().toLowerCase();

    if (refNorm && recordRefNorm === refNorm) {
      signals.push({
        transactionId: record.id,
        transactionReference: record.transactionReference,
        customerName: record.customerName,
        orderDate: record.orderDate,
        totalAmountMinor: record.totalAmountMinor,
        currency: record.currency,
        reason: `Matching transaction reference (${record.transactionReference})`,
      });
      continue;
    }

    if (
      custNorm &&
      recordCustNorm === custNorm &&
      record.orderDate === candidate.orderDate &&
      record.totalAmountMinor === candidate.totalAmountMinor &&
      record.currency === candidate.currency
    ) {
      signals.push({
        transactionId: record.id,
        transactionReference: record.transactionReference,
        customerName: record.customerName,
        orderDate: record.orderDate,
        totalAmountMinor: record.totalAmountMinor,
        currency: record.currency,
        reason: 'Same customer, order date, and total amount',
      });
    }
  }

  return signals;
}
