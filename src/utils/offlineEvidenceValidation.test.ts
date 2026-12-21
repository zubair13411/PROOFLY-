import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  OFFLINE_MAX_FILE_BYTES,
  OFFLINE_MAX_QUEUE_ITEMS_PER_WORKSPACE,
  assertValidOfflineTransition,
  canTransitionOfflineStatus,
  classifySyncErrorToStatus,
  computeRetryBackoffMs,
  draftBelongsToContext,
  shouldCacheStaticAssetRequest,
  validateOfflineCaptureInput,
} from './offlineEvidenceValidation';

describe('Offline Evidence Validation & Sync State Machine', () => {
  it('enforces valid and invalid sync status transitions', () => {
    assert.equal(canTransitionOfflineStatus('local_draft', 'queued'), true);
    assert.equal(canTransitionOfflineStatus('queued', 'uploading'), true);
    assert.equal(canTransitionOfflineStatus('uploading', 'synced'), true);
    assert.equal(canTransitionOfflineStatus('uploading', 'retry_pending'), true);
    assert.equal(canTransitionOfflineStatus('uploading', 'conflict'), true);
    assert.equal(canTransitionOfflineStatus('uploading', 'queued'), true);
    assert.equal(canTransitionOfflineStatus('conflict', 'queued'), true);
    assert.equal(canTransitionOfflineStatus('conflict', 'synced'), true);

    // Disallowed invalid jumps
    assert.equal(canTransitionOfflineStatus('local_draft', 'synced'), false);
    assert.equal(canTransitionOfflineStatus('synced', 'queued'), false);
    assert.equal(canTransitionOfflineStatus('synced', 'failed'), false);
    assert.throws(() => assertValidOfflineTransition('synced', 'uploading'));
  });

  it('computes bounded exponential backoff with ±20% jitter', () => {
    const minFirst = computeRetryBackoffMs(1, 0);
    const maxFirst = computeRetryBackoffMs(1, 1);
    assert.equal(minFirst, 2400);
    assert.equal(maxFirst, 3600);

    const minSecond = computeRetryBackoffMs(2, 0);
    const maxSecond = computeRetryBackoffMs(2, 1);
    assert.equal(minSecond, 4800);
    assert.equal(maxSecond, 7200);

    // Caps at 120,000ms * 1.2 = 144,000ms
    const cappedMax = computeRetryBackoffMs(10, 1);
    assert.equal(cappedMax, 144000);
  });

  it('classifies HTTP and server error codes into exact offline sync states', () => {
    assert.deepEqual(
      classifySyncErrorToStatus({ status: 401, code: 'UNAUTHENTICATED', attemptCount: 1, maxAttempts: 5 }),
      { nextStatus: 'requires_reauthentication' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 403,
        code: 'INSUFFICIENT_ROLE_PERMISSION',
        attemptCount: 1,
        maxAttempts: 5,
      }),
      { nextStatus: 'conflict', conflictReason: 'permission_revoked' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 409,
        code: 'TRANSACTION_ARCHIVED',
        attemptCount: 1,
        maxAttempts: 5,
      }),
      { nextStatus: 'conflict', conflictReason: 'linked_transaction_archived' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 404,
        code: 'TRANSACTION_NOT_FOUND',
        attemptCount: 1,
        maxAttempts: 5,
      }),
      { nextStatus: 'conflict', conflictReason: 'linked_transaction_missing' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 409,
        code: 'IDEMPOTENCY_CONFLICT',
        attemptCount: 1,
        maxAttempts: 5,
      }),
      { nextStatus: 'conflict', conflictReason: 'idempotency_payload_mismatch' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 503,
        message: 'Service unavailable',
        attemptCount: 2,
        maxAttempts: 5,
      }),
      { nextStatus: 'retry_pending' }
    );

    assert.deepEqual(
      classifySyncErrorToStatus({
        status: 503,
        message: 'Service unavailable',
        attemptCount: 5,
        maxAttempts: 5,
      }),
      { nextStatus: 'failed' }
    );
  });

  it('validates offline file limits, workspace queue caps, and browser quota thresholds', () => {
    const ok = validateOfflineCaptureInput({
      file: { name: 'waybill.png', size: 2048, type: 'image/png' },
      category: 'waybill',
      description: 'Signed delivery proof',
      currentWorkspaceItemCount: 3,
      currentWorkspaceTotalBytes: 100_000,
      quotaAvailableBytes: 50_000_000,
    });
    assert.equal(ok.valid, true);

    const tooLarge = validateOfflineCaptureInput({
      file: { name: 'huge.pdf', size: OFFLINE_MAX_FILE_BYTES + 1, type: 'application/pdf' },
      category: 'invoice',
      description: 'Too big',
    });
    assert.equal(tooLarge.valid, false);

    const queueFull = validateOfflineCaptureInput({
      file: { name: 'doc.pdf', size: 1024, type: 'application/pdf' },
      category: 'invoice',
      description: 'Valid doc',
      currentWorkspaceItemCount: OFFLINE_MAX_QUEUE_ITEMS_PER_WORKSPACE,
    });
    assert.equal(queueFull.valid, false);
    assert.match(queueFull.error ?? '', /limit reached/i);

    const lowQuota = validateOfflineCaptureInput({
      file: { name: 'doc.pdf', size: 10_000, type: 'application/pdf' },
      category: 'invoice',
      description: 'Valid doc',
      quotaAvailableBytes: 5_000,
    });
    assert.equal(lowQuota.valid, false);
    assert.match(lowQuota.error ?? '', /Insufficient browser storage/i);
  });

  it('enforces Service Worker static cache allowlist and excludes private API/Firebase requests', () => {
    const origin = 'https://proofly.example';
    assert.equal(
      shouldCacheStaticAssetRequest({ method: 'GET', urlString: `${origin}/`, origin }),
      true
    );
    assert.equal(
      shouldCacheStaticAssetRequest({ method: 'GET', urlString: `${origin}/assets/app.js`, origin }),
      true
    );
    assert.equal(
      shouldCacheStaticAssetRequest({
        method: 'GET',
        urlString: `${origin}/manifest.webmanifest`,
        origin,
      }),
      true
    );

    // Blocked private endpoints & mutating requests
    assert.equal(
      shouldCacheStaticAssetRequest({
        method: 'GET',
        urlString: `${origin}/api/evidence/file?workspaceId=ws_1&evidenceId=ev_1`,
        origin,
      }),
      false
    );
    assert.equal(
      shouldCacheStaticAssetRequest({
        method: 'POST',
        urlString: `${origin}/api/evidence/upload`,
        origin,
      }),
      false
    );
    assert.equal(
      shouldCacheStaticAssetRequest({
        method: 'GET',
        urlString: `${origin}/.netlify/functions/evidence-sync-reconcile`,
        origin,
      }),
      false
    );
    assert.equal(
      shouldCacheStaticAssetRequest({
        method: 'GET',
        urlString: 'https://firestore.googleapis.com/v1/projects/foo',
        origin,
      }),
      false
    );
  });

  it('isolates offline drafts strictly by ownerUid and workspaceId', () => {
    const draft = { ownerUid: 'uid_a', workspaceId: 'ws_1' };
    assert.equal(draftBelongsToContext(draft, 'uid_a', 'ws_1'), true);
    assert.equal(draftBelongsToContext(draft, 'uid_b', 'ws_1'), false);
    assert.equal(draftBelongsToContext(draft, 'uid_a', 'ws_2'), false);
    assert.equal(draftBelongsToContext(draft, null, 'ws_1'), false);
  });
});
