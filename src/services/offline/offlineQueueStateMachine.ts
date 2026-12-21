import type { OfflineEvidenceDraft, OfflineSyncStatus } from '../../types/offline';
import {
  assertValidOfflineTransition,
  draftBelongsToContext,
  isOfflineStatusSyncable,
} from '../../utils/offlineEvidenceValidation';

export interface OfflineQueueSummary {
  totalCount: number;
  pendingCount: number;
  draftCount: number;
  queuedCount: number;
  uploadingCount: number;
  retryPendingCount: number;
  conflictCount: number;
  failedCount: number;
  requiresReauthCount: number;
  syncedCount: number;
  pendingBytes: number;
}

export function transitionDraftStatus(
  draft: OfflineEvidenceDraft,
  nextStatus: OfflineSyncStatus,
  patch: Partial<OfflineEvidenceDraft> = {},
  nowIso = new Date().toISOString()
): OfflineEvidenceDraft {
  assertValidOfflineTransition(draft.status, nextStatus);
  return {
    ...draft,
    ...patch,
    status: nextStatus,
    updatedAt: nowIso,
  };
}

export function selectSyncEligibleDrafts(params: {
  drafts: OfflineEvidenceDraft[];
  ownerUid: string;
  workspaceId: string;
  nowMs?: number;
  ignoreBackoff?: boolean;
}): OfflineEvidenceDraft[] {
  const { drafts, ownerUid, workspaceId, nowMs = Date.now(), ignoreBackoff = false } = params;
  return drafts
    .filter((d) => {
      if (!draftBelongsToContext(d, ownerUid, workspaceId)) return false;
      if (!isOfflineStatusSyncable(d.status)) return false;
      if (d.status === 'retry_pending' && !ignoreBackoff && d.nextRetryAt) {
        const retryMs = Date.parse(d.nextRetryAt);
        if (Number.isFinite(retryMs) && retryMs > nowMs) {
          return false;
        }
      }
      return true;
    })
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
}

export function summarizeOfflineQueue(drafts: OfflineEvidenceDraft[]): OfflineQueueSummary {
  let draftCount = 0;
  let queuedCount = 0;
  let uploadingCount = 0;
  let retryPendingCount = 0;
  let conflictCount = 0;
  let failedCount = 0;
  let requiresReauthCount = 0;
  let syncedCount = 0;
  let pendingBytes = 0;

  for (const d of drafts) {
    if (d.status !== 'synced') {
      pendingBytes += d.fileSizeBytes;
    }
    switch (d.status) {
      case 'local_draft':
        draftCount += 1;
        break;
      case 'queued':
        queuedCount += 1;
        break;
      case 'uploading':
      case 'uploaded':
      case 'server_processing':
        uploadingCount += 1;
        break;
      case 'retry_pending':
        retryPendingCount += 1;
        break;
      case 'conflict':
        conflictCount += 1;
        break;
      case 'failed':
        failedCount += 1;
        break;
      case 'requires_reauthentication':
        requiresReauthCount += 1;
        break;
      case 'synced':
        syncedCount += 1;
        break;
    }
  }

  return {
    totalCount: drafts.length,
    pendingCount: drafts.length - syncedCount,
    draftCount,
    queuedCount,
    uploadingCount,
    retryPendingCount,
    conflictCount,
    failedCount,
    requiresReauthCount,
    syncedCount,
    pendingBytes,
  };
}

/**
 * In-tab mutex lock keyed by `${ownerUid}:${workspaceId}` preventing overlapping sync loops.
 */
export class SyncRunMutex {
  private activeKeys = new Set<string>();

  tryAcquire(ownerUid: string, workspaceId: string): boolean {
    const key = `${ownerUid}:${workspaceId}`;
    if (this.activeKeys.has(key)) return false;
    this.activeKeys.add(key);
    return true;
  }

  release(ownerUid: string, workspaceId: string): void {
    this.activeKeys.delete(`${ownerUid}:${workspaceId}`);
  }

  isLocked(ownerUid: string, workspaceId: string): boolean {
    return this.activeKeys.has(`${ownerUid}:${workspaceId}`);
  }
}
