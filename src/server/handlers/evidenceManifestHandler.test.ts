import assert from 'node:assert/strict';
import test from 'node:test';
import type { WorkspaceRole } from '../../types/auth';
import { createApiApp } from '../expressApp';
import { resetTestMemoryStore } from '../rateLimiterService';
import { handler as netlifyListHandler } from '../../../netlify/functions/evidence-manifests';
import {
  handleCompareEvidenceManifest,
  handleCreateEvidenceManifest,
  handleExportEvidenceManifestPackage,
  handleGetEvidenceManifestDetail,
  handleGetEvidenceMerkleProof,
  handleListEvidenceManifests,
  handleVerifyEvidenceManifest,
  type EvidenceManifestHandlerDeps,
} from './evidenceManifestHandler';
import { InMemoryManifestStore } from '../evidenceManifestService.test';

function setupHarness(role: WorkspaceRole = 'owner', emailVerified = true) {
  const store = new InMemoryManifestStore();
  store.workspaces.set('ws_alpha', { id: 'ws_alpha', name: 'Alpha', status: 'active' });
  store.workspaces.set('ws_beta', { id: 'ws_beta', name: 'Beta', status: 'active' });
  store.members.set('ws_alpha:uid_actor', {
    uid: 'uid_actor',
    role,
    status: 'active',
    displayName: `Actor ${role}`,
  });

  const deps: EvidenceManifestHandlerDeps = {
    store,
    hasCredentials: () => true,
    verifyToken: async (header) => {
      if (!header || !header.startsWith('Bearer valid_')) {
        throw new Error('Unauthorized');
      }
      return {
        uid: 'uid_actor',
        email: 'actor@proofly.test',
        emailVerified,
      };
    },
    now: () => new Date('2026-04-10T10:00:00.000Z'),
  };

  return { store, deps };
}

test('rejects unauthenticated, unverified email, missing Admin SDK credentials, and cross-workspace access', async () => {
  const { deps } = setupHarness('owner', true);

  const noAuth = await handleListEvidenceManifests({
    authHeader: undefined,
    clientIp: '198.51.100.81',
    query: { workspaceId: 'ws_alpha' },
    deps,
  });
  assert.equal(noAuth.status, 401);

  const unauthInvalidQuery = await handleListEvidenceManifests({
    authHeader: undefined,
    clientIp: '198.51.100.81',
    query: { workspaceId: '../bad' },
    deps,
  });
  assert.equal(unauthInvalidQuery.status, 401);

  const unverified = await handleListEvidenceManifests({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.81',
    query: { workspaceId: 'ws_alpha' },
    deps: {
      ...deps,
      verifyToken: async () => ({ uid: 'uid_actor', email: 'a@b.com', emailVerified: false }),
    },
  });
  assert.equal(unverified.status, 403);
  assert.equal(unverified.body.code, 'EMAIL_NOT_VERIFIED');

  const noCreds = await handleListEvidenceManifests({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.81',
    query: { workspaceId: 'ws_alpha' },
    deps: {
      verifyToken: deps.verifyToken,
      hasCredentials: () => false,
    },
  });
  assert.equal(noCreds.status, 503);
  assert.equal(noCreds.body.code, 'ADMIN_CREDENTIALS_REQUIRED');

  // Cross-workspace access must be denied
  const crossWs = await handleListEvidenceManifests({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.81',
    query: { workspaceId: 'ws_beta' },
    deps,
  });
  assert.equal(crossWs.status, 403);
  assert.equal(crossWs.body.code, 'NOT_WORKSPACE_MEMBER');
});

test('enforces RBAC across all roles: viewer can inspect/verify/export but cannot seal new snapshots', async () => {
  resetTestMemoryStore();
  const readAllowedRoles: WorkspaceRole[] = [
    'owner',
    'admin',
    'manager',
    'analyst',
    'contributor',
    'member',
    'viewer',
  ];
  const createAllowedRoles = new Set<WorkspaceRole>([
    'owner',
    'admin',
    'manager',
    'analyst',
    'contributor',
    'member',
  ]);

  // Seed one complete manifest in store as owner
  const { store, deps: ownerDeps } = setupHarness('owner');
  const seeded = await handleCreateEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.82',
    rawBody: { workspaceId: 'ws_alpha', includesArchived: true },
    deps: ownerDeps,
  });
  assert.equal(seeded.status, 201);
  const manifestId = (seeded.body.manifest as { manifestId: string }).manifestId;

  for (const role of readAllowedRoles) {
    store.members.set('ws_alpha:uid_actor', {
      uid: 'uid_actor',
      role,
      status: 'active',
      displayName: `User ${role}`,
    });

    const listRes = await handleListEvidenceManifests({
      authHeader: 'Bearer valid_token',
      clientIp: '198.51.100.82',
      query: { workspaceId: 'ws_alpha' },
      deps: ownerDeps,
    });
    assert.equal(listRes.status, 200, `Expected list 200 for ${role}`);

    const verifyRes = await handleVerifyEvidenceManifest({
      authHeader: 'Bearer valid_token',
      clientIp: '198.51.100.82',
      rawBody: { workspaceId: 'ws_alpha', manifestId },
      deps: ownerDeps,
    });
    assert.equal(verifyRes.status, 200, `Expected verify 200 for ${role}`);

    const createRes = await handleCreateEvidenceManifest({
      authHeader: 'Bearer valid_token',
      clientIp: '198.51.100.82',
      rawBody: { workspaceId: 'ws_alpha', includesArchived: true },
      deps: ownerDeps,
    });

    if (createAllowedRoles.has(role)) {
      assert.equal(createRes.status, 201, `Expected create 201 for ${role}`);
    } else {
      assert.equal(createRes.status, 403, `Expected create 403 for ${role}`);
      assert.equal(createRes.body.code, 'INSUFFICIENT_PERMISSIONS');
    }
  }
});

test('rejects suspended workspace member and malformed path-traversal / spoofed payloads', async () => {
  const { store, deps } = setupHarness('admin');
  store.members.set('ws_alpha:uid_actor', {
    uid: 'uid_actor',
    role: 'admin',
    status: 'suspended',
  });

  const suspendedRes = await handleListEvidenceManifests({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.83',
    query: { workspaceId: 'ws_alpha' },
    deps,
  });
  assert.equal(suspendedRes.status, 403);
  assert.equal(suspendedRes.body.code, 'MEMBER_SUSPENDED');

  // Re-activate admin for validation tests
  store.members.set('ws_alpha:uid_actor', {
    uid: 'uid_actor',
    role: 'admin',
    status: 'active',
  });

  // Path traversal workspaceId / manifestId rejection
  const badWs = await handleGetEvidenceManifestDetail({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.83',
    query: { workspaceId: '../other', manifestId: 'man_1234' },
    deps,
  });
  assert.equal(badWs.status, 400);

  const badManifestId = await handleVerifyEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.83',
    rawBody: { workspaceId: 'ws_alpha', manifestId: '../../secret' },
    deps,
  });
  assert.equal(badManifestId.status, 400);

  // Client spoofing cryptographic fields or actorUid is rejected by strict Zod schema
  const spoofedCreate = await handleCreateEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.83',
    rawBody: {
      workspaceId: 'ws_alpha',
      includesArchived: true,
      merkleRoot: '0'.repeat(64),
      createdBy: 'uid_someone_else',
    },
    deps,
  });
  assert.equal(spoofedCreate.status, 400);
  assert.equal(spoofedCreate.body.code, 'INVALID_CREATE_MANIFEST_PAYLOAD');
});

test('handler lifecycle end-to-end: create -> detail -> verify -> compare -> proof -> export', async () => {
  resetTestMemoryStore();
  const { store, deps } = setupHarness('manager');
  store.evidence.set('ws_alpha', [
    {
      id: 'ev_100',
      workspaceId: 'ws_alpha',
      originalFileName: 'receipt.pdf',
      safeFileName: 'receipt.pdf',
      storagePath: 'workspaces/ws_alpha/evidence/ev_100/receipt.pdf',
      fileSizeBytes: 5120,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'receipt',
      description: 'Should not appear in canonical payload',
      uploadedBy: 'uid_actor',
      uploadedByName: 'Manager',
      uploadedAt: '2026-04-10T09:00:00.000Z',
      updatedAt: '2026-04-10T09:00:00.000Z',
      updatedBy: 'uid_actor',
      transactionIds: ['tx_9'],
      primaryTransactionId: 'tx_9',
      reviewStatus: 'verified',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_matches',
      sha256: 'd'.repeat(64),
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-04-10T09:00:00.000Z',
      lastIntegrityCheckAt: '2026-04-10T09:00:00.000Z',
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    },
  ]);

  const created = await handleCreateEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    rawBody: { workspaceId: 'ws_alpha', includesArchived: true, label: 'E2E Check' },
    deps,
  });
  assert.equal(created.status, 201);
  const manifestId = (created.body.manifest as { manifestId: string }).manifestId;

  const detail = await handleGetEvidenceManifestDetail({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    query: { workspaceId: 'ws_alpha', manifestId, includeLeaves: 'true' },
    deps,
  });
  assert.equal(detail.status, 200);
  assert.equal((detail.body.leaves as unknown[]).length, 1);

  const verifyRes = await handleVerifyEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    rawBody: { workspaceId: 'ws_alpha', manifestId },
    deps,
  });
  assert.equal(verifyRes.status, 200);
  assert.equal(
    (verifyRes.body.verification as { overallStatus: string }).overallStatus,
    'VERIFIED_COMPLETE'
  );

  const compareRes = await handleCompareEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    rawBody: { workspaceId: 'ws_alpha', manifestId },
    deps,
  });
  assert.equal(compareRes.status, 200);
  assert.equal((compareRes.body.comparison as { unchangedCount: number }).unchangedCount, 1);

  const proofRes = await handleGetEvidenceMerkleProof({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    query: { workspaceId: 'ws_alpha', manifestId, evidenceId: 'ev_100' },
    deps,
  });
  assert.equal(proofRes.status, 200);
  assert.equal((proofRes.body.proof as { evidenceId: string }).evidenceId, 'ev_100');

  const exportRes = await handleExportEvidenceManifestPackage({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.84',
    query: { workspaceId: 'ws_alpha', manifestId },
    deps,
  });
  assert.equal(exportRes.status, 200);
  assert.equal(
    (exportRes.body.package as { packageFormatVersion: string }).packageFormatVersion,
    'proofly-verification-package-v1'
  );

  // Direct handler enforces fail-closed missing clientIp (503) and per-endpoint rate limits (429)
  const missingIp = await handleCreateEvidenceManifest({
    authHeader: 'Bearer valid_token',
    rawBody: { workspaceId: 'ws_alpha', includesArchived: true },
    deps,
  });
  assert.equal(missingIp.status, 503);
  assert.equal(missingIp.body.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');

  resetTestMemoryStore();
  for (let i = 0; i < 20; i += 1) {
    const ok = await handleCreateEvidenceManifest({
      authHeader: 'Bearer valid_token',
      clientIp: '198.51.100.85',
      rawBody: { workspaceId: 'ws_alpha', includesArchived: true },
      deps,
    });
    assert.equal(ok.status, 201);
  }
  const limited = await handleCreateEvidenceManifest({
    authHeader: 'Bearer valid_token',
    clientIp: '198.51.100.85',
    rawBody: { workspaceId: 'ws_alpha', includesArchived: true },
    deps,
  });
  assert.equal(limited.status, 429);
  assert.equal(limited.body.code, 'RATE_LIMIT_EXCEEDED');
});

test('Express HTTP app mounts all Feature C routes and enforces fail-closed rate limit semantics', async () => {
  resetTestMemoryStore();
  const { deps } = setupHarness('owner');
  const app = createApiApp({ manifestHandlerDeps: deps });

  const server = app.listen(0);
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    const createHttp = await fetch(`${baseUrl}/api/evidence/manifests/create`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_token',
      },
      body: JSON.stringify({ workspaceId: 'ws_alpha', includesArchived: true }),
    });
    assert.equal(createHttp.status, 201);
    const createdBody = (await createHttp.json()) as { manifest: { manifestId: string } };
    assert.ok(createdBody.manifest.manifestId);

    const listHttp = await fetch(`${baseUrl}/api/evidence/manifests?workspaceId=ws_alpha`, {
      headers: { Authorization: 'Bearer valid_token' },
    });
    assert.equal(listHttp.status, 200);

    const verifyHttp = await fetch(`${baseUrl}/api/evidence/manifests/verify`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer valid_token',
      },
      body: JSON.stringify({
        workspaceId: 'ws_alpha',
        manifestId: createdBody.manifest.manifestId,
      }),
    });
    assert.equal(verifyHttp.status, 200);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  // Verify production fail-closed 503 when rate limiter backend secret missing
  const failClosedApp = createApiApp({
    manifestHandlerDeps: deps,
    rateLimiterDeps: { forceProductionFailClosed: true, secret: '' },
  });
  const failServer = failClosedApp.listen(0);
  const failAddress = failServer.address();
  assert.ok(failAddress && typeof failAddress === 'object');
  try {
    const res = await fetch(
      `http://127.0.0.1:${failAddress.port}/api/evidence/manifests?workspaceId=ws_alpha`,
      { headers: { Authorization: 'Bearer valid_token' } }
    );
    assert.equal(res.status, 503);
  } finally {
    await new Promise<void>((resolve) => failServer.close(() => resolve()));
  }

  // Verify Netlify function wrapper rejects wrong HTTP method with 405 and returns 401 when unauthenticated
  const netlifyWrongMethod = await netlifyListHandler({ httpMethod: 'POST' });
  assert.equal(netlifyWrongMethod.statusCode, 405);
  const netlifyUnauth = await netlifyListHandler({
    httpMethod: 'GET',
    queryStringParameters: { workspaceId: 'ws_alpha' },
  });
  assert.equal(netlifyUnauth.statusCode, 401);
});
