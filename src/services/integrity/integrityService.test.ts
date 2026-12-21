import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fetchIntegrityCheckHistory,
  mapIntegrityStatusToState,
  performEvidenceIntegrityRecheck,
} from './integrityService';
import type { EvidenceRecord } from '../../types/evidence';
import type { IntegrityCheckRecord } from '../../types/integrity';

test('mapIntegrityStatusToState maps Firestore integrity statuses to UI comparison states', () => {
  // If no SHA-256 exists, it must be UNAVAILABLE
  assert.equal(mapIntegrityStatusToState('verified', ''), 'UNAVAILABLE');
  assert.equal(mapIntegrityStatusToState(undefined, undefined), 'UNAVAILABLE');

  const validSha = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

  // Matches
  assert.equal(mapIntegrityStatusToState('verified', validSha), 'MATCH');
  assert.equal(mapIntegrityStatusToState('hash_matches', validSha), 'MATCH');

  // Mismatches
  assert.equal(mapIntegrityStatusToState('unverified', validSha), 'MISMATCH');
  assert.equal(mapIntegrityStatusToState('hash_mismatch', validSha), 'MISMATCH');

  // Unchecked
  assert.equal(mapIntegrityStatusToState('hash_recorded', validSha), 'NOT_YET_CHECKED');
  assert.equal(mapIntegrityStatusToState('pending', validSha), 'NOT_YET_CHECKED');

  // Unavailable
  assert.equal(mapIntegrityStatusToState('unavailable', validSha), 'UNAVAILABLE');
});

test('fetchIntegrityCheckHistory propagates query errors instead of returning empty array', async () => {
  await assert.rejects(
    () =>
      fetchIntegrityCheckHistory('ws_alpha', 'ev_alpha_1', {
        runQuery: async () => {
          throw new Error('permission-denied: Missing or insufficient permissions');
        },
      }),
    /permission-denied/i
  );
});

test('performEvidenceIntegrityRecheck returns server-recomputed digest on mismatch and propagates failures', async () => {
  const recordedSha = 'a'.repeat(64);
  const recomputedMismatchSha = 'b'.repeat(64);

  const evidence: EvidenceRecord = {
    id: 'ev_alpha_1',
    workspaceId: 'ws_alpha',
    originalFileName: 'invoice.pdf',
    safeFileName: 'invoice.pdf',
    storagePath: 'workspaces/ws_alpha/evidence/ev_alpha_1/invoice.pdf',
    fileSizeBytes: 128,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'invoice',
    description: '',
    uploadedBy: 'uid_member',
    uploadedByName: 'Member',
    uploadedAt: '2026-06-01T00:00:00.000Z',
    updatedAt: '2026-06-01T00:00:00.000Z',
    updatedBy: 'uid_member',
    transactionIds: [],
    primaryTransactionId: null,
    reviewStatus: 'verified',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256: recordedSha,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-06-01T00:00:00.000Z',
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
  };

  const serverCheck: IntegrityCheckRecord = {
    id: 'chk_server_1',
    workspaceId: 'ws_alpha',
    evidenceId: 'ev_alpha_1',
    evidenceName: 'invoice.pdf',
    category: 'invoice',
    storagePath: evidence.storagePath,
    recordedSha256: recordedSha,
    recomputedSha256: recomputedMismatchSha,
    status: 'MISMATCH',
    checkedBy: 'uid_member',
    checkedByName: 'Member',
    checkedAt: '2026-07-01T00:00:00.000Z',
    createdAt: '2026-07-01T00:00:00.000Z',
  };

  const result = await performEvidenceIntegrityRecheck(
    {
      workspaceId: 'ws_alpha',
      actorUid: 'uid_member',
      actorName: 'Member',
      evidence,
    },
    {
      recheckDetailed: async () => ({
        evidence: {
          ...evidence,
          integrityStatus: 'hash_mismatch',
          lastIntegrityCheckAt: '2026-07-01T00:00:00.000Z',
        },
        integrityCheck: serverCheck,
        status: 'MISMATCH',
      }),
    }
  );

  assert.equal(result.status, 'MISMATCH');
  assert.equal(result.integrityCheck.recomputedSha256, recomputedMismatchSha);
  assert.notEqual(result.integrityCheck.recomputedSha256, result.integrityCheck.recordedSha256);

  await assert.rejects(
    () =>
      performEvidenceIntegrityRecheck(
        {
          workspaceId: 'ws_alpha',
          actorUid: 'uid_member',
          actorName: 'Member',
          evidence,
        },
        {
          recheckDetailed: async () => {
            throw new Error('Failed to persist integrity verification result.');
          },
        }
      ),
    /Failed to persist/
  );
});
