import {
  collection,
  collectionGroup,
  doc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import {
  OperationType,
  handleFirestoreError,
  nullableTimestampToIso,
  timestampToIso,
} from '../firebase/firestore';
import type {
  ChecklistItemRecord,
  ChecklistItemStatus,
  ChecklistProgressSummary,
  EvidenceCategory,
} from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import type { TransactionCategory } from '../../types/workspace';
import {
  calculateChecklistProgress,
  canSetChecklistItemStatus,
  getDefaultChecklistTemplate,
} from '../../utils/checklistTemplates';
import { mapTransactionDoc } from '../transactions/transactionService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function mapChecklistDoc(
  workspaceId: string,
  transactionId: string,
  id: string,
  data: Record<string, unknown>
): ChecklistItemRecord {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    transactionId: String(data.transactionId ?? transactionId),
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    required: Boolean(data.required),
    category: (data.category as EvidenceCategory) ?? 'other',
    status: (data.status as ChecklistItemStatus) ?? 'missing',
    linkedEvidenceIds: Array.isArray(data.linkedEvidenceIds)
      ? data.linkedEvidenceIds.map((x) => String(x)).filter(Boolean)
      : [],
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    createdBy: String(data.createdBy ?? ''),
    completedAt: nullableTimestampToIso(data.completedAt),
    completedBy: typeof data.completedBy === 'string' && data.completedBy ? data.completedBy : null,
  };
}

export async function getTransactionChecklist(
  workspaceId: string,
  transactionId: string
): Promise<ChecklistItemRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listTransactionChecklists(transactionId);
  }
  const path = `workspaces/${workspaceId}/transactions/${transactionId}/checklists`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists'),
      orderBy('createdAt', 'asc'),
      limit(50)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapChecklistDoc(workspaceId, transactionId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function initializeChecklistFromTemplate(params: {
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  transactionCategory: TransactionCategory;
  actorUid: string;
  actorName: string;
}): Promise<ChecklistItemRecord[]> {
  const {
    workspaceId,
    transactionId,
    transactionReference,
    transactionCategory,
    actorUid,
    actorName,
  } = params;

  const existing = await getTransactionChecklist(workspaceId, transactionId);
  if (existing.length > 0) {
    return existing;
  }

  const template = getDefaultChecklistTemplate(transactionCategory);
  if (isDemoWorkspace(workspaceId)) {
    for (const tpl of template) {
      demoRepository.createChecklistItem({
        transactionId,
        title: tpl.title,
        description: tpl.description,
        required: tpl.required,
        category: tpl.category,
        actorUid,
      });
    }
    return demoRepository.listTransactionChecklists(transactionId);
  }
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const batch = writeBatch(db);

  for (const tpl of template) {
    const itemId = generateId('chk');
    batch.set(
      doc(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists', itemId),
      {
        id: itemId,
        workspaceId,
        transactionId,
        title: tpl.title,
        description: tpl.description,
        required: tpl.required,
        category: tpl.category,
        status: 'missing',
        linkedEvidenceIds: [],
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
        createdBy: actorUid,
        completedAt: null,
        completedBy: null,
      }
    );
  }

  const evtId = generateId('evt');
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId,
    transactionReference,
    entityType: 'checklist',
    entityId: transactionId,
    eventType: 'checklist_created',
    summary: `Initialized ${template.length}-item evidence checklist for ${transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `workspaces/${workspaceId}/transactions/${transactionId}/checklists`
    );
  }

  return getTransactionChecklist(workspaceId, transactionId);
}

export async function addCustomChecklistItem(params: {
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  title: string;
  description: string;
  required: boolean;
  category: EvidenceCategory;
  actorUid: string;
  actorName: string;
}): Promise<ChecklistItemRecord[]> {
  const {
    workspaceId,
    transactionId,
    transactionReference,
    title,
    description,
    required,
    category,
    actorUid,
    actorName,
  } = params;

  const cleanTitle = title.trim();
  if (cleanTitle.length < 2 || cleanTitle.length > 140) {
    throw new Error('Checklist item title must be between 2 and 140 characters.');
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.createChecklistItem({
      transactionId,
      title: cleanTitle,
      description,
      required,
      category,
      actorUid,
    });
    return demoRepository.listTransactionChecklists(transactionId);
  }

  const itemId = generateId('chk');
  const evtId = generateId('evt');
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const batch = writeBatch(db);

  batch.set(
    doc(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists', itemId),
    {
      id: itemId,
      workspaceId,
      transactionId,
      title: cleanTitle,
      description: description.trim().slice(0, 500),
      required,
      category,
      status: 'missing',
      linkedEvidenceIds: [],
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
      createdBy: actorUid,
      completedAt: null,
      completedBy: null,
    }
  );

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId,
    transactionReference,
    entityType: 'checklist',
    entityId: itemId,
    eventType: 'checklist_created',
    summary: `Added checklist requirement "${cleanTitle}" to ${transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.CREATE,
      `workspaces/${workspaceId}/transactions/${transactionId}/checklists/${itemId}`
    );
  }

  return getTransactionChecklist(workspaceId, transactionId);
}

export async function linkEvidenceToChecklistItem(params: {
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  item: ChecklistItemRecord;
  evidenceId: string;
  actorUid: string;
  actorName: string;
}): Promise<ChecklistItemRecord[]> {
  const { workspaceId, transactionId, transactionReference, item, evidenceId, actorUid, actorName } =
    params;

  if (item.linkedEvidenceIds.includes(evidenceId)) {
    return getTransactionChecklist(workspaceId, transactionId);
  }
  if (item.linkedEvidenceIds.length >= 25) {
    throw new Error('A checklist item cannot link more than 25 evidence files.');
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.linkEvidenceToChecklistItem(item.id, evidenceId);
    return demoRepository.listTransactionChecklists(transactionId);
  }

  const nextLinked = [...item.linkedEvidenceIds, evidenceId];
  const nextStatus: ChecklistItemStatus =
    item.status === 'missing' || item.status === 'not_applicable'
      ? 'linked_pending_review'
      : item.status;

  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');
  const batch = writeBatch(db);
  batch.update(
    doc(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists', item.id),
    {
      linkedEvidenceIds: nextLinked,
      status: nextStatus,
      updatedAt: serverTimestamp(),
    }
  );
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId,
    transactionReference,
    entityType: 'checklist',
    entityId: item.id,
    eventType: 'checklist_updated',
    summary: `Attached evidence to checklist "${item.title}" on ${transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${transactionId}/checklists/${item.id}`
    );
  }

  return getTransactionChecklist(workspaceId, transactionId);
}

export async function unlinkEvidenceFromChecklistItem(params: {
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  item: ChecklistItemRecord;
  evidenceId: string;
  actorUid: string;
  actorName: string;
}): Promise<ChecklistItemRecord[]> {
  const { workspaceId, transactionId, transactionReference, item, evidenceId, actorUid, actorName } =
    params;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.unlinkEvidenceFromChecklistItem(item.id, evidenceId);
    return demoRepository.listTransactionChecklists(transactionId);
  }

  const nextLinked = item.linkedEvidenceIds.filter((id) => id !== evidenceId);
  const revertingToMissing =
    nextLinked.length === 0 &&
    (item.status === 'completed' || item.status === 'linked_pending_review');

  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');
  const batch = writeBatch(db);
  batch.update(
    doc(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists', item.id),
    {
      linkedEvidenceIds: nextLinked,
      status: revertingToMissing ? 'missing' : item.status,
      completedAt: revertingToMissing ? null : item.completedAt,
      completedBy: revertingToMissing ? null : item.completedBy,
      updatedAt: serverTimestamp(),
    }
  );
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId,
    transactionReference,
    entityType: 'checklist',
    entityId: item.id,
    eventType: 'checklist_updated',
    summary: `Detached evidence from checklist "${item.title}" on ${transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${transactionId}/checklists/${item.id}`
    );
  }

  return getTransactionChecklist(workspaceId, transactionId);
}

export async function updateChecklistItemStatus(params: {
  workspaceId: string;
  transactionId: string;
  transactionReference: string;
  item: ChecklistItemRecord;
  nextStatus: ChecklistItemStatus;
  actorUid: string;
  actorName: string;
}): Promise<ChecklistItemRecord[]> {
  const { workspaceId, transactionId, transactionReference, item, nextStatus, actorUid, actorName } =
    params;

  const check = canSetChecklistItemStatus(item, nextStatus);
  if (!check.allowed) {
    throw new Error(check.reason ?? 'Invalid checklist status transition.');
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.updateChecklistItemStatus({
      itemId: item.id,
      status: nextStatus,
      actorUid,
    });
    return demoRepository.listTransactionChecklists(transactionId);
  }

  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');
  const batch = writeBatch(db);
  batch.update(
    doc(db, 'workspaces', workspaceId, 'transactions', transactionId, 'checklists', item.id),
    {
      status: nextStatus,
      completedAt: nextStatus === 'completed' ? serverTimestamp() : null,
      completedBy: nextStatus === 'completed' ? actorUid : null,
      updatedAt: serverTimestamp(),
    }
  );
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId,
    transactionReference,
    entityType: 'checklist',
    entityId: item.id,
    eventType: nextStatus === 'completed' ? 'checklist_completed' : 'checklist_updated',
    summary:
      nextStatus === 'completed'
        ? `Marked "${item.title}" completed on ${transactionReference}.`
        : `Updated "${item.title}" status to ${nextStatus.replace('_', ' ')} on ${transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/transactions/${transactionId}/checklists/${item.id}`
    );
  }

  return getTransactionChecklist(workspaceId, transactionId);
}

export interface TransactionChecklistGapSummary {
  transaction: TransactionRecord;
  items: ChecklistItemRecord[];
  progress: ChecklistProgressSummary;
}

export interface WorkspaceChecklistOverview {
  hasInitializedChecklists: boolean;
  overallProgress: ChecklistProgressSummary;
  transactionsWithMissingRequired: TransactionChecklistGapSummary[];
  recentTransactionsChecked: TransactionChecklistGapSummary[];
}

export async function fetchWorkspaceChecklistOverview(
  workspaceId: string
): Promise<WorkspaceChecklistOverview> {
  if (isDemoWorkspace(workspaceId)) {
    const overview = demoRepository.fetchWorkspaceChecklistOverview();
    const allItems = demoRepository.getSnapshot().checklists;
    const activeTxs = demoRepository.queryTransactions({ archivedScope: 'active' }).items;
    const recentTransactionsChecked: TransactionChecklistGapSummary[] = activeTxs.map((tx) => {
      const txItems = allItems.filter((i) => i.transactionId === tx.id);
      return {
        transaction: tx,
        items: txItems,
        progress: calculateChecklistProgress(txItems),
      };
    });
    return {
      hasInitializedChecklists: allItems.length > 0,
      overallProgress: calculateChecklistProgress(allItems),
      transactionsWithMissingRequired: overview.transactionsWithMissingRequired,
      recentTransactionsChecked,
    };
  }
  try {
    const [checklistSnap, txSnap] = await Promise.all([
      getDocs(
        query(
          collectionGroup(db, 'checklists'),
          where('workspaceId', '==', workspaceId),
          limit(150)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('isArchived', '==', false),
          orderBy('orderDate', 'desc'),
          limit(25)
        )
      ),
    ]);

    const items = checklistSnap.docs.map((d) => {
      const data = d.data();
      return mapChecklistDoc(workspaceId, String(data.transactionId ?? ''), d.id, data);
    });

    const itemsByTx = new Map<string, ChecklistItemRecord[]>();
    for (const item of items) {
      const existing = itemsByTx.get(item.transactionId) ?? [];
      existing.push(item);
      itemsByTx.set(item.transactionId, existing);
    }

    const recentTransactions = txSnap.docs.map((d) =>
      mapTransactionDoc(workspaceId, d.id, d.data())
    );

    const recentTransactionsChecked: TransactionChecklistGapSummary[] = recentTransactions.map(
      (tx) => {
        const txItems = itemsByTx.get(tx.id) ?? [];
        return {
          transaction: tx,
          items: txItems,
          progress: calculateChecklistProgress(txItems),
        };
      }
    );

    const transactionsWithMissingRequired = recentTransactionsChecked.filter(
      (entry) => entry.progress.missingRequiredCount > 0 || entry.items.length === 0
    );

    return {
      hasInitializedChecklists: items.length > 0,
      overallProgress: calculateChecklistProgress(items),
      transactionsWithMissingRequired,
      recentTransactionsChecked,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/checklists`);
  }
}
