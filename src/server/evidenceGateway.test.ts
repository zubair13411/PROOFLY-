import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AddressInfo } from 'node:net';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_BASE64_CHARS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
} from '../utils/evidenceSizePolicy';
import {
  handleEvidenceDelete,
  handleEvidenceIntegrityRecheck,
  handleEvidenceRetrieve,
  handleEvidenceSyncReconcile,
  handleEvidenceUpload,
  handlePublicShareFileRetrieve,
  isStoragePreconditionFailedError,
  type EvidenceGatewayStore,
  type GatewayEvidenceDoc,
  type GatewayMemberDoc,
  type GatewayShareLinkDoc,
  type GatewayTransactionDoc,
  type GatewayUploadIdempotencyDoc,
  type GatewayWorkspaceDoc,
} from './handlers/evidenceGateway';
import type { IntegrityCheckRecord } from '../types/integrity';
import { createApiApp } from './expressApp';
import { dispatchBinaryNetlifyFunction, dispatchNetlifyFunction } from './netlifyAdapter';

function sha256Hex(buf: Buffer | string): string {
  return crypto.createHash('sha256').update(buf).digest('hex');
}

function makePdfBuffer(byteLength: number, fillByte = 0x42): Buffer {
  const buf = Buffer.alloc(byteLength, fillByte);
  Buffer.from('%PDF-1.4\n', 'ascii').copy(buf, 0);
  return buf;
}

function makeGcs412Error(message = 'Precondition Failed'): Error & {
  code: number;
  response: { statusCode: number };
  errors: Array<{ reason: string }>;
} {
  return Object.assign(new Error(message), {
    code: 412,
    response: { statusCode: 412 },
    errors: [{ reason: 'conditionNotMet' }],
  });
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function createInMemoryGatewayFixture(options?: {
  failFirestoreCommit?: boolean;
  failFirestoreAlreadyExists?: boolean;
  failIntegrityCommit?: boolean;
  failStorageRead?: boolean;
  failStorageWrite?: boolean;
  failPreflightExists?: boolean;
  failPreflightGetEvidence?: boolean;
  omitPutGeneration?: boolean;
  simulateSilentPutFailure?: boolean;
  simulateCorruptedPut?: boolean;
  failStorageDelete?: boolean;
  initialGenerationCounter?: bigint;
  beforePut?: (storagePath: string) => Promise<void> | void;
  afterPut?: (storagePath: string, generation: string) => Promise<void> | void;
  beforeCommit?: (storagePath: string, generation: string) => Promise<void> | void;
  beforeDelete?: (storagePath: string, generation: string) => Promise<void> | void;
}) {
  const samplePdf = Buffer.from('%PDF-1.4\n1 0 obj\n<< /Type /Catalog >>\nendobj\n');
  const samplePdfHash = sha256Hex(samplePdf);
  const shareSecretToken = 'abcdef0123456789abcdef0123456789abcdef01';
  const shareSecretHash = sha256Hex(shareSecretToken);

  const workspaces = new Map<string, GatewayWorkspaceDoc>([
    ['ws_alpha', { id: 'ws_alpha', status: 'active' }],
    ['ws_beta', { id: 'ws_beta', status: 'active' }],
    ['ws_suspended', { id: 'ws_suspended', status: 'suspended' }],
  ]);

  const members = new Map<string, GatewayMemberDoc>([
    ['ws_alpha:uid_owner', { uid: 'uid_owner', role: 'owner', status: 'active', displayName: 'Owner Alpha' }],
    ['ws_alpha:uid_member', { uid: 'uid_member', role: 'member', status: 'active', displayName: 'Member One' }],
    ['ws_alpha:uid_viewer', { uid: 'uid_viewer', role: 'viewer', status: 'active', displayName: 'Viewer One' }],
    ['ws_alpha:uid_suspended', { uid: 'uid_suspended', role: 'member', status: 'suspended', displayName: 'Suspended User' }],
    ['ws_beta:uid_beta_owner', { uid: 'uid_beta_owner', role: 'owner', status: 'active', displayName: 'Beta Owner' }],
  ]);

  const transactions = new Map<string, GatewayTransactionDoc>([
    [
      'ws_alpha:tx_001',
      {
        id: 'tx_001',
        workspaceId: 'ws_alpha',
        transactionReference: 'TX-2026-001',
        evidenceCount: 1,
        isArchived: false,
      },
    ],
    [
      'ws_alpha:tx_archived',
      {
        id: 'tx_archived',
        workspaceId: 'ws_alpha',
        transactionReference: 'TX-2026-ARCHIVED',
        evidenceCount: 0,
        isArchived: true,
      },
    ],
    [
      'ws_beta:tx_beta_1',
      {
        id: 'tx_beta_1',
        workspaceId: 'ws_beta',
        transactionReference: 'TX-BETA-001',
        evidenceCount: 0,
      },
    ],
  ]);

  const idempotencyRecords = new Map<string, GatewayUploadIdempotencyDoc>();

  const storageBlobs = new Map<string, Buffer>([
    ['workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf', samplePdf],
    ['workspaces/ws_alpha/evidence/ev_alpha_2/packing_slip.txt', Buffer.from('tracking=DHL-99')],
    ['workspaces/ws_beta/evidence/ev_beta_1/secret_beta.pdf', Buffer.from('%PDF-1.4 beta')],
  ]);
  const storageGenerations = new Map<string, string>([
    ['workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf', '1'],
    ['workspaces/ws_alpha/evidence/ev_alpha_2/packing_slip.txt', '2'],
    ['workspaces/ws_beta/evidence/ev_beta_1/secret_beta.pdf', '3'],
  ]);
  let generationCounter = options?.initialGenerationCounter ?? 100n;
  const nextGeneration = (): string => {
    generationCounter += 1n;
    return generationCounter.toString();
  };
  const putCalls: Array<{ storagePath: string; ifGenerationMatch?: string; generationReturned?: string }> = [];
  const existCalls: Array<{ storagePath: string; generation?: string }> = [];
  const readCalls: Array<{ storagePath: string; generation?: string }> = [];
  const deleteCalls: Array<{ storagePath: string; generation: string; outcome: string }> = [];

  const setStorageEntry = (storagePath: string, buf: Buffer, explicitGeneration?: string): string => {
    const gen = explicitGeneration ?? nextGeneration();
    storageBlobs.set(storagePath, buf);
    storageGenerations.set(storagePath, gen);
    return gen;
  };

  const integrityChecks: IntegrityCheckRecord[] = [];

  const evidenceDocs = new Map<string, GatewayEvidenceDoc>([
    [
      'ws_alpha:ev_alpha_1',
      {
        id: 'ev_alpha_1',
        workspaceId: 'ws_alpha',
        originalFileName: 'invoice_001.pdf',
        safeFileName: 'invoice_001.pdf',
        storagePath: 'workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf',
        fileSizeBytes: samplePdf.length,
        contentType: 'application/pdf',
        fileExtension: 'pdf',
        category: 'invoice',
        description: 'Invoice #001',
        uploadedBy: 'uid_member',
        uploadedByName: 'Member One',
        uploadedAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'uid_member',
        transactionIds: ['tx_001'],
        primaryTransactionId: 'tx_001',
        reviewStatus: 'verified',
        extractionStatus: 'not_requested',
        integrityStatus: 'hash_recorded',
        sha256: samplePdfHash,
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: '2026-06-01T00:00:00.000Z',
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      },
    ],
    [
      'ws_alpha:ev_alpha_2',
      {
        id: 'ev_alpha_2',
        workspaceId: 'ws_alpha',
        originalFileName: 'packing_slip.txt',
        safeFileName: 'packing_slip.txt',
        storagePath: 'workspaces/ws_alpha/evidence/ev_alpha_2/packing_slip.txt',
        fileSizeBytes: 15,
        contentType: 'text/plain',
        fileExtension: 'txt',
        category: 'waybill',
        description: 'Out of share scope file',
        uploadedBy: 'uid_member',
        uploadedByName: 'Member One',
        uploadedAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'uid_member',
        transactionIds: [],
        primaryTransactionId: null,
        reviewStatus: 'verified',
        extractionStatus: 'not_requested',
        integrityStatus: 'hash_recorded',
        sha256: sha256Hex('tracking=DHL-99'),
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: '2026-06-01T00:00:00.000Z',
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      },
    ],
    [
      'ws_alpha:ev_crafted_path',
      {
        id: 'ev_crafted_path',
        workspaceId: 'ws_alpha',
        originalFileName: 'invoice_001.pdf',
        safeFileName: 'invoice_001.pdf',
        // Adversarial cross-workspace storage path pointer
        storagePath: 'workspaces/ws_beta/evidence/ev_beta_1/secret_beta.pdf',
        fileSizeBytes: 13,
        contentType: 'application/pdf',
        fileExtension: 'pdf',
        category: 'invoice',
        description: 'Crafted path pointer',
        uploadedBy: 'uid_member',
        uploadedByName: 'Attacker',
        uploadedAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'uid_member',
        transactionIds: [],
        primaryTransactionId: null,
        reviewStatus: 'pending_review',
        extractionStatus: 'not_requested',
        integrityStatus: 'hash_recorded',
        sha256: sha256Hex('%PDF-1.4 beta'),
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: '2026-06-01T00:00:00.000Z',
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      },
    ],
    [
      'ws_beta:ev_beta_1',
      {
        id: 'ev_beta_1',
        workspaceId: 'ws_beta',
        originalFileName: 'secret_beta.pdf',
        safeFileName: 'secret_beta.pdf',
        storagePath: 'workspaces/ws_beta/evidence/ev_beta_1/secret_beta.pdf',
        fileSizeBytes: 13,
        contentType: 'application/pdf',
        fileExtension: 'pdf',
        category: 'contract',
        description: 'Beta tenant confidential file',
        uploadedBy: 'uid_beta_owner',
        uploadedByName: 'Beta Owner',
        uploadedAt: '2026-06-01T00:00:00.000Z',
        updatedAt: '2026-06-01T00:00:00.000Z',
        updatedBy: 'uid_beta_owner',
        transactionIds: [],
        primaryTransactionId: null,
        reviewStatus: 'verified',
        extractionStatus: 'not_requested',
        integrityStatus: 'hash_recorded',
        sha256: sha256Hex('%PDF-1.4 beta'),
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: '2026-06-01T00:00:00.000Z',
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      },
    ],
  ]);

  const shareLinks = new Map<string, GatewayShareLinkDoc>([
    [
      'ws_alpha:share_active_dl',
      {
        id: 'share_active_dl',
        workspaceId: 'ws_alpha',
        resourceType: 'evidence',
        resourceIds: ['ev_alpha_1'],
        title: 'Invoice #001 Share',
        tokenHash: shareSecretHash,
        expiresAt: '2099-01-01T00:00:00.000Z',
        maxUses: 5,
        useCount: 1,
        isRevoked: false,
        allowDownload: true,
      },
    ],
    [
      'ws_alpha:share_preview_only',
      {
        id: 'share_preview_only',
        workspaceId: 'ws_alpha',
        resourceType: 'evidence',
        resourceIds: ['ev_alpha_1'],
        title: 'Preview Only Share',
        tokenHash: shareSecretHash,
        expiresAt: '2099-01-01T00:00:00.000Z',
        maxUses: 5,
        useCount: 1,
        isRevoked: false,
        allowDownload: false,
      },
    ],
    [
      'ws_alpha:share_expired',
      {
        id: 'share_expired',
        workspaceId: 'ws_alpha',
        resourceType: 'evidence',
        resourceIds: ['ev_alpha_1'],
        title: 'Expired Share',
        tokenHash: shareSecretHash,
        expiresAt: '2020-01-01T00:00:00.000Z',
        maxUses: 5,
        useCount: 0,
        isRevoked: false,
        allowDownload: true,
      },
    ],
    [
      'ws_alpha:share_revoked',
      {
        id: 'share_revoked',
        workspaceId: 'ws_alpha',
        resourceType: 'evidence',
        resourceIds: ['ev_alpha_1'],
        title: 'Revoked Share',
        tokenHash: shareSecretHash,
        expiresAt: '2099-01-01T00:00:00.000Z',
        maxUses: 5,
        useCount: 1,
        isRevoked: true,
        allowDownload: true,
      },
    ],
  ]);

  const store: EvidenceGatewayStore = {
    async getWorkspace(workspaceId) {
      return workspaces.get(workspaceId) ?? null;
    },
    async getMember(workspaceId, uid) {
      return members.get(`${workspaceId}:${uid}`) ?? null;
    },
    async getTransaction(workspaceId, transactionId) {
      return transactions.get(`${workspaceId}:${transactionId}`) ?? null;
    },
    async getEvidence(workspaceId, evidenceId) {
      if (options?.failPreflightGetEvidence) {
        throw new Error('Simulated Firestore preflight read failure');
      }
      return evidenceDocs.get(`${workspaceId}:${evidenceId}`) ?? null;
    },
    async getUploadIdempotencyRecord(workspaceId, clientRequestId) {
      return idempotencyRecords.get(`${workspaceId}:${clientRequestId}`) ?? null;
    },
    async findActiveEvidenceBySha256(workspaceId, sha256) {
      const matches: GatewayEvidenceDoc[] = [];
      for (const doc of evidenceDocs.values()) {
        if (doc.workspaceId === workspaceId && !doc.isArchived && doc.sha256 === sha256) {
          matches.push(doc);
        }
      }
      return matches;
    },
    async getShareLink(workspaceId, shareId) {
      return shareLinks.get(`${workspaceId}:${shareId}`) ?? null;
    },
    async storageObjectExists(storagePath, reqOptions) {
      existCalls.push({ storagePath, generation: reqOptions?.generation });
      if (!reqOptions?.generation && options?.failPreflightExists) {
        throw new Error('Simulated Storage preflight exists failure');
      }
      const exists = storageBlobs.has(storagePath);
      if (!exists) return false;
      if (reqOptions?.generation) {
        const liveGen = storageGenerations.get(storagePath);
        if (liveGen !== reqOptions.generation) {
          throw makeGcs412Error('Generation mismatch during storageObjectExists');
        }
      }
      return true;
    },
    async putStorageObject({ storagePath, buffer, ifGenerationMatch }) {
      if (options?.beforePut) {
        await options.beforePut(storagePath);
      }
      if (options?.failStorageWrite) {
        putCalls.push({ storagePath, ifGenerationMatch });
        throw new Error('Simulated transient Storage write failure');
      }
      const expectedMatch = ifGenerationMatch ?? '0';
      if (expectedMatch === '0' && storageBlobs.has(storagePath)) {
        putCalls.push({ storagePath, ifGenerationMatch: expectedMatch });
        throw makeGcs412Error('Object already exists at path (ifGenerationMatch=0)');
      }
      if (expectedMatch !== '0' && storageGenerations.get(storagePath) !== expectedMatch) {
        putCalls.push({ storagePath, ifGenerationMatch: expectedMatch });
        throw makeGcs412Error('Object generation mismatch');
      }
      if (options?.omitPutGeneration) {
        storageBlobs.set(storagePath, buffer);
        putCalls.push({ storagePath, ifGenerationMatch: expectedMatch });
        return { generation: '' };
      }
      const assignedGen = nextGeneration();
      if (options?.simulateSilentPutFailure) {
        putCalls.push({
          storagePath,
          ifGenerationMatch: expectedMatch,
          generationReturned: assignedGen,
        });
        return { generation: assignedGen };
      }
      if (options?.simulateCorruptedPut) {
        setStorageEntry(storagePath, Buffer.from('%PDF-1.4\nCORRUPTED_BYTES\n'), assignedGen);
      } else {
        setStorageEntry(storagePath, buffer, assignedGen);
      }
      putCalls.push({
        storagePath,
        ifGenerationMatch: expectedMatch,
        generationReturned: assignedGen,
      });
      if (options?.afterPut) {
        await options.afterPut(storagePath, assignedGen);
      }
      return { generation: assignedGen };
    },
    async readStorageObject(storagePath, reqOptions) {
      readCalls.push({ storagePath, generation: reqOptions?.generation });
      if (options?.failStorageRead) {
        throw new Error('Simulated Storage read error');
      }
      const blob = storageBlobs.get(storagePath);
      if (!blob) return null;
      if (reqOptions?.generation) {
        const liveGen = storageGenerations.get(storagePath);
        if (liveGen !== reqOptions.generation) {
          throw makeGcs412Error('Generation mismatch during readStorageObject');
        }
      }
      return blob;
    },
    async deleteStorageObject(storagePath, { generation }) {
      if (options?.beforeDelete) {
        await options.beforeDelete(storagePath, generation);
      }
      if (options?.failStorageDelete) {
        deleteCalls.push({ storagePath, generation, outcome: 'error' });
        throw new Error('Simulated Storage delete error');
      }
      if (!storageBlobs.has(storagePath)) {
        storageGenerations.delete(storagePath);
        deleteCalls.push({ storagePath, generation, outcome: 'not_found' });
        return { deleted: true, preconditionFailed: false };
      }
      const liveGen = storageGenerations.get(storagePath);
      if (liveGen !== generation) {
        deleteCalls.push({ storagePath, generation, outcome: 'precondition_failed' });
        return { deleted: false, preconditionFailed: true };
      }
      storageBlobs.delete(storagePath);
      storageGenerations.delete(storagePath);
      deleteCalls.push({ storagePath, generation, outcome: 'deleted' });
      return { deleted: true, preconditionFailed: false };
    },
    async commitEvidenceUpload({ workspaceId, evidenceId, evidenceRecord, clientRequestId, actorUid }) {
      const liveGen = storageGenerations.get(evidenceRecord.storagePath) ?? '';
      if (options?.beforeCommit) {
        await options.beforeCommit(evidenceRecord.storagePath, liveGen);
      }
      if (options?.failFirestoreAlreadyExists) {
        throw Object.assign(new Error('ALREADY_EXISTS: Evidence document already exists'), {
          code: 6,
        });
      }
      if (options?.failFirestoreCommit) {
        throw new Error('Simulated Firestore write failure');
      }
      evidenceDocs.set(`${workspaceId}:${evidenceId}`, evidenceRecord);
      if (clientRequestId) {
        idempotencyRecords.set(`${workspaceId}:${clientRequestId}`, {
          id: clientRequestId,
          workspaceId,
          evidenceId,
          sha256: evidenceRecord.sha256,
          fileName: evidenceRecord.originalFileName,
          uploadedBy: actorUid,
          createdAt: evidenceRecord.uploadedAt,
        });
      }
    },
    async commitIntegrityRecheck({
      workspaceId,
      evidence,
      actorUid,
      nextStatus,
      checkRecord,
      checkedAtIso,
    }) {
      if (options?.failIntegrityCommit) {
        throw new Error('Simulated integrity batch commit failure');
      }
      const existing = evidenceDocs.get(`${workspaceId}:${evidence.id}`);
      if (existing) {
        evidenceDocs.set(`${workspaceId}:${evidence.id}`, {
          ...existing,
          integrityStatus: nextStatus,
          lastIntegrityCheckAt: checkedAtIso,
          updatedAt: checkedAtIso,
          updatedBy: actorUid,
        });
      }
      integrityChecks.push(checkRecord);
    },
    async consumeShareFileAccess({ workspaceId, shareId, incrementUse }) {
      const key = `${workspaceId}:${shareId}`;
      const existing = shareLinks.get(key);
      if (!existing) return { allowed: false, code: 'SHARE_NOT_FOUND' };
      if (existing.isRevoked) return { allowed: false, code: 'SHARE_REVOKED' };
      if (incrementUse) {
        if (existing.maxUses <= 0 || existing.useCount >= existing.maxUses) {
          return { allowed: false, code: 'SHARE_MAX_USES_EXCEEDED' };
        }
        existing.useCount += 1;
        shareLinks.set(key, existing);
      }
      return { allowed: true, useCount: existing.useCount };
    },
  };

  const verifyToken = async (authHeader: string | undefined) => {
    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      throw new Error('UNAUTHORIZED');
    }
    const tok = authHeader.slice('Bearer '.length).trim();
    if (tok === 'tok_owner') return { uid: 'uid_owner', email: 'owner@alpha.test', emailVerified: true };
    if (tok === 'tok_member') return { uid: 'uid_member', email: 'member@alpha.test', emailVerified: true };
    if (tok === 'tok_viewer') return { uid: 'uid_viewer', email: 'viewer@alpha.test', emailVerified: true };
    if (tok === 'tok_suspended')
      return { uid: 'uid_suspended', email: 'suspended@alpha.test', emailVerified: true };
    if (tok === 'tok_outsider')
      return { uid: 'uid_outsider', email: 'outsider@other.test', emailVerified: true };
    if (tok === 'tok_unverified')
      return { uid: 'uid_member', email: 'member@alpha.test', emailVerified: false };
    throw new Error('UNAUTHORIZED: Invalid token');
  };

  return {
    store,
    verifyToken,
    shareLinks,
    storageBlobs,
    storageGenerations,
    setStorageEntry,
    putCalls,
    existCalls,
    readCalls,
    deleteCalls,
    evidenceDocs,
    integrityChecks,
    samplePdf,
    samplePdfHash,
    shareSecretToken,
  };
}

describe('Evidence Server File Gateway & Storage Isolation Security Tests', () => {
  it('1. Rejects unauthenticated callers on upload, retrieve, recheck, and delete (401)', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const up = await handleEvidenceUpload({
      authHeader: undefined,
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'doc.pdf',
        contentType: 'application/pdf',
        fileBase64: Buffer.from('%PDF-1.4').toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(up.status, 401);

    const getRes = await handleEvidenceRetrieve({
      authHeader: undefined,
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(getRes.kind, 'json');
    assert.equal(getRes.status, 401);

    const recheck = await handleEvidenceIntegrityRecheck({
      authHeader: undefined,
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(recheck.status, 401);

    const del = await handleEvidenceDelete({
      authHeader: undefined,
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(del.status, 401);
  });

  it('2. Rejects invalid/expired Bearer tokens and unverified emails', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const invalidTok = await handleEvidenceRetrieve({
      authHeader: 'Bearer totally_expired_or_invalid',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(invalidTok.status, 401);

    const unverified = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_unverified',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(unverified.kind, 'json');
    assert.equal(unverified.status, 403);
    if (unverified.kind === 'json') {
      assert.equal(unverified.body.code, 'EMAIL_NOT_VERIFIED');
    }
  });

  it('3. Fails closed with 503 when Admin SDK credentials are absent', async () => {
    const fx = createInMemoryGatewayFixture();
    const res = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: {
        verifyToken: fx.verifyToken,
        hasCredentials: () => false,
      },
    });
    assert.equal(res.kind, 'json');
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ADMIN_CREDENTIALS_REQUIRED');
  });

  it('4. Allows valid active workspace member to upload, preview, download, and recheck integrity', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };
    const uploadBytes = Buffer.from('%PDF-1.4\nReceipt 9001\n');

    const up = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        actorName: 'Member One',
        fileName: 'receipt 9001.pdf',
        contentType: 'application/pdf',
        fileBase64: uploadBytes.toString('base64'),
        category: 'receipt',
        description: 'Valid uploaded receipt',
        transactionIds: ['tx_001'],
      },
      deps,
    });
    assert.equal(up.status, 201);
    const created = up.body.evidence as GatewayEvidenceDoc;
    assert.ok(created.id.startsWith('ev_'));
    assert.equal(
      created.storagePath,
      `workspaces/ws_alpha/evidence/${created.id}/${created.safeFileName}`
    );
    assert.equal(created.sha256, sha256Hex(uploadBytes));
    assert.equal(fx.storageBlobs.has(created.storagePath), true);

    const previewRes = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: created.id, disposition: 'inline' },
      deps,
    });
    assert.equal(previewRes.kind, 'binary');
    if (previewRes.kind === 'binary') {
      assert.equal(previewRes.disposition, 'inline');
      assert.equal(previewRes.contentType, 'application/pdf');
      assert.deepEqual(previewRes.buffer, uploadBytes);
    }

    const downloadRes = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: created.id, disposition: 'attachment' },
      deps,
    });
    assert.equal(downloadRes.kind, 'binary');
    if (downloadRes.kind === 'binary') {
      assert.equal(downloadRes.disposition, 'attachment');
      assert.deepEqual(downloadRes.buffer, uploadBytes);
    }

    const recheckRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_member',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: created.id, actorName: 'Member One' },
      deps,
    });
    assert.equal(recheckRes.status, 200);
    assert.equal((recheckRes.body.evidence as GatewayEvidenceDoc).integrityStatus, 'hash_matches');
  });

  it('5. Compensating cleanup deletes uploaded Storage blob if Firestore commit fails', async () => {
    const fx = createInMemoryGatewayFixture({ failFirestoreCommit: true });
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };
    const initialBlobCount = fx.storageBlobs.size;

    const up = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'rollback_test.pdf',
        contentType: 'application/pdf',
        fileBase64: Buffer.from('%PDF-1.4').toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(up.status, 500);
    assert.equal(up.body.code, 'FIRESTORE_COMMIT_FAILED');
    assert.equal(fx.storageBlobs.size, initialBlobCount);
  });

  it('6. Denies non-members, cross-workspace access attempts, and suspended/revoked members', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const outsiderRead = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_outsider',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(outsiderRead.status, 403);

    const crossWorkspaceRead = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_owner',
      query: { workspaceId: 'ws_beta', evidenceId: 'ev_beta_1' },
      deps,
    });
    assert.equal(crossWorkspaceRead.status, 403);

    const crossWorkspaceUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_owner',
      rawBody: {
        workspaceId: 'ws_beta',
        fileName: 'attack.pdf',
        contentType: 'application/pdf',
        fileBase64: Buffer.from('%PDF-1.4').toString('base64'),
        category: 'other',
      },
      deps,
    });
    assert.equal(crossWorkspaceUpload.status, 403);

    const suspendedRead = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_suspended',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(suspendedRead.status, 403);

    const inactiveWorkspaceRead = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_owner',
      query: { workspaceId: 'ws_suspended', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(inactiveWorkspaceRead.status, 403);
  });

  it('7. Blocks viewer uploads and integrity rechecks while allowing viewer read/preview', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const viewerUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_viewer',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'viewer.pdf',
        contentType: 'application/pdf',
        fileBase64: Buffer.from('%PDF-1.4').toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(viewerUpload.status, 403);
    assert.equal(viewerUpload.body.code, 'INSUFFICIENT_ROLE_PERMISSION');

    const viewerRecheck = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_viewer',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(viewerRecheck.status, 403);

    const viewerPreview = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_viewer',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1', disposition: 'inline' },
      deps,
    });
    assert.equal(viewerPreview.kind, 'binary');
    assert.equal(viewerPreview.status, 200);
  });

  it('8. Denies unauthorized and immutable evidence deletions across roles', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    for (const tok of ['Bearer tok_viewer', 'Bearer tok_member', 'Bearer tok_outsider']) {
      const res = await handleEvidenceDelete({
        authHeader: tok,
        rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
        deps,
      });
      assert.equal(res.status, 403);
    }

    const ownerDel = await handleEvidenceDelete({
      authHeader: 'Bearer tok_owner',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps,
    });
    assert.equal(ownerDel.status, 403);
    assert.equal(ownerDel.body.code, 'EVIDENCE_IMMUTABLE_USE_ARCHIVE');
    assert.equal(fx.storageBlobs.has('workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf'), true);
  });

  it('9. Rejects wrong evidence ID and crafted cross-workspace Storage paths', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const missingEv = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_does_not_exist' },
      deps,
    });
    assert.equal(missingEv.status, 404);

    const craftedPath = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_crafted_path' },
      deps,
    });
    assert.equal(craftedPath.kind, 'json');
    assert.equal(craftedPath.status, 403);
    assert.equal(craftedPath.body.code, 'STORAGE_PATH_MISMATCH');
  });

  it('10. Enforces share scope restriction, expiry, revocation, live mid-session revocation, and allowDownload=false', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };
    const testIp = '198.51.100.77';

    // Out-of-scope evidence denied
    const outOfScope = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_active_dl',
        evidenceId: 'ev_alpha_2',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(outOfScope.kind, 'json');
    assert.equal(outOfScope.status, 403);
    assert.equal(outOfScope.body.code, 'SHARE_SCOPE_VIOLATION');

    // Expired share denied
    const expired = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_expired',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(expired.status, 410);

    // Revoked share denied
    const revoked = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_revoked',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(revoked.status, 403);

    // Download-disabled share allows inline preview but rejects attachment download
    const inlineOk = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_preview_only',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(inlineOk.kind, 'binary');
    assert.equal(inlineOk.status, 200);

    const downloadDenied = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_preview_only',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'attachment',
      },
      deps,
    });
    assert.equal(downloadDenied.kind, 'json');
    assert.equal(downloadDenied.status, 403);
    assert.equal(downloadDenied.body.code, 'SHARE_DOWNLOAD_DISABLED');

    // Previously valid active share revoked mid-session immediately fails on next file fetch
    const firstFetch = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_active_dl',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'attachment',
      },
      deps,
    });
    assert.equal(firstFetch.kind, 'binary');

    const shareObj = fx.shareLinks.get('ws_alpha:share_active_dl')!;
    fx.shareLinks.set('ws_alpha:share_active_dl', { ...shareObj, isRevoked: true });

    const afterRevokeFetch = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_active_dl',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(afterRevokeFetch.kind, 'json');
    assert.equal(afterRevokeFetch.status, 403);
    assert.equal(afterRevokeFetch.body.code, 'SHARE_REVOKED');

    // Direct /api/public/share-file rejects when useCount === maxUses (off-by-one prevented)
    fx.shareLinks.set('ws_alpha:share_exhausted', {
      id: 'share_exhausted',
      workspaceId: 'ws_alpha',
      resourceType: 'evidence',
      resourceIds: ['ev_alpha_1'],
      title: 'Exhausted Share',
      tokenHash: sha256Hex(fx.shareSecretToken),
      expiresAt: '2099-01-01T00:00:00.000Z',
      maxUses: 1,
      useCount: 1,
      isRevoked: false,
      allowDownload: true,
    });
    const exhaustedFetch = await handlePublicShareFileRetrieve({
      clientIp: testIp,
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: 'share_exhausted',
        evidenceId: 'ev_alpha_1',
        token: fx.shareSecretToken,
        disposition: 'inline',
      },
      deps,
    });
    assert.equal(exhaustedFetch.kind, 'json');
    assert.equal(exhaustedFetch.status, 403);
    if (exhaustedFetch.kind === 'json') {
      assert.equal(exhaustedFetch.body.code, 'SHARE_MAX_USES_EXCEEDED');
    }
  });

  it('11. Boundary & security checks: 0, 1, 4,199,999, 4,200,000 accepted and 4,200,001, spoofed sizes, malformed Base64, wrong MIME, and missing payload rejected with zero writes', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };
    const baselineBlobs = fx.storageBlobs.size;
    const baselineDocs = fx.evidenceDocs.size;

    // 0-byte upload (empty Base64) -> rejected cleanly with zero writes
    const zeroRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'zero.pdf',
        contentType: 'application/pdf',
        fileBase64: '',
        category: 'invoice',
      },
      deps,
    });
    assert.equal(zeroRes.status, 400);
    assert.equal(fx.storageBlobs.size, baselineBlobs);
    assert.equal(fx.evidenceDocs.size, baselineDocs);

    // Missing payload -> rejected cleanly with zero writes
    const missingPayloadRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'missing.pdf',
        contentType: 'application/pdf',
        category: 'invoice',
      },
      deps,
    });
    assert.equal(missingPayloadRes.status, 400);

    // Malformed Base64 & non-canonical padding bits -> rejected with 400 INVALID_FILE_ENCODING and zero writes
    for (const badB64 of ['not!valid!b64==', 'AB==', 'abc']) {
      const badB64Res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'bad.pdf',
          contentType: 'application/pdf',
          fileBase64: badB64,
          category: 'invoice',
        },
        deps,
      });
      assert.equal(badB64Res.status, 400);
      assert.equal(badB64Res.body.code, 'INVALID_FILE_ENCODING');
    }

    // Wrong MIME type -> rejected with 400 INVALID_EVIDENCE_FILE and zero writes
    const badMimeRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'script_spoof.pdf',
        contentType: 'application/javascript',
        fileBase64: Buffer.from('%PDF-1.4').toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(badMimeRes.status, 400);
    assert.equal(badMimeRes.body.code, 'INVALID_EVIDENCE_FILE');

    // Spoofed magic bytes (HTML/script disguised as PDF) -> rejected with 400 INVALID_EVIDENCE_FILE and zero writes
    const spoofedMagicRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'spoofed.pdf',
        contentType: 'application/pdf',
        fileBase64: Buffer.from('<html><script>alert(1)</script></html>', 'utf8').toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(spoofedMagicRes.status, 400);
    assert.equal(spoofedMagicRes.body.code, 'INVALID_EVIDENCE_FILE');

    assert.equal(fx.storageBlobs.size, baselineBlobs);
    assert.equal(fx.evidenceDocs.size, baselineDocs);

    // 1-byte text file -> accepted
    const oneByteBuf = Buffer.from('a', 'utf8');
    const oneByteRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'one_byte.txt',
        contentType: 'text/plain',
        fileBase64: oneByteBuf.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(oneByteRes.status, 201);
    assert.equal((oneByteRes.body.evidence as GatewayEvidenceDoc).fileSizeBytes, 1);

    // 4,199,999-byte PDF file -> accepted
    const justBelowBuf = makePdfBuffer(MAX_EVIDENCE_FILE_BYTES - 1, 0x42);
    const justBelowRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'just_below.pdf',
        contentType: 'application/pdf',
        fileBase64: justBelowBuf.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(justBelowRes.status, 201);
    assert.equal(
      (justBelowRes.body.evidence as GatewayEvidenceDoc).fileSizeBytes,
      MAX_EVIDENCE_FILE_BYTES - 1
    );

    // Exact 4,200,000-byte PDF file -> accepted (5,600,000 Base64 chars)
    const exactBuf = makePdfBuffer(MAX_EVIDENCE_FILE_BYTES, 0x43);
    const exactB64 = exactBuf.toString('base64');
    assert.equal(exactB64.length, MAX_EVIDENCE_BASE64_CHARS);
    const exactRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'exact_limit.pdf',
        contentType: 'application/pdf',
        fileBase64: exactB64,
        category: 'invoice',
      },
      deps,
    });
    assert.equal(exactRes.status, 201);
    const exactDoc = exactRes.body.evidence as GatewayEvidenceDoc;
    assert.equal(exactDoc.fileSizeBytes, MAX_EVIDENCE_FILE_BYTES);

    const blobsAfterValid = fx.storageBlobs.size;
    const docsAfterValid = fx.evidenceDocs.size;

    // 4,200,001-byte PDF file -> rejected with 413 EVIDENCE_FILE_TOO_LARGE even if client spoofs smaller size!
    const overByOneBuf = makePdfBuffer(MAX_EVIDENCE_FILE_BYTES + 1, 0x44);
    const overByOneRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'over_by_one.pdf',
        contentType: 'application/pdf',
        fileSizeBytes: 12, // adversarial spoofed client size ignored by server
        reportedSizeBytes: 12,
        fileBase64: overByOneBuf.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(overByOneRes.status, 413);
    assert.equal(overByOneRes.body.code, EVIDENCE_FILE_TOO_LARGE_CODE);
    assert.equal(overByOneRes.body.maxFileBytes, MAX_EVIDENCE_FILE_BYTES);
    assert.equal(fx.storageBlobs.size, blobsAfterValid);
    assert.equal(fx.evidenceDocs.size, docsAfterValid);

    // Base64 > 5,600,000 chars (5,600,004) -> rejected 413 before decode with zero Storage/Firestore write
    const preDecodeOverRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'over_b64.pdf',
        contentType: 'application/pdf',
        fileBase64: 'A'.repeat(MAX_EVIDENCE_BASE64_CHARS + 4),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(preDecodeOverRes.status, 413);
    assert.equal(preDecodeOverRes.body.code, EVIDENCE_FILE_TOO_LARGE_CODE);

    // Oversized Base64 payload exceeding 6 MB JSON guard -> rejected 413 without Storage/Firestore write
    const hugeRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'huge.pdf',
        contentType: 'application/pdf',
        fileBase64: 'AAAA'.repeat(1_550_000), // 6,200,000 Base64 chars (> 6,000,000)
        category: 'invoice',
      },
      deps,
    });
    assert.equal(hugeRes.status, 413);
    assert.equal(hugeRes.body.code, EVIDENCE_FILE_TOO_LARGE_CODE);
    assert.equal(fx.storageBlobs.size, blobsAfterValid);
    assert.equal(fx.evidenceDocs.size, docsAfterValid);
  });

  it('12. Platform parity: Netlify & Express accept 4.2 MB JSON upload envelopes and reject > 6 MB JSON or 4,200,001-byte files with 413', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    // Netlify dispatcher accepts full 4,200,000-byte Base64 JSON envelope (< 6,000,000 JSON bytes)
    const exactBuf = makePdfBuffer(MAX_EVIDENCE_FILE_BYTES, 0x45);
    const validEnvelope = JSON.stringify({
      workspaceId: 'ws_alpha',
      fileName: 'netlify_exact.pdf',
      contentType: 'application/pdf',
      fileBase64: exactBuf.toString('base64'),
      category: 'invoice',
      description: 'Max valid Netlify payload',
    });
    assert.ok(Buffer.byteLength(validEnvelope, 'utf8') < MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES);

    const netlifyValid = await dispatchNetlifyFunction(
      {
        httpMethod: 'POST',
        headers: {
          origin: 'http://localhost:3000',
          authorization: 'Bearer tok_member',
        },
        body: validEnvelope,
      },
      {
        allowedMethod: 'POST',
        routeKey: '/api/evidence/upload',
        maxBodyBytes: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
        handler: ({ authHeader, rawBody }) =>
          handleEvidenceUpload({ authHeader, rawBody, deps }),
      }
    );
    assert.equal(netlifyValid.statusCode, 201);

    // Netlify adapter rejects > 6,000,000-byte JSON payload with 413 EVIDENCE_FILE_TOO_LARGE
    const netlifyOverJson = await dispatchNetlifyFunction(
      {
        httpMethod: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: 'x'.repeat(MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES + 1),
      },
      {
        allowedMethod: 'POST',
        routeKey: '/api/evidence/upload',
        maxBodyBytes: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
        handler: async () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(netlifyOverJson.statusCode, 413);
    assert.equal(JSON.parse(netlifyOverJson.body).code, EVIDENCE_FILE_TOO_LARGE_CODE);

    // Real Express API server enforces exact 4.2 MB decoded limit & 6 MB HTTP body limit with JSON 413
    const app = createApiApp({ evidenceGatewayDeps: deps });
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const port = (server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      // Valid 4.2 MB upload through real Express HTTP parser -> 201
      const okHttp = await fetch(`${baseUrl}/api/evidence/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_member',
        },
        body: validEnvelope,
      });
      assert.equal(okHttp.status, 201);

      // 4,200,001-byte decoded upload through real Express -> 413 EVIDENCE_FILE_TOO_LARGE
      const overOneEnvelope = JSON.stringify({
        workspaceId: 'ws_alpha',
        fileName: 'express_over_one.pdf',
        contentType: 'application/pdf',
        fileBase64: makePdfBuffer(MAX_EVIDENCE_FILE_BYTES + 1, 0x46).toString('base64'),
        category: 'invoice',
      });
      const overOneHttp = await fetch(`${baseUrl}/api/evidence/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_member',
        },
        body: overOneEnvelope,
      });
      assert.equal(overOneHttp.status, 413);
      const overOneJson = (await overOneHttp.json()) as { code?: string };
      assert.equal(overOneJson.code, EVIDENCE_FILE_TOO_LARGE_CODE);

      // > 6,000,000-byte HTTP JSON body rejected cleanly by Express JSON parser as structured 413 JSON
      const overJsonHttp = await fetch(`${baseUrl}/api/evidence/upload`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok_member',
        },
        body: JSON.stringify({
          workspaceId: 'ws_alpha',
          fileName: 'too_big_body.pdf',
          contentType: 'application/pdf',
          fileBase64: 'A'.repeat(MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES + 200),
          category: 'invoice',
        }),
      });
      assert.equal(overJsonHttp.status, 413);
      const overJsonBody = (await overJsonHttp.json()) as { code?: string };
      assert.equal(overJsonBody.code, EVIDENCE_FILE_TOO_LARGE_CODE);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('13. Binary preview/download & Netlify dispatcher allow <= 4.2 MB files and reject > 4.2 MB stored objects cleanly', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    // Valid binary retrieval via Netlify dispatcher
    const res = await dispatchBinaryNetlifyFunction(
      {
        httpMethod: 'GET',
        headers: {
          origin: 'http://localhost:3000',
          authorization: 'Bearer tok_member',
        },
        queryStringParameters: {
          workspaceId: 'ws_alpha',
          evidenceId: 'ev_alpha_1',
          disposition: 'attachment',
        },
      },
      {
        allowedMethod: 'GET',
        routeKey: '/api/evidence/file',
        handler: ({ authHeader, query }) =>
          handleEvidenceRetrieve({
            authHeader,
            query,
            deps,
          }),
      }
    );

    assert.equal(res.statusCode, 200);
    assert.equal(res.isBase64Encoded, true);
    assert.equal(res.headers['Content-Type'], 'application/pdf');
    assert.equal(res.headers['Content-Disposition'], 'attachment; filename="invoice_001.pdf"');
    assert.equal(res.headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(res.headers['Cache-Control'], 'no-store');
    assert.deepEqual(Buffer.from(res.body, 'base64'), fx.samplePdf);

    // Oversized stored object (4,200,001 bytes) rejected by handleEvidenceRetrieve, share file, and Netlify binary guard
    const oversizedPath = 'workspaces/ws_alpha/evidence/ev_legacy_big/legacy_big.pdf';
    fx.storageBlobs.set(oversizedPath, Buffer.alloc(MAX_EVIDENCE_FILE_BYTES + 1, 0x47));
    fx.evidenceDocs.set('ws_alpha:ev_legacy_big', {
      id: 'ev_legacy_big',
      workspaceId: 'ws_alpha',
      originalFileName: 'legacy_big.pdf',
      safeFileName: 'legacy_big.pdf',
      storagePath: oversizedPath,
      fileSizeBytes: MAX_EVIDENCE_FILE_BYTES + 1,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'invoice',
      description: 'Legacy oversized doc',
      uploadedBy: 'uid_member',
      uploadedByName: 'Member One',
      uploadedAt: '2026-06-01T00:00:00.000Z',
      updatedAt: '2026-06-01T00:00:00.000Z',
      updatedBy: 'uid_member',
      transactionIds: ['tx_001'],
      primaryTransactionId: 'tx_001',
      reviewStatus: 'verified',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_recorded',
      sha256: sha256Hex('legacy'),
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-06-01T00:00:00.000Z',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    });

    const retrieveOver = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_legacy_big', disposition: 'inline' },
      deps,
    });
    assert.equal(retrieveOver.kind, 'json');
    assert.equal(retrieveOver.status, 413);
    assert.equal(retrieveOver.body.code, EVIDENCE_FILE_TOO_LARGE_CODE);

    // Even if handler mistakenly returned a > 4.2 MB buffer, Netlify binary dispatcher blocks before Base64 response
    const dispatcherOver = await dispatchBinaryNetlifyFunction(
      {
        httpMethod: 'GET',
        headers: { origin: 'http://localhost:3000' },
      },
      {
        allowedMethod: 'GET',
        routeKey: '/api/evidence/file',
        handler: () => ({
          kind: 'binary',
          status: 200,
          buffer: Buffer.alloc(MAX_EVIDENCE_FILE_BYTES + 1, 0x48),
          contentType: 'application/pdf',
          disposition: 'inline',
          fileName: 'too_big.pdf',
        }),
      }
    );
    assert.equal(dispatcherOver.statusCode, 413);
    assert.equal(JSON.parse(dispatcherOver.body).code, EVIDENCE_FILE_TOO_LARGE_CODE);
  });

  it('14. Server-authoritative SHA-256 recheck persists actual recomputed digest for MATCH, MISMATCH, and UNAVAILABLE, and fails explicitly on errors', async () => {
    // A. Matching bytes -> status=200, integrityStatus=hash_matches, integrityCheck persisted with identical recomputedSha256
    const fxMatch = createInMemoryGatewayFixture();
    const depsMatch = {
      verifyToken: fxMatch.verifyToken,
      store: fxMatch.store,
      hasCredentials: () => true,
      now: () => new Date('2026-07-01T12:00:00.000Z'),
    };
    const matchRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        evidenceId: 'ev_alpha_1',
        actorName: 'Member One',
      },
      deps: depsMatch,
    });
    assert.equal(matchRes.status, 200);
    assert.equal(matchRes.body.status, 'MATCH');
    const matchEvidence = matchRes.body.evidence as GatewayEvidenceDoc;
    const matchCheck = matchRes.body.integrityCheck as IntegrityCheckRecord;
    assert.equal(matchEvidence.integrityStatus, 'hash_matches');
    assert.equal(matchEvidence.lastIntegrityCheckAt, '2026-07-01T12:00:00.000Z');
    assert.equal(matchCheck.workspaceId, 'ws_alpha');
    assert.equal(matchCheck.evidenceId, 'ev_alpha_1');
    assert.equal(matchCheck.recordedSha256, fxMatch.samplePdfHash);
    assert.equal(matchCheck.recomputedSha256, fxMatch.samplePdfHash);
    assert.equal(matchCheck.status, 'MATCH');
    assert.equal(matchCheck.checkedBy, 'uid_member');
    assert.equal(matchCheck.checkedByName, 'Member One');
    assert.equal(matchCheck.checkedAt, '2026-07-01T12:00:00.000Z');
    assert.equal(fxMatch.integrityChecks.length, 1);
    assert.equal(fxMatch.integrityChecks[0].recomputedSha256, fxMatch.samplePdfHash);

    // B. Tampered / mismatched Storage bytes -> persists ACTUAL recomputed SHA-256 (never copied from evidence.sha256)
    const tamperedBytes = Buffer.from('%PDF-1.4\nTAMPERED BYTES\n');
    const expectedTamperedHash = sha256Hex(tamperedBytes);
    assert.notEqual(expectedTamperedHash, fxMatch.samplePdfHash);
    fxMatch.storageBlobs.set(
      'workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf',
      tamperedBytes
    );
    const mismatchRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_owner',
      rawBody: {
        workspaceId: 'ws_alpha',
        evidenceId: 'ev_alpha_1',
        actorName: 'Workspace Owner',
      },
      deps: {
        ...depsMatch,
        now: () => new Date('2026-07-02T09:30:00.000Z'),
      },
    });
    assert.equal(mismatchRes.status, 200);
    assert.equal(mismatchRes.body.status, 'MISMATCH');
    const mismatchEvidence = mismatchRes.body.evidence as GatewayEvidenceDoc;
    const mismatchCheck = mismatchRes.body.integrityCheck as IntegrityCheckRecord;
    assert.equal(mismatchEvidence.integrityStatus, 'hash_mismatch');
    assert.equal(mismatchCheck.recordedSha256, fxMatch.samplePdfHash);
    assert.equal(mismatchCheck.recomputedSha256, expectedTamperedHash);
    assert.notEqual(mismatchCheck.recomputedSha256, mismatchCheck.recordedSha256);
    assert.equal(mismatchCheck.status, 'MISMATCH');
    assert.equal(mismatchCheck.checkedBy, 'uid_owner');
    assert.equal(fxMatch.integrityChecks.length, 2);
    assert.equal(fxMatch.integrityChecks[1].recomputedSha256, expectedTamperedHash);

    // C. Missing / unavailable Storage object -> persists 'unavailable' / 'UNAVAILABLE' with empty recomputedSha256 & returns explicit 404
    fxMatch.storageBlobs.delete('workspaces/ws_alpha/evidence/ev_alpha_2/packing_slip.txt');
    const missingFileRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        evidenceId: 'ev_alpha_2',
        actorName: 'Member One',
      },
      deps: depsMatch,
    });
    assert.equal(missingFileRes.status, 404);
    assert.equal(missingFileRes.body.code, 'STORAGE_OBJECT_NOT_FOUND');
    assert.equal(missingFileRes.body.status, 'UNAVAILABLE');
    const unavailableEvidence = missingFileRes.body.evidence as GatewayEvidenceDoc;
    const unavailableCheck = missingFileRes.body.integrityCheck as IntegrityCheckRecord;
    assert.equal(unavailableEvidence.integrityStatus, 'unavailable');
    assert.equal(unavailableCheck.status, 'UNAVAILABLE');
    assert.equal(unavailableCheck.recomputedSha256, '');
    assert.equal(
      fxMatch.evidenceDocs.get('ws_alpha:ev_alpha_2')?.integrityStatus,
      'unavailable'
    );
    assert.equal(fxMatch.integrityChecks.length, 3);

    // D. Firestore batch commit failure -> returns explicit 500 without falsely marking evidence or history updated
    const fxFailCommit = createInMemoryGatewayFixture({ failIntegrityCommit: true });
    const failCommitRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_member',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: {
        verifyToken: fxFailCommit.verifyToken,
        store: fxFailCommit.store,
        hasCredentials: () => true,
      },
    });
    assert.equal(failCommitRes.status, 500);
    assert.equal(failCommitRes.body.code, 'FIRESTORE_COMMIT_FAILED');
    assert.equal(
      fxFailCommit.evidenceDocs.get('ws_alpha:ev_alpha_1')?.integrityStatus,
      'hash_recorded'
    );
    assert.equal(fxFailCommit.integrityChecks.length, 0);

    // E. Storage read failure -> returns explicit 500 without mutating state
    const fxFailRead = createInMemoryGatewayFixture({ failStorageRead: true });
    const failReadRes = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_member',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: {
        verifyToken: fxFailRead.verifyToken,
        store: fxFailRead.store,
        hasCredentials: () => true,
      },
    });
    assert.equal(failReadRes.status, 500);
    assert.equal(failReadRes.body.code, 'STORAGE_READ_FAILED');
    assert.equal(
      fxFailRead.evidenceDocs.get('ws_alpha:ev_alpha_1')?.integrityStatus,
      'hash_recorded'
    );
    assert.equal(fxFailRead.integrityChecks.length, 0);

    // F. Unauthorized & cross-workspace integrity recheck attempts rejected with zero writes
    const outsiderRecheck = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_outsider',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: depsMatch,
    });
    assert.equal(outsiderRecheck.status, 403);
    const unverifiedRecheck = await handleEvidenceIntegrityRecheck({
      authHeader: 'Bearer tok_unverified',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: depsMatch,
    });
    assert.equal(unverifiedRecheck.status, 403);
    assert.equal(fxMatch.integrityChecks.length, 3);
  });

  it('15. Ignores client-supplied sha256, storagePath, ownership, and status tampering, and rejects cross-workspace tx links, suspended members, and unverified emails', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = {
      verifyToken: fx.verifyToken,
      store: fx.store,
      hasCredentials: () => true,
      now: () => new Date('2026-08-01T10:00:00.000Z'),
    };
    const payloadBytes = Buffer.from('%PDF-1.4\nTamperCheck\n');
    const actualSha256 = sha256Hex(payloadBytes);

    const tamperedUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        id: 'ev_forced_id',
        workspaceId: 'ws_alpha',
        actorName: 'Spoofed SuperAdmin',
        uploadedBy: 'uid_owner',
        uploadedByName: 'Spoofed SuperAdmin',
        updatedBy: 'uid_owner',
        storagePath: 'workspaces/ws_beta/evidence/ev_beta_1/secret_beta.pdf',
        sha256: '0'.repeat(64),
        integrityStatus: 'hash_matches',
        reviewStatus: 'verified',
        extractionStatus: 'completed',
        isArchived: true,
        lastIntegrityCheckAt: '2026-01-01T00:00:00.000Z',
        fileName: 'tamper_attempt.pdf',
        contentType: 'application/pdf',
        fileBase64: payloadBytes.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(tamperedUpload.status, 201);
    const created = tamperedUpload.body.evidence as GatewayEvidenceDoc;
    assert.notEqual(created.id, 'ev_forced_id');
    assert.equal(created.uploadedBy, 'uid_member');
    assert.equal(created.uploadedByName, 'Member One');
    assert.equal(created.updatedBy, 'uid_member');
    assert.equal(created.storagePath, `workspaces/ws_alpha/evidence/${created.id}/${created.safeFileName}`);
    assert.equal(created.sha256, actualSha256);
    assert.notEqual(created.sha256, '0'.repeat(64));
    assert.equal(created.integrityStatus, 'hash_recorded');
    assert.equal(created.reviewStatus, 'pending_review');
    assert.equal(created.extractionStatus, 'not_requested');
    assert.equal(created.isArchived, false);
    assert.equal(created.lastIntegrityCheckAt, null);

    const blobCountBeforeDenials = fx.storageBlobs.size;
    const docCountBeforeDenials = fx.evidenceDocs.size;

    // Cross-workspace transaction link rejected with zero writes
    const crossTxUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'cross_tx.pdf',
        contentType: 'application/pdf',
        fileBase64: payloadBytes.toString('base64'),
        category: 'invoice',
        transactionIds: ['tx_beta_1'],
      },
      deps,
    });
    assert.equal(crossTxUpload.status, 404);
    assert.equal(crossTxUpload.body.code, 'TRANSACTION_NOT_FOUND');

    // Suspended member upload rejected with zero writes
    const suspendedUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_suspended',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'suspended.pdf',
        contentType: 'application/pdf',
        fileBase64: payloadBytes.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(suspendedUpload.status, 403);
    assert.equal(suspendedUpload.body.code, 'WORKSPACE_MEMBERSHIP_DENIED');

    // Unverified email upload rejected with zero writes
    const unverifiedUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_unverified',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'unverified.pdf',
        contentType: 'application/pdf',
        fileBase64: payloadBytes.toString('base64'),
        category: 'invoice',
      },
      deps,
    });
    assert.equal(unverifiedUpload.status, 403);
    assert.equal(unverifiedUpload.body.code, 'EMAIL_NOT_VERIFIED');

    assert.equal(fx.storageBlobs.size, blobCountBeforeDenials);
    assert.equal(fx.evidenceDocs.size, docCountBeforeDenials);
  });

  it('16. Enforces post-upload Storage byte verification, protects pre-existing blobs on collision, and handles rollback failures explicitly', async () => {
    const fileBytes = Buffer.from('%PDF-1.4\nVerified Bytes\n');

    // A. Missing Storage object after put -> 500 STORAGE_UPLOAD_VERIFICATION_FAILED, zero Firestore docs created
    const fxSilent = createInMemoryGatewayFixture({ simulateSilentPutFailure: true });
    const silentDocsBefore = fxSilent.evidenceDocs.size;
    const silentRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'missing_after_put.pdf',
        contentType: 'application/pdf',
        fileBase64: fileBytes.toString('base64'),
        category: 'invoice',
      },
      deps: { verifyToken: fxSilent.verifyToken, store: fxSilent.store, hasCredentials: () => true },
    });
    assert.equal(silentRes.status, 500);
    assert.equal(silentRes.body.code, 'STORAGE_UPLOAD_VERIFICATION_FAILED');
    assert.equal(fxSilent.evidenceDocs.size, silentDocsBefore);

    // B. Corrupted Storage bytes after put -> 500 STORAGE_UPLOAD_VERIFICATION_FAILED, newly written blob cleaned up, zero Firestore docs created
    const fxCorrupt = createInMemoryGatewayFixture({ simulateCorruptedPut: true });
    const corruptBlobsBefore = fxCorrupt.storageBlobs.size;
    const corruptDocsBefore = fxCorrupt.evidenceDocs.size;
    const corruptRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'corrupt_after_put.pdf',
        contentType: 'application/pdf',
        fileBase64: fileBytes.toString('base64'),
        category: 'invoice',
      },
      deps: { verifyToken: fxCorrupt.verifyToken, store: fxCorrupt.store, hasCredentials: () => true },
    });
    assert.equal(corruptRes.status, 500);
    assert.equal(corruptRes.body.code, 'STORAGE_UPLOAD_VERIFICATION_FAILED');
    assert.equal(fxCorrupt.storageBlobs.size, corruptBlobsBefore);
    assert.equal(fxCorrupt.evidenceDocs.size, corruptDocsBefore);

    // C. Collision with pre-existing Storage object / evidence doc -> 409 STORAGE_COLLISION and NEVER deletes pre-existing blob
    const fxCollision = createInMemoryGatewayFixture();
    const existingPath = 'workspaces/ws_alpha/evidence/ev_alpha_1/invoice_001.pdf';
    const existingBlobBefore = fxCollision.storageBlobs.get(existingPath);
    const existingDocBefore = fxCollision.evidenceDocs.get('ws_alpha:ev_alpha_1');
    const collisionRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'invoice_001.pdf',
        contentType: 'application/pdf',
        fileBase64: fileBytes.toString('base64'),
        category: 'invoice',
      },
      deps: {
        verifyToken: fxCollision.verifyToken,
        store: fxCollision.store,
        hasCredentials: () => true,
        generateId: () => 'ev_alpha_1',
      },
    });
    assert.equal(collisionRes.status, 409);
    assert.equal(collisionRes.body.code, 'STORAGE_COLLISION');
    assert.deepEqual(fxCollision.storageBlobs.get(existingPath), existingBlobBefore);
    assert.deepEqual(fxCollision.evidenceDocs.get('ws_alpha:ev_alpha_1'), existingDocBefore);

    // D. Firestore commit failure + rollback delete failure -> explicit 500 error (never false success)
    const fxDoubleFail = createInMemoryGatewayFixture({
      failFirestoreCommit: true,
      failStorageDelete: true,
    });
    const doubleFailDocsBefore = fxDoubleFail.evidenceDocs.size;
    const doubleFailRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'rollback_fail.pdf',
        contentType: 'application/pdf',
        fileBase64: fileBytes.toString('base64'),
        category: 'invoice',
      },
      deps: {
        verifyToken: fxDoubleFail.verifyToken,
        store: fxDoubleFail.store,
        hasCredentials: () => true,
      },
    });
    assert.equal(doubleFailRes.status, 500);
    assert.equal(doubleFailRes.body.code, 'FIRESTORE_COMMIT_FAILED');
    assert.equal(fxDoubleFail.evidenceDocs.size, doubleFailDocsBefore);
    assert.match(String(doubleFailRes.body.error), /cleanup of uploaded object also failed/i);
  });

  it('17. Enforces atomic create-only upload, exact-generation verification, and generation-pinned rollback under concurrency and race conditions', async () => {
    const fileBytesA = Buffer.from('%PDF-1.4\nUpload Request A\n');
    const fileBytesB = Buffer.from('%PDF-1.4\nUpload Request B\n');

    // 1. Pre-existing Storage object WITHOUT Firestore doc -> putStorageObject fails 412 -> 409 STORAGE_COLLISION, existing blob untouched, zero deletes
    {
      const fx = createInMemoryGatewayFixture();
      const targetPath = 'workspaces/ws_alpha/evidence/ev_orphan_blob/doc.pdf';
      const originalBlob = Buffer.from('%PDF-1.4\nPreexisting Orphan\n');
      fx.setStorageEntry(targetPath, originalBlob, '777');

      // Override preflight to simulate race where preflight didn't catch it or saw stale state,
      // forcing atomic ifGenerationMatch=0 putStorageObject to reject with 412.
      let existsCheckCount = 0;
      const racingStore: EvidenceGatewayStore = {
        ...fx.store,
        async storageObjectExists(p, opts) {
          existsCheckCount += 1;
          if (existsCheckCount === 1 && !opts?.generation) {
            return false;
          }
          return fx.store.storageObjectExists(p, opts);
        },
      };

      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'doc.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: racingStore,
          hasCredentials: () => true,
          generateId: () => 'ev_orphan_blob',
        },
      });
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'STORAGE_COLLISION');
      assert.deepEqual(fx.storageBlobs.get(targetPath), originalBlob);
      assert.equal(fx.storageGenerations.get(targetPath), '777');
      assert.equal(fx.deleteCalls.length, 0);
      assert.equal(fx.evidenceDocs.has('ws_alpha:ev_orphan_blob'), false);
    }

    // 2. Two concurrent uploads racing on the exact same evidenceId/storagePath (deterministic barrier)
    {
      const putBarrier = createDeferred<void>();
      let preflightCalls = 0;
      const bothPassedPreflight = createDeferred<void>();

      const fx = createInMemoryGatewayFixture({
        async beforePut() {
          await putBarrier.promise;
        },
      });

      const synchronizedStore: EvidenceGatewayStore = {
        ...fx.store,
        async storageObjectExists(p, opts) {
          const res = await fx.store.storageObjectExists(p, opts);
          if (!opts?.generation) {
            preflightCalls += 1;
            if (preflightCalls === 2) {
              bothPassedPreflight.resolve();
            }
          }
          return res;
        },
      };

      const reqAPromise = handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'race.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: synchronizedStore,
          hasCredentials: () => true,
          generateId: () => 'ev_race_target',
        },
      });

      const reqBPromise = handleEvidenceUpload({
        authHeader: 'Bearer tok_owner',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'race.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesB.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: synchronizedStore,
          hasCredentials: () => true,
          generateId: () => 'ev_race_target',
        },
      });

      await bothPassedPreflight.promise;
      putBarrier.resolve();

      const [resA, resB] = await Promise.all([reqAPromise, reqBPromise]);
      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      assert.deepEqual(statuses, [201, 409]);

      const winner = resA.status === 201 ? resA : resB;
      const loser = resA.status === 409 ? resA : resB;
      const winnerBytes = resA.status === 201 ? fileBytesA : fileBytesB;

      assert.equal(loser.body.code, 'STORAGE_COLLISION');
      assert.equal(fx.deleteCalls.length, 0);
      assert.equal(fx.putCalls.every((c) => c.ifGenerationMatch === '0'), true);
      const targetPath = 'workspaces/ws_alpha/evidence/ev_race_target/race.pdf';
      assert.deepEqual(fx.storageBlobs.get(targetPath), winnerBytes);
      const storedDoc = fx.evidenceDocs.get('ws_alpha:ev_race_target');
      assert.ok(storedDoc);
      assert.equal(storedDoc.sha256, sha256Hex(winnerBytes));
      assert.equal((winner.body.evidence as GatewayEvidenceDoc).sha256, sha256Hex(winnerBytes));
    }

    // 3. Replacement between putStorageObject and post-upload verification -> pinned verification fails, replacement preserved
    {
      const replacementBytes = Buffer.from('%PDF-1.4\nReplacement Gen 2\n');
      const fx = createInMemoryGatewayFixture({
        afterPut(storagePath) {
          fx.setStorageEntry(storagePath, replacementBytes, '9999');
        },
      });

      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'replaced_before_verify.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_verify_race',
        },
      });

      const targetPath = 'workspaces/ws_alpha/evidence/ev_verify_race/replaced_before_verify.pdf';
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'STORAGE_UPLOAD_VERIFICATION_FAILED');
      assert.match(String(res.body.error), /different object generation/i);
      assert.equal(fx.evidenceDocs.has('ws_alpha:ev_verify_race'), false);
      assert.deepEqual(fx.storageBlobs.get(targetPath), replacementBytes);
      assert.equal(fx.storageGenerations.get(targetPath), '9999');
      assert.equal(fx.deleteCalls.length, 1);
      assert.equal(fx.deleteCalls[0].outcome, 'precondition_failed');
      assert.equal(fx.existCalls.some((c) => c.generation === '101'), true);
    }

    // 4. Corrupted post-upload bytes on own generation -> generation-pinned delete cleans up own object only
    {
      const fx = createInMemoryGatewayFixture({ simulateCorruptedPut: true });
      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'corrupt_pinned.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_corrupt_pinned',
        },
      });
      const targetPath = 'workspaces/ws_alpha/evidence/ev_corrupt_pinned/corrupt_pinned.pdf';
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'STORAGE_UPLOAD_VERIFICATION_FAILED');
      assert.equal(fx.storageBlobs.has(targetPath), false);
      assert.equal(fx.deleteCalls.length, 1);
      assert.equal(fx.deleteCalls[0].generation, '101');
      assert.equal(fx.deleteCalls[0].outcome, 'deleted');
    }

    // 5. Firestore commit failure -> generation-pinned rollback deletes exact created generation
    {
      const fx = createInMemoryGatewayFixture({ failFirestoreCommit: true });
      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'commit_fail_pinned.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_commit_fail_pinned',
        },
      });
      const targetPath = 'workspaces/ws_alpha/evidence/ev_commit_fail_pinned/commit_fail_pinned.pdf';
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'FIRESTORE_COMMIT_FAILED');
      assert.match(String(res.body.error), /uploaded bytes were rolled back/i);
      assert.equal(fx.storageBlobs.has(targetPath), false);
      assert.equal(fx.deleteCalls.length, 1);
      assert.equal(fx.deleteCalls[0].generation, '101');
      assert.equal(fx.deleteCalls[0].outcome, 'deleted');
    }

    // 6. Firestore commit failure + replacement generation before rollback -> 412 safe refusal, replacement preserved, never falls back to unconditional delete
    {
      const replacementBytes = Buffer.from('%PDF-1.4\nNewer Generation Owner\n');
      const fx = createInMemoryGatewayFixture({
        failFirestoreCommit: true,
        beforeDelete(storagePath) {
          fx.setStorageEntry(storagePath, replacementBytes, '555');
        },
      });

      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'replaced_before_rollback.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_rollback_412',
        },
      });
      const targetPath = 'workspaces/ws_alpha/evidence/ev_rollback_412/replaced_before_rollback.pdf';
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'FIRESTORE_COMMIT_FAILED');
      assert.match(String(res.body.error), /rollback skipped because a different object generation/i);
      assert.deepEqual(fx.storageBlobs.get(targetPath), replacementBytes);
      assert.equal(fx.storageGenerations.get(targetPath), '555');
      assert.equal(fx.deleteCalls.length, 1);
      assert.equal(fx.deleteCalls[0].generation, '101');
      assert.equal(fx.deleteCalls[0].outcome, 'precondition_failed');
    }

    // 7. Large 64-bit string generation (> Number.MAX_SAFE_INTEGER) preserved without JS number precision loss
    {
      // Number("9007199254740993") === 9007199254740992 in IEEE-754 float; string must stay "9007199254740993"!
      const fx = createInMemoryGatewayFixture({
        initialGenerationCounter: 9007199254740992n,
        failFirestoreCommit: true,
      });

      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'large_gen.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_large_gen',
        },
      });

      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'FIRESTORE_COMMIT_FAILED');
      assert.equal(fx.putCalls[0].generationReturned, '9007199254740993');
      assert.equal(fx.existCalls.find((c) => c.generation)?.generation, '9007199254740993');
      assert.equal(fx.readCalls[0].generation, '9007199254740993');
      assert.equal(fx.deleteCalls[0].generation, '9007199254740993');
      assert.equal(fx.deleteCalls[0].outcome, 'deleted');
    }

    // 8. Transient non-412 failure in putStorageObject -> 500 STORAGE_WRITE_FAILED, zero delete calls
    {
      const fx = createInMemoryGatewayFixture({ failStorageWrite: true });
      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'write_err.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_write_err',
        },
      });
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'STORAGE_WRITE_FAILED');
      assert.equal(fx.deleteCalls.length, 0);
    }

    // 9. Transient failures in preflight getEvidence or storageObjectExists -> structured 500 STORAGE_PREFLIGHT_FAILED
    {
      const fxPreExists = createInMemoryGatewayFixture({ failPreflightExists: true });
      const resExists = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'preflight_exists.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fxPreExists.verifyToken,
          store: fxPreExists.store,
          hasCredentials: () => true,
          generateId: () => 'ev_pre_exists',
        },
      });
      assert.equal(resExists.status, 500);
      assert.equal(resExists.body.code, 'STORAGE_PREFLIGHT_FAILED');
      assert.equal(fxPreExists.putCalls.length, 0);

      const fxPreDoc = createInMemoryGatewayFixture({ failPreflightGetEvidence: true });
      const resDoc = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'preflight_doc.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fxPreDoc.verifyToken,
          store: fxPreDoc.store,
          hasCredentials: () => true,
          generateId: () => 'ev_pre_doc',
        },
      });
      assert.equal(resDoc.status, 500);
      assert.equal(resDoc.body.code, 'STORAGE_PREFLIGHT_FAILED');
      assert.equal(fxPreDoc.putCalls.length, 0);
    }

    // 10. Firestore ALREADY_EXISTS (code 6) during commitEvidenceUpload -> rolls back created generation and returns 409 STORAGE_COLLISION
    {
      const fx = createInMemoryGatewayFixture({ failFirestoreAlreadyExists: true });
      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'firestore_collision.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_fs_collision',
        },
      });
      const targetPath = 'workspaces/ws_alpha/evidence/ev_fs_collision/firestore_collision.pdf';
      assert.equal(res.status, 409);
      assert.equal(res.body.code, 'STORAGE_COLLISION');
      assert.equal(fx.storageBlobs.has(targetPath), false);
      assert.equal(fx.deleteCalls.length, 1);
      assert.equal(fx.deleteCalls[0].generation, '101');
      assert.equal(fx.deleteCalls[0].outcome, 'deleted');
    }

    // 11. Upload returning no valid generation fails closed (500 STORAGE_WRITE_FAILED, zero delete calls) & 412 classifier checks
    {
      const fx = createInMemoryGatewayFixture({ omitPutGeneration: true });
      const res = await handleEvidenceUpload({
        authHeader: 'Bearer tok_member',
        rawBody: {
          workspaceId: 'ws_alpha',
          fileName: 'missing_gen.pdf',
          contentType: 'application/pdf',
          fileBase64: fileBytesA.toString('base64'),
          category: 'invoice',
        },
        deps: {
          verifyToken: fx.verifyToken,
          store: fx.store,
          hasCredentials: () => true,
          generateId: () => 'ev_missing_gen',
        },
      });
      assert.equal(res.status, 500);
      assert.equal(res.body.code, 'STORAGE_WRITE_FAILED');
      assert.equal(fx.deleteCalls.length, 0);

      assert.equal(isStoragePreconditionFailedError({ code: 412 }), true);
      assert.equal(isStoragePreconditionFailedError({ response: { statusCode: 412 } }), true);
      assert.equal(isStoragePreconditionFailedError({ errors: [{ reason: 'conditionNotMet' }] }), true);
      assert.equal(isStoragePreconditionFailedError({ code: 500, response: { statusCode: 500 } }), false);
      assert.equal(isStoragePreconditionFailedError(null), false);
    }
  });

  it('15. Feature E offline sync idempotency & sync-reconcile enforcement', async () => {
    const fx = createInMemoryGatewayFixture();
    const deps = { verifyToken: fx.verifyToken, store: fx.store, hasCredentials: () => true };

    const bytesA = Buffer.from('%PDF-1.4\nOffline Sync Sample\n');
    const shaA = sha256Hex(bytesA);
    const bytesB = Buffer.from('%PDF-1.4\nDifferent Payload\n');

    // 1. Mismatched localSha256 rejected cleanly before Storage write
    const badShaRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'offline_1.pdf',
        contentType: 'application/pdf',
        fileBase64: bytesA.toString('base64'),
        category: 'receipt',
        clientRequestId: 'req_offline_alpha_001',
        localSha256: '0'.repeat(64),
      },
      deps,
    });
    assert.equal(badShaRes.status, 400);
    assert.equal(badShaRes.body.code, 'LOCAL_SHA256_MISMATCH');

    // 2. First offline sync upload commits with clientRequestId
    const firstUpload = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'offline_1.pdf',
        contentType: 'application/pdf',
        fileBase64: bytesA.toString('base64'),
        category: 'receipt',
        clientRequestId: 'req_offline_alpha_001',
        localSha256: shaA,
        capturedOfflineAt: '2026-12-01T08:00:00.000Z',
      },
      deps,
    });
    assert.equal(firstUpload.status, 201);
    const firstEv = firstUpload.body.evidence as GatewayEvidenceDoc;

    // 3. Re-transmitted identical upload with same clientRequestId & matching SHA-256 returns 200 idempotentReplay without duplicating Storage/Firestore docs
    const countBeforeReplay = fx.storageBlobs.size;
    const replayRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'offline_1.pdf',
        contentType: 'application/pdf',
        fileBase64: bytesA.toString('base64'),
        category: 'receipt',
        clientRequestId: 'req_offline_alpha_001',
        localSha256: shaA,
      },
      deps,
    });
    assert.equal(replayRes.status, 200);
    assert.equal(replayRes.body.idempotentReplay, true);
    assert.equal((replayRes.body.evidence as GatewayEvidenceDoc).id, firstEv.id);
    assert.equal(fx.storageBlobs.size, countBeforeReplay);

    // 4. Reusing same clientRequestId with DIFFERENT bytes returns 409 IDEMPOTENCY_CONFLICT
    const mismatchRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'offline_1.pdf',
        contentType: 'application/pdf',
        fileBase64: bytesB.toString('base64'),
        category: 'receipt',
        clientRequestId: 'req_offline_alpha_001',
      },
      deps,
    });
    assert.equal(mismatchRes.status, 409);
    assert.equal(mismatchRes.body.code, 'IDEMPOTENCY_CONFLICT');

    // 5. Upload linked to archived transaction rejected with 409 TRANSACTION_ARCHIVED
    const archivedTxRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        fileName: 'offline_archived.pdf',
        contentType: 'application/pdf',
        fileBase64: bytesB.toString('base64'),
        category: 'receipt',
        transactionIds: ['tx_archived'],
      },
      deps,
    });
    assert.equal(archivedTxRes.status, 409);
    assert.equal(archivedTxRes.body.code, 'TRANSACTION_ARCHIVED');

    // 6. sync-reconcile endpoint checks:
    // a) viewer denied (403)
    const viewerReconcile = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_viewer',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_viewer_test',
        localSha256: shaA,
        fileName: 'offline_1.pdf',
        transactionIds: [],
      },
      deps,
    });
    assert.equal(viewerReconcile.status, 403);
    assert.equal(viewerReconcile.body.code, 'INSUFFICIENT_ROLE_PERMISSION');

    // b) already_synced replay
    const recAlreadySynced = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_offline_alpha_001',
        localSha256: shaA,
        fileName: 'offline_1.pdf',
        transactionIds: [],
      },
      deps,
    });
    assert.equal(recAlreadySynced.status, 200);
    assert.equal(recAlreadySynced.body.status, 'already_synced');

    // c) duplicate_sha256_on_server conflict with new clientRequestId
    const recDupSha = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_new_client_copy',
        localSha256: shaA,
        fileName: 'offline_1_copy.pdf',
        transactionIds: [],
      },
      deps,
    });
    assert.equal(recDupSha.status, 200);
    assert.equal(recDupSha.body.status, 'conflict');
    assert.equal(recDupSha.body.conflictReason, 'duplicate_sha256_on_server');

    // d) linked_transaction_archived & linked_transaction_missing conflicts
    const recArchived = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_tx_arch_001',
        localSha256: sha256Hex(bytesB),
        fileName: 'offline_arch.pdf',
        transactionIds: ['tx_archived'],
      },
      deps,
    });
    assert.equal(recArchived.status, 200);
    assert.equal(recArchived.body.status, 'conflict');
    assert.equal(recArchived.body.conflictReason, 'linked_transaction_archived');

    const recMissing = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_tx_missing_001',
        localSha256: sha256Hex(bytesB),
        fileName: 'offline_miss.pdf',
        transactionIds: ['tx_nonexistent'],
      },
      deps,
    });
    assert.equal(recMissing.status, 200);
    assert.equal(recMissing.body.status, 'conflict');
    assert.equal(recMissing.body.conflictReason, 'linked_transaction_missing');

    // e) clear_to_upload when novel bytes & valid transaction
    const recClear = await handleEvidenceSyncReconcile({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        clientRequestId: 'req_fresh_clear_001',
        localSha256: sha256Hex(bytesB),
        fileName: 'fresh.pdf',
        transactionIds: ['tx_001'],
      },
      deps,
    });
    assert.equal(recClear.status, 200);
    assert.equal(recClear.body.status, 'clear_to_upload');
  });

  it('returns 503 ADMIN_IAM_PERMISSION_DENIED when Firestore or Storage rejects the runtime service account', async () => {
    const fx = createInMemoryGatewayFixture();
    const iamDeniedStore: typeof fx.store = {
      ...fx.store,
      async getWorkspace() {
        throw Object.assign(new Error('7 PERMISSION_DENIED: Missing or insufficient permissions.'), {
          code: 7,
        });
      },
    };

    const readRes = await handleEvidenceRetrieve({
      authHeader: 'Bearer tok_member',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_alpha_1' },
      deps: { verifyToken: fx.verifyToken, store: iamDeniedStore, hasCredentials: () => true },
    });
    assert.equal(readRes.kind, 'json');
    assert.equal(readRes.status, 503);
    if (readRes.kind === 'json') {
      assert.equal(readRes.body.code, 'ADMIN_IAM_PERMISSION_DENIED');
    }

    const storageDeniedStore: typeof fx.store = {
      ...fx.store,
      async putStorageObject() {
        throw Object.assign(new Error('Caller does not have storage.objects.create permission'), {
          code: 403,
        });
      },
    };
    const uploadBytes = Buffer.from('%PDF-1.4\nIAM test\n');
    const upRes = await handleEvidenceUpload({
      authHeader: 'Bearer tok_member',
      rawBody: {
        workspaceId: 'ws_alpha',
        actorName: 'Member One',
        fileName: 'iam-test.pdf',
        contentType: 'application/pdf',
        fileBase64: uploadBytes.toString('base64'),
        category: 'receipt',
        description: 'IAM denied test',
        transactionIds: ['tx_001'],
      },
      deps: { verifyToken: fx.verifyToken, store: storageDeniedStore, hasCredentials: () => true },
    });
    assert.equal(upRes.status, 503);
    assert.equal(upRes.body.code, 'ADMIN_IAM_PERMISSION_DENIED');
  });
});
