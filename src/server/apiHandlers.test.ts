import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  handleHealthCheck,
  handleValidateComplaintPayload,
  handleValidateEvidenceUploadPayload,
  handleValidateMatchingDecisionPayload,
  handleValidateRelationshipPayload,
  handleValidateTransactionPayload,
  handleVerifySession,
} from './handlers/apiHandlers.ts';
import { checkRateLimit, isOriginAllowed } from './securityMiddleware.ts';

describe('Server API Handlers, Auth Verification & CORS Security', () => {
  it('returns healthy status payload', () => {
    const res = handleHealthCheck();
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
  });

  it('rejects unauthenticated requests with 401', async () => {
    const res = await handleVerifySession({
      authHeader: undefined,
      verifyToken: async () => {
        throw new Error('UNAUTHORIZED: Missing Bearer authorization header.');
      },
    });
    assert.equal(res.status, 401);
  });

  it('rejects unverified email accounts with 403 on transaction validation endpoint', async () => {
    const res = await handleValidateTransactionPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {},
      verifyToken: async () => ({
        uid: 'user_123456',
        email: 'unverified@example.com',
        emailVerified: false,
      }),
    });
    assert.equal(res.status, 403);
  });

  it('validates transaction payload and computes minor units on verified caller', async () => {
    const res = await handleValidateTransactionPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        transactionReference: 'TX-2026-0418',
        transactionCategory: 'physical_goods',
        customerName: 'Maya Chen',
        productOrService: 'Custom Indigo Linen Coat',
        quantity: 2,
        unitPriceMajor: '124.00',
        currency: 'USD',
        orderDate: '2026-10-14',
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        transactionStatus: 'open',
      },
      verifyToken: async () => ({
        uid: 'user_123456',
        email: 'verified@example.com',
        emailVerified: true,
      }),
    });
    assert.equal(res.status, 200);
    assert.equal(res.body.valid, true);
    assert.equal((res.body.computed as { totalAmountMinor: number }).totalAmountMinor, 24800);
  });

  it('validates evidence upload metadata and rejects unsafe files on server endpoint', async () => {
    const okRes = await handleValidateEvidenceUploadPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        fileName: 'DHL Waybill 99.pdf',
        fileSizeBytes: 4096,
        contentType: 'application/pdf',
        category: 'waybill',
        description: 'Courier tracking proof',
      },
      verifyToken: async () => ({
        uid: 'user_123456',
        email: 'verified@example.com',
        emailVerified: true,
      }),
    });
    assert.equal(okRes.status, 200);
    assert.equal(okRes.body.valid, true);

    const badRes = await handleValidateEvidenceUploadPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        fileName: 'evil.html',
        fileSizeBytes: 512,
        contentType: 'text/html',
        category: 'other',
      },
      verifyToken: async () => ({
        uid: 'user_123456',
        email: 'verified@example.com',
        emailVerified: true,
      }),
    });
    assert.equal(badRes.status, 400);
  });

  it('enforces restricted CORS origins and sliding-window rate limits', () => {
    assert.equal(isOriginAllowed('http://localhost:3000'), true);
    assert.equal(isOriginAllowed('https://malicious-site.example'), false);

    const key = `test-ip:${Date.now()}`;
    assert.equal(checkRateLimit(key, 2, 10_000).allowed, true);
    assert.equal(checkRateLimit(key, 2, 10_000).allowed, true);
    assert.equal(checkRateLimit(key, 2, 10_000).allowed, false);
  });

  it('validates complaint, relationship (blocking self-ref), and matching decision payloads', async () => {
    const verifiedCaller = async () => ({
      uid: 'user_123456',
      email: 'verified@example.com',
      emailVerified: true,
    });

    const cmpRes = await handleValidateComplaintPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        transactionId: '',
        title: 'Delayed courier delivery',
        description: 'Customer reported parcel stuck at hub.',
        category: 'delivery_issue',
        status: 'open',
        priority: 'high',
        reportedAt: '2026-10-18',
      },
      verifyToken: verifiedCaller,
    });
    assert.equal(cmpRes.status, 200);

    const selfRelRes = await handleValidateRelationshipPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        sourceEvidenceId: 'ev_1111',
        targetType: 'evidence',
        targetId: 'ev_1111',
        relationshipType: 'references',
      },
      verifyToken: verifiedCaller,
    });
    assert.equal(selfRelRes.status, 400);

    const matchDecRes = await handleValidateMatchingDecisionPayload({
      authHeader: 'Bearer valid_token_placeholder_0123456789',
      rawBody: {
        workspaceId: 'ws_123456',
        suggestionId: 'sug_ev1_tx1',
        decision: 'confirmed',
      },
      verifyToken: verifiedCaller,
    });
    assert.equal(matchDecRes.status, 200);
  });
});
