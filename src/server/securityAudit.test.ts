import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import {
  computeTokenHashAsync,
  generateCryptographicId,
  generateSecureTokenAsync,
} from '../utils/tokenHash.ts';
import { sanitizeCsvField, sanitizeCsvRows } from '../utils/csvSanitizer.ts';
import { sanitizeRedirectPath } from '../utils/transactionValidation.ts';
import {
  ALLOWED_API_CORS_HEADERS,
  buildApiSecurityHeaders,
  buildDocumentCsp,
  checkRateLimit,
  getAllowedOrigins,
  getPreviewFrameAncestors,
  getRateLimiterSizeForTests,
  isAiStudioPreviewMode,
  isOriginAllowed,
  isProductionCorsEnvironment,
  normalizeStrictCorsOrigin,
  resetRateLimiterForTests,
} from './securityMiddleware.ts';
import {
  evaluateAppCheckRequest,
  getAppCheckMode,
  hasServiceAccountCredentials,
} from './firebaseTokenVerifier.ts';
import {
  handleAiComplaintAnalysis,
  handleAiCrossConsistency,
  handleAiEvidenceSearch,
  handleAiExtractEvidence,
  handleAiTransactionSummary,
  type AiWorkspaceStore,
} from './handlers/aiHandlers.ts';
import {
  handleAdminAcceptInvitation,
  handleAdminCreateInvitation,
  handleAdminCreateShare,
  handleAdminResendInvitation,
  handleAdminUpdateWorkspace,
} from './handlers/adminHandlers.ts';
import { handleVerifyPublicShare } from './handlers/shareHandler.ts';
import {
  handleEvidenceDelete,
  handleEvidenceSyncReconcile,
  handleEvidenceUpload,
  handlePublicShareFileRetrieve,
} from './handlers/evidenceGateway.ts';
import { handleListEvidenceManifests } from './handlers/evidenceManifestHandler.ts';
import { handleRedactionScan } from './handlers/redactionHandler.ts';
import { createApiApp } from './expressApp.ts';
import { dispatchBinaryNetlifyFunction, dispatchNetlifyFunction } from './netlifyAdapter.ts';
import { normalizeRouteKey, resetTestMemoryStore } from './rateLimiterService.ts';
import { createShareSessionGrant, verifyShareSessionGrant } from './shareSessionGrant.ts';
import { handler as aiExtractNetlifyHandler } from '../../netlify/functions/ai-extract.ts';
import { handler as evidenceDeleteNetlifyHandler } from '../../netlify/functions/evidence-delete.ts';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_BASE64_CHARS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
} from '../utils/evidenceSizePolicy.ts';

const TEST_CLIENT_IP = '198.51.100.15';

describe('Prompt 10 Security & PoC Audit Suite', () => {
  beforeEach(() => {
    resetRateLimiterForTests();
    resetTestMemoryStore();
  });

  it('generates CSPRNG tokens and real SHA-256 digests (no weak simpleHash)', async () => {
    const t1 = await generateSecureTokenAsync();
    const t2 = await generateSecureTokenAsync();
    assert.notEqual(t1.plainToken, t2.plainToken);
    assert.match(t1.plainToken, /^[a-f0-9]{64}$/);
    assert.match(t1.tokenHash, /^[a-f0-9]{64}$/);

    const expectedSha256 = crypto.createHash('sha256').update(t1.plainToken, 'utf8').digest('hex');
    assert.equal(t1.tokenHash, expectedSha256);
    assert.equal(await computeTokenHashAsync(t1.plainToken), expectedSha256);

    const id1 = generateCryptographicId('inv');
    const id2 = generateCryptographicId('inv');
    assert.notEqual(id1, id2);
    assert.match(id1, /^inv_[a-f0-9]{24}$/);

    await assert.rejects(() => computeTokenHashAsync(''));
  });

  it('blocks wildcard .netlify.app and .run.app CORS origins and enforces security headers', () => {
    assert.equal(isOriginAllowed('http://localhost:3000'), true);
    assert.equal(isOriginAllowed('https://attacker-phish.netlify.app'), false);
    assert.equal(isOriginAllowed('https://attacker-service.run.app'), false);
    assert.equal(isOriginAllowed('https://evil.example.com'), false);

    const headers = buildApiSecurityHeaders('http://localhost:3000', 'POST, OPTIONS');
    assert.equal(headers['Access-Control-Allow-Origin'], 'http://localhost:3000');
    assert.equal(headers['X-Content-Type-Options'], 'nosniff');
    assert.equal(headers['X-Frame-Options'], 'DENY');
    assert.equal(headers['Referrer-Policy'], 'no-referrer');
    assert.equal(headers['Permissions-Policy'], 'camera=(), microphone=(), geolocation=()');
    assert.equal(headers['Content-Security-Policy'], "default-src 'none'; frame-ancestors 'none'");
    assert.equal(headers['Cache-Control'], 'no-store');

    const evilHeaders = buildApiSecurityHeaders('https://attacker-phish.netlify.app', 'POST, OPTIONS');
    assert.equal(evilHeaders['Access-Control-Allow-Origin'], undefined);
  });

  it('accepts exact Netlify URL and DEPLOY_PRIME_URL origins while rejecting rogue domains', () => {
    const prevUrl = process.env.URL;
    const prevPrime = process.env.DEPLOY_PRIME_URL;
    process.env.URL = 'https://proofly-app.netlify.app/';
    process.env.DEPLOY_PRIME_URL = 'https://deploy-preview-42--proofly-app.netlify.app';
    try {
      const allowed = getAllowedOrigins();
      assert.equal(allowed.includes('https://proofly-app.netlify.app'), true);
      assert.equal(allowed.includes('https://deploy-preview-42--proofly-app.netlify.app'), true);
      assert.equal(isOriginAllowed('https://proofly-app.netlify.app'), true);
      assert.equal(isOriginAllowed('https://attacker-proofly-app.netlify.app'), false);
    } finally {
      if (prevUrl === undefined) delete process.env.URL;
      else process.env.URL = prevUrl;
      if (prevPrime === undefined) delete process.env.DEPLOY_PRIME_URL;
      else process.env.DEPLOY_PRIME_URL = prevPrime;
    }
  });

  it('bounds rate-limit bucket memory and enforces per-key quotas', () => {
    for (let i = 0; i < 300; i += 1) {
      checkRateLimit(`ip_${i}`, 10, 60_000);
    }
    assert.ok(getRateLimiterSizeForTests() <= 5000);

    const k = 'limit-test';
    assert.equal(checkRateLimit(k, 2, 60_000).allowed, true);
    assert.equal(checkRateLimit(k, 2, 60_000).allowed, true);
    assert.equal(checkRateLimit(k, 2, 60_000).allowed, false);
  });

  it('enforces auth, verified email, MIME/Base64 validation, rate-limit, and sanitized errors on AI handlers', async () => {
    const unauth = await handleAiExtractEvidence({
      authHeader: undefined,
      clientIp: TEST_CLIENT_IP,
      rawBody: {},
      deps: {
        verifyToken: async () => {
          throw new Error('UNAUTHORIZED');
        },
      },
    });
    assert.equal(unauth.status, 401);

    const unverified = await handleAiExtractEvidence({
      authHeader: 'Bearer placeholder_token_1234567890',
      clientIp: TEST_CLIENT_IP,
      rawBody: {},
      deps: {
        verifyToken: async () => ({
          uid: 'user_unverified',
          email: 'u@example.com',
          emailVerified: false,
        }),
      },
    });
    assert.equal(unverified.status, 403);

    const aiStore: AiWorkspaceStore = {
      async getWorkspace(wsId) {
        return wsId === 'ws_alpha' ? { id: 'ws_alpha', status: 'active' } : null;
      },
      async getMember(wsId, uid) {
        if (wsId === 'ws_alpha' && (uid === 'user_verified_ai' || uid.startsWith('ai_'))) {
          return { uid, role: 'analyst', status: 'active' };
        }
        return null;
      },
    };

    const verifiedDeps = {
      verifyToken: async () => ({
        uid: 'user_verified_ai',
        email: 'v@example.com',
        emailVerified: true,
      }),
      store: aiStore,
    };

    const badMime = await handleAiExtractEvidence({
      authHeader: 'Bearer placeholder_token_1234567890',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'text/html',
        base64Data: 'PGh0bWw+PC9odG1sPg==',
        fileName: 'exploit.html',
      },
      deps: verifiedDeps,
    });
    assert.equal(badMime.status, 400);

    const secretLeakCheck = await handleAiCrossConsistency({
      authHeader: 'Bearer placeholder_token_1234567890',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha',
        transactionContext: 'TX-100 $50.00',
        evidenceItemsSummary: 'Invoice INV-1 $50.00',
      },
      deps: {
        ...verifiedDeps,
        crossConsistency: async () => {
          throw new Error('Internal failure with sensitive stack /path/to/secret_key');
        },
      },
    });
    assert.equal(secretLeakCheck.status, 500);
    assert.equal(
      String(secretLeakCheck.body.error).includes('secret_key'),
      false,
      '500 responses must never leak internal error messages'
    );

    const invalidKeyCheck = await handleAiCrossConsistency({
      authHeader: 'Bearer placeholder_token_1234567890',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha',
        transactionContext: 'TX-100 $50.00',
        evidenceItemsSummary: 'Invoice INV-1 $50.00',
      },
      deps: {
        ...verifiedDeps,
        crossConsistency: async () => {
          throw new Error(['API_KEY_INVALID for key AIza', 'FakeSecretValue123'].join(''));
        },
      },
    });
    assert.equal(invalidKeyCheck.status, 503);
    assert.equal(String(invalidKeyCheck.body.error).includes(['AIza', 'FakeSecretValue123'].join('')), false);

    const okSearch = await handleAiEvidenceSearch({
      authHeader: 'Bearer placeholder_token_1234567890',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha',
        searchQuery: 'unpaid invoices',
        workspaceContext: 'TX-101 unpaid invoice 2026-10-01',
      },
      deps: {
        ...verifiedDeps,
        evidenceSearch: async () => ({
          semanticMatches: [],
          interpretation: 'Searched unpaid invoices.',
        }),
      },
    });
    assert.equal(okSearch.status, 200);
    assert.equal(okSearch.body.success, true);
  });

  it('fails closed on /api/public/share-verify when server Admin SDK credentials are absent', async () => {
    const badInput = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: '../etc', shareId: 'sh_1234', token: 'short' },
      hasCredentials: () => false,
    });
    assert.equal(badInput.status, 400);

    const validShapeNoCreds = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_123456',
        shareId: 'share_123456',
        token: 'a'.repeat(64),
      },
      hasCredentials: () => false,
    });
    assert.equal(validShapeNoCreds.status, 503);
    assert.equal(validShapeNoCreds.body.code, 'SHARE_VERIFICATION_REQUIRES_ADMIN_SDK');
  });

  it('enforces per-share rate limiting on /api/public/share-file', async () => {
    const token = 'b'.repeat(64);
    const body = {
      workspaceId: 'ws_rate_test_1',
      shareId: 'sh_rate_test_1',
      evidenceId: 'ev_rate_test_1',
      token,
      disposition: 'inline',
    };
    const fakeStore = {
      getWorkspace: async () => null,
      getMember: async () => null,
      getTransaction: async () => null,
      getEvidence: async () => null,
      getShareLink: async () => null,
      storageObjectExists: async () => false,
      putStorageObject: async () => ({ generation: '1' }),
      readStorageObject: async () => null,
      deleteStorageObject: async () => ({ deleted: true, preconditionFailed: false }),
      commitEvidenceUpload: async () => {},
      commitIntegrityRecheck: async () => {},
    };

    for (let i = 0; i < 60; i += 1) {
      const res = await handlePublicShareFileRetrieve({
        clientIp: TEST_CLIENT_IP,
        rawBody: body,
        deps: { hasCredentials: () => true, store: fakeStore },
      });
      assert.equal(res.kind, 'json');
      assert.equal(res.status, 403);
    }

    const limited = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: body,
      deps: { hasCredentials: () => true, store: fakeStore },
    });
    assert.equal(limited.kind, 'json');
    assert.equal(limited.status, 429);
    assert.equal(limited.kind === 'json' ? limited.body.code : '', 'RATE_LIMIT_EXCEEDED');
  });

  it('prevents CSV formula injection and open redirects', () => {
    assert.equal(sanitizeCsvField('=CMD|"/C calc"!A0'), "'=CMD|\"/C calc\"!A0");
    assert.equal(sanitizeCsvField('+1+1'), "'+1+1");
    assert.equal(sanitizeCsvField('-2+3'), "'-2+3");
    assert.equal(sanitizeCsvField('@SUM(A1:A2)'), "'@SUM(A1:A2)");
    const rows = sanitizeCsvRows([{ formula: '=1+1', clean: 'Hello' }]);
    assert.equal(rows[0].formula, "'=1+1");
    assert.equal(rows[0].clean, 'Hello');

    assert.equal(sanitizeRedirectPath('//evil.com'), '/app');
    assert.equal(sanitizeRedirectPath('/\\evil.com'), '/app');
    assert.equal(sanitizeRedirectPath('https://evil.com/phish'), '/app');
    assert.equal(sanitizeRedirectPath('/app/transactions/tx_123'), '/app/transactions/tx_123');
    assert.equal(sanitizeRedirectPath('/invite/accept?w=ws_1&inv=inv_1'), '/invite/accept?w=ws_1&inv=inv_1');
  });

  it('enforces strict origin, HTTP method, payload cap, and binary CSP inside Netlify adapter', async () => {
    const corsDenied = await dispatchNetlifyFunction(
      {
        httpMethod: 'POST',
        headers: { origin: 'https://rogue.netlify.app' },
        body: '{}',
      },
      {
        allowedMethod: 'POST',
        routeKey: '/api/test',
        handler: () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(corsDenied.statusCode, 403);

    const wrongMethod = await dispatchNetlifyFunction(
      {
        httpMethod: 'GET',
        headers: { origin: 'http://localhost:3000' },
      },
      {
        allowedMethod: 'POST',
        routeKey: '/api/test',
        handler: () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(wrongMethod.statusCode, 405);

    const tooLarge = await dispatchNetlifyFunction(
      {
        httpMethod: 'POST',
        headers: { origin: 'http://localhost:3000' },
        body: 'x'.repeat(300_000),
      },
      {
        allowedMethod: 'POST',
        routeKey: '/api/test',
        handler: () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(tooLarge.statusCode, 413);

    const binaryRes = await dispatchBinaryNetlifyFunction(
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
          buffer: Buffer.from('hello'),
          contentType: 'text/plain; charset=utf-8',
          disposition: 'inline',
          fileName: 'note.txt',
        }),
      }
    );
    assert.equal(binaryRes.statusCode, 200);
    assert.equal(
      binaryRes.headers['Content-Security-Policy'],
      "default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"
    );
  });

  it('returns structured 404 JSON on unknown /api/* routes and security CSP headers in Express', async () => {
    const app = createApiApp();
    const server = app.listen(0);
    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected ephemeral TCP port');
      }
      const baseUrl = `http://127.0.0.1:${address.port}`;

      const notFoundRes = await fetch(`${baseUrl}/api/does-not-exist`);
      assert.equal(notFoundRes.status, 404);
      const notFoundJson = (await notFoundRes.json()) as { code?: string };
      assert.equal(notFoundJson.code, 'API_NOT_FOUND');
      assert.equal(
        notFoundRes.headers.get('content-security-policy'),
        "default-src 'none'; frame-ancestors 'none'"
      );
      assert.equal(notFoundRes.headers.get('x-content-type-options'), 'nosniff');
      assert.equal(notFoundRes.headers.get('x-frame-options'), 'DENY');
    } finally {
      server.close();
    }
  });

  it('allows only verified Google AI Studio preview frame-ancestors in preview mode while keeping strict DENY in production', async () => {
    assert.equal(isAiStudioPreviewMode({ NODE_ENV: 'production' }), false);
    assert.equal(isAiStudioPreviewMode({ NODE_ENV: 'production', NETLIFY: 'true' }), false);
    assert.equal(
      isAiStudioPreviewMode({
        NODE_ENV: 'production',
        NETLIFY: 'true',
        K_SERVICE: 'ais-dev-demo',
      }),
      false
    );
    assert.equal(isAiStudioPreviewMode({ NODE_ENV: 'development' }), true);
    assert.equal(
      isAiStudioPreviewMode({
        NODE_ENV: 'production',
        K_SERVICE: 'ais-dev-bfcioh24k6bju2v3m26pl3',
        APP_URL: 'https://ais-dev-bfcioh24k6bju2v3m26pl3-835860227544.asia-southeast1.run.app',
      }),
      true
    );

    const prodCsp = buildDocumentCsp({ NODE_ENV: 'production' });
    assert.equal(prodCsp.includes("frame-ancestors 'none'"), true);
    assert.equal(prodCsp.includes('aistudio.google.com'), false);

    const previewAncestors = getPreviewFrameAncestors({
      NODE_ENV: 'development',
      APP_URL: 'https://ais-dev-bfcioh24k6bju2v3m26pl3-835860227544.asia-southeast1.run.app',
      PREVIEW_FRAME_ANCESTORS: 'https://*.wildcard.invalid, javascript:alert(1)',
    });
    assert.equal(previewAncestors.includes('https://aistudio.google.com'), true);
    assert.equal(previewAncestors.includes('https://makersuite.google.com'), true);
    assert.equal(
      previewAncestors.includes('https://ais-dev-bfcioh24k6bju2v3m26pl3-835860227544.asia-southeast1.run.app'),
      true
    );
    assert.equal(previewAncestors.some((o) => o.includes('*')), false);

    const cspHeaderValueAncestors = getPreviewFrameAncestors({
      NODE_ENV: 'development',
      CSP_HEADER_VALUE: "frame-ancestors 'self' https://custom-preview.corp.google.com;",
    });
    assert.equal(cspHeaderValueAncestors.includes('https://custom-preview.corp.google.com'), true);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevKService = process.env.K_SERVICE;
    const prevAppUrl = process.env.APP_URL;

    const app = createApiApp();
    app.get('/', (_req, res) => {
      res.status(200).type('text/html').send('<html><body>preview-ok</body></html>');
    });
    const server = app.listen(0);
    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected ephemeral TCP port');
      }
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // Preview mode document response: no X-Frame-Options: DENY, restricted frame-ancestors allowlist
      process.env.NODE_ENV = 'development';
      const previewDoc = await fetch(`${baseUrl}/`);
      assert.equal(previewDoc.status, 200);
      assert.equal(previewDoc.headers.get('x-frame-options'), null);
      const previewCsp = previewDoc.headers.get('content-security-policy') || '';
      assert.equal(previewCsp.includes("frame-ancestors 'self' https://aistudio.google.com"), true);
      assert.equal(previewCsp.includes('ws: wss:'), true);
      assert.equal(previewDoc.headers.get('referrer-policy'), 'no-referrer');
      assert.equal(previewDoc.headers.get('x-content-type-options'), 'nosniff');

      // API route still strictly denies framing even in preview mode
      const previewApi = await fetch(`${baseUrl}/api/health`);
      assert.equal(previewApi.headers.get('x-frame-options'), 'DENY');
      assert.equal(
        previewApi.headers.get('content-security-policy'),
        "default-src 'none'; frame-ancestors 'none'"
      );

      // Production non-preview response strictly sets X-Frame-Options: DENY and frame-ancestors 'none'
      process.env.NODE_ENV = 'production';
      delete process.env.K_SERVICE;
      process.env.APP_URL = 'https://app.proofly.example.com';
      const prodDoc = await fetch(`${baseUrl}/`);
      assert.equal(prodDoc.headers.get('x-frame-options'), 'DENY');
      const strictProdCsp = prodDoc.headers.get('content-security-policy') || '';
      assert.equal(strictProdCsp.includes("frame-ancestors 'none'"), true);
    } finally {
      server.close();
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevKService === undefined) delete process.env.K_SERVICE;
      else process.env.K_SERVICE = prevKService;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('registers /api/evidence/sync-reconcile exactly once in Express and netlify.toml and preserves route dispatch', async () => {
    const expressSource = fs.readFileSync(
      path.resolve(process.cwd(), 'src/server/expressApp.ts'),
      'utf-8'
    );
    const netlifyToml = fs.readFileSync(
      path.resolve(process.cwd(), 'netlify.toml'),
      'utf-8'
    );

    const expressMatches = expressSource.match(/app\.post\(\s*'\/api\/evidence\/sync-reconcile'/g) ?? [];
    assert.equal(
      expressMatches.length,
      1,
      'Expected exactly one /api/evidence/sync-reconcile route registration in expressApp.ts'
    );

    const netlifyMatches = netlifyToml.match(/from\s*=\s*"\/api\/evidence\/sync-reconcile"/g) ?? [];
    assert.equal(
      netlifyMatches.length,
      1,
      'Expected exactly one /api/evidence/sync-reconcile redirect rule in netlify.toml'
    );

    const app = createApiApp();
    const server = app.listen(0);
    try {
      const address = server.address();
      if (!address || typeof address === 'string') {
        throw new Error('Expected ephemeral TCP port');
      }
      const unauthInvalidRes = await fetch(
        `http://127.0.0.1:${address.port}/api/evidence/sync-reconcile`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({}),
        }
      );
      assert.equal(unauthInvalidRes.status, 401);

      const unauthRes = await fetch(`http://127.0.0.1:${address.port}/api/evidence/sync-reconcile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          workspaceId: 'ws_alpha',
          clientRequestId: 'req_route_check_001',
          localSha256: 'a'.repeat(64),
          fileName: 'route_check.pdf',
          transactionIds: [],
        }),
      });
      assert.equal(unauthRes.status, 401);

      const authedInvalid = await handleEvidenceSyncReconcile({
        authHeader: 'Bearer tok',
        rawBody: {},
        deps: {
          verifyToken: async () => ({ uid: 'uid_actor', email: 'a@b.com', emailVerified: true }),
        },
      });
      assert.equal(authedInvalid.status, 400);
      assert.equal(authedInvalid.body.code, 'INVALID_RECONCILE_PAYLOAD');
    } finally {
      server.close();
    }
  });

  it('isolates Express client IPs, ignores spoofed X-Forwarded-For, and isolates Netlify edge IPs (failing closed when missing in prod)', async () => {
    // 1. Express isolates distinct socket IPs and ignores spoofed x-forwarded-for
    const app = createApiApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // Exhaust 90 reqs on 127.0.0.1 while varying spoofed x-forwarded-for headers
      for (let i = 0; i < 90; i += 1) {
        const res = await fetch(`${baseUrl}/api/health`, {
          headers: { 'x-forwarded-for': `10.0.0.${i + 1}` },
        });
        assert.equal(res.status, 200);
      }
      // 91st request with brand-new spoofed XFF still hits 127.0.0.1's bucket -> 429
      const expressLimited = await fetch(`${baseUrl}/api/health`, {
        headers: { 'x-forwarded-for': '203.0.113.250' },
      });
      assert.equal(expressLimited.status, 429);
    } finally {
      server.close();
    }

    // 2. Netlify production mode rejects localhost CORS (403) and fails closed (503) when x-nf-client-connection-ip is missing
    const prevNetlify = process.env.NETLIFY;
    const prevUrl = process.env.URL;
    process.env.NETLIFY = 'true';
    process.env.URL = 'https://proofly.netlify.app';
    try {
      const blockedLocalInNetlify = await dispatchNetlifyFunction(
        {
          httpMethod: 'GET',
          headers: {
            origin: 'http://localhost:3000',
            'x-forwarded-for': '198.51.100.88',
          },
        },
        {
          allowedMethod: 'GET',
          routeKey: '/api/health',
          rateLimiterDeps: { secret: 'test-environment-mock-secret-at-least-32-bytes-long' },
          handler: () => ({ status: 200, body: { ok: true } }),
        }
      );
      assert.equal(blockedLocalInNetlify.statusCode, 403);

      const missingEdgeIp = await dispatchNetlifyFunction(
        {
          httpMethod: 'GET',
          headers: {
            origin: 'https://proofly.netlify.app',
            'x-forwarded-for': '198.51.100.88',
          },
        },
        {
          allowedMethod: 'GET',
          routeKey: '/api/health',
          rateLimiterDeps: { secret: 'test-environment-mock-secret-at-least-32-bytes-long' },
          handler: () => ({ status: 200, body: { ok: true } }),
        }
      );
      assert.equal(missingEdgeIp.statusCode, 503);
      assert.equal(JSON.parse(missingEdgeIp.body).code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');
    } finally {
      if (prevNetlify === undefined) delete process.env.NETLIFY;
      else process.env.NETLIFY = prevNetlify;
      if (prevUrl === undefined) delete process.env.URL;
      else process.env.URL = prevUrl;
    }

    // 3. Netlify isolates distinct x-nf-client-connection-ip callers and ignores spoofed XFF
    for (let i = 0; i < 90; i += 1) {
      const ok = await dispatchNetlifyFunction(
        {
          httpMethod: 'GET',
          headers: {
            origin: 'http://localhost:3000',
            'x-nf-client-connection-ip': '198.51.100.11',
            'x-forwarded-for': `10.1.0.${i + 1}`,
          },
        },
        {
          allowedMethod: 'GET',
          routeKey: '/api/health',
          handler: () => ({ status: 200, body: { ok: true } }),
        }
      );
      assert.equal(ok.statusCode, 200);
    }
    const blockedIpA = await dispatchNetlifyFunction(
      {
        httpMethod: 'GET',
        headers: {
          origin: 'http://localhost:3000',
          'x-nf-client-connection-ip': '198.51.100.11',
          'x-forwarded-for': '192.0.2.99',
        },
      },
      {
        allowedMethod: 'GET',
        routeKey: '/api/health',
        handler: () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(blockedIpA.statusCode, 429);

    const allowedIpB = await dispatchNetlifyFunction(
      {
        httpMethod: 'GET',
        headers: {
          origin: 'http://localhost:3000',
          'x-nf-client-connection-ip': '203.0.113.22',
        },
      },
      {
        allowedMethod: 'GET',
        routeKey: '/api/health',
        handler: () => ({ status: 200, body: { ok: true } }),
      }
    );
    assert.equal(allowedIpB.statusCode, 200);
  });

  it('enforces endpoint-specific IP buckets, shared 20/min UID quota across /api/ai/*, and fail-closed clientIp checks on handlers', async () => {
    // 1. Direct handler calls without/with invalid clientIp fail closed with 503 RATE_LIMIT_BACKEND_UNAVAILABLE
    const aiNoIp = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok',
      rawBody: { searchQuery: 'invoices', workspaceContext: 'TX-100' },
      deps: {
        verifyToken: async () => ({ uid: 'u_noip', email: 'u@example.com', emailVerified: true }),
      },
    });
    assert.equal(aiNoIp.status, 503);
    assert.equal(aiNoIp.body.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');

    const shareNoIp = await handleVerifyPublicShare({
      clientIp: 'not-an-ip',
      rawBody: { workspaceId: 'ws_alpha', shareId: 'share_1', token: 'a'.repeat(32) },
    });
    assert.equal(shareNoIp.status, 503);
    assert.equal(shareNoIp.body.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');

    // 2. AI endpoints enforce 20/min shared per-UID quota across /api/ai/* even across IPs,
    // while keeping IP buckets isolated per endpoint and other UIDs unaffected.
    const aiStoreQuota: AiWorkspaceStore = {
      async getWorkspace(wsId) {
        return wsId === 'ws_alpha' ? { id: 'ws_alpha', status: 'active' } : null;
      },
      async getMember(wsId, uid) {
        return wsId === 'ws_alpha' ? { uid, role: 'analyst', status: 'active' } : null;
      },
    };
    const aiDepsUser1 = {
      verifyToken: async () => ({ uid: 'ai_uid_1', email: 'u1@example.com', emailVerified: true }),
      store: aiStoreQuota,
      evidenceSearch: async () => ({ semanticMatches: [], interpretation: 'ok' }),
      transactionSummary: async () => ({
        overview: 'ok',
        chronologicalActivity: 'ok',
        missingEvidenceNotes: 'none',
        inconsistenciesNotes: 'none',
        unresolvedComplaintsNotes: 'none',
        pendingActions: [],
        uncertaintyDisclaimers: [],
      }),
    };
    for (let i = 0; i < 12; i += 1) {
      const r = await handleAiEvidenceSearch({
        authHeader: 'Bearer tok1',
        clientIp: '198.51.100.31',
        rawBody: { workspaceId: 'ws_alpha', searchQuery: 'invoices', workspaceContext: 'TX-100' },
        deps: aiDepsUser1,
      });
      assert.equal(r.status, 200);
    }
    for (let i = 0; i < 8; i += 1) {
      const r = await handleAiTransactionSummary({
        authHeader: 'Bearer tok1',
        clientIp: '203.0.113.32',
        rawBody: {
          workspaceId: 'ws_alpha',
          transactionDetails: 'TX-100',
          evidenceList: 'ev1',
          complaintsList: 'none',
        },
        deps: aiDepsUser1,
      });
      assert.equal(r.status, 200);
    }
    // 21st request for ai_uid_1 on a third IP hits shared /api/ai/* UID quota -> 429
    const uidQuotaHit = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok1',
      clientIp: '192.0.2.33',
      rawBody: { workspaceId: 'ws_alpha', searchQuery: 'invoices', workspaceContext: 'TX-100' },
      deps: aiDepsUser1,
    });
    assert.equal(uidQuotaHit.status, 429);

    // Different UID on IP 203.0.113.32 still succeeds (only 8 IP requests on /api/ai/summary, 0 on /api/ai/search)
    const otherUidOk = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok2',
      clientIp: '203.0.113.32',
      rawBody: { workspaceId: 'ws_alpha', searchQuery: 'invoices', workspaceContext: 'TX-100' },
      deps: {
        ...aiDepsUser1,
        verifyToken: async () => ({ uid: 'ai_uid_2', email: 'u2@example.com', emailVerified: true }),
      },
    });
    assert.equal(otherUidOk.status, 200);

    // 3. Public share verify + invite/share admin routes isolate real caller IPs (distinct caller IP succeeds after first IP hits limit)
    for (let i = 0; i < 30; i += 1) {
      const v = await handleVerifyPublicShare({
        clientIp: '198.51.100.81',
        rawBody: { workspaceId: 'ws_123456', shareId: 'share_123456', token: 'c'.repeat(32) },
        hasCredentials: () => false,
      });
      assert.equal(v.status, 503); // passes rate limit, hits creds check
    }
    const verifyIp1Limited = await handleVerifyPublicShare({
      clientIp: '198.51.100.81',
      rawBody: { workspaceId: 'ws_123456', shareId: 'share_123456', token: 'c'.repeat(32) },
      hasCredentials: () => false,
    });
    assert.equal(verifyIp1Limited.status, 429);

    const verifyIp2Allowed = await handleVerifyPublicShare({
      clientIp: '198.51.100.82',
      rawBody: { workspaceId: 'ws_123456', shareId: 'share_123456', token: 'c'.repeat(32) },
      hasCredentials: () => false,
    });
    assert.equal(verifyIp2Allowed.status, 503); // not 429

    // Admin invitation/share endpoints enforce real caller IP and fail closed without clientIp
    const adminNoIpInv = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha', invitationId: 'inv_1234', token: 'd'.repeat(32) },
      deps: { verifyToken: async () => ({ uid: 'u_acc', email: 'a@b.com', emailVerified: true }) },
    });
    assert.equal(adminNoIpInv.status, 503);

    const fakeAdminDeps = {
      verifyToken: async () => ({ uid: 'u_adm', email: 'adm@b.com', emailVerified: true }),
      hasCredentials: () => false,
    };
    assert.equal(
      (
        await handleAdminCreateInvitation({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.91',
          rawBody: { workspaceId: 'ws_alpha', email: 'x@b.com', role: 'viewer' },
          deps: fakeAdminDeps,
        })
      ).status,
      503
    );
    assert.equal(
      (
        await handleAdminResendInvitation({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.91',
          rawBody: { workspaceId: 'ws_alpha', invitationId: 'inv_1234' },
          deps: fakeAdminDeps,
        })
      ).status,
      503
    );
    assert.equal(
      (
        await handleAdminCreateShare({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.91',
          rawBody: {
            workspaceId: 'ws_alpha',
            resourceType: 'evidence',
            resourceIds: ['ev_1234'],
            title: 'Test Share',
          },
          deps: fakeAdminDeps,
        })
      ).status,
      503
    );
  });

  it('enforces unified 4.2 MB / 5.6M Base64 / 6 MB JSON caps and magic-byte validation on /api/ai/extract across handler, Express, and Netlify', async () => {
    const verifyOk = async () => ({ uid: 'ai_size_user', email: 'size@example.com', emailVerified: true });
    const aiSizeStore: AiWorkspaceStore = {
      async getWorkspace(wsId) {
        return wsId === 'ws_alpha' ? { id: 'ws_alpha', status: 'active' } : null;
      },
      async getMember(wsId, uid) {
        return wsId === 'ws_alpha' && uid === 'ai_size_user'
          ? { uid, role: 'analyst', status: 'active' }
          : null;
      },
    };
    let extractCalled = 0;
    const aiDeps = {
      verifyToken: verifyOk,
      store: aiSizeStore,
      extractEvidence: async () => {
        extractCalled += 1;
        return {
          documentType: 'invoice',
          documentTitle: 'Test Invoice',
          importantStatements: [],
          potentialInconsistencies: [],
          missingOrUnreadableFields: [],
          fields: [],
          summaryExplanation: 'ok',
        };
      },
    };

    const validExactPdf = Buffer.alloc(MAX_EVIDENCE_FILE_BYTES, 0x41);
    Buffer.from('%PDF-1.4\n', 'ascii').copy(validExactPdf, 0);
    const validExactB64 = validExactPdf.toString('base64');
    assert.equal(validExactB64.length, MAX_EVIDENCE_BASE64_CHARS);

    // 1. Exact 4,200,000-byte valid PDF -> 200
    const exactOk = await handleAiExtractEvidence({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.61',
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'application/pdf',
        base64Data: validExactB64,
        fileName: 'exact.pdf',
      },
      deps: aiDeps,
    });
    assert.equal(exactOk.status, 200);
    assert.equal(extractCalled, 1);

    // 2. 4,200,001-byte PDF / > 5,600,000 Base64 chars -> 413 EVIDENCE_FILE_TOO_LARGE before AI call
    const overOnePdf = Buffer.alloc(MAX_EVIDENCE_FILE_BYTES + 1, 0x41);
    Buffer.from('%PDF-1.4\n', 'ascii').copy(overOnePdf, 0);
    const overOneRes = await handleAiExtractEvidence({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.61',
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'application/pdf',
        base64Data: overOnePdf.toString('base64'),
        fileName: 'over.pdf',
      },
      deps: aiDeps,
    });
    assert.equal(overOneRes.status, 413);
    assert.equal(overOneRes.body.code, EVIDENCE_FILE_TOO_LARGE_CODE);
    assert.equal(overOneRes.body.maxFileBytes, MAX_EVIDENCE_FILE_BYTES);
    assert.equal(extractCalled, 1);

    // 3. 0-byte -> 400 EMPTY_FILE
    const emptyRes = await handleAiExtractEvidence({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.61',
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'application/pdf',
        base64Data: '',
        fileName: 'empty.pdf',
      },
      deps: aiDeps,
    });
    assert.equal(emptyRes.status, 400);
    assert.equal(emptyRes.body.code, 'EMPTY_FILE');

    // 4. Invalid Base64 -> 400 INVALID_FILE_ENCODING
    for (const badB64 of ['not!valid!b64==', 'AB==']) {
      const badB64Res = await handleAiExtractEvidence({
        authHeader: 'Bearer tok',
        clientIp: '198.51.100.61',
        rawBody: {
          workspaceId: 'ws_alpha',
          mimeType: 'application/pdf',
          base64Data: badB64,
          fileName: 'bad.pdf',
        },
        deps: aiDeps,
      });
      assert.equal(badB64Res.status, 400);
      assert.equal(badB64Res.body.code, 'INVALID_FILE_ENCODING');
    }

    // 5. Spoofed magic bytes (HTML bytes labeled application/pdf & extension mismatch) -> 400 INVALID_EVIDENCE_FILE
    const spoofedMagic = await handleAiExtractEvidence({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.61',
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'application/pdf',
        base64Data: Buffer.from('<html>not a pdf</html>', 'utf8').toString('base64'),
        fileName: 'spoof.pdf',
      },
      deps: aiDeps,
    });
    assert.equal(spoofedMagic.status, 400);
    assert.equal(spoofedMagic.body.code, 'INVALID_EVIDENCE_FILE');

    const mismatchedExt = await handleAiExtractEvidence({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.61',
      rawBody: {
        workspaceId: 'ws_alpha',
        mimeType: 'application/pdf',
        base64Data: Buffer.from('%PDF-1.4\n', 'ascii').toString('base64'),
        fileName: 'wrong_ext.png',
      },
      deps: aiDeps,
    });
    assert.equal(mismatchedExt.status, 400);
    assert.equal(mismatchedExt.body.code, 'INVALID_EVIDENCE_FILE');
    assert.equal(extractCalled, 1);

    // 6. Netlify ai-extract enforces 6,000,000-byte maxBodyBytes (413 EVIDENCE_FILE_TOO_LARGE)
    const netlifyOver = await aiExtractNetlifyHandler({
      httpMethod: 'POST',
      headers: {
        origin: 'http://localhost:3000',
        'x-nf-client-connection-ip': '198.51.100.62',
      },
      body: 'x'.repeat(MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES + 1),
    });
    assert.equal(netlifyOver.statusCode, 413);
    assert.equal(JSON.parse(netlifyOver.body).code, EVIDENCE_FILE_TOO_LARGE_CODE);

    // 7. Express /api/ai/extract enforces 6,000,000-byte JSON parser cap (413 EVIDENCE_FILE_TOO_LARGE)
    const app = createApiApp({ aiHandlerDeps: aiDeps });
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');
      const overJsonRes = await fetch(`http://127.0.0.1:${address.port}/api/ai/extract`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: 'Bearer tok',
        },
        body: JSON.stringify({
          mimeType: 'application/pdf',
          base64Data: 'A'.repeat(MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES + 200),
          fileName: 'huge.pdf',
        }),
      });
      assert.equal(overJsonRes.status, 413);
      const overJsonBody = (await overJsonRes.json()) as { code?: string };
      assert.equal(overJsonBody.code, EVIDENCE_FILE_TOO_LARGE_CODE);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('supports both DELETE and POST on /api/evidence/delete across Express and Netlify while rejecting GET', async () => {
    for (const method of ['DELETE', 'POST'] as const) {
      const nfRes = await evidenceDeleteNetlifyHandler({
        httpMethod: method,
        headers: {
          origin: 'http://localhost:3000',
          'x-nf-client-connection-ip': '198.51.100.77',
        },
        body: JSON.stringify({ workspaceId: 'ws_alpha', evidenceId: 'ev_1' }),
      });
      assert.equal(nfRes.statusCode, 401);
      assert.notEqual(nfRes.statusCode, 405);
    }

    const nfGetRes = await evidenceDeleteNetlifyHandler({
      httpMethod: 'GET',
      headers: {
        origin: 'http://localhost:3000',
        'x-nf-client-connection-ip': '198.51.100.77',
      },
    });
    assert.equal(nfGetRes.statusCode, 405);

    const app = createApiApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');
      for (const method of ['DELETE', 'POST'] as const) {
        const res: Response = await fetch(`http://127.0.0.1:${address.port}/api/evidence/delete`, {
          method,
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ workspaceId: 'ws_alpha', evidenceId: 'ev_1' }),
        });
        assert.equal(res.status, 401);
        assert.notEqual(res.status, 404);
      }
      const getRes: Response = await fetch(`http://127.0.0.1:${address.port}/api/evidence/delete`, {
        method: 'GET',
      });
      assert.equal(getRes.status, 404);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('hardens production CORS: excludes localhost, enforces strict HTTPS URL normalization, and scopes Netlify CONTEXT', async () => {
    // 1. Production environment excludes localhost / 127.0.0.1 even if specified in ALLOWED_ORIGINS
    const prodEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      NETLIFY: 'true',
      CONTEXT: 'production',
      URL: 'HTTPS://Proofly.NETLIFY.app/',
      DEPLOY_PRIME_URL: 'https://deploy-preview-99--proofly.netlify.app',
      ALLOWED_ORIGINS:
        'https://APP.proofly.com/, http://localhost:3000, https://*.wildcard.com, http://insecure.proofly.com, https://evil.com/path?x=1, https://user:pass@evil.com',
    };
    assert.equal(isProductionCorsEnvironment(prodEnv), true);
    const prodAllowed = getAllowedOrigins(prodEnv);
    assert.deepEqual(prodAllowed, ['https://proofly.netlify.app', 'https://app.proofly.com']);

    assert.equal(isOriginAllowed('http://localhost:3000', prodEnv), false);
    assert.equal(isOriginAllowed('http://127.0.0.1:3000', prodEnv), false);
    assert.equal(isOriginAllowed('https://localhost:3000', prodEnv), false);
    assert.equal(isOriginAllowed('https://proofly.netlify.app', prodEnv), true);
    assert.equal(isOriginAllowed('https://APP.proofly.com', prodEnv), true);
    // Preview origin must NOT be accepted during production CONTEXT='production'
    assert.equal(isOriginAllowed('https://deploy-preview-99--proofly.netlify.app', prodEnv), false);
    assert.equal(isOriginAllowed('null', prodEnv), false);
    assert.equal(isOriginAllowed('https://*.proofly.com', prodEnv), false);
    assert.equal(isOriginAllowed('http://app.proofly.com', prodEnv), false);

    // 2. Preview / branch-deploy Netlify contexts allow validated HTTPS DEPLOY_PRIME_URL/DEPLOY_URL while rejecting rogue origins
    const previewEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      NETLIFY: 'true',
      CONTEXT: 'deploy-preview',
      URL: 'https://proofly.netlify.app',
      DEPLOY_PRIME_URL: 'https://deploy-preview-99--proofly.netlify.app/',
      DEPLOY_URL: 'https://67890--proofly.netlify.app',
    };
    assert.equal(isProductionCorsEnvironment(previewEnv), true);
    assert.equal(isOriginAllowed('https://deploy-preview-99--proofly.netlify.app', previewEnv), true);
    assert.equal(isOriginAllowed('https://67890--proofly.netlify.app', previewEnv), true);
    assert.equal(isOriginAllowed('https://rogue-preview--proofly.netlify.app', previewEnv), false);
    assert.equal(isOriginAllowed('http://localhost:3000', previewEnv), false);

    // 3. Normalization helper & header inclusion of X-Firebase-AppCheck
    assert.equal(normalizeStrictCorsOrigin('https://Proofly.APP/', { allowLocalHttp: false }), 'https://proofly.app');
    assert.equal(normalizeStrictCorsOrigin('http://localhost:3000', { allowLocalHttp: false }), null);
    assert.equal(normalizeStrictCorsOrigin('http://localhost:3000', { allowLocalHttp: true }), 'http://localhost:3000');

    const headers = buildApiSecurityHeaders('https://proofly.netlify.app', 'POST, OPTIONS', prodEnv);
    assert.equal(headers['Access-Control-Allow-Origin'], 'https://proofly.netlify.app');
    assert.equal(headers['Access-Control-Allow-Headers'], ALLOWED_API_CORS_HEADERS);
    assert.equal(headers['Access-Control-Allow-Headers'].includes('X-Firebase-AppCheck'), true);

    // 4. Express rejects http://localhost:3000 CORS in NODE_ENV=production when APP_URL is set
    const prevNodeEnv = process.env.NODE_ENV;
    const prevAppUrl = process.env.APP_URL;
    process.env.NODE_ENV = 'production';
    process.env.APP_URL = 'https://prod.proofly.example';
    const app = createApiApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');
      const blockedLocal = await fetch(`http://127.0.0.1:${address.port}/api/health`, {
        headers: { Origin: 'http://localhost:3000' },
      });
      assert.equal(blockedLocal.status, 403);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });

  it('enforces optional Firebase App Check verification across utility, Express, and Netlify without breaking dev defaults', async () => {
    // 1. Mode parsing & fail-closed behavior
    assert.equal(getAppCheckMode({}), 'off');
    assert.equal(getAppCheckMode({ REQUIRE_APP_CHECK: 'true' }), 'enforce');
    assert.equal(getAppCheckMode({ APP_CHECK_MODE: 'monitor' }), 'monitor');
    assert.equal(getAppCheckMode({ APP_CHECK_MODE: 'enforce' }), 'enforce');
    assert.equal(getAppCheckMode({ APP_CHECK_MODE: 'unexpected_typo' }), 'enforce');

    // 2. Off mode preserves backward compatibility cleanly
    const offRes = await evaluateAppCheckRequest({
      appCheckHeader: undefined,
      routeKey: '/api/ai/extract',
      env: { APP_CHECK_MODE: 'off' },
    });
    assert.equal(offRes.allowed, true);
    assert.equal(offRes.mode, 'off');

    // 3. Enforce mode rejects missing, malformed, and expired App Check tokens
    const missingEnforced = await evaluateAppCheckRequest({
      appCheckHeader: undefined,
      routeKey: '/api/ai/extract',
      env: { APP_CHECK_MODE: 'enforce' },
      verifyToken: async () => ({ appId: 'app_1' }),
    });
    assert.equal(missingEnforced.allowed, false);
    assert.equal(missingEnforced.status, 401);
    assert.equal(missingEnforced.code, 'APP_CHECK_REQUIRED');

    const expiredEnforced = await evaluateAppCheckRequest({
      appCheckHeader: 'expired.jwt.token.placeholder.value',
      routeKey: '/api/evidence/upload',
      env: { APP_CHECK_MODE: 'enforce' },
      verifyToken: async () => {
        throw new Error('Firebase App Check token has expired.');
      },
    });
    assert.equal(expiredEnforced.allowed, false);
    assert.equal(expiredEnforced.status, 401);
    assert.equal(expiredEnforced.code, 'APP_CHECK_INVALID');

    const validEnforced = await evaluateAppCheckRequest({
      appCheckHeader: 'valid_app_check_token_placeholder_123456',
      routeKey: '/api/public/share-verify',
      env: { APP_CHECK_MODE: 'enforce' },
      verifyToken: async (tok) => {
        assert.equal(tok, 'valid_app_check_token_placeholder_123456');
        return { appId: '1:123:web:abc' };
      },
    });
    assert.equal(validEnforced.allowed, true);
    assert.equal(validEnforced.verified, true);

    // 4. End-to-end Express & Netlify enforcement even when Authorization Bearer ID token is present
    const prevMode = process.env.APP_CHECK_MODE;
    process.env.APP_CHECK_MODE = 'enforce';
    try {
      const nfNoAppCheck = await dispatchNetlifyFunction(
        {
          httpMethod: 'POST',
          headers: {
            origin: 'http://localhost:3000',
            authorization: 'Bearer user_id_token_alone_cannot_bypass_app_check',
            'x-nf-client-connection-ip': '198.51.100.44',
          },
          body: '{}',
        },
        {
          allowedMethod: 'POST',
          routeKey: '/api/public/share-verify',
          appCheckVerifier: async () => ({ appId: 'app_ok' }),
          handler: () => ({ status: 200, body: { ok: true } }),
        }
      );
      assert.equal(nfNoAppCheck.statusCode, 401);
      assert.equal(JSON.parse(nfNoAppCheck.body).code, 'APP_CHECK_REQUIRED');

      const nfValidAppCheck = await dispatchNetlifyFunction(
        {
          httpMethod: 'POST',
          headers: {
            origin: 'http://localhost:3000',
            'x-firebase-appcheck': 'valid_app_check_token_placeholder_123456',
            'x-nf-client-connection-ip': '198.51.100.44',
          },
          body: '{}',
        },
        {
          allowedMethod: 'POST',
          routeKey: '/api/public/share-verify',
          appCheckVerifier: async () => ({ appId: 'app_ok' }),
          handler: () => ({ status: 200, body: { ok: true } }),
        }
      );
      assert.equal(nfValidAppCheck.statusCode, 200);

      const nfBinaryNoAppCheck = await dispatchBinaryNetlifyFunction(
        {
          httpMethod: 'GET',
          headers: {
            origin: 'http://localhost:3000',
            'x-nf-client-connection-ip': '198.51.100.44',
          },
        },
        {
          allowedMethod: 'GET',
          routeKey: '/api/public/share-file',
          appCheckVerifier: async () => ({ appId: 'app_ok' }),
          handler: () => ({ kind: 'json', status: 200, body: { ok: true } }),
        }
      );
      assert.equal(nfBinaryNoAppCheck.statusCode, 401);
      assert.equal(JSON.parse(nfBinaryNoAppCheck.body).code, 'APP_CHECK_REQUIRED');

      const nfBinaryValidAppCheck = await dispatchBinaryNetlifyFunction(
        {
          httpMethod: 'GET',
          headers: {
            origin: 'http://localhost:3000',
            'x-firebase-appcheck': 'valid_app_check_token_placeholder_123456',
            'x-nf-client-connection-ip': '198.51.100.44',
          },
        },
        {
          allowedMethod: 'GET',
          routeKey: '/api/public/share-file',
          appCheckVerifier: async () => ({ appId: 'app_ok' }),
          handler: () => ({ kind: 'json', status: 200, body: { ok: true } }),
        }
      );
      assert.equal(nfBinaryValidAppCheck.statusCode, 200);

      const app = createApiApp({
        appCheckVerifier: async (tok) => {
          if (tok !== 'good_app_check_token_1234567890') {
            throw new Error('APP_CHECK_INVALID');
          }
          return { appId: 'app_ok' };
        },
      });
      const server = await new Promise<import('node:http').Server>((resolve) => {
        const s = app.listen(0, '127.0.0.1', () => resolve(s));
      });
      try {
        const address = server.address();
        if (!address || typeof address === 'string') throw new Error('Expected TCP port');

        const missingHeaderRes = await fetch(`http://127.0.0.1:${address.port}/api/verify-session`, {
          headers: { Authorization: 'Bearer id_token_placeholder_0123456789' },
        });
        assert.equal(missingHeaderRes.status, 401);
        assert.equal(((await missingHeaderRes.json()) as { code?: string }).code, 'APP_CHECK_REQUIRED');

        const invalidHeaderRes = await fetch(`http://127.0.0.1:${address.port}/api/verify-session`, {
          headers: {
            Authorization: 'Bearer id_token_placeholder_0123456789',
            'X-Firebase-AppCheck': 'forged_or_expired_app_check_token',
          },
        });
        assert.equal(invalidHeaderRes.status, 401);
        assert.equal(((await invalidHeaderRes.json()) as { code?: string }).code, 'APP_CHECK_INVALID');
      } finally {
        await new Promise<void>((resolve) => server.close(() => resolve()));
      }
    } finally {
      if (prevMode === undefined) delete process.env.APP_CHECK_MODE;
      else process.env.APP_CHECK_MODE = prevMode;
    }
  });

  it('enforces workspace membership and intelligence:run RBAC across all 5 AI endpoints', async () => {
    const allowedRoles = ['owner', 'admin', 'manager', 'analyst', 'member'] as const;
    const deniedRoles = ['viewer', 'contributor'] as const;

    const makeRoleStore = (role: (typeof allowedRoles)[number] | (typeof deniedRoles)[number], status: 'active' | 'suspended' = 'active', wsStatus: 'active' | 'suspended' = 'active'): AiWorkspaceStore => ({
      async getWorkspace(wsId) {
        return wsId === 'ws_alpha' ? { id: 'ws_alpha', status: wsStatus } : null;
      },
      async getMember(wsId, uid) {
        if (wsId === 'ws_alpha' && uid.startsWith('uid_rbac_')) {
          return { uid, role, status };
        }
        return null;
      },
    });

    const commonDeps = {
      verifyToken: async () => ({
        uid: 'uid_rbac_actor',
        email: 'actor@proofly.test',
        emailVerified: true,
      }),
      extractEvidence: async () => ({
        documentType: 'invoice',
        documentTitle: 'Inv',
        importantStatements: [],
        potentialInconsistencies: [],
        missingOrUnreadableFields: [],
        fields: [],
        summaryExplanation: 'ok',
      }),
      crossConsistency: async () => ({
        consistencyStatus: 'consistent' as const,
        findings: [],
        summary: 'ok',
      }),
      transactionSummary: async () => ({
        overview: 'ok',
        chronologicalActivity: 'ok',
        missingEvidenceNotes: 'none',
        inconsistenciesNotes: 'none',
        unresolvedComplaintsNotes: 'none',
        pendingActions: [],
        uncertaintyDisclaimers: [],
      }),
      complaintAnalysis: async () => ({
        summary: 'ok',
        suggestedCategory: 'order_dispute',
        keyEvidenceIdentified: [],
        missingEvidenceSuggestions: [],
        potentialConflictingStatements: [],
        investigationQuestions: [],
        nextAdminSteps: [],
      }),
      evidenceSearch: async () => ({
        semanticMatches: [],
        interpretation: 'ok',
      }),
    };

    const validPdfB64 = Buffer.from('%PDF-1.4\nhello', 'ascii').toString('base64');

    // Allowed roles pass on all 5 AI handlers
    resetTestMemoryStore();
    for (let idx = 0; idx < allowedRoles.length; idx += 1) {
      const role = allowedRoles[idx];
      const deps = {
        ...commonDeps,
        verifyToken: async () => ({
          uid: `uid_rbac_${role}`,
          email: `${role}@proofly.test`,
          emailVerified: true,
        }),
        store: makeRoleStore(role),
      };
      const ip = `198.51.100.${100 + idx}`;

      assert.equal(
        (
          await handleAiExtractEvidence({
            authHeader: 'Bearer tok',
            clientIp: ip,
            rawBody: {
              workspaceId: 'ws_alpha',
              mimeType: 'application/pdf',
              base64Data: validPdfB64,
              fileName: 'doc.pdf',
            },
            deps,
          })
        ).status,
        200,
        `extract should allow ${role}`
      );
      assert.equal(
        (
          await handleAiCrossConsistency({
            authHeader: 'Bearer tok',
            clientIp: ip,
            rawBody: {
              workspaceId: 'ws_alpha',
              transactionContext: 'TX-100 $50',
              evidenceItemsSummary: 'INV-1 $50',
            },
            deps,
          })
        ).status,
        200,
        `consistency should allow ${role}`
      );
      assert.equal(
        (
          await handleAiTransactionSummary({
            authHeader: 'Bearer tok',
            clientIp: ip,
            rawBody: {
              workspaceId: 'ws_alpha',
              transactionDetails: 'TX-100 details',
              evidenceList: 'ev1',
              complaintsList: 'none',
            },
            deps,
          })
        ).status,
        200,
        `summary should allow ${role}`
      );
      assert.equal(
        (
          await handleAiComplaintAnalysis({
            authHeader: 'Bearer tok',
            clientIp: ip,
            rawBody: {
              workspaceId: 'ws_alpha',
              complaintDetails: 'Missing item complaint',
              associatedEvidence: 'ev1',
            },
            deps,
          })
        ).status,
        200,
        `complaint should allow ${role}`
      );
      assert.equal(
        (
          await handleAiEvidenceSearch({
            authHeader: 'Bearer tok',
            clientIp: ip,
            rawBody: {
              workspaceId: 'ws_alpha',
              searchQuery: 'invoice',
              workspaceContext: 'TX-100 invoice',
            },
            deps,
          })
        ).status,
        200,
        `search should allow ${role}`
      );
    }

    // Viewer & contributor are denied 403 INSUFFICIENT_ROLE_PERMISSION across all 5 endpoints
    resetTestMemoryStore();
    for (const role of deniedRoles) {
      const deps = { ...commonDeps, store: makeRoleStore(role) };
      for (const fnCall of [
        handleAiExtractEvidence({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.120',
          rawBody: {
            workspaceId: 'ws_alpha',
            mimeType: 'application/pdf',
            base64Data: validPdfB64,
            fileName: 'doc.pdf',
          },
          deps,
        }),
        handleAiCrossConsistency({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.120',
          rawBody: {
            workspaceId: 'ws_alpha',
            transactionContext: 'TX-100 $50',
            evidenceItemsSummary: 'INV-1 $50',
          },
          deps,
        }),
        handleAiTransactionSummary({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.120',
          rawBody: {
            workspaceId: 'ws_alpha',
            transactionDetails: 'TX-100 details',
            evidenceList: 'ev1',
            complaintsList: 'none',
          },
          deps,
        }),
        handleAiComplaintAnalysis({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.120',
          rawBody: {
            workspaceId: 'ws_alpha',
            complaintDetails: 'Missing item complaint',
            associatedEvidence: 'ev1',
          },
          deps,
        }),
        handleAiEvidenceSearch({
          authHeader: 'Bearer tok',
          clientIp: '198.51.100.120',
          rawBody: {
            workspaceId: 'ws_alpha',
            searchQuery: 'invoice',
            workspaceContext: 'TX-100 invoice',
          },
          deps,
        }),
      ]) {
        const res = await fnCall;
        assert.equal(res.status, 403, `expected 403 for ${role}`);
        assert.equal(res.body.code, 'INSUFFICIENT_ROLE_PERMISSION');
      }
    }

    // Cross-workspace non-member, suspended member, inactive workspace, missing workspaceId, missing creds, and unauth invalid payload
    const crossWs = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.121',
      rawBody: { workspaceId: 'ws_beta', searchQuery: 'invoice', workspaceContext: 'TX-100 invoice' },
      deps: { ...commonDeps, store: makeRoleStore('owner') },
    });
    assert.equal(crossWs.status, 403);
    assert.equal(crossWs.body.code, 'WORKSPACE_INACTIVE');

    const suspendedMember = await handleAiComplaintAnalysis({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.121',
      rawBody: { workspaceId: 'ws_alpha', complaintDetails: 'Dispute', associatedEvidence: 'ev1' },
      deps: { ...commonDeps, store: makeRoleStore('analyst', 'suspended', 'active') },
    });
    assert.equal(suspendedMember.status, 403);
    assert.equal(suspendedMember.body.code, 'WORKSPACE_MEMBERSHIP_DENIED');

    const missingWorkspaceId = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.121',
      rawBody: { searchQuery: 'invoice', workspaceContext: 'TX-100 invoice' },
      deps: { ...commonDeps, store: makeRoleStore('analyst') },
    });
    assert.equal(missingWorkspaceId.status, 400);

    const noCreds = await handleAiEvidenceSearch({
      authHeader: 'Bearer tok',
      clientIp: '198.51.100.121',
      rawBody: { workspaceId: 'ws_alpha', searchQuery: 'invoice', workspaceContext: 'TX-100 invoice' },
      deps: { ...commonDeps, hasCredentials: () => false },
    });
    assert.equal(noCreds.status, 503);
    assert.equal(noCreds.body.code, 'ADMIN_CREDENTIALS_REQUIRED');

    const unauthMalformed = await handleAiExtractEvidence({
      authHeader: undefined,
      clientIp: '198.51.100.121',
      rawBody: {},
      deps: {
        verifyToken: async () => {
          throw new Error('UNAUTHENTICATED');
        },
      },
    });
    assert.equal(unauthMalformed.status, 401);
  });

  it('enforces auth-before-validation across protected gateway, admin, manifest, and redaction handlers', async () => {
    const rejectVerify = async () => {
      throw new Error('UNAUTHENTICATED');
    };

    const unauthChecks = await Promise.all([
      handleEvidenceUpload({
        authHeader: undefined,
        rawBody: { invalid: true },
        deps: { verifyToken: rejectVerify },
      }),
      handleEvidenceSyncReconcile({
        authHeader: undefined,
        rawBody: {},
        deps: { verifyToken: rejectVerify },
      }),
      handleEvidenceDelete({
        authHeader: undefined,
        rawBody: {},
        deps: { verifyToken: rejectVerify },
      }),
      handleAdminUpdateWorkspace({
        authHeader: undefined,
        rawBody: {},
        deps: { verifyToken: rejectVerify },
      }),
      handleAdminCreateInvitation({
        authHeader: undefined,
        rawBody: {},
        clientIp: TEST_CLIENT_IP,
        deps: { verifyToken: rejectVerify },
      }),
      handleListEvidenceManifests({
        authHeader: undefined,
        query: { workspaceId: 'bad!' },
        clientIp: TEST_CLIENT_IP,
        deps: { verifyToken: rejectVerify },
      }),
      handleRedactionScan({
        authHeader: undefined,
        rawBody: { invalid: true },
        clientIp: TEST_CLIENT_IP,
        deps: { verifyToken: rejectVerify },
      }),
    ]);

    for (const res of unauthChecks) {
      assert.equal(res.status, 401, `Expected 401 before validation, got ${res.status}`);
    }
  });

  it('preserves full /api/* routeKey in Express for App Check exemption and isolated per-route rate limits', async () => {
    const prevMode = process.env.APP_CHECK_MODE;
    process.env.APP_CHECK_MODE = 'enforce';
    const app = createApiApp();
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');
      const baseUrl = `http://127.0.0.1:${address.port}`;

      // /api/health must remain exempt from App Check even when APP_CHECK_MODE=enforce
      const healthRes = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthRes.status, 200);

      // /api/verify-session must still enforce App Check when header is missing
      const verifyRes = await fetch(`${baseUrl}/api/verify-session`);
      assert.equal(verifyRes.status, 401);
      const verifyBody = (await verifyRes.json()) as { code?: string };
      assert.equal(verifyBody.code, 'APP_CHECK_REQUIRED');

      // Exhaust /api/health rate-limit bucket; /api/verify-session must NOT share /api/unknown bucket
      process.env.APP_CHECK_MODE = 'off';
      for (let i = 0; i < 89; i += 1) {
        const res = await fetch(`${baseUrl}/api/health`);
        assert.equal(res.status, 200);
      }
      const healthLimited = await fetch(`${baseUrl}/api/health`);
      assert.equal(healthLimited.status, 429);

      // /api/verify-session has its own bucket so it returns 401 (auth missing), NOT 429
      const verifyIndependent = await fetch(`${baseUrl}/api/verify-session`);
      assert.equal(verifyIndependent.status, 401);

      // Explicit exact route mapping for contact endpoint
      assert.equal(normalizeRouteKey('/api/public/contact'), '/api/public/contact');
    } finally {
      if (prevMode === undefined) {
        delete process.env.APP_CHECK_MODE;
      } else {
        process.env.APP_CHECK_MODE = prevMode;
      }
      server.close();
    }
  });

  it('rejects share session grants signed with predictable projectId hash when dev secret is unset', () => {
    const prevSecret = process.env.RATE_LIMIT_HMAC_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    delete process.env.RATE_LIMIT_HMAC_SECRET;
    process.env.NODE_ENV = 'test';
    try {
      const validGrant = createShareSessionGrant({
        workspaceId: 'ws_demo',
        shareId: 'sh_1',
        useNumber: 1,
        maxUses: 5,
      });
      assert.equal(
        verifyShareSessionGrant({
          grant: validGrant,
          workspaceId: 'ws_demo',
          shareId: 'sh_1',
        }).valid,
        true
      );

      // Forged grant using the old predictable projectId-derived secret must fail
      const predictableKey = crypto
        .createHash('sha256')
        .update('proofly-dev-share-session:cohesive-listener-vt8c4')
        .digest('hex');
      const forgedGrant = createShareSessionGrant({
        workspaceId: 'ws_demo',
        shareId: 'sh_1',
        useNumber: 1,
        maxUses: 5,
        secret: predictableKey,
      });
      const verifyForged = verifyShareSessionGrant({
        grant: forgedGrant,
        workspaceId: 'ws_demo',
        shareId: 'sh_1',
      });
      assert.equal(verifyForged.valid, false);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.RATE_LIMIT_HMAC_SECRET;
      } else {
        process.env.RATE_LIMIT_HMAC_SECRET = prevSecret;
      }
      if (prevNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = prevNodeEnv;
      }
    }
  });

  it('rejects malformed or placeholder split-env Firebase Admin credentials', () => {
    const prevJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const prevEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const prevKey = process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    process.env.FIREBASE_CLIENT_EMAIL = 'not-an-email';
    process.env.FIREBASE_PRIVATE_KEY = 'MY_PRIVATE_KEY';
    try {
      assert.equal(hasServiceAccountCredentials(), false);
    } finally {
      if (prevJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevJson;
      if (prevEmail === undefined) delete process.env.FIREBASE_CLIENT_EMAIL;
      else process.env.FIREBASE_CLIENT_EMAIL = prevEmail;
      if (prevKey === undefined) delete process.env.FIREBASE_PRIVATE_KEY;
      else process.env.FIREBASE_PRIVATE_KEY = prevKey;
    }
  });

  it('requires persistent RATE_LIMIT_HMAC_SECRET in production and verifies cross-instance grant isolation', () => {
    const prevSecret = process.env.RATE_LIMIT_HMAC_SECRET;
    const prevNodeEnv = process.env.NODE_ENV;
    const prevNetlify = process.env.NETLIFY;
    try {
      // Production with missing secret must throw (never silently fall back)
      process.env.NODE_ENV = 'production';
      delete process.env.NETLIFY;
      delete process.env.RATE_LIMIT_HMAC_SECRET;
      assert.throws(() =>
        createShareSessionGrant({
          workspaceId: 'ws_prod',
          shareId: 'sh_prod',
          useNumber: 1,
          maxUses: 3,
        })
      );

      // Production with placeholder or short secret must fail closed
      for (const badSecret of ['MY_RATE_LIMIT_HMAC_SECRET', 'too-short-secret']) {
        process.env.RATE_LIMIT_HMAC_SECRET = badSecret;
        assert.throws(() =>
          createShareSessionGrant({
            workspaceId: 'ws_prod',
            shareId: 'sh_prod',
            useNumber: 1,
            maxUses: 3,
          })
        );
        const badVerify = verifyShareSessionGrant({
          grant: 'abc.def',
          workspaceId: 'ws_prod',
          shareId: 'sh_prod',
        });
        assert.equal(badVerify.valid, false);
        assert.equal(badVerify.reason, 'SIGNING_SECRET_UNAVAILABLE');
      }

      // Cross-instance verification: distinct process-local secrets fail verification across instances
      const instanceAKey = crypto.randomBytes(32).toString('hex');
      const instanceBKey = crypto.randomBytes(32).toString('hex');
      const grantFromA = createShareSessionGrant({
        workspaceId: 'ws_prod',
        shareId: 'sh_prod',
        useNumber: 1,
        maxUses: 3,
        secret: instanceAKey,
      });
      const rejectedByB = verifyShareSessionGrant({
        grant: grantFromA,
        workspaceId: 'ws_prod',
        shareId: 'sh_prod',
        secret: instanceBKey,
      });
      assert.equal(rejectedByB.valid, false);
      assert.equal(rejectedByB.reason, 'SIGNATURE_MISMATCH');

      // Shared persistent RATE_LIMIT_HMAC_SECRET verifies cleanly across restarts / instances
      const sharedSecret = crypto.randomBytes(32).toString('hex');
      process.env.RATE_LIMIT_HMAC_SECRET = sharedSecret;
      const persistentGrant = createShareSessionGrant({
        workspaceId: 'ws_prod',
        shareId: 'sh_prod',
        useNumber: 1,
        maxUses: 3,
      });
      assert.equal(
        verifyShareSessionGrant({
          grant: persistentGrant,
          workspaceId: 'ws_prod',
          shareId: 'sh_prod',
          secret: sharedSecret,
        }).valid,
        true
      );
    } finally {
      if (prevSecret === undefined) delete process.env.RATE_LIMIT_HMAC_SECRET;
      else process.env.RATE_LIMIT_HMAC_SECRET = prevSecret;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevNetlify === undefined) delete process.env.NETLIFY;
      else process.env.NETLIFY = prevNetlify;
    }
  });

  it('enforces production HTTPS proxy redirect with Host allowlist validation and upgrade-insecure-requests CSP', async () => {
    const prodCsp = buildDocumentCsp({ NODE_ENV: 'production' });
    assert.equal(prodCsp.includes('upgrade-insecure-requests'), true);

    const devCsp = buildDocumentCsp({ NODE_ENV: 'development' });
    assert.equal(devCsp.includes('upgrade-insecure-requests'), false);

    const previewCsp = buildDocumentCsp({
      NODE_ENV: 'production',
      K_SERVICE: 'ais-dev-demo',
      APP_URL: 'https://ais-dev-demo-123.us-central1.run.app',
    });
    assert.equal(previewCsp.includes('upgrade-insecure-requests'), false);

    const prevNodeEnv = process.env.NODE_ENV;
    const prevKService = process.env.K_SERVICE;
    const prevAppUrl = process.env.APP_URL;
    process.env.NODE_ENV = 'production';
    delete process.env.K_SERVICE;
    process.env.APP_URL = 'https://app.proofly.example';

    const app = createApiApp();
    app.get('/pricing', (_req, res) => {
      res.status(200).send('ok');
    });
    const server = await new Promise<import('node:http').Server>((resolve) => {
      const s = app.listen(0, '127.0.0.1', () => resolve(s));
    });
    const sendRawRequest = (
      port: number,
      urlPath: string,
      headers: Record<string, string>
    ) =>
      new Promise<{ statusCode: number | undefined; headers: http.IncomingHttpHeaders }>(
        (resolve, reject) => {
          const req = http.request(
            {
              host: '127.0.0.1',
              port,
              path: urlPath,
              method: 'GET',
              headers,
            },
            (res) => {
              res.resume();
              res.on('end', () => resolve({ statusCode: res.statusCode, headers: res.headers }));
            }
          );
          req.on('error', reject);
          req.end();
        }
      );

    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected TCP port');

      // Valid allowlisted Host behind HTTP proxy redirects 301 -> HTTPS
      const redirectRes = await sendRawRequest(address.port, '/pricing?tab=1', {
        Host: 'app.proofly.example',
        'X-Forwarded-Proto': 'http',
      });
      assert.equal(redirectRes.statusCode, 301);
      assert.equal(redirectRes.headers.location, 'https://app.proofly.example/pricing?tab=1');

      // Spoofed Host header must never trigger an open redirect
      const spoofedRes = await sendRawRequest(address.port, '/pricing?tab=1', {
        Host: 'evil.com',
        'X-Forwarded-Proto': 'http',
      });
      assert.equal(spoofedRes.statusCode, 200);
      assert.equal(spoofedRes.headers.location, undefined);
      assert.equal(
        spoofedRes.headers['strict-transport-security'],
        'max-age=31536000; includeSubDomains'
      );
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
      if (prevKService === undefined) delete process.env.K_SERVICE;
      else process.env.K_SERVICE = prevKService;
      if (prevAppUrl === undefined) delete process.env.APP_URL;
      else process.env.APP_URL = prevAppUrl;
    }
  });
});

