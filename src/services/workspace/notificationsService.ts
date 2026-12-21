import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { handleFirestoreError, OperationType } from '../firebase/firestore';
import { mapTransactionDoc } from '../transactions/transactionService';
import { mapEvidenceDoc } from '../evidence/evidenceService';
import { mapComplaintDoc } from '../intelligence/complaintService';
import { fetchWorkspaceChecklistOverview } from '../checklists/checklistService';
import { fetchWorkspaceInvitations } from './teamService';
import {
  buildWorkspaceNotifications,
  type WorkspaceNotificationItem,
} from '../../utils/notifications';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export async function fetchWorkspaceNotifications(params: {
  workspaceId: string;
  canInspectInvitations: boolean;
}): Promise<WorkspaceNotificationItem[]> {
  const { workspaceId, canInspectInvitations } = params;

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.getNotifications();
  }

  try {
    const [txRes, evRes, cmpRes, chkRes, invRes] = await Promise.allSettled([
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'transactions'),
          where('isArchived', '==', false),
          orderBy('updatedAt', 'desc'),
          limit(100)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'evidence'),
          where('isArchived', '==', false),
          orderBy('uploadedAt', 'desc'),
          limit(150)
        )
      ),
      getDocs(
        query(
          collection(db, 'workspaces', workspaceId, 'complaints'),
          orderBy('updatedAt', 'desc'),
          limit(100)
        )
      ),
      fetchWorkspaceChecklistOverview(workspaceId),
      canInspectInvitations ? fetchWorkspaceInvitations(workspaceId) : Promise.resolve([]),
    ]);

    const transactions =
      txRes.status === 'fulfilled'
        ? txRes.value.docs.map((d) => mapTransactionDoc(workspaceId, d.id, d.data()))
        : [];
    const evidence =
      evRes.status === 'fulfilled'
        ? evRes.value.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()))
        : [];
    const complaints =
      cmpRes.status === 'fulfilled'
        ? cmpRes.value.docs.map((d) => mapComplaintDoc(workspaceId, d.id, d.data()))
        : [];
    const checklistGaps =
      chkRes.status === 'fulfilled'
        ? chkRes.value.transactionsWithMissingRequired.map((entry) => ({
            transaction: entry.transaction,
            missingRequiredCount: entry.progress.missingRequiredCount,
            uninitialized: entry.items.length === 0,
          }))
        : [];
    const invitations = invRes.status === 'fulfilled' ? invRes.value : [];

    return buildWorkspaceNotifications({
      transactions,
      evidence,
      complaints,
      checklistGaps,
      invitations,
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/notifications`);
    throw error;
  }
}
