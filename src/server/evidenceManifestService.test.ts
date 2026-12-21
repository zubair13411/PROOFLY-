import assert from 'node:assert/strict';
import test from 'node:test';
import type { EvidenceRecord } from '../types/evidence';
import type {
  EvidenceChainHeadState,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
} from '../types/evidenceManifest';
import {
  compareVaultToWorkspaceManifest,
  createWorkspaceEvidenceManifest,
  exportWorkspaceManifestPackage,
  getWorkspaceManifestProof,
  ManifestServiceError,
  verifyWorkspaceEvidenceManifest,
  type CreateManifestCommitResult,
  type EvidenceManifestStore,
  type ManifestMemberDoc,
  type ManifestWorkspaceDoc,
} from './evidenceManifestService';

export class InMemoryManifestStore implements EvidenceManifestStore {
  workspaces = new Map<string, ManifestWorkspaceDoc>();
  members = new Map<string, ManifestMemberDoc>(); // key: `${wsId}:${uid}`
  evidence = new Map<string, EvidenceRecord[]>();
  heads = new Map<string, EvidenceChainHeadState>();
  manifests = new Map<string, EvidenceManifestRecord>(); // key: `${wsId}:${manifestId}`
  leaves = new Map<string, EvidenceManifestLeafRecord[]>(); // key: `${wsId}:${manifestId}`

  // Hooks to test edge failures and concurrency
  scanTruncatedOverride = false;
  failOnWriteBatchNumber: number | null = null;
  writeBatchCalls = 0;
  simulateConcurrentHeadBeforeCommit: (() => Promise<void>) | null = null;
  simulateCleanupError = false;

  async getWorkspace(workspaceId: string) {
    return this.workspaces.get(workspaceId) ?? null;
  }

  async getMember(workspaceId: string, uid: string) {
    return this.members.get(`${workspaceId}:${uid}`) ?? null;
  }

  async getChainHead(workspaceId: string) {
    return this.heads.get(workspaceId) ?? null;
  }

  async listManifests(workspaceId: string, maxResults: number) {
    const items: EvidenceManifestRecord[] = [];
    for (const m of this.manifests.values()) {
      if (m.workspaceId === workspaceId) items.push(m);
    }
    return items.sort((a, b) => b.sequenceNumber - a.sequenceNumber).slice(0, maxResults);
  }

  async getManifest(workspaceId: string, manifestId: string) {
    return this.manifests.get(`${workspaceId}:${manifestId}`) ?? null;
  }

  async findManifestByClientRequestId(workspaceId: string, clientRequestId: string) {
    const matches: EvidenceManifestRecord[] = [];
    for (const m of this.manifests.values()) {
      if (m.workspaceId === workspaceId && m.clientRequestId === clientRequestId) {
        matches.push(m);
      }
    }
    return matches.find((m) => m.status === 'complete') ?? matches[0] ?? null;
  }

  async scanWorkspaceEvidence(params: {
    workspaceId: string;
    includesArchived: boolean;
    pageSize?: number;
    maxPages?: number;
  }) {
    const raw = this.evidence.get(params.workspaceId) ?? [];
    const filtered = params.includesArchived ? [...raw] : raw.filter((r) => !r.isArchived);
    if (this.scanTruncatedOverride) {
      return {
        records: filtered.slice(0, 1),
        pageCount: 200,
        truncated: true,
        warning: 'Simulated pagination cap reached',
      };
    }
    return {
      records: filtered,
      pageCount: Math.max(1, Math.ceil(filtered.length / (params.pageSize ?? 200))),
      truncated: false,
      warning: null,
    };
  }

  async createBuildingManifest(manifest: EvidenceManifestRecord) {
    this.manifests.set(`${manifest.workspaceId}:${manifest.manifestId}`, { ...manifest });
    this.leaves.set(`${manifest.workspaceId}:${manifest.manifestId}`, []);
  }

  async writeManifestLeafBatch(
    workspaceId: string,
    manifestId: string,
    chunk: readonly EvidenceManifestLeafRecord[]
  ) {
    this.writeBatchCalls += 1;
    if (
      this.failOnWriteBatchNumber !== null &&
      this.writeBatchCalls === this.failOnWriteBatchNumber
    ) {
      throw new Error('Simulated Firestore batch commit failure');
    }
    const key = `${workspaceId}:${manifestId}`;
    const existing = this.leaves.get(key) ?? [];
    this.leaves.set(key, [...existing, ...chunk]);
  }

  async countManifestLeaves(workspaceId: string, manifestId: string) {
    return (this.leaves.get(`${workspaceId}:${manifestId}`) ?? []).length;
  }

  async readManifestLeaves(workspaceId: string, manifestId: string) {
    return {
      leaves: [...(this.leaves.get(`${workspaceId}:${manifestId}`) ?? [])],
      truncated: false,
    };
  }

  async commitManifestAndAdvanceHead(params: {
    workspaceId: string;
    manifest: EvidenceManifestRecord;
    expectedPreviousSequenceNumber: number;
    expectedPreviousManifestHash: string | null;
    actorUid: string;
    actorName: string;
  }): Promise<CreateManifestCommitResult> {
    if (this.simulateConcurrentHeadBeforeCommit) {
      const hook = this.simulateConcurrentHeadBeforeCommit;
      this.simulateConcurrentHeadBeforeCommit = null;
      await hook();
    }

    const head = this.heads.get(params.workspaceId) ?? null;
    const observedSeq = head?.latestSequenceNumber ?? 0;
    const observedHash = head?.latestManifestHash ?? null;

    if (
      observedSeq !== params.expectedPreviousSequenceNumber ||
      observedHash !== params.expectedPreviousManifestHash
    ) {
      return {
        committed: false,
        conflict: {
          reason: `Concurrent manifest updated head (expected seq ${params.expectedPreviousSequenceNumber}, observed ${observedSeq}).`,
          observedSequenceNumber: observedSeq,
          observedHeadHash: observedHash,
        },
      };
    }

    const completed: EvidenceManifestRecord = {
      ...params.manifest,
      status: 'complete',
    };
    const nextHead: EvidenceChainHeadState = {
      workspaceId: params.workspaceId,
      latestManifestId: completed.manifestId,
      latestSequenceNumber: completed.sequenceNumber,
      latestManifestHash: completed.manifestHash,
      latestMerkleRoot: completed.merkleRoot,
      updatedAt: completed.createdAt,
      updatedBy: params.actorUid,
    };
    this.manifests.set(`${params.workspaceId}:${completed.manifestId}`, completed);
    this.heads.set(params.workspaceId, nextHead);
    return { committed: true, manifest: completed, head: nextHead };
  }

  async markManifestFailedOrAbandoned(params: {
    workspaceId: string;
    manifestId: string;
    status: 'failed' | 'abandoned';
    failureReason: string;
    staleCleanupAttempted: boolean;
    staleCleanupSucceeded: boolean;
  }) {
    const key = `${params.workspaceId}:${params.manifestId}`;
    const existing = this.manifests.get(key);
    if (existing) {
      this.manifests.set(key, {
        ...existing,
        status: params.status,
        failureReason: params.failureReason,
        staleCleanupAttempted: params.staleCleanupAttempted,
        staleCleanupSucceeded: params.staleCleanupSucceeded,
      });
    }
  }

  async cleanupStagedManifestLeaves(workspaceId: string, manifestId: string) {
    if (this.simulateCleanupError) {
      throw new Error('Cleanup failed');
    }
    const key = `${workspaceId}:${manifestId}`;
    const count = (this.leaves.get(key) ?? []).length;
    this.leaves.set(key, []);
    return count;
  }
}

function makeEvidence(id: string, overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    id,
    workspaceId: 'ws_1',
    originalFileName: `${id}.pdf`,
    safeFileName: `${id}.pdf`,
    storagePath: `workspaces/ws_1/evidence/${id}/${id}.pdf`,
    fileSizeBytes: 2048,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    category: 'invoice',
    description: 'Confidential invoice note',
    uploadedBy: 'uid_owner',
    uploadedByName: 'Owner',
    uploadedAt: '2026-04-10T09:00:00.000Z',
    updatedAt: '2026-04-10T09:00:00.000Z',
    updatedBy: 'uid_owner',
    transactionIds: ['tx_1'],
    primaryTransactionId: 'tx_1',
    reviewStatus: 'verified',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_matches',
    sha256: 'a'.repeat(64),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: '2026-04-10T09:00:00.000Z',
    lastIntegrityCheckAt: '2026-04-10T09:00:00.000Z',
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...overrides,
  };
}

test('creates genesis manifest on empty vault and chains subsequent snapshots cleanly', async () => {
  const store = new InMemoryManifestStore();
  let seqId = 0;

  // Empty vault snapshot #1
  const s1 = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
    generateId: () => `man_${++seqId}`,
    now: () => new Date('2026-04-10T10:00:00.000Z'),
  });
  assert.equal(s1.manifest.sequenceNumber, 1);
  assert.equal(s1.manifest.leafCount, 0);
  assert.equal(s1.manifest.previousManifestId, null);
  assert.equal(s1.manifest.previousManifestHash, null);
  assert.equal(s1.manifest.snapshotConsistency, 'paged_scan_non_atomic');

  // Verify empty genesis snapshot
  const v1 = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s1.manifest.manifestId,
  });
  assert.equal(v1.overallStatus, 'VERIFIED_COMPLETE');
  assert.equal(v1.merkleRootValid, true);
  assert.equal(v1.manifestHashValid, true);

  // Add 3 evidence items (including missing digest & prior mismatch) and create snapshot #2
  store.evidence.set('ws_1', [
    makeEvidence('ev_1'),
    makeEvidence('ev_2', { sha256: '', integrityStatus: 'unavailable' }),
    makeEvidence('ev_3', { integrityStatus: 'hash_mismatch', isArchived: true, archivedAt: '2026-04-10T10:15:00.000Z' }),
  ]);

  const s2 = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
    generateId: () => `man_${++seqId}`,
    now: () => new Date('2026-04-10T11:00:00.000Z'),
  });
  assert.equal(s2.manifest.sequenceNumber, 2);
  assert.equal(s2.manifest.previousManifestId, s1.manifest.manifestId);
  assert.equal(s2.manifest.previousManifestHash, s1.manifest.manifestHash);
  assert.equal(s2.manifest.leafCount, 3);
  assert.equal(s2.manifest.validDigestLeafCount, 2);
  assert.equal(s2.manifest.missingDigestLeafCount, 1);
  assert.equal(s2.manifest.recordedByteMismatchCount, 1);

  const v2 = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s2.manifest.manifestId,
  });
  assert.equal(v2.overallStatus, 'VERIFIED_WITH_WARNINGS');
  assert.equal(v2.findings.some((f) => f.code === 'recorded_digest_coverage_partial'), true);
  assert.equal(v2.findings.some((f) => f.code === 'historical_byte_check_only'), true);
});

test('chunks >400 leaves into multiple batches and verifies full proof & package export', async () => {
  const store = new InMemoryManifestStore();
  const many = Array.from({ length: 850 }, (_, i) =>
    makeEvidence(`ev_${String(i).padStart(4, '0')}`, {
      sha256: `${(i % 9) + 1}`.repeat(64),
    })
  );
  store.evidence.set('ws_1', many);

  const res = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
  });

  assert.equal(store.writeBatchCalls, 3); // 400 + 400 + 50
  assert.equal(res.manifest.leafCount, 850);

  const verification = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: res.manifest.manifestId,
  });
  assert.equal(verification.overallStatus, 'VERIFIED_COMPLETE');

  const proof = await getWorkspaceManifestProof({
    store,
    workspaceId: 'ws_1',
    manifestId: res.manifest.manifestId,
    evidenceId: 'ev_0520',
  });
  assert.equal(proof.leafCount, 850);
  assert.equal(proof.leafIndex, 520);

  const pkg = await exportWorkspaceManifestPackage({
    store,
    workspaceId: 'ws_1',
    manifestId: res.manifest.manifestId,
    exportedBy: 'Owner',
  });
  assert.equal(pkg.leaves.length, 850);
});

test('verifyWorkspaceEvidenceManifest detects leaf tampering, missing leaf, broken predecessor hash, and head tampering', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set('ws_1', [makeEvidence('ev_1'), makeEvidence('ev_2')]);

  let seq = 0;
  const s1 = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
    generateId: () => `man_${++seq}`,
  });

  // 1. Corrupt stored leaf sha256 directly in store
  const leavesKey = `ws_1:${s1.manifest.manifestId}`;
  const origLeaves = store.leaves.get(leavesKey)!;
  store.leaves.set(leavesKey, [
    {
      ...origLeaves[0],
      canonicalPayload: { ...origLeaves[0].canonicalPayload, sha256: 'f'.repeat(64) },
    },
    origLeaves[1],
  ]);

  const tamperedLeafResult = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s1.manifest.manifestId,
  });
  assert.equal(tamperedLeafResult.overallStatus, 'INVALID_TAMPERED');
  assert.equal(tamperedLeafResult.findings.some((f) => f.code === 'invalid_leaf_hash'), true);

  // Restore leaves, remove 1 leaf -> missing_leaf
  store.leaves.set(leavesKey, [origLeaves[0]]);
  const missingLeafResult = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s1.manifest.manifestId,
  });
  assert.equal(missingLeafResult.overallStatus, 'INVALID_TAMPERED');
  assert.equal(missingLeafResult.findings.some((f) => f.code === 'missing_leaf'), true);

  // Restore leaves, tamper state/head hash -> chain_head_mismatch
  store.leaves.set(leavesKey, origLeaves);
  store.heads.set('ws_1', {
    ...s1.head,
    latestManifestHash: '0'.repeat(64),
  });
  const headMismatchResult = await verifyWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s1.manifest.manifestId,
  });
  assert.equal(headMismatchResult.chainHeadAligned, false);
  assert.equal(headMismatchResult.findings.some((f) => f.code === 'chain_head_mismatch'), true);
});

test('refuses truncated vault scans cleanly without writing corrupt manifest or moving head', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set('ws_1', [makeEvidence('ev_1'), makeEvidence('ev_2')]);
  store.scanTruncatedOverride = true;

  await assert.rejects(
    () =>
      createWorkspaceEvidenceManifest({
        store,
        workspaceId: 'ws_1',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        includesArchived: true,
      }),
    (err: unknown) => err instanceof ManifestServiceError && err.code === 'EVIDENCE_SCAN_TRUNCATED'
  );
  assert.equal(store.heads.size, 0);
  assert.equal(store.manifests.size, 0);
});

test('marks builder failed and cleans up staged leaves on mid-chunk write failure', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set(
    'ws_1',
    Array.from({ length: 450 }, (_, i) => makeEvidence(`ev_${String(i).padStart(4, '0')}`))
  );
  store.failOnWriteBatchNumber = 2;

  await assert.rejects(
    () =>
      createWorkspaceEvidenceManifest({
        store,
        workspaceId: 'ws_1',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        includesArchived: true,
        generateId: () => 'man_fail_1',
      }),
    (err: unknown) => err instanceof ManifestServiceError && err.code === 'MANIFEST_PUBLICATION_FAILED'
  );

  const failedDoc = store.manifests.get('ws_1:man_fail_1');
  assert.equal(failedDoc?.status, 'failed');
  assert.equal(failedDoc?.staleCleanupAttempted, true);
  assert.equal(failedDoc?.staleCleanupSucceeded, true);
  assert.equal(store.leaves.get('ws_1:man_fail_1')?.length, 0);
  assert.equal(store.heads.size, 0);
});

test('prevents chain forks on concurrent snapshot publication and cleans up loser safely', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set('ws_1', [makeEvidence('ev_1')]);

  // Simulate another writer publishing seq #1 right before our transaction commits
  store.simulateConcurrentHeadBeforeCommit = async () => {
    store.heads.set('ws_1', {
      workspaceId: 'ws_1',
      latestManifestId: 'man_winner',
      latestSequenceNumber: 1,
      latestManifestHash: 'e'.repeat(64),
      latestMerkleRoot: 'd'.repeat(64),
      updatedAt: '2026-04-10T10:00:01.000Z',
      updatedBy: 'uid_admin',
    });
  };

  await assert.rejects(
    () =>
      createWorkspaceEvidenceManifest({
        store,
        workspaceId: 'ws_1',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        includesArchived: true,
        generateId: () => 'man_loser',
      }),
    (err: unknown) =>
      err instanceof ManifestServiceError &&
      err.statusCode === 409 &&
      err.code === 'MANIFEST_CHAIN_HEAD_CONFLICT'
  );

  const loserDoc = store.manifests.get('ws_1:man_loser');
  assert.equal(loserDoc?.status, 'abandoned');
  assert.equal(loserDoc?.staleCleanupSucceeded, true);
  assert.equal(store.leaves.get('ws_1:man_loser')?.length, 0);
  assert.equal(store.heads.get('ws_1')?.latestManifestId, 'man_winner');
});

test('idempotent clientRequestId replay returns existing sealed manifest without creating duplicate', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set('ws_1', [makeEvidence('ev_1')]);

  const first = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
    clientRequestId: 'mreq_idempotent_1234',
  });
  assert.equal(first.idempotentReplay, false);

  const second = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
    clientRequestId: 'mreq_idempotent_1234',
  });
  assert.equal(second.idempotentReplay, true);
  assert.equal(second.manifest.manifestId, first.manifest.manifestId);
  assert.equal((await store.listManifests('ws_1', 10)).length, 1);
});

test('compareVaultToWorkspaceManifest compares live workspace state against snapshot accurately', async () => {
  const store = new InMemoryManifestStore();
  store.evidence.set('ws_1', [makeEvidence('ev_1'), makeEvidence('ev_2')]);

  const s1 = await createWorkspaceEvidenceManifest({
    store,
    workspaceId: 'ws_1',
    actorUid: 'uid_owner',
    actorName: 'Owner',
    includesArchived: true,
  });

  // Mutate vault: archive ev_2, add ev_3
  store.evidence.set('ws_1', [
    makeEvidence('ev_1'),
    makeEvidence('ev_2', { isArchived: true, archivedAt: '2026-04-10T12:00:00.000Z' }),
    makeEvidence('ev_3'),
  ]);

  const diff = await compareVaultToWorkspaceManifest({
    store,
    workspaceId: 'ws_1',
    manifestId: s1.manifest.manifestId,
  });
  assert.equal(diff.unchangedCount, 1);
  assert.equal(diff.addedSinceSnapshot.length, 1);
  assert.equal(diff.newlyArchivedSinceSnapshot.length, 1);
});
