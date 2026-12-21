import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { EvidenceRecord } from '../../types/evidence';
import { EvidenceUploadHttpError } from '../evidence/evidenceService';
import {
  OfflineStorageQuotaError,
  createMemoryOfflineStorageAdapter,
} from './offlineDb';
import { SyncRunMutex } from './offlineQueueStateMachine';
import {
  captureOfflineEvidence,
  listCrossAccountPendingDrafts,
  listWorkspaceOfflineDrafts,
  resolveOfflineConflict,
  syncSingleOfflineDraft,
  syncWorkspaceQueue,
  updateOfflineDraftMetadata,
  verifyOfflineDraftLocalBlob,
  type OfflineCoordinatorDeps,
  type OfflineSyncGateway,
} from './offlineSyncCoordinator';

function sha256Hex(buf: Uint8Array): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makeTestFile(name: string, content: string, type = 'application/pdf'): File {
  return new File([Buffer.from(content, 'utf8')], name, { type });
}

function makeEvidenceRecord(id: string, workspaceId: string, sha256: string, fileName: string): EvidenceRecord {
  const now = '2026-12-01T12:00:00.000Z';
  return {
    id,
    workspaceId,
    originalFileName: fileName,
    safeFileName: fileName,
    storagePath: `workspaces/${workspaceId}/evidence/${id}/${fileName}`,
    fileSizeBytes: 128,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'receipt',
    description: 'Synced file',
    uploadedBy: 'uid_owner',
    uploadedByName: 'Owner',
    uploadedAt: now,
    updatedAt: now,
    updatedBy: 'uid_owner',
    transactionIds: [],
    primaryTransactionId: null,
    reviewStatus: 'pending_review',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: now,
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
  };
}

describe('Offline Sync Coordinator Integration & Security Suite', () => {
  it('captures offline files locally, isolates by user/workspace, edits metadata, and cleans blobs on quota error', async () => {
    const storage = createMemoryOfflineStorageAdapter();
    const deps: OfflineCoordinatorDeps = {
      storage,
      estimateQuota: async () => ({
        usageBytes: 1000,
        quotaBytes: 10_000_000,
        availableBytes: 9_999_000,
        percentUsed: 0.1,
        persisted: true,
        supported: true,
      }),
    };

    const fileA = makeTestFile('receipt_alpha.pdf', '%PDF-1.4\nAlpha Receipt\n');
    const draftA = await captureOfflineEvidence(
      {
        ownerUid: 'uid_user_1',
        ownerEmail: 'user1@test.local',
        actorName: 'User One',
        workspaceId: 'ws_1',
        workspaceName: 'Workspace One',
        canUpload: true,
        file: fileA,
        category: 'receipt',
        description: 'Captured on field delivery',
        transactionIds: ['tx_1'],
        transactionReferences: ['ORD-1'],
        saveAsDraftOnly: true,
      },
      deps
    );

    assert.equal(draftA.status, 'local_draft');
    assert.equal(draftA.localSha256, sha256Hex(Buffer.from('%PDF-1.4\nAlpha Receipt\n')));

    // Verify blob integrity succeeds
    const blobOk = await verifyOfflineDraftLocalBlob(
      { ownerUid: 'uid_user_1', workspaceId: 'ws_1', localId: draftA.localId },
      deps
    );
    assert.equal(blobOk.valid, true);

    // Edit metadata offline and mark ready
    const edited = await updateOfflineDraftMetadata(
      {
        ownerUid: 'uid_user_1',
        workspaceId: 'ws_1',
        localId: draftA.localId,
        category: 'waybill',
        description: 'Updated offline description',
        transactionIds: ['tx_1'],
        transactionReferences: ['ORD-1'],
        queueForSync: true,
      },
      deps
    );
    assert.equal(edited.status, 'queued');
    assert.equal(edited.category, 'waybill');

    // Cross-account & cross-workspace isolation
    const sameWsOtherUser = await listWorkspaceOfflineDrafts('uid_user_2', 'ws_1', deps);
    assert.equal(sameWsOtherUser.length, 0);
    const crossAccountNotice = await listCrossAccountPendingDrafts('uid_user_2', deps);
    assert.equal(crossAccountNotice.length, 1);
    assert.equal(crossAccountNotice[0].ownerUid, 'uid_user_1');
    assert.equal(crossAccountNotice[0].ownerEmail.includes('user1@test.local'), false);
    assert.equal(crossAccountNotice[0].accountHint.includes('***'), true);

    // Read-only role cannot capture offline
    await assert.rejects(() =>
      captureOfflineEvidence(
        {
          ownerUid: 'uid_viewer',
          ownerEmail: 'viewer@test.local',
          actorName: 'Viewer',
          workspaceId: 'ws_1',
          workspaceName: 'Workspace One',
          canUpload: false,
          file: fileA,
          category: 'receipt',
          description: 'Blocked capture',
        },
        deps
      )
    );

    // QuotaExceededError during draft save cleans up binary record cleanly
    const failingDraftStorage = {
      ...storage,
      async putDraft() {
        throw new OfflineStorageQuotaError();
      },
    };
    const deletedBlobs: string[] = [];
    failingDraftStorage.deleteBinary = async (key) => {
      deletedBlobs.push(key);
      await storage.deleteBinary(key);
    };
    await assert.rejects(
      () =>
        captureOfflineEvidence(
          {
            ownerUid: 'uid_user_1',
            ownerEmail: 'user1@test.local',
            actorName: 'User One',
            workspaceId: 'ws_1',
            workspaceName: 'Workspace One',
            canUpload: true,
            file: makeTestFile('fail_quota.pdf', '%PDF-1.4\nQuota\n'),
            category: 'receipt',
            description: 'Should roll back binary',
          },
          { ...deps, storage: failingDraftStorage }
        ),
      OfflineStorageQuotaError
    );
    assert.equal(deletedBlobs.length, 1);
  });

  it('syncs FIFO offline->online, handles idempotent replay, blocks corrupt blobs, and enforces mutex lock', async () => {
    const storage = createMemoryOfflineStorageAdapter();
    let online = true;
    const uploadedReqIds: string[] = [];

    const gateway: OfflineSyncGateway = {
      isAuthenticated: () => true,
      isOnline: () => online,
      async reconcile(req) {
        if (req.fileName === 'already_on_server.pdf') {
          return {
            status: 'already_synced',
            existingByRequestId: makeEvidenceRecord(
              'ev_replayed_1',
              req.workspaceId,
              req.localSha256,
              req.fileName
            ),
            message: 'Already synced.',
          };
        }
        return { status: 'clear_to_upload', message: 'OK' };
      },
      async upload({ draft }) {
        uploadedReqIds.push(draft.clientRequestId);
        return makeEvidenceRecord(
          `ev_${uploadedReqIds.length}`,
          draft.workspaceId,
          draft.localSha256,
          draft.fileName
        );
      },
    };

    const mutex = new SyncRunMutex();
    const deps: OfflineCoordinatorDeps = { storage, gateway, mutex };

    const d1 = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('first_upload.pdf', '%PDF-1.4\nFirst\n'),
        category: 'receipt',
        description: 'First queued item',
      },
      { ...deps, now: () => new Date('2026-12-01T10:00:00.000Z') }
    );

    const d2 = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('already_on_server.pdf', '%PDF-1.4\nReplayed\n'),
        category: 'invoice',
        description: 'Idempotent replay item',
      },
      { ...deps, now: () => new Date('2026-12-01T10:01:00.000Z') }
    );

    // Corrupt a third draft blob directly in storage to ensure tampered/corrupt bytes fail safely
    const d3 = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('corrupt_local.pdf', '%PDF-1.4\nOriginal\n'),
        category: 'invoice',
        description: 'Corrupted local blob test',
      },
      { ...deps, now: () => new Date('2026-12-01T10:02:00.000Z') }
    );
    const corruptRec = await storage.getBinary(d3.blobKey);
    assert.ok(corruptRec);
    await storage.putBinary({
      ...corruptRec,
      data: Buffer.from('%PDF-1.4\nTAMPERED\n').buffer,
    });

    // Concurrency mutex test
    assert.equal(mutex.tryAcquire('uid_owner', 'ws_1'), true);
    await assert.rejects(
      () => syncWorkspaceQueue({ ownerUid: 'uid_owner', workspaceId: 'ws_1', canUpload: true }, deps),
      /already in progress/i
    );
    mutex.release('uid_owner', 'ws_1');

    // Execute real batch sync
    const batch = await syncWorkspaceQueue(
      { ownerUid: 'uid_owner', workspaceId: 'ws_1', canUpload: true },
      deps
    );
    assert.equal(batch.processed, 3);
    assert.equal(batch.synced, 2);
    assert.equal(batch.failed, 1);

    // Only d1 uploaded; d2 resolved via reconcile idempotent replay; d3 failed integrity without upload
    assert.deepEqual(uploadedReqIds, [d1.clientRequestId]);

    const after1 = await storage.getDraft(d1.localId);
    const after2 = await storage.getDraft(d2.localId);
    const after3 = await storage.getDraft(d3.localId);
    assert.equal(after1?.status, 'synced');
    assert.equal(after2?.status, 'synced');
    assert.equal(after2?.idempotentReplay, true);
    assert.equal(after2?.syncedEvidenceId, 'ev_replayed_1');
    assert.equal(after3?.status, 'failed');
    assert.equal(after3?.lastErrorCode, 'LOCAL_BINARY_CORRUPT');

    // Synced binary blobs are freed from local storage
    assert.equal(await storage.getBinary(d1.blobKey), null);
    assert.equal(await storage.getBinary(d2.blobKey), null);
  });

  it('handles duplicate SHA-256 & archived transaction conflicts and resolves them cleanly', async () => {
    const storage = createMemoryOfflineStorageAdapter();
    let allowServerPass = false;

    const gateway: OfflineSyncGateway = {
      isAuthenticated: () => true,
      isOnline: () => true,
      async reconcile(req) {
        if (req.transactionIds.includes('tx_archived')) {
          return {
            status: 'conflict',
            conflictReason: 'linked_transaction_archived',
            archivedTransactionIds: ['tx_archived'],
            message: 'Linked transaction was archived on server.',
          };
        }
        if (!allowServerPass && req.fileName === 'dup_receipt.pdf') {
          return {
            status: 'conflict',
            conflictReason: 'duplicate_sha256_on_server',
            duplicateBySha256: [
              makeEvidenceRecord('ev_existing_dup', req.workspaceId, req.localSha256, req.fileName),
            ],
            message: 'Matching SHA-256 artifact already exists on server.',
          };
        }
        return { status: 'clear_to_upload', message: 'Clear.' };
      },
      async upload({ draft }) {
        return makeEvidenceRecord(
          `ev_resolved_${draft.localId.slice(-4)}`,
          draft.workspaceId,
          draft.localSha256,
          draft.fileName
        );
      },
    };

    const deps: OfflineCoordinatorDeps = { storage, gateway };

    // Case A: Archived transaction conflict -> unlink & retry succeeds
    const archivedDraft = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('linked_archived.pdf', '%PDF-1.4\nArchivedTx\n'),
        category: 'receipt',
        description: 'Linked to archived tx',
        transactionIds: ['tx_archived'],
        transactionReferences: ['ORD-ARCHIVED'],
      },
      deps
    );

    const hitConflict = await syncSingleOfflineDraft(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: archivedDraft.localId,
        canUpload: true,
      },
      deps
    );
    assert.equal(hitConflict.status, 'conflict');
    assert.equal(hitConflict.conflict?.reason, 'linked_transaction_archived');

    const unlinked = await resolveOfflineConflict(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: archivedDraft.localId,
        choice: 'unlink_invalid_transactions_and_retry',
      },
      deps
    );
    assert.equal(unlinked.status, 'queued');
    assert.deepEqual(unlinked.transactionIds, []);

    const syncedAfterUnlink = await syncSingleOfflineDraft(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: archivedDraft.localId,
        canUpload: true,
      },
      deps
    );
    assert.equal(syncedAfterUnlink.status, 'synced');

    // Case B: Duplicate SHA-256 conflict -> upload_new_copy generates new clientRequestId & succeeds without loop
    const dupDraft = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('dup_receipt.pdf', '%PDF-1.4\nDuplicateCopy\n'),
        category: 'receipt',
        description: 'Duplicate upload test',
      },
      deps
    );
    const originalReqId = dupDraft.clientRequestId;

    const dupConflict = await syncSingleOfflineDraft(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: dupDraft.localId,
        canUpload: true,
      },
      deps
    );
    assert.equal(dupConflict.status, 'conflict');
    assert.equal(dupConflict.conflict?.reason, 'duplicate_sha256_on_server');

    const separateCopy = await resolveOfflineConflict(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: dupDraft.localId,
        choice: 'upload_new_copy',
      },
      deps
    );
    assert.equal(separateCopy.status, 'queued');
    assert.notEqual(separateCopy.clientRequestId, originalReqId);
    assert.equal(separateCopy.allowDuplicateUpload, true);

    const syncedSeparate = await syncSingleOfflineDraft(
      {
        ownerUid: 'uid_owner',
        workspaceId: 'ws_1',
        localId: dupDraft.localId,
        canUpload: true,
      },
      deps
    );
    assert.equal(syncedSeparate.status, 'synced');
  });

  it('transitions to retry_pending on transient 503 and requires_reauthentication on 401', async () => {
    const storage = createMemoryOfflineStorageAdapter();
    let mode: '503' | '401' = '503';

    const gateway: OfflineSyncGateway = {
      isAuthenticated: () => true,
      isOnline: () => true,
      async reconcile() {
        return { status: 'clear_to_upload', message: 'Clear' };
      },
      async upload() {
        if (mode === '503') {
          throw new EvidenceUploadHttpError('Upstream unavailable', 503, 'TEMPORARY_UNAVAILABLE');
        }
        throw new EvidenceUploadHttpError('Token expired', 401, 'UNAUTHENTICATED');
      },
    };

    const deps: OfflineCoordinatorDeps = {
      storage,
      gateway,
      now: () => new Date('2026-12-01T12:00:00.000Z'),
      random: () => 0.5,
    };

    const draft = await captureOfflineEvidence(
      {
        ownerUid: 'uid_owner',
        ownerEmail: 'owner@test.local',
        actorName: 'Owner',
        workspaceId: 'ws_1',
        workspaceName: 'WS 1',
        canUpload: true,
        file: makeTestFile('retry_test.pdf', '%PDF-1.4\nRetry\n'),
        category: 'receipt',
        description: 'Retry and reauth test',
      },
      deps
    );

    const retried = await syncSingleOfflineDraft(
      { ownerUid: 'uid_owner', workspaceId: 'ws_1', localId: draft.localId, canUpload: true },
      deps
    );
    assert.equal(retried.status, 'retry_pending');
    assert.equal(retried.attemptCount, 1);
    assert.equal(retried.nextRetryAt, '2026-12-01T12:00:03.000Z');

    mode = '401';
    const reauth = await syncSingleOfflineDraft(
      { ownerUid: 'uid_owner', workspaceId: 'ws_1', localId: draft.localId, canUpload: true },
      deps
    );
    assert.equal(reauth.status, 'requires_reauthentication');
  });
});
