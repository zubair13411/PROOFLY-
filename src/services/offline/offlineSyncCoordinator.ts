import type {
  EvidenceCategory,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
} from '../../types/evidence';
import type {
  OfflineCaptureMode,
  OfflineConflictDetails,
  OfflineConflictResolutionChoice,
  OfflineEvidenceDraft,
  OfflineStorageQuotaInfo,
  OfflineSyncBatchResult,
  OfflineSyncReconcileRequest,
  OfflineSyncReconcileResponse,
  OfflineTransactionSnapshot,
} from '../../types/offline';
import { sanitizeReferenceIdentifiers } from '../../utils/evidenceValidation';
import {
  OFFLINE_DEFAULT_MAX_RETRY_ATTEMPTS,
  classifySyncErrorToStatus,
  computeRetryBackoffMs,
  draftBelongsToContext,
  generateOfflineClientId,
  isOfflineStatusEditable,
  validateOfflineCaptureInput,
} from '../../utils/offlineEvidenceValidation';
import { auth } from '../firebase/firebase';
import {
  EvidenceUploadHttpError,
  reconcileOfflineUploadOnServer,
  uploadEvidenceFile,
} from '../evidence/evidenceService';
import {
  computeArrayBufferSha256Hex,
  createIndexedDbAdapter,
  estimateOfflineStorageQuota,
  validateDraftBinaryIntegrity,
  type OfflineStorageAdapter,
} from './offlineDb';
import {
  SyncRunMutex,
  selectSyncEligibleDrafts,
  summarizeOfflineQueue,
  transitionDraftStatus,
} from './offlineQueueStateMachine';

export interface OfflineSyncGateway {
  isAuthenticated(): boolean;
  isOnline(): boolean;
  reconcile(req: OfflineSyncReconcileRequest): Promise<OfflineSyncReconcileResponse>;
  upload(params: {
    draft: OfflineEvidenceDraft;
    file: File;
    onProgress?: (percent: number, stage: 'hashing' | 'uploading' | 'saving') => void;
    onTaskCreated?: (cancelFn: () => void) => void;
  }): Promise<EvidenceRecord>;
}

export function createProductionOfflineSyncGateway(): OfflineSyncGateway {
  return {
    isAuthenticated: () => Boolean(auth.currentUser && auth.currentUser.emailVerified),
    isOnline: () => (typeof navigator !== 'undefined' ? navigator.onLine : true),
    reconcile: (req) => reconcileOfflineUploadOnServer(req),
    upload: ({ draft, file, onProgress, onTaskCreated }) =>
      uploadEvidenceFile({
        workspaceId: draft.workspaceId,
        actorUid: draft.ownerUid,
        actorName: draft.actorName,
        input: {
          file,
          category: draft.category,
          description: draft.description,
          documentDate: draft.documentDate,
          transactionIds: draft.transactionIds,
          referenceIdentifiers: draft.referenceIdentifiers,
          clientRequestId: draft.clientRequestId,
          localSha256: draft.localSha256,
          capturedOfflineAt: draft.capturedAt,
        },
        onProgress,
        onTaskCreated,
      }),
  };
}

export interface OfflineCoordinatorDeps {
  storage?: OfflineStorageAdapter;
  gateway?: OfflineSyncGateway;
  estimateQuota?: () => Promise<OfflineStorageQuotaInfo>;
  now?: () => Date;
  random?: () => number;
  mutex?: SyncRunMutex;
}

const defaultMutex = new SyncRunMutex();
const defaultBrowserStorage = createIndexedDbAdapter();

function resolveDeps(deps?: OfflineCoordinatorDeps) {
  return {
    storage: deps?.storage ?? defaultBrowserStorage,
    gateway: deps?.gateway ?? createProductionOfflineSyncGateway(),
    estimateQuota: deps?.estimateQuota ?? estimateOfflineStorageQuota,
    now: deps?.now ?? (() => new Date()),
    random: deps?.random ?? Math.random,
    mutex: deps?.mutex ?? defaultMutex,
  };
}

export async function captureOfflineEvidence(
  params: {
    ownerUid: string;
    ownerEmail: string;
    actorName: string;
    workspaceId: string;
    workspaceName: string;
    canUpload: boolean;
    file: File;
    captureMode?: OfflineCaptureMode;
    category: EvidenceCategory;
    description: string;
    documentDate?: string;
    transactionIds?: string[];
    transactionReferences?: string[];
    referenceIdentifiers?: EvidenceReferenceIdentifiers;
    saveAsDraftOnly?: boolean;
  },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft> {
  if (!params.canUpload) {
    throw new Error('Your workspace role does not allow capturing or uploading evidence.');
  }
  if (!params.ownerUid || !params.workspaceId) {
    throw new Error('Sign in and select an active workspace before capturing offline evidence.');
  }

  const { storage, estimateQuota, now } = resolveDeps(deps);
  const existing = (await storage.listDraftsByWorkspace(params.workspaceId)).filter((d) =>
    draftBelongsToContext(d, params.ownerUid, params.workspaceId)
  );
  const summary = summarizeOfflineQueue(existing);
  const quota = await estimateQuota();

  const cleanRefs = sanitizeReferenceIdentifiers(params.referenceIdentifiers);
  const uniqueTxIds = Array.from(new Set((params.transactionIds ?? []).filter(Boolean)));
  const uniqueTxRefs = Array.from(new Set((params.transactionReferences ?? []).filter(Boolean)));

  const validation = validateOfflineCaptureInput({
    file: {
      name: params.file.name,
      size: params.file.size,
      type: params.file.type,
    },
    category: params.category,
    description: params.description,
    documentDate: params.documentDate,
    transactionIds: uniqueTxIds,
    referenceIdentifiers: cleanRefs,
    currentWorkspaceItemCount: summary.pendingCount,
    currentWorkspaceTotalBytes: summary.pendingBytes,
    quotaAvailableBytes: quota.availableBytes,
  });

  if (!validation.valid) {
    throw new Error(validation.error ?? 'Offline evidence capture input is invalid.');
  }

  const buffer = await params.file.arrayBuffer();
  const localSha256 = await computeArrayBufferSha256Hex(buffer);
  const nowIso = now().toISOString();
  const localId = generateOfflineClientId('off');
  const clientRequestId = generateOfflineClientId('req');
  const blobKey = generateOfflineClientId('blob');

  const binaryRecord = {
    blobKey,
    ownerUid: params.ownerUid,
    workspaceId: params.workspaceId,
    fileName: params.file.name,
    contentType: validation.canonicalContentType ?? 'application/octet-stream',
    fileSizeBytes: buffer.byteLength,
    localSha256,
    data: buffer,
    createdAt: nowIso,
  };

  const draft: OfflineEvidenceDraft = {
    localId,
    clientRequestId,
    workspaceId: params.workspaceId,
    workspaceName: params.workspaceName,
    ownerUid: params.ownerUid,
    ownerEmail: params.ownerEmail,
    actorName: params.actorName.trim() || 'Member',
    captureMode: params.captureMode ?? 'file_upload',
    blobKey,
    fileName: params.file.name,
    safeFileName: validation.safeFileName ?? params.file.name,
    contentType: validation.canonicalContentType ?? 'application/octet-stream',
    fileExtension: validation.fileExtension ?? '',
    fileSizeBytes: buffer.byteLength,
    localSha256,
    category: params.category,
    description: params.description.trim(),
    documentDate: params.documentDate?.trim() || undefined,
    transactionIds: uniqueTxIds,
    transactionReferences: uniqueTxRefs,
    referenceIdentifiers: cleanRefs,
    status: params.saveAsDraftOnly ? 'local_draft' : 'queued',
    attemptCount: 0,
    maxAttempts: OFFLINE_DEFAULT_MAX_RETRY_ATTEMPTS,
    nextRetryAt: null,
    lastAttemptAt: null,
    lastError: null,
    lastErrorCode: null,
    conflict: null,
    allowDuplicateUpload: false,
    syncedEvidenceId: null,
    syncedRecord: null,
    idempotentReplay: false,
    capturedAt: nowIso,
    updatedAt: nowIso,
    syncedAt: null,
  };

  await storage.putBinary(binaryRecord);
  try {
    await storage.putDraft(draft);
  } catch (err) {
    await storage.deleteBinary(blobKey).catch(() => {});
    throw err;
  }

  return draft;
}

export async function listWorkspaceOfflineDrafts(
  ownerUid: string,
  workspaceId: string,
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft[]> {
  if (!ownerUid || !workspaceId) return [];
  const { storage } = resolveDeps(deps);
  const list = await storage.listDraftsByWorkspace(workspaceId);
  return list
    .filter((d) => draftBelongsToContext(d, ownerUid, workspaceId))
    .sort((a, b) => b.capturedAt.localeCompare(a.capturedAt));
}

function maskCrossAccountEmail(email: string, uid: string): string {
  const trimmed = (email || '').trim();
  const atIdx = trimmed.indexOf('@');
  if (atIdx > 0 && atIdx < trimmed.length - 1) {
    const local = trimmed.slice(0, atIdx);
    const domain = trimmed.slice(atIdx + 1);
    const maskedLocal = local.length <= 2 ? `${local[0]}***` : `${local.slice(0, 2)}***`;
    const dotIdx = domain.lastIndexOf('.');
    const domainName = dotIdx > 0 ? domain.slice(0, dotIdx) : domain;
    const tld = dotIdx > 0 ? domain.slice(dotIdx) : '';
    const maskedDomain = domainName ? `${domainName[0]}***${tld}` : '***';
    return `${maskedLocal}@${maskedDomain}`;
  }
  const safeUid = (uid || '').trim();
  return safeUid ? `account-${safeUid.slice(0, 6)}…` : 'another PROOFLY account';
}

export async function listCrossAccountPendingDrafts(
  currentUid: string,
  deps?: OfflineCoordinatorDeps
): Promise<Array<{ ownerUid: string; ownerEmail: string; accountHint: string; workspaceId: string; count: number }>> {
  const { storage } = resolveDeps(deps);
  const all = await storage.listAllDrafts();
  const buckets = new Map<
    string,
    { ownerUid: string; ownerEmail: string; accountHint: string; workspaceId: string; count: number }
  >();
  for (const d of all) {
    if (d.ownerUid === currentUid || d.status === 'synced') continue;
    const key = `${d.ownerUid}:${d.workspaceId}`;
    const existing = buckets.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      const hint = maskCrossAccountEmail(d.ownerEmail, d.ownerUid);
      buckets.set(key, {
        ownerUid: d.ownerUid,
        ownerEmail: hint,
        accountHint: hint,
        workspaceId: d.workspaceId,
        count: 1,
      });
    }
  }
  return Array.from(buckets.values());
}

export async function updateOfflineDraftMetadata(
  params: {
    ownerUid: string;
    workspaceId: string;
    localId: string;
    category: EvidenceCategory;
    description: string;
    documentDate?: string;
    transactionIds?: string[];
    transactionReferences?: string[];
    referenceIdentifiers?: EvidenceReferenceIdentifiers;
    queueForSync?: boolean;
  },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft> {
  const { storage, now } = resolveDeps(deps);
  const existing = await storage.getDraft(params.localId);
  if (!existing || !draftBelongsToContext(existing, params.ownerUid, params.workspaceId)) {
    throw new Error('Offline draft was not found for the active account and workspace.');
  }
  if (!isOfflineStatusEditable(existing.status)) {
    throw new Error(`Draft in '${existing.status}' state cannot be edited right now.`);
  }

  const cleanRefs = sanitizeReferenceIdentifiers(params.referenceIdentifiers);
  const uniqueTxIds = Array.from(new Set((params.transactionIds ?? []).filter(Boolean)));
  const uniqueTxRefs = Array.from(new Set((params.transactionReferences ?? []).filter(Boolean)));

  const validation = validateOfflineCaptureInput({
    file: {
      name: existing.fileName,
      size: existing.fileSizeBytes,
      type: existing.contentType,
    },
    category: params.category,
    description: params.description,
    documentDate: params.documentDate,
    transactionIds: uniqueTxIds,
    referenceIdentifiers: cleanRefs,
  });
  if (!validation.valid) {
    throw new Error(validation.error ?? 'Updated offline draft metadata is invalid.');
  }

  const nextStatus = params.queueForSync ? 'queued' : existing.status;
  const nowIso = now().toISOString();
  const updated = transitionDraftStatus(
    existing,
    nextStatus,
    {
      category: params.category,
      description: params.description.trim(),
      documentDate: params.documentDate?.trim() || undefined,
      transactionIds: uniqueTxIds,
      transactionReferences: uniqueTxRefs,
      referenceIdentifiers: cleanRefs,
      lastError: params.queueForSync ? null : existing.lastError,
      lastErrorCode: params.queueForSync ? null : existing.lastErrorCode,
      nextRetryAt: params.queueForSync ? null : existing.nextRetryAt,
    },
    nowIso
  );

  await storage.putDraft(updated);
  return updated;
}

export async function queueOfflineDraftForSync(
  params: { ownerUid: string; workspaceId: string; localId: string },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft> {
  const { storage, now } = resolveDeps(deps);
  const existing = await storage.getDraft(params.localId);
  if (!existing || !draftBelongsToContext(existing, params.ownerUid, params.workspaceId)) {
    throw new Error('Offline draft was not found in this workspace.');
  }
  if (existing.status === 'synced') {
    return existing;
  }
  const updated = transitionDraftStatus(
    existing,
    'queued',
    {
      nextRetryAt: null,
      lastError: null,
      lastErrorCode: null,
    },
    now().toISOString()
  );
  await storage.putDraft(updated);
  return updated;
}

export async function deleteOfflineDraft(
  params: { ownerUid: string; workspaceId: string; localId: string },
  deps?: OfflineCoordinatorDeps
): Promise<void> {
  const { storage } = resolveDeps(deps);
  const existing = await storage.getDraft(params.localId);
  if (!existing || !draftBelongsToContext(existing, params.ownerUid, params.workspaceId)) {
    throw new Error('Offline draft was not found in this workspace.');
  }
  if (existing.status === 'uploading') {
    throw new Error('Cancel the active upload before deleting this offline draft.');
  }
  await storage.deleteDraft(existing.localId);
  await storage.deleteBinary(existing.blobKey).catch(() => {});
}

export async function purgeSyncedOfflineDrafts(
  params: { ownerUid: string; workspaceId: string },
  deps?: OfflineCoordinatorDeps
): Promise<number> {
  const { storage } = resolveDeps(deps);
  const drafts = await listWorkspaceOfflineDrafts(params.ownerUid, params.workspaceId, deps);
  let removed = 0;
  for (const draft of drafts) {
    if (draft.status === 'synced') {
      await storage.deleteDraft(draft.localId);
      await storage.deleteBinary(draft.blobKey).catch(() => {});
      removed += 1;
    }
  }
  return removed;
}

export async function verifyOfflineDraftLocalBlob(
  params: { ownerUid: string; workspaceId: string; localId: string },
  deps?: OfflineCoordinatorDeps
): Promise<{ valid: boolean; reason?: string }> {
  const { storage } = resolveDeps(deps);
  const draft = await storage.getDraft(params.localId);
  if (!draft || !draftBelongsToContext(draft, params.ownerUid, params.workspaceId)) {
    return { valid: false, reason: 'Offline draft does not exist for this workspace.' };
  }
  const binary = await storage.getBinary(draft.blobKey);
  return validateDraftBinaryIntegrity(draft, binary);
}

export async function syncSingleOfflineDraft(
  params: {
    ownerUid: string;
    workspaceId: string;
    localId: string;
    canUpload: boolean;
    onUploadProgress?: (percent: number, stage: 'hashing' | 'uploading' | 'saving') => void;
    onCancelHandle?: (cancelFn: () => void) => void;
  },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft> {
  const { storage, gateway, now, random } = resolveDeps(deps);
  const draft = await storage.getDraft(params.localId);
  if (!draft || !draftBelongsToContext(draft, params.ownerUid, params.workspaceId)) {
    throw new Error('Offline draft was not found for the signed-in account and workspace.');
  }

  if (draft.status === 'synced') {
    return draft;
  }

  const nowIso = now().toISOString();

  if (!params.canUpload) {
    const blocked = transitionDraftStatus(
      draft,
      'conflict',
      {
        lastAttemptAt: nowIso,
        lastError: 'Your current workspace role lacks upload permission (evidence:upload).',
        lastErrorCode: 'INSUFFICIENT_ROLE_PERMISSION',
        conflict: {
          reason: 'permission_revoked',
          detectedAt: nowIso,
          message: 'Your role in this workspace can no longer upload evidence.',
          recommendedAction: 'keep_remote',
        },
      },
      nowIso
    );
    await storage.putDraft(blocked);
    return blocked;
  }

  if (!gateway.isAuthenticated()) {
    const reauth = transitionDraftStatus(
      draft,
      'requires_reauthentication',
      {
        lastAttemptAt: nowIso,
        lastError: 'Your authenticated session expired while offline. Sign in again to resume syncing.',
        lastErrorCode: 'UNAUTHENTICATED',
      },
      nowIso
    );
    await storage.putDraft(reauth);
    return reauth;
  }

  if (!gateway.isOnline()) {
    const retryDelay = computeRetryBackoffMs(draft.attemptCount + 1, random());
    const nextRetryAt = new Date(now().getTime() + retryDelay).toISOString();
    const paused = transitionDraftStatus(
      draft,
      'retry_pending',
      {
        lastAttemptAt: nowIso,
        nextRetryAt,
        lastError: 'Device appears offline. Draft stays safely queued in IndexedDB.',
        lastErrorCode: 'DEVICE_OFFLINE',
      },
      nowIso
    );
    await storage.putDraft(paused);
    return paused;
  }

  const binary = await storage.getBinary(draft.blobKey);
  const integrity = await validateDraftBinaryIntegrity(draft, binary);
  if (!integrity.valid || !binary) {
    const corrupted = transitionDraftStatus(
      draft,
      'failed',
      {
        lastAttemptAt: nowIso,
        lastError: integrity.reason ?? 'Local binary file integrity check failed.',
        lastErrorCode: 'LOCAL_BINARY_CORRUPT',
      },
      nowIso
    );
    await storage.putDraft(corrupted);
    return corrupted;
  }

  let current = transitionDraftStatus(
    draft,
    'uploading',
    {
      lastAttemptAt: nowIso,
      lastError: null,
      lastErrorCode: null,
    },
    nowIso
  );
  await storage.putDraft(current);

  try {
    const reconcile = await gateway.reconcile({
      workspaceId: current.workspaceId,
      clientRequestId: current.clientRequestId,
      localSha256: current.localSha256,
      fileName: current.fileName,
      transactionIds: current.transactionIds,
    });

    if (reconcile.status === 'already_synced' && reconcile.existingByRequestId) {
      const doneIso = now().toISOString();
      const synced = transitionDraftStatus(
        current,
        'synced',
        {
          syncedEvidenceId: reconcile.existingByRequestId.id,
          syncedRecord: reconcile.existingByRequestId,
          idempotentReplay: true,
          syncedAt: doneIso,
          conflict: null,
          nextRetryAt: null,
          lastError: null,
          lastErrorCode: null,
        },
        doneIso
      );
      await storage.putDraft(synced);
      await storage.deleteBinary(current.blobKey).catch(() => {});
      return synced;
    }

    const skipDuplicateWarning =
      Boolean(current.allowDuplicateUpload) &&
      reconcile.status === 'conflict' &&
      reconcile.conflictReason === 'duplicate_sha256_on_server';

    if (reconcile.status === 'conflict' && !skipDuplicateWarning) {
      const conflictIso = now().toISOString();
      const reason = reconcile.conflictReason ?? 'duplicate_sha256_on_server';
      const recommendedAction: OfflineConflictDetails['recommendedAction'] =
        reason === 'linked_transaction_archived' || reason === 'linked_transaction_missing'
          ? 'unlink_invalid_transactions_and_retry'
          : reason === 'permission_revoked' || reason === 'workspace_membership_changed'
            ? 'reauthenticate'
            : 'keep_remote';

      const conflicted = transitionDraftStatus(
        current,
        'conflict',
        {
          lastError: reconcile.message,
          lastErrorCode: reason.toUpperCase(),
          conflict: {
            reason,
            detectedAt: conflictIso,
            message: reconcile.message,
            remoteEvidence: reconcile.existingByRequestId ?? reconcile.duplicateBySha256?.[0],
            missingTransactionIds: reconcile.missingTransactionIds,
            archivedTransactionIds: reconcile.archivedTransactionIds,
            recommendedAction,
          },
        },
        conflictIso
      );
      await storage.putDraft(conflicted);
      return conflicted;
    }

    const blob = new Blob([binary.data], { type: current.contentType });
    const file = new File([blob], current.fileName, {
      type: current.contentType,
      lastModified: Date.parse(current.capturedAt) || Date.now(),
    });

    const uploadedRecord = await gateway.upload({
      draft: current,
      file,
      onProgress: params.onUploadProgress,
      onTaskCreated: params.onCancelHandle,
    });

    const syncedIso = now().toISOString();
    const synced = transitionDraftStatus(
      current,
      'synced',
      {
        syncedEvidenceId: uploadedRecord.id,
        syncedRecord: uploadedRecord,
        syncedAt: syncedIso,
        conflict: null,
        nextRetryAt: null,
        lastError: null,
        lastErrorCode: null,
      },
      syncedIso
    );
    await storage.putDraft(synced);
    await storage.deleteBinary(current.blobKey).catch(() => {});
    return synced;
  } catch (err) {
    const failIso = now().toISOString();
    const status = err instanceof EvidenceUploadHttpError ? err.status : 0;
    const code = err instanceof EvidenceUploadHttpError ? err.code : undefined;
    const message = err instanceof Error ? err.message : String(err ?? 'Upload failed.');

    if (code === 'UPLOAD_CANCELED') {
      const reverted = transitionDraftStatus(
        current,
        'queued',
        {
          lastError: 'Upload canceled cleanly. Item remains queued locally.',
          lastErrorCode: 'UPLOAD_CANCELED',
        },
        failIso
      );
      await storage.putDraft(reverted);
      return reverted;
    }

    const nextAttempt = current.attemptCount + 1;
    const classified = classifySyncErrorToStatus({
      status,
      code,
      message,
      attemptCount: nextAttempt,
      maxAttempts: current.maxAttempts,
    });

    if (classified.nextStatus === 'retry_pending') {
      const delayMs = computeRetryBackoffMs(nextAttempt, random());
      const retried = transitionDraftStatus(
        current,
        'retry_pending',
        {
          attemptCount: nextAttempt,
          nextRetryAt: new Date(now().getTime() + delayMs).toISOString(),
          lastError: message,
          lastErrorCode: code ?? (status ? `HTTP_${status}` : 'NETWORK_ERROR'),
        },
        failIso
      );
      await storage.putDraft(retried);
      return retried;
    }

    if (classified.nextStatus === 'requires_reauthentication') {
      const reauth = transitionDraftStatus(
        current,
        'requires_reauthentication',
        {
          attemptCount: nextAttempt,
          lastError: message,
          lastErrorCode: code ?? 'UNAUTHENTICATED',
        },
        failIso
      );
      await storage.putDraft(reauth);
      return reauth;
    }

    if (classified.nextStatus === 'conflict') {
      const reason = classified.conflictReason ?? 'idempotency_payload_mismatch';
      const conflicted = transitionDraftStatus(
        current,
        'conflict',
        {
          attemptCount: nextAttempt,
          lastError: message,
          lastErrorCode: code ?? 'CONFLICT',
          conflict: {
            reason,
            detectedAt: failIso,
            message,
            recommendedAction:
              reason === 'linked_transaction_archived' || reason === 'linked_transaction_missing'
                ? 'unlink_invalid_transactions_and_retry'
                : 'keep_remote',
          },
        },
        failIso
      );
      await storage.putDraft(conflicted);
      return conflicted;
    }

    const failed = transitionDraftStatus(
      current,
      'failed',
      {
        attemptCount: nextAttempt,
        lastError: message,
        lastErrorCode: code ?? (status ? `HTTP_${status}` : 'FAILED'),
      },
      failIso
    );
    await storage.putDraft(failed);
    return failed;
  }
}

export async function resolveOfflineConflict(
  params: {
    ownerUid: string;
    workspaceId: string;
    localId: string;
    choice: OfflineConflictResolutionChoice;
  },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineEvidenceDraft> {
  const { storage, now } = resolveDeps(deps);
  const draft = await storage.getDraft(params.localId);
  if (!draft || !draftBelongsToContext(draft, params.ownerUid, params.workspaceId)) {
    throw new Error('Conflicted offline draft was not found in this workspace.');
  }
  if (draft.status !== 'conflict') {
    throw new Error('Draft is not currently in a conflict state.');
  }

  const nowIso = now().toISOString();

  if (params.choice === 'keep_remote') {
    const remote = draft.conflict?.remoteEvidence ?? null;
    const synced = transitionDraftStatus(
      draft,
      'synced',
      {
        syncedEvidenceId: remote?.id ?? 'remote_kept',
        syncedRecord: remote,
        syncedAt: nowIso,
        conflict: null,
        lastError: null,
        lastErrorCode: null,
      },
      nowIso
    );
    await storage.putDraft(synced);
    await storage.deleteBinary(draft.blobKey).catch(() => {});
    return synced;
  }

  if (params.choice === 'upload_new_copy') {
    const nextReqId = generateOfflineClientId('req');
    const requeued = transitionDraftStatus(
      draft,
      'queued',
      {
        clientRequestId: nextReqId,
        allowDuplicateUpload: true,
        attemptCount: 0,
        nextRetryAt: null,
        conflict: null,
        lastError: null,
        lastErrorCode: null,
      },
      nowIso
    );
    await storage.putDraft(requeued);
    return requeued;
  }

  // unlink_invalid_transactions_and_retry
  const invalidIds = new Set([
    ...(draft.conflict?.missingTransactionIds ?? []),
    ...(draft.conflict?.archivedTransactionIds ?? []),
  ]);
  const keptPairs = draft.transactionIds
    .map((id, idx) => ({
      id,
      ref: draft.transactionReferences[idx] ?? id,
    }))
    .filter((p) => !invalidIds.has(p.id));

  const unlinked = transitionDraftStatus(
    draft,
    'queued',
    {
      transactionIds: keptPairs.map((p) => p.id),
      transactionReferences: keptPairs.map((p) => p.ref),
      attemptCount: 0,
      nextRetryAt: null,
      conflict: null,
      lastError: null,
      lastErrorCode: null,
    },
    nowIso
  );
  await storage.putDraft(unlinked);
  return unlinked;
}

export async function syncWorkspaceQueue(
  params: {
    ownerUid: string;
    workspaceId: string;
    canUpload: boolean;
    ignoreBackoff?: boolean;
    onItemUpdated?: (draft: OfflineEvidenceDraft) => void;
  },
  deps?: OfflineCoordinatorDeps
): Promise<OfflineSyncBatchResult> {
  const { storage, gateway, now, mutex } = resolveDeps(deps);
  if (!mutex.tryAcquire(params.ownerUid, params.workspaceId)) {
    throw new Error('A synchronization run is already in progress for this workspace.');
  }

  const result: OfflineSyncBatchResult = {
    processed: 0,
    synced: 0,
    conflicts: 0,
    retryPending: 0,
    failed: 0,
    requiresReauth: 0,
  };

  try {
    const all = await listWorkspaceOfflineDrafts(params.ownerUid, params.workspaceId, deps);
    const eligible = selectSyncEligibleDrafts({
      drafts: all,
      ownerUid: params.ownerUid,
      workspaceId: params.workspaceId,
      nowMs: now().getTime(),
      ignoreBackoff: params.ignoreBackoff,
    });

    for (const draft of eligible) {
      if (!gateway.isOnline()) {
        break;
      }
      const updated = await syncSingleOfflineDraft(
        {
          ownerUid: params.ownerUid,
          workspaceId: params.workspaceId,
          localId: draft.localId,
          canUpload: params.canUpload,
        },
        deps
      );
      params.onItemUpdated?.(updated);
      result.processed += 1;

      if (updated.status === 'synced') result.synced += 1;
      else if (updated.status === 'conflict') result.conflicts += 1;
      else if (updated.status === 'retry_pending') result.retryPending += 1;
      else if (updated.status === 'requires_reauthentication') {
        result.requiresReauth += 1;
        break;
      } else if (updated.status === 'failed') result.failed += 1;
    }

    // Ensure non-empty read back is consistent
    await storage.listDraftsByWorkspace(params.workspaceId);
    return result;
  } finally {
    mutex.release(params.ownerUid, params.workspaceId);
  }
}

export async function saveWorkspaceTransactionSnapshots(
  workspaceId: string,
  snapshots: OfflineTransactionSnapshot[],
  deps?: OfflineCoordinatorDeps
): Promise<void> {
  const { storage } = resolveDeps(deps);
  await storage.replaceWorkspaceTxSnapshots(workspaceId, snapshots);
}

export async function listWorkspaceTransactionSnapshots(
  workspaceId: string,
  deps?: OfflineCoordinatorDeps
): Promise<OfflineTransactionSnapshot[]> {
  const { storage } = resolveDeps(deps);
  const list = await storage.listWorkspaceTxSnapshots(workspaceId);
  return list.sort((a, b) => b.orderDate.localeCompare(a.orderDate));
}
