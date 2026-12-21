import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db } from '../firebase/firebase';
import {
  OperationType,
  handleFirestoreError,
  nullableTimestampToIso,
  timestampToIso,
} from '../firebase/firestore';
import { ensureFreshVerifiedIdToken } from '../firebase/tokenSync';
import type {
  DashboardCountsInput,
  DashboardMetrics,
  TransactionFormInput,
  TransactionQueryFilters,
  TransactionRecord,
  WorkspaceActivityEvent,
} from '../../types/transaction';
import {
  BLUEPRINT_LIMITS,
  validateTransactionInput,
} from '../../utils/transactionValidation';
import {
  evaluateStatusConsistency,
  isValidDeliveryTransition,
  isValidPaymentTransition,
  isValidTransactionTransition,
} from '../../utils/transactionStatus';
import { computeWorkspaceDashboardMetrics } from '../../utils/dashboardMetrics';
import { fetchEvidenceOverviewCounts } from '../evidence/evidenceService';
import { fetchWorkspaceChecklistOverview } from '../checklists/checklistService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function mapTransactionDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): TransactionRecord {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    transactionReference: String(data.transactionReference ?? ''),
    transactionCategory:
      (data.transactionCategory as TransactionRecord['transactionCategory']) ?? 'physical_goods',
    customerName: String(data.customerName ?? ''),
    customerEmail: typeof data.customerEmail === 'string' && data.customerEmail ? data.customerEmail : undefined,
    customerPhone: typeof data.customerPhone === 'string' && data.customerPhone ? data.customerPhone : undefined,
    orderReference: typeof data.orderReference === 'string' && data.orderReference ? data.orderReference : undefined,
    invoiceNumber: typeof data.invoiceNumber === 'string' && data.invoiceNumber ? data.invoiceNumber : undefined,
    paymentReference: typeof data.paymentReference === 'string' && data.paymentReference ? data.paymentReference : undefined,
    courierTrackingNumber:
      typeof data.courierTrackingNumber === 'string' && data.courierTrackingNumber
        ? data.courierTrackingNumber
        : undefined,
    customerReference:
      typeof data.customerReference === 'string' && data.customerReference
        ? data.customerReference
        : undefined,
    sellerReference: typeof data.sellerReference === 'string' && data.sellerReference ? data.sellerReference : undefined,
    productOrService: String(data.productOrService ?? ''),
    description: typeof data.description === 'string' && data.description ? data.description : undefined,
    quantity: Number(data.quantity ?? 1),
    unitPriceMinor: Number(data.unitPriceMinor ?? 0),
    totalAmountMinor: Number(data.totalAmountMinor ?? 0),
    currency: String(data.currency ?? 'USD'),
    orderDate: String(data.orderDate ?? ''),
    paymentMethod: typeof data.paymentMethod === 'string' && data.paymentMethod ? data.paymentMethod : undefined,
    paymentStatus: (data.paymentStatus as TransactionRecord['paymentStatus']) ?? 'unpaid',
    deliveryStatus: (data.deliveryStatus as TransactionRecord['deliveryStatus']) ?? 'pending',
    transactionStatus: (data.transactionStatus as TransactionRecord['transactionStatus']) ?? 'open',
    notes: typeof data.notes === 'string' && data.notes ? data.notes : undefined,
    isArchived: Boolean(data.isArchived),
    evidenceCount: Number(data.evidenceCount ?? 0),
    unresolvedComplaintCount: Number(data.unresolvedComplaintCount ?? 0),
    createdBy: String(data.createdBy ?? ''),
    updatedBy: String(data.updatedBy ?? ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    archivedAt: nullableTimestampToIso(data.archivedAt),
    archivedBy: typeof data.archivedBy === 'string' && data.archivedBy ? data.archivedBy : null,
  };
}

function mapActivityEventDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): WorkspaceActivityEvent {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    transactionId: typeof data.transactionId === 'string' && data.transactionId ? data.transactionId : undefined,
    transactionReference:
      typeof data.transactionReference === 'string' && data.transactionReference
        ? data.transactionReference
        : undefined,
    entityType:
      typeof data.entityType === 'string' && data.entityType
        ? (data.entityType as WorkspaceActivityEvent['entityType'])
        : undefined,
    entityId: typeof data.entityId === 'string' && data.entityId ? data.entityId : undefined,
    eventType: (data.eventType as WorkspaceActivityEvent['eventType']) ?? 'transaction.updated',
    summary: String(data.summary ?? ''),
    actorUid: String(data.actorUid ?? ''),
    actorName: String(data.actorName ?? 'Member'),
    createdAt: timestampToIso(data.createdAt),
  };
}

export async function createTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  input: TransactionFormInput;
}): Promise<TransactionRecord> {
  const { workspaceId, actorUid, actorName, input } = params;
  const validation = validateTransactionInput(input);
  if (!validation.valid || !validation.computed) {
    const firstMsg = Object.values(validation.errors)[0] ?? 'Invalid transaction data.';
    throw new Error(firstMsg);
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.createTransaction(input, actorUid, actorName);
  }

  const transactionId = generateId('tx');
  const eventId = generateId('evt');
  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', transactionId);
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const payload: Record<string, unknown> = {
    id: transactionId,
    workspaceId,
    transactionReference: validation.computed.normalizedReference,
    transactionCategory: input.transactionCategory,
    customerName: input.customerName.trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_NAME_MAX),
    productOrService: input.productOrService.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_MAX),
    quantity: validation.computed.quantityNumber,
    unitPriceMinor: validation.computed.unitPriceMinor,
    totalAmountMinor: validation.computed.totalAmountMinor,
    currency: validation.computed.currency,
    orderDate: input.orderDate.trim(),
    paymentStatus: input.paymentStatus,
    deliveryStatus: input.deliveryStatus,
    transactionStatus: input.transactionStatus,
    isArchived: false,
    evidenceCount: 0,
    unresolvedComplaintCount: 0,
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    archivedAt: null,
    archivedBy: null,
  };

  if (input.customerEmail.trim()) {
    payload.customerEmail = input.customerEmail.trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX);
  }
  if (input.customerPhone.trim()) {
    payload.customerPhone = input.customerPhone.trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_PHONE_MAX);
  }
  if (input.orderReference?.trim()) {
    payload.orderReference = input.orderReference.trim().slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.invoiceNumber?.trim()) {
    payload.invoiceNumber = input.invoiceNumber.trim().slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.paymentReference?.trim()) {
    payload.paymentReference = input.paymentReference.trim().slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.courierTrackingNumber?.trim()) {
    payload.courierTrackingNumber = input.courierTrackingNumber
      .trim()
      .slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.customerReference?.trim()) {
    payload.customerReference = input.customerReference
      .trim()
      .slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.sellerReference?.trim()) {
    payload.sellerReference = input.sellerReference.trim().slice(0, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX);
  }
  if (input.description.trim()) {
    payload.description = input.description.trim().slice(0, BLUEPRINT_LIMITS.DESCRIPTION_MAX);
  }
  if (input.paymentMethod.trim()) {
    payload.paymentMethod = input.paymentMethod.trim().slice(0, BLUEPRINT_LIMITS.PAYMENT_METHOD_MAX);
  }
  if (input.notes.trim()) {
    payload.notes = input.notes.trim().slice(0, BLUEPRINT_LIMITS.NOTES_MAX);
  }

  const batch = writeBatch(db);
  batch.set(txRef, payload);
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    transactionId,
    transactionReference: validation.computed.normalizedReference,
    eventType: 'transaction.created',
    summary: `Created ${validation.computed.normalizedReference} for ${payload.customerName as string}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await ensureFreshVerifiedIdToken(auth.currentUser);
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `workspaces/${workspaceId}/transactions/${transactionId}`
    );
  }

  const created = await getTransactionById(workspaceId, transactionId);
  if (!created) {
    throw new Error('Transaction created but could not be reloaded.');
  }
  return created;
}

export async function updateTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  existing: TransactionRecord;
  input: TransactionFormInput;
}): Promise<TransactionRecord> {
  const { workspaceId, actorUid, actorName, existing, input } = params;

  if (existing.isArchived) {
    throw new Error('Archived transactions must be restored before editing.');
  }
  if (existing.transactionStatus === 'cancelled') {
    throw new Error('Cancelled transactions are terminal and cannot be modified.');
  }

  const validation = validateTransactionInput(input);
  if (!validation.valid || !validation.computed) {
    const firstMsg = Object.values(validation.errors)[0] ?? 'Invalid transaction data.';
    throw new Error(firstMsg);
  }

  if (!isValidPaymentTransition(existing.paymentStatus, input.paymentStatus)) {
    throw new Error(
      `Invalid payment status transition from '${existing.paymentStatus}' to '${input.paymentStatus}'.`
    );
  }
  if (!isValidDeliveryTransition(existing.deliveryStatus, input.deliveryStatus)) {
    throw new Error(
      `Invalid delivery status transition from '${existing.deliveryStatus}' to '${input.deliveryStatus}'.`
    );
  }
  if (!isValidTransactionTransition(existing.transactionStatus, input.transactionStatus)) {
    throw new Error(
      `Invalid transaction status transition from '${existing.transactionStatus}' to '${input.transactionStatus}'.`
    );
  }

  const consistency = evaluateStatusConsistency(
    input.paymentStatus,
    input.deliveryStatus,
    input.transactionStatus,
    input.transactionCategory
  );
  if (!consistency.valid) {
    throw new Error(consistency.blockingError ?? 'Inconsistent status combination.');
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.updateTransaction(existing.id, input, actorUid, actorName);
  }

  const statusChanged =
    existing.paymentStatus !== input.paymentStatus ||
    existing.deliveryStatus !== input.deliveryStatus ||
    existing.transactionStatus !== input.transactionStatus;

  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', existing.id);
  const eventId = generateId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const patch: Record<string, unknown> = {
    transactionReference: validation.computed.normalizedReference,
    transactionCategory: input.transactionCategory,
    customerName: input.customerName.trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_NAME_MAX),
    productOrService: input.productOrService.trim().slice(0, BLUEPRINT_LIMITS.PRODUCT_MAX),
    quantity: validation.computed.quantityNumber,
    unitPriceMinor: validation.computed.unitPriceMinor,
    totalAmountMinor: validation.computed.totalAmountMinor,
    currency: validation.computed.currency,
    orderDate: input.orderDate.trim(),
    paymentStatus: input.paymentStatus,
    deliveryStatus: input.deliveryStatus,
    transactionStatus: input.transactionStatus,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };

  const optionalUpdates: Array<[string, string | undefined, string | undefined, number]> = [
    ['customerEmail', input.customerEmail, existing.customerEmail, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX],
    ['customerPhone', input.customerPhone, existing.customerPhone, BLUEPRINT_LIMITS.CUSTOMER_PHONE_MAX],
    ['orderReference', input.orderReference, existing.orderReference, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['invoiceNumber', input.invoiceNumber, existing.invoiceNumber, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['paymentReference', input.paymentReference, existing.paymentReference, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['courierTrackingNumber', input.courierTrackingNumber, existing.courierTrackingNumber, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['customerReference', input.customerReference, existing.customerReference, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['sellerReference', input.sellerReference, existing.sellerReference, BLUEPRINT_LIMITS.OPTIONAL_REF_MAX],
    ['description', input.description, existing.description, BLUEPRINT_LIMITS.DESCRIPTION_MAX],
    ['paymentMethod', input.paymentMethod, existing.paymentMethod, BLUEPRINT_LIMITS.PAYMENT_METHOD_MAX],
    ['notes', input.notes, existing.notes, BLUEPRINT_LIMITS.NOTES_MAX],
  ];
  for (const [key, nextRaw, prevVal, maxLen] of optionalUpdates) {
    const cleaned = (nextRaw ?? '').trim().slice(0, maxLen);
    if (cleaned || prevVal !== undefined) {
      patch[key] = cleaned;
    }
  }

  const batch = writeBatch(db);
  batch.update(txRef, patch);
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    transactionId: existing.id,
    transactionReference: validation.computed.normalizedReference,
    eventType: statusChanged ? 'transaction.status_changed' : 'transaction.updated',
    summary: (statusChanged
      ? `Updated statuses on ${validation.computed.normalizedReference} (${input.transactionStatus} · ${input.paymentStatus} · ${input.deliveryStatus}).`
      : `Updated details on ${validation.computed.normalizedReference}.`
    ).slice(0, 240),
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await ensureFreshVerifiedIdToken(auth.currentUser);
    await batch.commit();
  } catch (error) {
    console.warn('Transaction update diagnostic:', {
      action: 'updateTransaction',
      workspaceId,
      transactionId: existing.id,
      isArchived: existing.isArchived,
      transactionStatus: existing.transactionStatus,
      quantity: validation.computed.quantityNumber,
      isIntegerQuantity: Number.isInteger(validation.computed.quantityNumber),
      unitPriceMinor: validation.computed.unitPriceMinor,
      totalAmountMinor: validation.computed.totalAmountMinor,
      evidenceCount: existing.evidenceCount,
      unresolvedComplaintCount: existing.unresolvedComplaintCount,
      affectedKeys: Object.keys(patch),
    });
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${existing.id}`
    );
  }

  const reloaded = await getTransactionById(workspaceId, existing.id);
  if (!reloaded) {
    throw new Error('Transaction updated but could not be reloaded.');
  }
  return reloaded;
}

export async function archiveTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transaction: TransactionRecord;
}): Promise<TransactionRecord> {
  const { workspaceId, actorUid, actorName, transaction } = params;
  if (transaction.isArchived) return transaction;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.setTransactionArchived(transaction.id, true, actorUid, actorName);
    return demoRepository.getTransactionById(transaction.id) ?? { ...transaction, isArchived: true };
  }

  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', transaction.id);
  const eventId = generateId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(txRef, {
    isArchived: true,
    archivedAt: serverTimestamp(),
    archivedBy: actorUid,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    transactionId: transaction.id,
    transactionReference: transaction.transactionReference,
    eventType: 'transaction.archived',
    summary: `Archived ${transaction.transactionReference} (soft archive; record preserved).`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await ensureFreshVerifiedIdToken(auth.currentUser);
    await batch.commit();
  } catch (error) {
    console.warn('Transaction update diagnostic:', {
      action: 'archiveTransaction',
      workspaceId,
      transactionId: transaction.id,
      isArchived: transaction.isArchived,
      transactionStatus: transaction.transactionStatus,
    });
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${transaction.id}`
    );
  }

  const reloaded = await getTransactionById(workspaceId, transaction.id);
  if (!reloaded) throw new Error('Transaction archived but could not be reloaded.');
  return reloaded;
}

export async function restoreTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transaction: TransactionRecord;
}): Promise<TransactionRecord> {
  const { workspaceId, actorUid, actorName, transaction } = params;
  if (!transaction.isArchived) return transaction;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.setTransactionArchived(transaction.id, false, actorUid, actorName);
    return demoRepository.getTransactionById(transaction.id) ?? { ...transaction, isArchived: false };
  }

  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', transaction.id);
  const eventId = generateId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(txRef, {
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    transactionId: transaction.id,
    transactionReference: transaction.transactionReference,
    eventType: 'transaction.restored',
    summary: `Restored ${transaction.transactionReference} from archive.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await ensureFreshVerifiedIdToken(auth.currentUser);
    await batch.commit();
  } catch (error) {
    console.warn('Transaction update diagnostic:', {
      action: 'restoreTransaction',
      workspaceId,
      transactionId: transaction.id,
      isArchived: transaction.isArchived,
      transactionStatus: transaction.transactionStatus,
    });
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${transaction.id}`
    );
  }

  const reloaded = await getTransactionById(workspaceId, transaction.id);
  if (!reloaded) throw new Error('Transaction restored but could not be reloaded.');
  return reloaded;
}

export async function getTransactionById(
  workspaceId: string,
  transactionId: string
): Promise<TransactionRecord | null> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.getTransactionById(transactionId);
  }
  const path = `workspaces/${workspaceId}/transactions/${transactionId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'transactions', transactionId));
    if (!snap.exists()) return null;
    return mapTransactionDoc(workspaceId, snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface TransactionPageResult {
  items: TransactionRecord[];
  lastDocSnapshot: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function queryTransactionsPage(params: {
  workspaceId: string;
  filters: TransactionQueryFilters;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<TransactionPageResult> {
  const { workspaceId, filters, pageSize = 15, cursor = null } = params;
  if (isDemoWorkspace(workspaceId)) {
    const res = demoRepository.queryTransactions(filters);
    return {
      items: res.items,
      lastDocSnapshot: null,
      hasMore: false,
    };
  }
  const path = `workspaces/${workspaceId}/transactions`;
  const boundedLimit = Math.max(1, Math.min(pageSize, 50));

  const constraints: QueryConstraint[] = [];

  if (filters.archivedScope === 'active') {
    constraints.push(where('isArchived', '==', false));
  } else if (filters.archivedScope === 'archived') {
    constraints.push(where('isArchived', '==', true));
  }

  if (filters.transactionStatus !== 'all') {
    constraints.push(where('transactionStatus', '==', filters.transactionStatus));
  }
  if (filters.paymentStatus !== 'all') {
    constraints.push(where('paymentStatus', '==', filters.paymentStatus));
  }
  if (filters.deliveryStatus !== 'all') {
    constraints.push(where('deliveryStatus', '==', filters.deliveryStatus));
  }

  // Date range filters on orderDate only when sorting by orderDate or no conflicting inequality
  const useDateBounds = Boolean(filters.dateFrom || filters.dateTo);
  const sortField = useDateBounds ? 'orderDate' : filters.sortField;

  if (filters.dateFrom) {
    constraints.push(where('orderDate', '>=', filters.dateFrom));
  }
  if (filters.dateTo) {
    constraints.push(where('orderDate', '<=', filters.dateTo));
  }

  constraints.push(orderBy(sortField, filters.sortDirection));
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(boundedLimit + 1));

  try {
    const q = query(collection(db, 'workspaces', workspaceId, 'transactions'), ...constraints);
    const snap = await getDocs(q);
    const hasMore = snap.docs.length > boundedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, boundedLimit) : snap.docs;

    let items = pageDocs.map((d) => mapTransactionDoc(workspaceId, d.id, d.data()));

    // Bounded text filter over current page results for reference / customer / product search
    const qText = filters.search.trim().toLowerCase();
    if (qText) {
      items = items.filter(
        (tx) =>
          tx.transactionReference.toLowerCase().includes(qText) ||
          tx.customerName.toLowerCase().includes(qText) ||
          tx.productOrService.toLowerCase().includes(qText) ||
          (tx.customerEmail ?? '').toLowerCase().includes(qText)
      );
    }

    return {
      items,
      lastDocSnapshot: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchRecentTransactionsForDuplicateCheck(
  workspaceId: string
): Promise<TransactionRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.queryTransactions({ archivedScope: 'active' }).items;
  }
  const path = `workspaces/${workspaceId}/transactions`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'transactions'),
      where('isArchived', '==', false),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapTransactionDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchTransactionActivityEvents(
  workspaceId: string,
  transactionId: string
): Promise<WorkspaceActivityEvent[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listActivity(100).filter((e) => e.transactionId === transactionId);
  }
  const path = `workspaces/${workspaceId}/activityEvents`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'activityEvents'),
      where('transactionId', '==', transactionId),
      orderBy('createdAt', 'desc'),
      limit(25)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapActivityEventDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchDashboardSummary(params: {
  workspaceId: string;
  dateFrom: string | null;
  dateTo: string | null;
}): Promise<DashboardMetrics> {
  const { workspaceId, dateFrom, dateTo } = params;
  if (isDemoWorkspace(workspaceId)) {
    const activeTxs = demoRepository.queryTransactions({
      archivedScope: 'active',
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    }).items;
    const archivedTxs = demoRepository.queryTransactions({
      archivedScope: 'archived',
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    }).items;
    const evidenceOverview = await fetchEvidenceOverviewCounts(workspaceId);
    const checklistOverview = await fetchWorkspaceChecklistOverview(workspaceId);
    const openComplaintsCount = demoRepository
      .listComplaints()
      .filter((c) => ['open', 'under_review', 'awaiting_customer', 'awaiting_business'].includes(c.status)).length;
    const recentActivity = demoRepository.listActivity(8);
    return computeWorkspaceDashboardMetrics({
      counts: {
        totalTransactions: activeTxs.length,
        completedTransactions: activeTxs.filter((t) => t.transactionStatus === 'completed').length,
        pendingTransactions: activeTxs.filter((t) => t.transactionStatus === 'open' || t.transactionStatus === 'draft').length,
        disputedTransactions: activeTxs.filter((t) => t.transactionStatus === 'disputed').length,
        archivedTransactions: archivedTxs.length,
      },
      recentTransactions: activeTxs.slice(0, 6),
      recentActivity,
      evidenceSummary: {
        totalActiveEvidence: evidenceOverview.totalActiveEvidence,
        unlinkedEvidence: evidenceOverview.unlinkedEvidence,
        pendingReviewEvidence: evidenceOverview.pendingReviewEvidence,
      },
      checklistSummary: {
        completenessPercent: checklistOverview.overallProgress.completenessPercent,
        missingRequiredCount: checklistOverview.overallProgress.missingRequiredCount,
      },
      complaintsSummary: { unresolvedComplaintsCount: openComplaintsCount },
      evidenceModuleReady: true,
      checklistModuleReady: true,
      complaintsModuleReady: true,
    });
  }
  const txCol = collection(db, 'workspaces', workspaceId, 'transactions');
  const eventsCol = collection(db, 'workspaces', workspaceId, 'activityEvents');
  const complaintsCol = collection(db, 'workspaces', workspaceId, 'complaints');

  const dateConstraints: QueryConstraint[] = [];
  if (dateFrom) dateConstraints.push(where('orderDate', '>=', dateFrom));
  if (dateTo) dateConstraints.push(where('orderDate', '<=', dateTo));

  try {
    const [
      totalSnap,
      completedSnap,
      openSnap,
      draftSnap,
      disputedSnap,
      archivedSnap,
      recentTxSnap,
      recentEventsSnap,
      evidenceOverview,
      checklistOverview,
      openComplaintsSnap,
    ] = await Promise.all([
      getCountFromServer(query(txCol, where('isArchived', '==', false), ...dateConstraints)),
      getCountFromServer(
        query(
          txCol,
          where('isArchived', '==', false),
          where('transactionStatus', '==', 'completed'),
          ...dateConstraints
        )
      ),
      getCountFromServer(
        query(
          txCol,
          where('isArchived', '==', false),
          where('transactionStatus', '==', 'open'),
          ...dateConstraints
        )
      ),
      getCountFromServer(
        query(
          txCol,
          where('isArchived', '==', false),
          where('transactionStatus', '==', 'draft'),
          ...dateConstraints
        )
      ),
      getCountFromServer(
        query(
          txCol,
          where('isArchived', '==', false),
          where('transactionStatus', '==', 'disputed'),
          ...dateConstraints
        )
      ),
      getCountFromServer(query(txCol, where('isArchived', '==', true), ...dateConstraints)),
      getDocs(
        query(
          txCol,
          where('isArchived', '==', false),
          ...dateConstraints,
          orderBy(dateFrom || dateTo ? 'orderDate' : 'createdAt', 'desc'),
          limit(6)
        )
      ),
      getDocs(query(eventsCol, orderBy('createdAt', 'desc'), limit(8))),
      fetchEvidenceOverviewCounts(workspaceId).catch(() => null),
      fetchWorkspaceChecklistOverview(workspaceId).catch(() => null),
      getCountFromServer(
        query(
          complaintsCol,
          where('status', 'in', ['open', 'under_review', 'awaiting_customer', 'awaiting_business'])
        )
      ).catch(() => null),
    ]);

    const counts: DashboardCountsInput = {
      totalTransactions: totalSnap.data().count,
      completedTransactions: completedSnap.data().count,
      pendingTransactions: openSnap.data().count + draftSnap.data().count,
      disputedTransactions: disputedSnap.data().count,
      archivedTransactions: archivedSnap.data().count,
    };

    const recentTransactions = recentTxSnap.docs.map((d) =>
      mapTransactionDoc(workspaceId, d.id, d.data())
    );
    const recentActivity = recentEventsSnap.docs.map((d) =>
      mapActivityEventDoc(workspaceId, d.id, d.data())
    );

    const openComplaintsCount = openComplaintsSnap ? openComplaintsSnap.data().count : null;

    return computeWorkspaceDashboardMetrics({
      counts,
      recentTransactions,
      recentActivity,
      evidenceSummary: evidenceOverview
        ? {
            totalActiveEvidence: evidenceOverview.totalActiveEvidence,
            unlinkedEvidence: evidenceOverview.unlinkedEvidence,
            pendingReviewEvidence: evidenceOverview.pendingReviewEvidence,
          }
        : null,
      checklistSummary: checklistOverview
        ? {
            completenessPercent: checklistOverview.overallProgress.completenessPercent,
            missingRequiredCount: checklistOverview.overallProgress.missingRequiredCount,
          }
        : null,
      complaintsSummary:
        openComplaintsCount !== null ? { unresolvedComplaintsCount: openComplaintsCount } : null,
      evidenceModuleReady: true,
      checklistModuleReady: true,
      complaintsModuleReady: openComplaintsCount !== null,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/transactions`);
  }
}
