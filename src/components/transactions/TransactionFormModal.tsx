import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Sparkles } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';
import type {
  DeliveryStatus,
  PaymentStatus,
  TransactionFormInput,
  TransactionRecord,
  TransactionStatus,
} from '../../types/transaction';
import type { TransactionCategory } from '../../types/workspace';
import {
  SUPPORTED_CURRENCIES,
  calculateLineTotalMinor,
  formatMinorCurrency,
  majorToMinor,
  minorToMajorString,
} from '../../utils/money';
import {
  DELIVERY_STATUS_META,
  DELIVERY_STATUS_TRANSITIONS,
  PAYMENT_STATUS_META,
  PAYMENT_STATUS_TRANSITIONS,
  TRANSACTION_STATUS_META,
  TRANSACTION_STATUS_TRANSITIONS,
  evaluateStatusConsistency,
} from '../../utils/transactionStatus';
import {
  detectLikelyDuplicateTransactions,
  generateTransactionReference,
  validateTransactionInput,
  type TransactionValidationErrors,
} from '../../utils/transactionValidation';

const CATEGORY_OPTIONS: { value: TransactionCategory; label: string }[] = [
  { value: 'physical_goods', label: 'Physical Goods' },
  { value: 'digital_goods', label: 'Digital Goods' },
  { value: 'service', label: 'Service / Milestone' },
  { value: 'wholesale', label: 'Wholesale / B2B Order' },
  { value: 'other', label: 'Other' },
];

interface TransactionFormModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialTransaction?: TransactionRecord | null;
  defaultCurrency: string;
  defaultPrefix: string;
  defaultCategory: TransactionCategory;
  existingTransactionsForDupCheck: TransactionRecord[];
  saving: boolean;
  onClose: () => void;
  onSubmit: (input: TransactionFormInput) => Promise<void>;
}

function buildInitialFormState(params: {
  mode: 'create' | 'edit';
  tx?: TransactionRecord | null;
  defaultCurrency: string;
  defaultPrefix: string;
  defaultCategory: TransactionCategory;
}): TransactionFormInput {
  const todayIso = new Date().toISOString().slice(0, 10);
  if (params.mode === 'edit' && params.tx) {
    return {
      transactionReference: params.tx.transactionReference,
      transactionCategory: params.tx.transactionCategory,
      customerName: params.tx.customerName,
      customerEmail: params.tx.customerEmail ?? '',
      customerPhone: params.tx.customerPhone ?? '',
      orderReference: params.tx.orderReference ?? '',
      invoiceNumber: params.tx.invoiceNumber ?? '',
      paymentReference: params.tx.paymentReference ?? '',
      courierTrackingNumber: params.tx.courierTrackingNumber ?? '',
      customerReference: params.tx.customerReference ?? '',
      sellerReference: params.tx.sellerReference ?? '',
      productOrService: params.tx.productOrService,
      description: params.tx.description ?? '',
      quantity: String(params.tx.quantity),
      unitPriceMajor: minorToMajorString(params.tx.unitPriceMinor, params.tx.currency),
      currency: params.tx.currency,
      orderDate: params.tx.orderDate,
      paymentMethod: params.tx.paymentMethod ?? '',
      paymentStatus: params.tx.paymentStatus,
      deliveryStatus: params.tx.deliveryStatus,
      transactionStatus: params.tx.transactionStatus,
      notes: params.tx.notes ?? '',
    };
  }

  return {
    transactionReference: generateTransactionReference(params.defaultPrefix, todayIso),
    transactionCategory: params.defaultCategory,
    customerName: '',
    customerEmail: '',
    customerPhone: '',
    orderReference: '',
    invoiceNumber: '',
    paymentReference: '',
    courierTrackingNumber: '',
    customerReference: '',
    sellerReference: '',
    productOrService: '',
    description: '',
    quantity: '1',
    unitPriceMajor: '0.00',
    currency: params.defaultCurrency,
    orderDate: todayIso,
    paymentMethod: '',
    paymentStatus: 'unpaid',
    deliveryStatus: params.defaultCategory === 'service' ? 'not_applicable' : 'pending',
    transactionStatus: 'open',
    notes: '',
  };
}

export const TransactionFormModal: React.FC<TransactionFormModalProps> = ({
  open,
  mode,
  initialTransaction,
  defaultCurrency,
  defaultPrefix,
  defaultCategory,
  existingTransactionsForDupCheck,
  saving,
  onClose,
  onSubmit,
}) => {
  const [form, setForm] = useState<TransactionFormInput>(() =>
    buildInitialFormState({
      mode,
      tx: initialTransaction,
      defaultCurrency,
      defaultPrefix,
      defaultCategory,
    })
  );
  const [errors, setErrors] = useState<TransactionValidationErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [showRefs, setShowRefs] = useState(false);

  useEffect(() => {
    if (!open) return;
    setForm(
      buildInitialFormState({
        mode,
        tx: initialTransaction,
        defaultCurrency,
        defaultPrefix,
        defaultCategory,
      })
    );
    setErrors({});
    setSubmitError(null);
  }, [open, mode, initialTransaction, defaultCurrency, defaultPrefix, defaultCategory]);

  const setField = <K extends keyof TransactionFormInput>(
    key: K,
    value: TransactionFormInput[K]
  ) => {
    setForm((prev) => ({ ...prev, [key]: value }));
    setErrors((prev) => ({ ...prev, [key]: undefined, statusConsistency: undefined }));
    setSubmitError(null);
  };

  const liveTotalMinor = useMemo(() => {
    const qty = Number(form.quantity);
    const unitMinor = majorToMinor(form.unitPriceMajor, form.currency);
    if (!Number.isFinite(qty) || qty <= 0 || unitMinor === null) return null;
    try {
      return calculateLineTotalMinor(qty, unitMinor);
    } catch {
      return null;
    }
  }, [form.quantity, form.unitPriceMajor, form.currency]);

  const duplicateWarnings = useMemo(() => {
    if (liveTotalMinor === null) return [];
    return detectLikelyDuplicateTransactions(
      {
        id: mode === 'edit' ? initialTransaction?.id : undefined,
        transactionReference: form.transactionReference,
        customerName: form.customerName,
        orderDate: form.orderDate,
        totalAmountMinor: liveTotalMinor,
        currency: form.currency,
      },
      existingTransactionsForDupCheck
    );
  }, [
    mode,
    initialTransaction,
    form.transactionReference,
    form.customerName,
    form.orderDate,
    form.currency,
    liveTotalMinor,
    existingTransactionsForDupCheck,
  ]);

  const consistency = useMemo(
    () =>
      evaluateStatusConsistency(
        form.paymentStatus,
        form.deliveryStatus,
        form.transactionStatus,
        form.transactionCategory
      ),
    [form.paymentStatus, form.deliveryStatus, form.transactionStatus, form.transactionCategory]
  );

  const paymentOptions = useMemo(() => {
    const allowed =
      mode === 'edit' && initialTransaction
        ? PAYMENT_STATUS_TRANSITIONS[initialTransaction.paymentStatus]
        : (Object.keys(PAYMENT_STATUS_META) as PaymentStatus[]);
    return allowed.map((s) => ({ value: s, label: PAYMENT_STATUS_META[s].label }));
  }, [mode, initialTransaction]);

  const deliveryOptions = useMemo(() => {
    const allowed =
      mode === 'edit' && initialTransaction
        ? DELIVERY_STATUS_TRANSITIONS[initialTransaction.deliveryStatus]
        : (Object.keys(DELIVERY_STATUS_META) as DeliveryStatus[]);
    return allowed.map((s) => ({ value: s, label: DELIVERY_STATUS_META[s].label }));
  }, [mode, initialTransaction]);

  const transactionStatusOptions = useMemo(() => {
    const allowed =
      mode === 'edit' && initialTransaction
        ? TRANSACTION_STATUS_TRANSITIONS[initialTransaction.transactionStatus]
        : (Object.keys(TRANSACTION_STATUS_META) as TransactionStatus[]);
    return allowed.map((s) => ({ value: s, label: TRANSACTION_STATUS_META[s].label }));
  }, [mode, initialTransaction]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const result = validateTransactionInput(form);
    if (!result.valid) {
      setErrors(result.errors);
      return;
    }
    setSubmitError(null);
    try {
      await onSubmit(form);
      onClose();
    } catch (err) {
      setSubmitError(err instanceof Error ? err.message : 'Unable to save transaction.');
    }
  };

  if (!open) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={mode === 'create' ? 'New Transaction Record' : `Edit ${initialTransaction?.transactionReference ?? 'Transaction'}`}
      description="All monetary amounts convert to exact integer minor units. Payment, delivery, and transaction lifecycle states remain independent."
    >
      <form
        onSubmit={handleSave}
        noValidate
        className="space-y-4 max-h-[68vh] overflow-y-auto pr-1"
      >
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <div>
            <TextInput
              label="Transaction reference"
              value={form.transactionReference}
              onChange={(e) => setField('transactionReference', e.target.value.toUpperCase())}
              error={errors.transactionReference}
              required
            />
            {mode === 'create' && (
              <button
                type="button"
                onClick={() =>
                  setField(
                    'transactionReference',
                    generateTransactionReference(defaultPrefix, form.orderDate)
                  )
                }
                className="mt-1 inline-flex items-center gap-1 text-[11px] text-brass-text hover:underline cursor-pointer"
              >
                <Sparkles className="h-3 w-3" aria-hidden="true" />
                Regenerate reference
              </button>
            )}
          </div>
          <Select
            label="Category"
            value={form.transactionCategory}
            onChange={(e) =>
              setField('transactionCategory', e.target.value as TransactionCategory)
            }
            options={CATEGORY_OPTIONS}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <TextInput
            label="Customer / counterparty name"
            value={form.customerName}
            onChange={(e) => setField('customerName', e.target.value)}
            placeholder="Maya Chen"
            error={errors.customerName}
            required
          />
          <TextInput
            label="Order date"
            type="date"
            value={form.orderDate}
            onChange={(e) => setField('orderDate', e.target.value)}
            error={errors.orderDate}
            required
          />
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
          <TextInput
            label="Customer email (optional)"
            type="email"
            value={form.customerEmail}
            onChange={(e) => setField('customerEmail', e.target.value)}
            placeholder="customer@example.com"
            error={errors.customerEmail}
          />
          <TextInput
            label="Customer phone (optional)"
            value={form.customerPhone}
            onChange={(e) => setField('customerPhone', e.target.value)}
            placeholder="+1 555 014 8810"
            error={errors.customerPhone}
          />
        </div>

        <TextInput
          label="Product or service"
          value={form.productOrService}
          onChange={(e) => setField('productOrService', e.target.value)}
          placeholder="Custom Indigo Linen Coat · Size M"
          error={errors.productOrService}
          required
        />

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <TextInput
            label="Quantity"
            type="number"
            step="any"
            min="0.01"
            value={form.quantity}
            onChange={(e) => setField('quantity', e.target.value)}
            error={errors.quantity}
            required
          />
          <TextInput
            label="Unit price"
            value={form.unitPriceMajor}
            onChange={(e) => setField('unitPriceMajor', e.target.value)}
            placeholder="248.00"
            error={errors.unitPriceMajor}
            required
          />
          <Select
            label="Currency"
            value={form.currency}
            onChange={(e) => setField('currency', e.target.value)}
            options={SUPPORTED_CURRENCIES.map((c) => ({ value: c.code, label: c.code }))}
            error={errors.currency}
            required
          />
        </div>

        <div className="flex items-center justify-between rounded-[4px] border border-neutral-border bg-ivory-elevated px-3.5 py-2.5 text-xs">
          <span className="text-slate">Calculated Total (Minor-Unit Exact)</span>
          <span className="font-mono font-semibold text-ink font-tabular">
            {liveTotalMinor !== null
              ? formatMinorCurrency(liveTotalMinor, form.currency)
              : '—'}
          </span>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
          <Select
            label="Payment status"
            value={form.paymentStatus}
            onChange={(e) => setField('paymentStatus', e.target.value as PaymentStatus)}
            options={paymentOptions}
            error={errors.paymentStatus}
            required
          />
          <Select
            label="Delivery status"
            value={form.deliveryStatus}
            onChange={(e) => setField('deliveryStatus', e.target.value as DeliveryStatus)}
            options={deliveryOptions}
            error={errors.deliveryStatus}
            required
          />
          <Select
            label="Transaction status"
            value={form.transactionStatus}
            onChange={(e) =>
              setField('transactionStatus', e.target.value as TransactionStatus)
            }
            options={transactionStatusOptions}
            error={errors.transactionStatus}
            required
          />
        </div>

        <TextInput
          label="Payment method (optional)"
          value={form.paymentMethod}
          onChange={(e) => setField('paymentMethod', e.target.value)}
          placeholder="Card · Visa / Bank Transfer / Net-30 Invoice"
          error={errors.paymentMethod}
        />

        <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 space-y-3">
          <button
            type="button"
            aria-expanded={showRefs}
            onClick={() => setShowRefs((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-medium text-ink cursor-pointer"
          >
            <span>Commercial Reference Identifiers (optional — improves evidence matching)</span>
            <span className="font-mono text-[11px] text-brass-text">
              {showRefs ? 'Hide' : 'Show'}
            </span>
          </button>

          {showRefs && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
              <TextInput
                label="Order reference"
                value={form.orderReference ?? ''}
                onChange={(e) => setField('orderReference', e.target.value)}
                placeholder="ORD-2026-104"
                error={errors.orderReference}
              />
              <TextInput
                label="Invoice number"
                value={form.invoiceNumber ?? ''}
                onChange={(e) => setField('invoiceNumber', e.target.value)}
                placeholder="INV-2026-550"
                error={errors.invoiceNumber}
              />
              <TextInput
                label="Payment reference"
                value={form.paymentReference ?? ''}
                onChange={(e) => setField('paymentReference', e.target.value)}
                placeholder="PAY-993812"
                error={errors.paymentReference}
              />
              <TextInput
                label="Courier tracking number"
                value={form.courierTrackingNumber ?? ''}
                onChange={(e) => setField('courierTrackingNumber', e.target.value)}
                placeholder="DHL-77482910"
                error={errors.courierTrackingNumber}
              />
              <TextInput
                label="Customer reference"
                value={form.customerReference ?? ''}
                onChange={(e) => setField('customerReference', e.target.value)}
                placeholder="CUST-8821"
                error={errors.customerReference}
              />
              <TextInput
                label="Seller reference"
                value={form.sellerReference ?? ''}
                onChange={(e) => setField('sellerReference', e.target.value)}
                placeholder="SELL-102"
                error={errors.sellerReference}
              />
            </div>
          )}
        </div>

        <TextAreaInput
          label="Order description (optional)"
          value={form.description}
          onChange={(e) => setField('description', e.target.value)}
          placeholder="SKU details, agreed deliverables, or dispatch instructions."
          error={errors.description}
          className="min-h-[72px]"
        />

        <TextAreaInput
          label="Internal notes (optional)"
          value={form.notes}
          onChange={(e) => setField('notes', e.target.value)}
          placeholder="Internal team context or follow-up reminders."
          error={errors.notes}
          className="min-h-[72px]"
        />

        {duplicateWarnings.length > 0 && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[4px] border border-[#EAD5A6] bg-[#FCF4E3] p-3 text-xs text-[#7B4E00]"
          >
            <AlertTriangle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">
                Possible duplicate transaction detected (warning only)
              </p>
              <ul className="mt-1 space-y-1">
                {duplicateWarnings.slice(0, 3).map((warn) => (
                  <li key={warn.transactionId}>
                    <span className="font-mono font-medium">{warn.transactionReference}</span> —{' '}
                    {warn.reason}
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {(!consistency.valid || consistency.warnings.length > 0 || errors.statusConsistency) && (
          <div
            role={consistency.valid ? 'status' : 'alert'}
            className={`rounded-[4px] border p-3 text-xs ${
              consistency.valid
                ? 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]'
                : 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]'
            }`}
          >
            {errors.statusConsistency ||
              consistency.blockingError ||
              consistency.warnings.join(' ')}
          </div>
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
            {mode === 'create' ? 'Create Transaction' : 'Save Changes'}
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
};
