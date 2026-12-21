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
import { db } from '../firebase/firebase';
import {
  OperationType,
  handleFirestoreError,
  nullableTimestampToIso,
  timestampToIso,
} from '../firebase/firestore';
import type {
  ComplaintCategory,
  ComplaintFormInput,
  ComplaintPriority,
  ComplaintRecord,
  ComplaintStatus,
} from '../../types/intelligence';
import { isComplaintUnresolved, validateComplaintInput } from '../../utils/complaintIntelligence';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function mapComplaintDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): ComplaintRecord {
  return {
    id: String(data.id ?? id),
    complaintId: String(data.complaintId ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    transactionId:
      typeof data.transactionId === 'string' && data.transactionId ? data.transactionId : null,
    transactionReference:
      typeof data.transactionReference === 'string' && data.transactionReference
        ? data.transactionReference
        : undefined,
    title: String(data.title ?? ''),
    description: String(data.description ?? ''),
    category: (data.category as ComplaintCategory) ?? 'other',
    status: (data.status as ComplaintStatus) ?? 'open',
    priority: (data.priority as ComplaintPriority) ?? 'medium',
    reportedAt: String(data.reportedAt ?? ''),
    recordedAt: timestampToIso(data.recordedAt),
    customerReference:
      typeof data.customerReference === 'string' && data.customerReference
        ? data.customerReference
        : undefined,
    assignedTo: typeof data.assignedTo === 'string' && data.assignedTo ? data.assignedTo : null,
    assignedToName:
      typeof data.assignedToName === 'string' && data.assignedToName ? data.assignedToName : null,
    linkedEvidenceIds: Array.isArray(data.linkedEvidenceIds)
      ? data.linkedEvidenceIds.map((x) => String(x)).filter(Boolean)
      : [],
    resolutionSummary:
      typeof data.resolutionSummary === 'string' && data.resolutionSummary
        ? data.resolutionSummary
        : undefined,
    createdBy: String(data.createdBy ?? ''),
    updatedBy: String(data.updatedBy ?? ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
    resolvedAt: nullableTimestampToIso(data.resolvedAt),
  };
}

export interface ComplaintQueryFilters {
  search: string;
  status: ComplaintStatus | 'unresolved' | 'all';
  priority: ComplaintPriority | 'all';
  linkage: 'all' | 'linked' | 'unlinked';
}

export interface ComplaintPageResult {
  items: ComplaintRecord[];
  lastDocSnapshot: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function queryComplaintsPage(params: {
  workspaceId: string;
  filters: ComplaintQueryFilters;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<ComplaintPageResult> {
  const { workspaceId, filters, pageSize = 20, cursor = null } = params;
  if (isDemoWorkspace(workspaceId)) {
    let items = demoRepository.listComplaints({
      priority: filters.priority,
      search: filters.search,
    });
    if (filters.status === 'unresolved') {
      items = items.filter((c) => isComplaintUnresolved(c.status));
    } else if (filters.status !== 'all') {
      items = items.filter((c) => c.status === filters.status);
    }
    if (filters.linkage === 'linked') items = items.filter((c) => Boolean(c.transactionId));
    else if (filters.linkage === 'unlinked') items = items.filter((c) => !c.transactionId);
    return { items, lastDocSnapshot: null, hasMore: false };
  }
  const col = collection(db, 'workspaces', workspaceId, 'complaints');
  const boundedLimit = Math.max(1, Math.min(pageSize, 50));

  const constraints: QueryConstraint[] = [];
  if (filters.status === 'unresolved') {
    constraints.push(
      where('status', 'in', ['open', 'under_review', 'awaiting_customer', 'awaiting_business'])
    );
  } else if (filters.status !== 'all') {
    constraints.push(where('status', '==', filters.status));
  } else if (filters.priority !== 'all') {
    constraints.push(where('priority', '==', filters.priority));
  }

  if (filters.status !== 'unresolved') {
    constraints.push(orderBy('updatedAt', 'desc'));
  }
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(boundedLimit + 1));

  try {
    const snap = await getDocs(query(col, ...constraints));
    const hasMore = snap.docs.length > boundedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, boundedLimit) : snap.docs;

    let items = pageDocs.map((d) => mapComplaintDoc(workspaceId, d.id, d.data()));
    if (filters.status === 'unresolved') {
      items = items.sort((a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt));
    }
    if (filters.priority !== 'all') {
      items = items.filter((c) => c.priority === filters.priority);
    }
    if (filters.linkage === 'linked') {
      items = items.filter((c) => Boolean(c.transactionId));
    } else if (filters.linkage === 'unlinked') {
      items = items.filter((c) => !c.transactionId);
    }

    const qText = filters.search.trim().toLowerCase();
    if (qText) {
      items = items.filter(
        (c) =>
          c.title.toLowerCase().includes(qText) ||
          c.description.toLowerCase().includes(qText) ||
          (c.transactionReference ?? '').toLowerCase().includes(qText) ||
          (c.customerReference ?? '').toLowerCase().includes(qText)
      );
    }

    return {
      items,
      lastDocSnapshot: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/complaints`);
  }
}

export async function fetchComplaintsForTransaction(
  workspaceId: string,
  transactionId: string
): Promise<ComplaintRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listComplaints({ transactionId });
  }
  const col = collection(db, 'workspaces', workspaceId, 'complaints');
  try {
    const snap = await getDocs(
      query(
        col,
        where('transactionId', '==', transactionId),
        orderBy('updatedAt', 'desc'),
        limit(30)
      )
    );
    return snap.docs.map((d) => mapComplaintDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/complaints`);
  }
}

export async function fetchOpenComplaintsCount(workspaceId: string): Promise<number> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listComplaints().filter((c) => isComplaintUnresolved(c.status)).length;
  }
  const col = collection(db, 'workspaces', workspaceId, 'complaints');
  try {
    const snap = await getCountFromServer(
      query(
        col,
        where('status', 'in', ['open', 'under_review', 'awaiting_customer', 'awaiting_business'])
      )
    );
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/complaints`);
  }
}

export async function createComplaint(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  canAssign: boolean;
  assigneeName?: string | null;
  input: ComplaintFormInput;
}): Promise<ComplaintRecord> {
  const { workspaceId, actorUid, actorName, canAssign, assigneeName = null, input } = params;

  const check = validateComplaintInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] ?? 'Invalid complaint input.');
  }

  const assignedTo = input.assignedTo.trim() || null;
  if (assignedTo && !canAssign) {
    throw new Error('Only workspace owners, admins, or managers can assign complaints.');
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.createComplaint(input, actorUid, actorName);
  }

  const txId = input.transactionId.trim() || null;
  let txReference: string | undefined;
  let txCurrentUnresolved = 0;

  if (txId) {
    const txSnap = await getDoc(doc(db, 'workspaces', workspaceId, 'transactions', txId));
    if (!txSnap.exists()) {
      throw new Error('Selected transaction does not exist in this workspace.');
    }
    const txData = txSnap.data();
    txReference = String(txData.transactionReference ?? txId);
    txCurrentUnresolved = Number(txData.unresolvedComplaintCount ?? 0);
  }

  const complaintId = generateId('cmp');
  const evtId = generateId('evt');
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const complaintRef = doc(db, 'workspaces', workspaceId, 'complaints', complaintId);

  const payload: Record<string, unknown> = {
    id: complaintId,
    complaintId,
    workspaceId,
    transactionId: txId,
    title: input.title.trim().slice(0, 160),
    description: input.description.trim().slice(0, 2000),
    category: input.category,
    status: input.status,
    priority: input.priority,
    reportedAt: input.reportedAt.trim(),
    recordedAt: serverTimestamp(),
    assignedTo,
    assignedToName: assignedTo ? (assigneeName ?? 'Team Member').slice(0, 80) : null,
    linkedEvidenceIds: [],
    createdBy: actorUid,
    updatedBy: actorUid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    resolvedAt: isComplaintUnresolved(input.status) ? null : serverTimestamp(),
  };
  if (txReference) {
    payload.transactionReference = txReference.slice(0, 40);
  }
  if (input.customerReference.trim()) {
    payload.customerReference = input.customerReference.trim().slice(0, 80);
  }
  if (input.resolutionSummary.trim()) {
    payload.resolutionSummary = input.resolutionSummary.trim().slice(0, 1500);
  }

  const batch = writeBatch(db);
  batch.set(complaintRef, payload);

  if (txId && isComplaintUnresolved(input.status)) {
    batch.update(doc(db, 'workspaces', workspaceId, 'transactions', txId), {
      unresolvedComplaintCount: txCurrentUnresolved + 1,
      lastComplaintId: complaintId,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(txId ? { transactionId: txId, transactionReference: txReference } : {}),
    entityType: 'complaint',
    entityId: complaintId,
    eventType: 'complaint_created',
    summary: `Recorded ${input.priority} complaint "${payload.title as string}"${txReference ? ` on ${txReference}` : ' (unlinked)'}.`,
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
      `workspaces/${workspaceId}/complaints/${complaintId}`
    );
  }

  const created = await getDoc(complaintRef);
  if (!created.exists()) throw new Error('Complaint saved but could not be reloaded.');
  return mapComplaintDoc(workspaceId, created.id, created.data());
}

export async function updateComplaint(params: {
  workspaceId: string;
  existing: ComplaintRecord;
  actorUid: string;
  actorName: string;
  canAssign: boolean;
  assigneeName?: string | null;
  input: ComplaintFormInput;
}): Promise<ComplaintRecord> {
  const { workspaceId, existing, actorUid, actorName, canAssign, assigneeName = null, input } =
    params;

  const check = validateComplaintInput(input);
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] ?? 'Invalid complaint input.');
  }

  const nextAssignedTo = input.assignedTo.trim() || null;
  const assignmentChanged = nextAssignedTo !== existing.assignedTo;
  if (assignmentChanged && !canAssign) {
    throw new Error('Only workspace owners, admins, or managers can assign complaints.');
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.updateComplaint({
      complaintId: existing.id,
      patch: input,
      actorUid,
      actorName,
    });
  }

  const prevTxId = existing.transactionId;
  const nextTxId = input.transactionId.trim() || null;
  const prevUnresolved = isComplaintUnresolved(existing.status);
  const nextUnresolved = isComplaintUnresolved(input.status);

  let nextTxReference: string | undefined;
  let nextTxCount = 0;
  let prevTxCount = 0;

  if (nextTxId) {
    const nextTxSnap = await getDoc(doc(db, 'workspaces', workspaceId, 'transactions', nextTxId));
    if (!nextTxSnap.exists()) {
      throw new Error('Linked transaction does not exist in this workspace.');
    }
    const txData = nextTxSnap.data();
    nextTxReference = String(txData.transactionReference ?? nextTxId);
    nextTxCount = Number(txData.unresolvedComplaintCount ?? 0);
  }
  if (prevTxId && prevTxId !== nextTxId) {
    const prevTxSnap = await getDoc(doc(db, 'workspaces', workspaceId, 'transactions', prevTxId));
    if (prevTxSnap.exists()) {
      prevTxCount = Number(prevTxSnap.data().unresolvedComplaintCount ?? 0);
    }
  } else if (prevTxId) {
    prevTxCount = nextTxCount;
  }

  const complaintRef = doc(db, 'workspaces', workspaceId, 'complaints', existing.id);
  const batch = writeBatch(db);

  const patch: Record<string, unknown> = {
    transactionId: nextTxId,
    transactionReference: nextTxReference ? nextTxReference.slice(0, 40) : '',
    title: input.title.trim().slice(0, 160),
    description: input.description.trim().slice(0, 2000),
    category: input.category,
    status: input.status,
    priority: input.priority,
    reportedAt: input.reportedAt.trim(),
    customerReference: input.customerReference.trim().slice(0, 80),
    resolutionSummary: input.resolutionSummary.trim().slice(0, 1500),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
    resolvedAt: nextUnresolved
      ? null
      : existing.resolvedAt && !prevUnresolved
        ? existing.resolvedAt
        : serverTimestamp(),
  };

  if (assignmentChanged) {
    patch.assignedTo = nextAssignedTo;
    patch.assignedToName = nextAssignedTo ? (assigneeName ?? 'Team Member').slice(0, 80) : null;
  }

  batch.update(complaintRef, patch);

  // Maintain atomic single-step transaction.unresolvedComplaintCount sync
  if (prevTxId === nextTxId) {
    if (nextTxId && prevUnresolved !== nextUnresolved) {
      batch.update(doc(db, 'workspaces', workspaceId, 'transactions', nextTxId), {
        unresolvedComplaintCount: nextUnresolved ? nextTxCount + 1 : Math.max(0, nextTxCount - 1),
        lastComplaintId: existing.id,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  } else {
    if (prevTxId && prevUnresolved && prevTxCount > 0) {
      batch.update(doc(db, 'workspaces', workspaceId, 'transactions', prevTxId), {
        unresolvedComplaintCount: Math.max(0, prevTxCount - 1),
        lastComplaintId: existing.id,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
    if (nextTxId && nextUnresolved) {
      batch.update(doc(db, 'workspaces', workspaceId, 'transactions', nextTxId), {
        unresolvedComplaintCount: nextTxCount + 1,
        lastComplaintId: existing.id,
        updatedBy: actorUid,
        updatedAt: serverTimestamp(),
      });
    }
  }

  const evtId = generateId('evt');
  const eventType =
    existing.status !== input.status
      ? nextUnresolved
        ? 'complaint_status_changed'
        : 'complaint_resolved'
      : assignmentChanged
        ? 'complaint_assigned'
        : 'complaint_updated';

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(nextTxId ? { transactionId: nextTxId, transactionReference: nextTxReference } : {}),
    entityType: 'complaint',
    entityId: existing.id,
    eventType,
    summary:
      eventType === 'complaint_resolved'
        ? `Marked complaint "${patch.title as string}" ${input.status}.`
        : eventType === 'complaint_status_changed'
          ? `Updated complaint "${patch.title as string}" status to ${input.status.replace('_', ' ')}.`
          : eventType === 'complaint_assigned'
            ? `Updated complaint assignment for "${patch.title as string}".`
            : `Updated complaint details for "${patch.title as string}".`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/complaints/${existing.id}`
    );
  }

  const reloaded = await getDoc(complaintRef);
  if (!reloaded.exists()) throw new Error('Complaint updated but could not be reloaded.');
  return mapComplaintDoc(workspaceId, reloaded.id, reloaded.data());
}

export async function linkEvidenceToComplaint(params: {
  workspaceId: string;
  complaint: ComplaintRecord;
  evidenceId: string;
  actorUid: string;
  actorName: string;
}): Promise<ComplaintRecord> {
  const { workspaceId, complaint, evidenceId, actorUid, actorName } = params;
  if (complaint.linkedEvidenceIds.includes(evidenceId)) return complaint;
  if (complaint.linkedEvidenceIds.length >= 50) {
    throw new Error('Cannot attach more than 50 evidence files to a single complaint.');
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.linkComplaintEvidence(complaint.id, evidenceId, true);
  }

  const evSnap = await getDoc(doc(db, 'workspaces', workspaceId, 'evidence', evidenceId));
  if (!evSnap.exists()) {
    throw new Error('Selected evidence record does not exist in this workspace.');
  }

  const complaintRef = doc(db, 'workspaces', workspaceId, 'complaints', complaint.id);
  const evtId = generateId('evt');
  const batch = writeBatch(db);
  batch.update(complaintRef, {
    linkedEvidenceIds: [...complaint.linkedEvidenceIds, evidenceId],
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(complaint.transactionId
      ? {
          transactionId: complaint.transactionId,
          transactionReference: complaint.transactionReference,
        }
      : {}),
    entityType: 'complaint',
    entityId: complaint.id,
    eventType: 'complaint_evidence_linked',
    summary: `Linked ${String(evSnap.data().originalFileName ?? evidenceId)} to complaint "${complaint.title}".`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/complaints/${complaint.id}`
    );
  }

  const reloaded = await getDoc(complaintRef);
  return reloaded.exists()
    ? mapComplaintDoc(workspaceId, reloaded.id, reloaded.data())
    : { ...complaint, linkedEvidenceIds: [...complaint.linkedEvidenceIds, evidenceId] };
}

export async function unlinkEvidenceFromComplaint(params: {
  workspaceId: string;
  complaint: ComplaintRecord;
  evidenceId: string;
  actorUid: string;
  actorName: string;
}): Promise<ComplaintRecord> {
  const { workspaceId, complaint, evidenceId, actorUid, actorName } = params;
  if (!complaint.linkedEvidenceIds.includes(evidenceId)) return complaint;

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.linkComplaintEvidence(complaint.id, evidenceId, false);
  }

  const complaintRef = doc(db, 'workspaces', workspaceId, 'complaints', complaint.id);
  const evtId = generateId('evt');
  const batch = writeBatch(db);
  batch.update(complaintRef, {
    linkedEvidenceIds: complaint.linkedEvidenceIds.filter((id) => id !== evidenceId),
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(complaint.transactionId
      ? {
          transactionId: complaint.transactionId,
          transactionReference: complaint.transactionReference,
        }
      : {}),
    entityType: 'complaint',
    entityId: complaint.id,
    eventType: 'complaint_evidence_unlinked',
    summary: `Unlinked evidence ${evidenceId} from complaint "${complaint.title}".`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/complaints/${complaint.id}`
    );
  }

  const reloaded = await getDoc(complaintRef);
  return reloaded.exists()
    ? mapComplaintDoc(workspaceId, reloaded.id, reloaded.data())
    : {
        ...complaint,
        linkedEvidenceIds: complaint.linkedEvidenceIds.filter((id) => id !== evidenceId),
      };
}
