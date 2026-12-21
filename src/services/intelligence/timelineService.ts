import { collection, getDocs, limit, orderBy, query, where } from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { OperationType, handleFirestoreError, timestampToIso } from '../firebase/firestore';
import type { TimelineEvent } from '../../types/intelligence';
import type { TransactionRecord, WorkspaceActivityEvent } from '../../types/transaction';
import { buildTransactionTimelineEvents } from '../../utils/transactionTimeline';
import { getTransactionChecklist } from '../checklists/checklistService';
import { fetchEvidenceForTransaction } from '../evidence/evidenceService';
import {
  fetchTransactionActivityEvents,
  getTransactionById,
  mapTransactionDoc,
} from '../transactions/transactionService';
import { fetchComplaintsForTransaction } from './complaintService';
import { fetchRelationshipsForTransaction } from './relationshipService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export async function fetchTransactionTimeline(
  workspaceId: string,
  transactionId: string
): Promise<TimelineEvent[]> {
  const [transaction, activityEvents, linkedEvidence, checklistItems, complaints, relationships] =
    await Promise.all([
      getTransactionById(workspaceId, transactionId),
      fetchTransactionActivityEvents(workspaceId, transactionId).catch(() => []),
      fetchEvidenceForTransaction(workspaceId, transactionId).catch(() => []),
      getTransactionChecklist(workspaceId, transactionId).catch(() => []),
      fetchComplaintsForTransaction(workspaceId, transactionId).catch(() => []),
      fetchRelationshipsForTransaction(workspaceId, transactionId).catch(() => []),
    ]);

  return buildTransactionTimelineEvents({
    transaction,
    activityEvents,
    linkedEvidence,
    checklistItems,
    complaints,
    relationships,
  });
}

export interface WorkspaceTimelineOverview {
  recentTransactions: TransactionRecord[];
  workspaceEvents: WorkspaceActivityEvent[];
}

export async function fetchWorkspaceTimelineOverview(
  workspaceId: string
): Promise<WorkspaceTimelineOverview> {
  if (isDemoWorkspace(workspaceId)) {
    return {
      recentTransactions: demoRepository.queryTransactions({ archivedScope: 'active' }).items,
      workspaceEvents: demoRepository.listActivity(50),
    };
  }
  try {
    const [txSnap, evtSnap] = await Promise.all([
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('isArchived', '==', false),
          orderBy('updatedAt', 'desc'),
          limit(15)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'activityEvents'),
          orderBy('createdAt', 'desc'),
          limit(30)
        )
      ),
    ]);

    const recentTransactions = txSnap.docs.map((d) =>
      mapTransactionDoc(workspaceId, d.id, d.data())
    );
    const workspaceEvents: WorkspaceActivityEvent[] = evtSnap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        transactionId:
          typeof data.transactionId === 'string' && data.transactionId
            ? data.transactionId
            : undefined,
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
    });

    return { recentTransactions, workspaceEvents };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/activityEvents`);
  }
}
