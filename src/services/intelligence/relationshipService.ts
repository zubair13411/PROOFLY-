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
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { OperationType, handleFirestoreError, timestampToIso } from '../firebase/firestore';
import type {
  EvidenceRelationshipRecord,
  EvidenceRelationshipType,
  RelationshipStatus,
  RelationshipTargetType,
} from '../../types/intelligence';
import {
  buildRelationshipId,
  validateRelationshipCreation,
} from '../../utils/relationshipValidation';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function mapRelationshipDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): EvidenceRelationshipRecord {
  return {
    id: String(data.id ?? id),
    relationshipId: String(data.relationshipId ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    sourceEvidenceId: String(data.sourceEvidenceId ?? ''),
    targetType: (data.targetType as RelationshipTargetType) ?? 'transaction',
    targetId: String(data.targetId ?? ''),
    relationshipType: (data.relationshipType as EvidenceRelationshipType) ?? 'supports',
    relationshipStatus: (data.relationshipStatus as RelationshipStatus) ?? 'confirmed',
    notes: typeof data.notes === 'string' && data.notes ? data.notes : undefined,
    createdBy: String(data.createdBy ?? ''),
    updatedBy: String(data.updatedBy ?? ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function fetchWorkspaceRelationships(params: {
  workspaceId: string;
  statusFilter?: RelationshipStatus | 'all';
  maxItems?: number;
}): Promise<EvidenceRelationshipRecord[]> {
  const { workspaceId, statusFilter = 'confirmed', maxItems = 50 } = params;
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listRelationships({ status: statusFilter }).slice(0, maxItems);
  }
  const col = collection(db, 'workspaces', workspaceId, 'evidenceRelationships');
  const boundedLimit = Math.max(1, Math.min(maxItems, 60));

  try {
    const q =
      statusFilter === 'all'
        ? query(col, orderBy('createdAt', 'desc'), limit(boundedLimit))
        : query(
            col,
            where('relationshipStatus', '==', statusFilter),
            orderBy('createdAt', 'desc'),
            limit(boundedLimit)
          );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapRelationshipDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/evidenceRelationships`
    );
  }
}

export async function fetchConfirmedRelationshipsCount(workspaceId: string): Promise<number> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listRelationships({ status: 'confirmed' }).length;
  }
  const col = collection(db, 'workspaces', workspaceId, 'evidenceRelationships');
  try {
    const snap = await getCountFromServer(
      query(col, where('relationshipStatus', '==', 'confirmed'))
    );
    return snap.data().count;
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/evidenceRelationships`
    );
  }
}

export async function fetchRelationshipsForEvidence(
  workspaceId: string,
  evidenceId: string
): Promise<EvidenceRelationshipRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository
      .listRelationships({ status: 'all' })
      .filter(
        (r) =>
          r.relationshipStatus !== 'archived' &&
          (r.sourceEvidenceId === evidenceId || r.targetId === evidenceId)
      );
  }
  const col = collection(db, 'workspaces', workspaceId, 'evidenceRelationships');
  try {
    const [asSourceSnap, asTargetSnap] = await Promise.all([
      getDocs(
        query(col, where('sourceEvidenceId', '==', evidenceId), orderBy('createdAt', 'desc'), limit(35))
      ),
      getDocs(
        query(
          col,
          where('targetId', '==', evidenceId),
          where('relationshipStatus', 'in', ['confirmed', 'suggested']),
          limit(25)
        )
      ),
    ]);

    const merged = new Map<string, EvidenceRelationshipRecord>();
    for (const d of [...asSourceSnap.docs, ...asTargetSnap.docs]) {
      const rec = mapRelationshipDoc(workspaceId, d.id, d.data());
      if (rec.relationshipStatus !== 'archived') {
        merged.set(rec.id, rec);
      }
    }
    return Array.from(merged.values());
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/evidenceRelationships`
    );
  }
}

export async function fetchRelationshipsForTransaction(
  workspaceId: string,
  transactionId: string
): Promise<EvidenceRelationshipRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository
      .listRelationships({ targetId: transactionId, status: 'all' })
      .filter((r) => r.relationshipStatus === 'confirmed' || r.relationshipStatus === 'suggested');
  }
  const col = collection(db, 'workspaces', workspaceId, 'evidenceRelationships');
  try {
    const snap = await getDocs(
      query(
        col,
        where('targetId', '==', transactionId),
        where('relationshipStatus', 'in', ['confirmed', 'suggested']),
        limit(40)
      )
    );
    return snap.docs.map((d) => mapRelationshipDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/evidenceRelationships`
    );
  }
}

export async function createEvidenceRelationship(params: {
  workspaceId: string;
  sourceEvidenceId: string;
  targetType: RelationshipTargetType;
  targetId: string;
  relationshipType: EvidenceRelationshipType;
  relationshipStatus?: 'suggested' | 'confirmed';
  notes?: string;
  actorUid: string;
  actorName: string;
}): Promise<EvidenceRelationshipRecord> {
  const {
    workspaceId,
    sourceEvidenceId,
    targetType,
    targetId,
    relationshipType,
    relationshipStatus = 'confirmed',
    notes,
    actorUid,
    actorName,
  } = params;

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.createRelationship({
      sourceEvidenceId,
      targetType,
      targetId,
      relationshipType,
      status: relationshipStatus,
      notes,
      actorUid,
    });
  }

  const sourceRef = doc(db, 'workspaces', workspaceId, 'evidence', sourceEvidenceId);
  const targetCollection =
    targetType === 'transaction'
      ? 'transactions'
      : targetType === 'evidence'
        ? 'evidence'
        : 'complaints';
  const targetRef = doc(db, 'workspaces', workspaceId, targetCollection, targetId);

  const [sourceSnap, targetSnap, existingForSource] = await Promise.all([
    getDoc(sourceRef),
    getDoc(targetRef),
    fetchRelationshipsForEvidence(workspaceId, sourceEvidenceId),
  ]);

  if (!sourceSnap.exists()) {
    throw new Error('Source evidence record does not exist in this workspace.');
  }
  if (!targetSnap.exists()) {
    throw new Error(`Target ${targetType} does not exist in this workspace.`);
  }

  const sourceData = sourceSnap.data();
  const targetData = targetSnap.data();

  const check = validateRelationshipCreation({
    workspaceId,
    sourceWorkspaceId: String(sourceData.workspaceId ?? ''),
    targetWorkspaceId: String(targetData.workspaceId ?? ''),
    sourceEvidenceId,
    targetType,
    targetId,
    relationshipType,
    sourceArchived: Boolean(sourceData.isArchived),
    targetArchived: Boolean(targetData.isArchived),
    notes,
    existingRelationships: existingForSource,
  });

  if (!check.valid) {
    throw new Error(check.error ?? 'Invalid evidence relationship.');
  }

  const relId = buildRelationshipId({
    sourceEvidenceId,
    targetType,
    targetId,
    relationshipType,
  });
  const relRef = doc(db, 'workspaces', workspaceId, 'evidenceRelationships', relId);
  const existingDocSnap = await getDoc(relRef);

  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');
  const batch = writeBatch(db);

  if (existingDocSnap.exists()) {
    // Reactivate an archived/rejected matching edge rather than creating duplicates
    batch.update(relRef, {
      relationshipStatus,
      ...(notes !== undefined ? { notes: notes.trim().slice(0, 500) } : {}),
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  } else {
    batch.set(relRef, {
      id: relId,
      relationshipId: relId,
      workspaceId,
      sourceEvidenceId,
      targetType,
      targetId,
      relationshipType,
      relationshipStatus,
      ...(notes?.trim() ? { notes: notes.trim().slice(0, 500) } : {}),
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(targetType === 'transaction' ? { transactionId: targetId } : {}),
    entityType: 'relationship',
    entityId: relId,
    eventType: 'relationship_created',
    summary: `Linked evidence ${String(sourceData.originalFileName ?? sourceEvidenceId)} (${relationshipType.replace('_', ' ')}) to ${targetType} ${targetId}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `workspaces/${workspaceId}/evidenceRelationships/${relId}`
    );
  }

  const reloaded = await getDoc(relRef);
  if (!reloaded.exists()) {
    throw new Error('Relationship saved but could not be reloaded.');
  }
  return mapRelationshipDoc(workspaceId, reloaded.id, reloaded.data());
}

export async function updateRelationshipStatus(params: {
  workspaceId: string;
  relationship: EvidenceRelationshipRecord;
  nextStatus: Extract<RelationshipStatus, 'confirmed' | 'rejected' | 'archived'>;
  actorUid: string;
  actorName: string;
}): Promise<EvidenceRelationshipRecord> {
  const { workspaceId, relationship, nextStatus, actorUid, actorName } = params;
  if (isDemoWorkspace(workspaceId)) {
    demoRepository.updateRelationshipStatus(relationship.id, nextStatus, actorUid);
    return { ...relationship, relationshipStatus: nextStatus };
  }
  const relRef = doc(db, 'workspaces', workspaceId, 'evidenceRelationships', relationship.id);
  const evtId = generateId('evt');
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';

  const batch = writeBatch(db);
  batch.update(relRef, {
    relationshipStatus: nextStatus,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(relationship.targetType === 'transaction' ? { transactionId: relationship.targetId } : {}),
    entityType: 'relationship',
    entityId: relationship.id,
    eventType: nextStatus === 'archived' ? 'relationship_archived' : 'relationship_created',
    summary: `Marked evidence relationship (${relationship.relationshipType.replace('_', ' ')}) as ${nextStatus}.`,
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
      `workspaces/${workspaceId}/evidenceRelationships/${relationship.id}`
    );
  }

  const reloaded = await getDoc(relRef);
  return reloaded.exists()
    ? mapRelationshipDoc(workspaceId, reloaded.id, reloaded.data())
    : { ...relationship, relationshipStatus: nextStatus };
}
