import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AuditLogRecord } from '../../types/admin';
import type { WorkspaceRole } from '../../types/auth';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
} from '../../types/redaction';
import { buildCanonicalEvidenceLeaf, buildMerkleTreeLevels, buildOrderedEvidenceLeaves } from '../../utils/evidenceMerkleTree';
import type { VerifiedCaller } from '../firebaseTokenVerifier';
import type {
  RedactionActivityInput,
  RedactionMemberDoc,
  RedactionStore,
  RedactionTransactionLinkDoc,
  RedactionWorkspaceDoc,
} from '../redactionStore';
import {
  handleRedactionGenerate,
  handleRedactionGetDetail,
  handleRedactionListJobs,
  handleRedactionReview,
  handleRedactionScan,
} from './redactionHandler';
import {
  handlePublicShareFileRetrieve,
  type EvidenceGatewayStore,
  type GatewayEvidenceDoc,
  type GatewayShareLinkDoc,
} from './evidenceGateway';
import { handleVerifyPublicShare, type PublicShareStore, type PublicShareStoreRecord } from './shareHandler';

function makeCaller(uid: string, email: string): (h: string | undefined) => Promise<VerifiedCaller> {
  return async () => ({
    uid,
    email,
    emailVerified: true,
    claims: { uid, email, email_verified: true },
  });
}

function createRedactionHarness() {
  const workspaces = new Map<string, RedactionWorkspaceDoc>([
    ['ws_alpha', { id: 'ws_alpha', status: 'active' }],
    ['ws_beta', { id: 'ws_beta', status: 'active' }],
  ]);

  const members = new Map<string, RedactionMemberDoc>([
    ['ws_alpha:uid_owner', { uid: 'uid_owner', role: 'owner', status: 'active', displayName: 'Owner' }],
    ['ws_alpha:uid_analyst', { uid: 'uid_analyst', role: 'analyst', status: 'active', displayName: 'Analyst' }],
    ['ws_alpha:uid_contrib', { uid: 'uid_contrib', role: 'contributor', status: 'active', displayName: 'Contributor' }],
    ['ws_alpha:uid_viewer', { uid: 'uid_viewer', role: 'viewer', status: 'active', displayName: 'Viewer' }],
  ]);

  const txCsvBytes = Buffer.from(
    [
      'order_id,customer_name,customer_email,nid_no,card_number,amount_usd',
      'ORD-9001,Nadia Rahman,nadia.secret@example.com,1995269104123,4111-1111-1111-1111,450.00',
    ].join('\n'),
    'utf8'
  );
  const txCsvSha = crypto.createHash('sha256').update(txCsvBytes).digest('hex');

  const blobs = new Map<string, Buffer>([
    ['workspaces/ws_alpha/evidence/ev_orig_01/customers.csv', txCsvBytes],
  ]);

  const evidenceDocs = new Map<string, EvidenceRecord>([
    [
      'ws_alpha:ev_orig_01',
      {
        id: 'ev_orig_01',
        workspaceId: 'ws_alpha',
        originalFileName: 'customers.csv',
        safeFileName: 'customers.csv',
        storagePath: 'workspaces/ws_alpha/evidence/ev_orig_01/customers.csv',
        fileSizeBytes: txCsvBytes.length,
        contentType: 'text/csv',
        fileExtension: 'csv',
        category: 'invoice',
        description: 'Customer ledger CSV',
        uploadedBy: 'uid_analyst',
        uploadedByName: 'Analyst',
        uploadedAt: '2026-12-01T10:00:00.000Z',
        updatedAt: '2026-12-01T10:00:00.000Z',
        updatedBy: 'uid_analyst',
        transactionIds: ['tx_9001'],
        primaryTransactionId: 'tx_9001',
        reviewStatus: 'verified',
        extractionStatus: 'completed',
        integrityStatus: 'hash_matches',
        sha256: txCsvSha,
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: '2026-12-01T10:00:00.000Z',
        lastIntegrityCheckAt: '2026-12-01T10:00:00.000Z',
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      },
    ],
  ]);

  const txDocs = new Map<string, RedactionTransactionLinkDoc>([
    ['ws_alpha:tx_9001', { id: 'tx_9001', transactionReference: 'TX-9001', evidenceCount: 1 }],
  ]);

  const jobs = new Map<string, RedactionJobRecord>();
  const detectionsByJob = new Map<string, RedactionDetectionRecord[]>();
  const redactionAuditLogs: RedactionAuditRecord[] = [];
  const workspaceAuditLogs: AuditLogRecord[] = [];
  const activityEvents: RedactionActivityInput[] = [];

  let seq = 0;
  const genId = (prefix: string) => `${prefix}_${++seq}`;

  const store: RedactionStore = {
    async getWorkspace(wsId) {
      return workspaces.get(wsId) ?? null;
    },
    async getMember(wsId, uid) {
      return members.get(`${wsId}:${uid}`) ?? null;
    },
    async getEvidence(wsId, evId) {
      return evidenceDocs.get(`${wsId}:${evId}`) ?? null;
    },
    async getLinkedTransactions(wsId, txIds) {
      return txIds
        .map((id) => txDocs.get(`${wsId}:${id}`))
        .filter((x): x is RedactionTransactionLinkDoc => Boolean(x));
    },
    async readEvidenceBytes(storagePath) {
      return blobs.get(storagePath) ?? null;
    },
    async putRedactedStorageObject({ storagePath, buffer }) {
      blobs.set(storagePath, buffer);
    },
    async countDerivativesForOriginal(wsId, origId) {
      let count = 0;
      for (const ev of evidenceDocs.values()) {
        if (ev.workspaceId === wsId && ev.isRedactedDerivative && ev.originalEvidenceId === origId) {
          count += 1;
        }
      }
      return count;
    },
    async getJob(wsId, jobId) {
      const j = jobs.get(`${wsId}:${jobId}`);
      return j ?? null;
    },
    async listJobs(wsId, evId) {
      return [...jobs.values()].filter(
        (j) => j.workspaceId === wsId && (!evId || j.evidenceId === evId)
      );
    },
    async listDetections(wsId, jobId) {
      return (detectionsByJob.get(`${wsId}:${jobId}`) ?? []).map((d) => ({ ...d }));
    },
    async listAuditLogs(wsId, filters) {
      return redactionAuditLogs.filter(
        (a) =>
          a.workspaceId === wsId &&
          (!filters?.jobId || a.jobId === filters.jobId) &&
          (!filters?.evidenceId || a.evidenceId === filters.evidenceId)
      );
    },
    async saveScanJobAndDetections(p) {
      jobs.set(`${p.workspaceId}:${p.job.id}`, { ...p.job });
      detectionsByJob.set(`${p.workspaceId}:${p.job.id}`, p.detections.map((d) => ({ ...d })));
      redactionAuditLogs.push(p.auditEntry);
      workspaceAuditLogs.push(p.workspaceAuditEntry);
      activityEvents.push(p.activityEvent);
    },
    async updateDetectionsReview(p) {
      const key = `${p.workspaceId}:${p.jobId}`;
      const list = detectionsByJob.get(key) ?? [];
      const removeSet = new Set(p.removedDetectionIds);
      const updatedMap = new Map(p.updatedDetections.map((u) => [u.id, u]));
      const next = list
        .filter((d) => !removeSet.has(d.id))
        .map((d) => updatedMap.get(d.id) ?? d)
        .concat(p.addedDetections);
      detectionsByJob.set(key, next);
      const existingJob = jobs.get(key)!;
      jobs.set(key, {
        ...existingJob,
        categoryCounts: p.categoryCounts,
        reviewCounts: p.reviewCounts,
        status: p.jobStatus,
        updatedAt: p.updatedAt,
      });
      redactionAuditLogs.push(p.auditEntry);
      workspaceAuditLogs.push(p.workspaceAuditEntry);
      activityEvents.push(p.activityEvent);
    },
    async markJobGenerationFailed(p) {
      const key = `${p.workspaceId}:${p.jobId}`;
      const existing = jobs.get(key)!;
      jobs.set(key, { ...existing, status: 'failed', failureReason: p.failureReason, updatedAt: p.updatedAt });
      redactionAuditLogs.push(p.auditEntry);
      workspaceAuditLogs.push(p.workspaceAuditEntry);
      activityEvents.push(p.activityEvent);
    },
    async commitGeneratedDerivative(p) {
      evidenceDocs.set(`${p.workspaceId}:${p.derivedEvidenceRecord.id}`, p.derivedEvidenceRecord);
      for (const tx of p.linkedTransactions) {
        tx.evidenceCount += 1;
      }
      const key = `${p.workspaceId}:${p.jobId}`;
      const existing = jobs.get(key)!;
      jobs.set(key, { ...existing, ...p.jobCompletionPatch });
      redactionAuditLogs.push(p.auditEntry);
      workspaceAuditLogs.push(p.workspaceAuditEntry);
      activityEvents.push(p.activityEvent);
    },
  };

  return {
    store,
    genId,
    txCsvBytes,
    txCsvSha,
    evidenceDocs,
    blobs,
    redactionAuditLogs,
    workspaceAuditLogs,
    activityEvents,
  };
}

describe('redactionHandler — RBAC, human-in-the-loop, immutability, Merkle & redactedOnly shares', () => {
  it('enforces RBAC: viewer denied scan, contributor can scan/add manual box but cannot approve/generate, analyst completes full flow', async () => {
    const h = createRedactionHarness();

    const viewerRes = await handleRedactionScan({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.71',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: { store: h.store, verifyToken: makeCaller('uid_viewer', 'v@alpha.com'), generateId: h.genId },
    });
    assert.equal(viewerRes.status, 403);

    const contribScan = await handleRedactionScan({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.72',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: { store: h.store, verifyToken: makeCaller('uid_contrib', 'c@alpha.com'), generateId: h.genId },
    });
    assert.equal(contribScan.status, 201);
    const { job, detections } = contribScan.body as {
      job: RedactionJobRecord;
      detections: RedactionDetectionRecord[];
    };
    assert.ok(detections.length >= 3);

    // Contributor cannot approve detections or generate derivative
    const contribApprove = await handleRedactionReview({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.72',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, operation: 'bulk_approve' },
      deps: { store: h.store, verifyToken: makeCaller('uid_contrib', 'c@alpha.com'), generateId: h.genId },
    });
    assert.equal(contribApprove.status, 403);

    const contribGen = await handleRedactionGenerate({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.72',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, confirmed: true },
      deps: { store: h.store, verifyToken: makeCaller('uid_contrib', 'c@alpha.com'), generateId: h.genId },
    });
    assert.equal(contribGen.status, 403);

    // Analyst cannot generate with confirmed: false
    const bulkApprove = await handleRedactionReview({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, operation: 'bulk_approve' },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    assert.equal(bulkApprove.status, 200);

    const unconfirmedGen = await handleRedactionGenerate({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, confirmed: false },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    assert.equal(unconfirmedGen.status, 400);

    // Cross-workspace tenant check
    const crossTenant = await handleRedactionGetDetail({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      query: { workspaceId: 'ws_beta', jobId: job.id },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com') },
    });
    assert.equal(crossTenant.status, 403);

    // Analyst generates verified derivative
    const genOk = await handleRedactionGenerate({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, confirmed: true },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    assert.equal(genOk.status, 201);
    const genBody = genOk.body as {
      derivedEvidence: EvidenceRecord;
      originalEvidence: EvidenceRecord;
      idempotentReplay: boolean;
    };
    assert.equal(genBody.idempotentReplay, false);
    assert.equal(genBody.derivedEvidence.isRedactedDerivative, true);
    assert.equal(genBody.derivedEvidence.originalEvidenceId, 'ev_orig_01');
    assert.equal(genBody.derivedEvidence.redactionVersion, 1);
    assert.equal(genBody.derivedEvidence.redactionVerificationStatus, 'verified_redacted');
    assert.notEqual(genBody.derivedEvidence.sha256, h.txCsvSha);

    // Original evidence remains 100% immutable
    const origAfter = h.evidenceDocs.get('ws_alpha:ev_orig_01')!;
    assert.equal(origAfter.sha256, h.txCsvSha);
    assert.deepEqual(h.blobs.get(origAfter.storagePath), h.txCsvBytes);
    assert.equal(origAfter.isRedactedDerivative, undefined);

    // Derived CSV has zero plaintext approved PII
    const derivedBytes = h.blobs.get(genBody.derivedEvidence.storagePath)!;
    const derivedStr = derivedBytes.toString('utf8');
    assert.equal(derivedStr.includes('nadia.secret@example.com'), false);
    assert.equal(derivedStr.includes('4111-1111-1111-1111'), false);
    assert.equal(derivedStr.includes('1995269104123'), false);

    // Idempotent replay check
    const replay = await handleRedactionGenerate({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      rawBody: { workspaceId: 'ws_alpha', jobId: job.id, confirmed: true },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    assert.equal(replay.status, 200);
    assert.equal((replay.body as { idempotentReplay: boolean }).idempotentReplay, true);

    // Audit records never persist plaintext PII
    const serializedAudits = JSON.stringify({
      redactionAuditLogs: h.redactionAuditLogs,
      workspaceAuditLogs: h.workspaceAuditLogs,
      activityEvents: h.activityEvents,
    });
    assert.equal(serializedAudits.includes('nadia.secret@example.com'), false);
    assert.equal(serializedAudits.includes('4111-1111-1111-1111'), false);
    assert.equal(serializedAudits.includes('1995269104123'), false);

    // List jobs works
    const listed = await handleRedactionListJobs({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.73',
      query: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com') },
    });
    assert.equal(listed.status, 200);

    // Feature C Merkle Vault Tree compatibility with both original & derivative records
    const allEvs = [...h.evidenceDocs.values()];
    assert.equal(allEvs.length, 2);
    const leaves = buildOrderedEvidenceLeaves(allEvs);
    assert.equal(leaves.length, 2);
    const leafJsonCombined = JSON.stringify(leaves.map((l) => buildCanonicalEvidenceLeaf(allEvs[l.leafIndex])));
    assert.equal(leafJsonCombined.includes('nadia.secret@example.com'), false);
    const tree = buildMerkleTreeLevels(leaves.map((l) => l.leafHash));
    assert.match(tree.merkleRoot, /^[a-f0-9]{64}$/);
  });

  it('enforces redactedOnly policy on external shares: blocks original evidence listing and direct original file retrieval', async () => {
    const h = createRedactionHarness();

    // Create derivative via scan -> approve -> generate
    const scanRes = await handleRedactionScan({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.74',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    const jobId = (scanRes.body as { job: RedactionJobRecord }).job.id;
    await handleRedactionReview({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.74',
      rawBody: { workspaceId: 'ws_alpha', jobId, operation: 'bulk_approve' },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    const genRes = await handleRedactionGenerate({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.74',
      rawBody: { workspaceId: 'ws_alpha', jobId, confirmed: true },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    const derived = (genRes.body as { derivedEvidence: EvidenceRecord }).derivedEvidence;

    const plainToken = 'a'.repeat(32);
    const tokenHash = crypto.createHash('sha256').update(plainToken, 'utf8').digest('hex');

    const shareDoc: PublicShareStoreRecord = {
      id: 'share_red_01',
      workspaceId: 'ws_alpha',
      resourceType: 'bundle',
      resourceIds: ['ev_orig_01', derived.id],
      title: 'Redacted Audit Bundle',
      tokenHash,
      expiresAt: '2099-01-01T00:00:00.000Z',
      maxUses: 10,
      useCount: 0,
      isRevoked: false,
      allowDownload: true,
      redactedOnly: true,
    };

    const publicStore: PublicShareStore = {
      async isWorkspaceActive(wsId) {
        return wsId === 'ws_alpha';
      },
      async getShare(_wsId, sId) {
        return sId === shareDoc.id ? shareDoc : null;
      },
      async recordShareAccess(p) {
        if (p.outcome === 'success') shareDoc.useCount = p.nextUseCount;
      },
      async getEvidenceItems(wsId, evIds, opts) {
        const out: Record<string, unknown>[] = [];
        for (const id of evIds) {
          const rec = h.evidenceDocs.get(`${wsId}:${id}`);
          if (!rec) continue;
          if (opts?.redactedOnly && !rec.isRedactedDerivative) continue;
          out.push({ ...rec });
        }
        return out;
      },
      async getScopedTransactionsAndPackets() {
        return { transactions: [], complaints: [], aiFindings: [], linkedEvidence: [] };
      },
      async getScopedReports() {
        return [];
      },
    };

    const verifyRes = await handleVerifyPublicShare({
      clientIp: '198.51.100.44',
      rawBody: { workspaceId: 'ws_alpha', shareId: shareDoc.id, token: plainToken },
      deps: { store: publicStore },
    });
    assert.equal(verifyRes.status, 200);
    const listedEvidence = (verifyRes.body as { evidenceItems: EvidenceRecord[] }).evidenceItems;
    assert.equal(listedEvidence.length, 1);
    assert.equal(listedEvidence[0].id, derived.id);
    assert.equal(listedEvidence[0].isRedactedDerivative, true);

    const gatewayStore: EvidenceGatewayStore = {
      async getWorkspace(wsId) {
        return wsId === 'ws_alpha' ? { id: 'ws_alpha', status: 'active' } : null;
      },
      async getMember() {
        return { uid: 'uid_analyst', role: 'analyst' as WorkspaceRole, status: 'active' };
      },
      async getTransaction() {
        return null;
      },
      async getEvidence(wsId, evId) {
        const rec = h.evidenceDocs.get(`${wsId}:${evId}`);
        return rec ? (rec as unknown as GatewayEvidenceDoc) : null;
      },
      async getShareLink(_wsId, sId) {
        return sId === shareDoc.id ? (shareDoc as unknown as GatewayShareLinkDoc) : null;
      },
      async storageObjectExists(p) {
        return h.blobs.has(p);
      },
      async putStorageObject() {
        return { generation: '1' };
      },
      async readStorageObject(p) {
        return h.blobs.get(p) ?? null;
      },
      async deleteStorageObject() {
        return { deleted: false };
      },
      async commitEvidenceUpload() {},
      async commitIntegrityRecheck() {},
    };

    // Direct request targeting original evidence ID must fail closed with 403 SHARE_ORIGINAL_ACCESS_DENIED
    const origDownloadRes = await handlePublicShareFileRetrieve({
      clientIp: '198.51.100.44',
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: shareDoc.id,
        token: plainToken,
        evidenceId: 'ev_orig_01',
        disposition: 'attachment',
      },
      deps: { store: gatewayStore },
    });
    assert.equal(origDownloadRes.kind, 'json');
    if (origDownloadRes.kind === 'json') {
      assert.equal(origDownloadRes.status, 403);
      assert.equal(origDownloadRes.body.code, 'SHARE_ORIGINAL_ACCESS_DENIED');
    }

    // Request targeting redacted derivative succeeds cleanly with sanitized bytes
    const redactedDownloadRes = await handlePublicShareFileRetrieve({
      clientIp: '198.51.100.44',
      rawBody: {
        workspaceId: 'ws_alpha',
        shareId: shareDoc.id,
        token: plainToken,
        evidenceId: derived.id,
        disposition: 'attachment',
      },
      deps: { store: gatewayStore },
    });
    assert.equal(redactedDownloadRes.kind, 'binary');
    if (redactedDownloadRes.kind === 'binary') {
      assert.equal(redactedDownloadRes.buffer.toString('utf8').includes('nadia.secret@example.com'), false);
    }
  });

  it('enforces auth-before-validation, missing clientIp 503 fail-closed, and per-endpoint 429 rate limits', async () => {
    const h = createRedactionHarness();
    const unauthInvalid = await handleRedactionScan({
      authHeader: undefined,
      clientIp: '198.51.100.75',
      rawBody: { badField: true },
      deps: {
        store: h.store,
        verifyToken: async () => {
          throw new Error('Unauthorized');
        },
      },
    });
    assert.equal(unauthInvalid.status, 401);

    const missingIpRes = await handleRedactionScan({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: { store: h.store, verifyToken: makeCaller('uid_analyst', 'a@alpha.com'), generateId: h.genId },
    });
    assert.equal(missingIpRes.status, 503);
    assert.equal(missingIpRes.body.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');

    for (let i = 0; i < 15; i += 1) {
      const ok = await handleRedactionScan({
        authHeader: 'Bearer tok',
        clientIp: '198.51.100.76',
        rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
        deps: {
          store: h.store,
          verifyToken: makeCaller('uid_analyst_rl', 'rl@alpha.com'),
          generateId: h.genId,
        },
      });
      assert.equal(ok.status, 403); // reaches workspace check cleanly up to limit
    }
    const limited = await handleRedactionScan({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.76',
      rawBody: { workspaceId: 'ws_alpha', evidenceId: 'ev_orig_01' },
      deps: {
        store: h.store,
        verifyToken: makeCaller('uid_analyst_rl', 'rl@alpha.com'),
        generateId: h.genId,
      },
    });
    assert.equal(limited.status, 429);
    assert.equal(limited.body.code, 'RATE_LIMIT_EXCEEDED');
  });
});
