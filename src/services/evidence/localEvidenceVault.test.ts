import assert from 'node:assert/strict';
import { afterEach, beforeEach, describe, it } from 'node:test';
import {
  archiveLocalEvidence,
  createInMemoryLocalEvidenceVaultAdapter,
  filterAndSortEvidenceRecords,
  getLocalEvidenceBlob,
  getLocalEvidenceById,
  isLocalEvidenceRecord,
  linkLocalEvidenceToTransaction,
  listLocalEvidenceForWorkspace,
  recheckLocalEvidenceIntegrity,
  restoreLocalEvidence,
  saveLocalEvidenceUpload,
  setLocalEvidenceVaultAdapterForTests,
  unlinkLocalEvidenceFromTransaction,
  updateLocalEvidenceMetadata,
  type LocalEvidenceVaultAdapter,
} from './localEvidenceVault';

describe('localEvidenceVault browser-local fallback', () => {
  let adapter: LocalEvidenceVaultAdapter;

  beforeEach(() => {
    adapter = createInMemoryLocalEvidenceVaultAdapter();
    setLocalEvidenceVaultAdapterForTests(adapter);
  });

  afterEach(() => {
    setLocalEvidenceVaultAdapterForTests(null);
  });

  it('stores uploaded evidence bytes with real SHA-256 and enforces strict workspace + user isolation', async () => {
    const payload = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4]).buffer;

    const record = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'receipt.png',
      safeFileName: 'receipt.png',
      canonicalContentType: 'image/png',
      fileExtension: 'png',
      fileBuffer: payload,
      category: 'receipt',
      description: 'Store receipt',
      transactionIds: ['tx_001'],
    });

    assert.equal(isLocalEvidenceRecord(record), true);
    assert.match(record.sha256, /^[a-f0-9]{64}$/);
    assert.equal(record.integrityStatus, 'hash_recorded');

    // Same user & workspace can read metadata and bytes
    const fetched = await getLocalEvidenceById('ws_alpha', 'uid_alice', record.id);
    assert.equal(fetched?.id, record.id);
    const blob = await getLocalEvidenceBlob('ws_alpha', 'uid_alice', record.id);
    assert.equal(blob.type, 'image/png');
    assert.equal(blob.size, payload.byteLength);

    // Different user on same browser cannot see Alice's local files
    assert.equal(await getLocalEvidenceById('ws_alpha', 'uid_bob', record.id), null);
    assert.deepEqual(await listLocalEvidenceForWorkspace('ws_alpha', 'uid_bob'), []);
    await assert.rejects(() => getLocalEvidenceBlob('ws_alpha', 'uid_bob', record.id));

    // Different workspace for same user cannot see ws_alpha files
    assert.equal(await getLocalEvidenceById('ws_beta', 'uid_alice', record.id), null);
    assert.deepEqual(await listLocalEvidenceForWorkspace('ws_beta', 'uid_alice'), []);
  });

  it('supports metadata edits, linking, archive/restore, filtering, and SHA-256 recheck (MATCH & MISMATCH)', async () => {
    const originalBytes = new TextEncoder().encode('proof-image-bytes').buffer;
    const saved = await saveLocalEvidenceUpload({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      originalFileName: 'delivery.jpg',
      safeFileName: 'delivery.jpg',
      canonicalContentType: 'image/jpeg',
      fileExtension: 'jpg',
      fileBuffer: originalBytes,
      category: 'delivery_confirmation',
      description: 'Initial photo',
      transactionIds: [],
    });

    const matchRes = await recheckLocalEvidenceIntegrity({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      evidence: saved,
    });
    assert.equal(matchRes.status, 'MATCH');
    assert.equal(matchRes.evidence.integrityStatus, 'hash_matches');

    const edited = await updateLocalEvidenceMetadata({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      evidenceId: saved.id,
      category: 'photo_proof',
      description: 'Verified drop-off photo',
      reviewStatus: 'verified',
    });
    assert.equal(edited.reviewStatus, 'verified');
    assert.equal(edited.category, 'photo_proof');

    const linked = await linkLocalEvidenceToTransaction({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      evidenceId: saved.id,
      transactionId: 'tx_100',
    });
    assert.deepEqual(linked.transactionIds, ['tx_100']);
    assert.equal(linked.primaryTransactionId, 'tx_100');

    const unlinked = await unlinkLocalEvidenceFromTransaction({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      evidenceId: saved.id,
      transactionId: 'tx_100',
    });
    assert.deepEqual(unlinked.transactionIds, []);
    assert.equal(unlinked.primaryTransactionId, null);

    const archived = await archiveLocalEvidence({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      evidenceId: saved.id,
    });
    assert.equal(archived.isArchived, true);
    assert.equal(
      filterAndSortEvidenceRecords([archived], {
        search: '',
        category: 'all',
        reviewStatus: 'all',
        integrityStatus: 'all',
        linkedScope: 'all',
        transactionId: '',
        archivedScope: 'active',
        sortField: 'uploadedAt',
        sortDirection: 'desc',
      }).length,
      0
    );

    const restored = await restoreLocalEvidence({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      evidenceId: saved.id,
    });
    assert.equal(restored.isArchived, false);

    // Tamper with stored bytes and ensure integrity recheck detects MISMATCH
    await adapter.putEvidence(
      { id: saved.id, workspaceId: 'ws_alpha', ownerUid: 'uid_alice', record: restored },
      {
        id: saved.id,
        workspaceId: 'ws_alpha',
        ownerUid: 'uid_alice',
        contentType: 'image/jpeg',
        data: new TextEncoder().encode('tampered-bytes').buffer,
      }
    );
    const mismatchRes = await recheckLocalEvidenceIntegrity({
      workspaceId: 'ws_alpha',
      actorUid: 'uid_alice',
      actorName: 'Alice',
      evidence: restored,
    });
    assert.equal(mismatchRes.status, 'MISMATCH');
    assert.equal(mismatchRes.evidence.integrityStatus, 'hash_mismatch');
  });
});
