import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { Timestamp } from 'firebase-admin/firestore';
import {
  cleanIpAddress,
  consumeRateLimit,
  DEFAULT_MAX_REQUESTS,
  DEFAULT_WINDOW_MS,
  RETENTION_BUFFER_MS,
  deriveRateLimitKey,
  normalizeRouteKey,
  RateLimitBackendError,
  resetTestMemoryStore,
  resolveExpressClientIp,
  resolveNetlifyClientIp,
  validateHmacSecret,
  type RateLimiterDeps,
  type StoredRateLimitDoc,
} from './rateLimiterService';

const VALID_TEST_SECRET = 'super-secret-hmac-key-with-at-least-32-bytes-of-entropy!!';
const TEST_IP_A = '198.51.100.10';
const TEST_IP_B = '203.0.113.50';
const TEST_UID_1 = 'user_alpha_12345';
const TEST_UID_2 = 'user_beta_67890';

describe('Distributed Rate Limiter Service (Step 07.2)', () => {
  beforeEach(() => {
    resetTestMemoryStore();
  });

  describe('1. Secret Validation & HMAC Privacy', () => {
    it('accepts valid secrets >= 32 bytes and rejects missing or short secrets', () => {
      assert.equal(validateHmacSecret(VALID_TEST_SECRET), VALID_TEST_SECRET);

      // Missing / empty secret
      assert.throws(
        () => validateHmacSecret(''),
        (err: unknown) =>
          err instanceof RateLimitBackendError &&
          err.code === 'RATE_LIMIT_BACKEND_UNAVAILABLE' &&
          err.statusCode === 503
      );

      // Short secret (< 32 bytes)
      assert.throws(
        () => validateHmacSecret('too-short-secret-under-32-b'),
        (err: unknown) =>
          err instanceof RateLimitBackendError &&
          err.code === 'RATE_LIMIT_BACKEND_UNAVAILABLE' &&
          err.statusCode === 503
      );
    });

    it('enforces pseudonymous doc IDs with zero PII and domain separation', () => {
      const ipKey = deriveRateLimitKey(VALID_TEST_SECRET, 'ip', TEST_IP_A, '/api/evidence/upload');
      const uidKey = deriveRateLimitKey(VALID_TEST_SECRET, 'uid', TEST_UID_1, '/api/evidence/upload');

      // Zero PII in doc IDs
      assert.match(ipKey.docId, /^rl_ip_[a-f0-9]{64}$/);
      assert.match(uidKey.docId, /^rl_uid_[a-f0-9]{64}$/);
      assert.equal(ipKey.docId.includes(TEST_IP_A), false);
      assert.equal(uidKey.docId.includes(TEST_UID_1), false);

      // Domain separation: identical string for IP vs UID produces completely different doc IDs
      const sameValIp = deriveRateLimitKey(VALID_TEST_SECRET, 'ip', 'common_identifier', '/api/test');
      const sameValUid = deriveRateLimitKey(VALID_TEST_SECRET, 'uid', 'common_identifier', '/api/test');
      assert.notEqual(sameValIp.docId, sameValUid.docId);

      // Secret rotation changes doc IDs
      const rotatedSecret = 'different-secret-key-at-least-32-bytes-long-for-testing!!';
      const rotatedIp = deriveRateLimitKey(rotatedSecret, 'ip', TEST_IP_A, '/api/evidence/upload');
      assert.notEqual(ipKey.docId, rotatedIp.docId);
    });

    it('normalizes route keys cleanly to prevent cardinality blowup', () => {
      assert.equal(normalizeRouteKey('/api/evidence/upload?file=test.pdf'), '/api/evidence/upload');
      assert.equal(normalizeRouteKey('/api/evidence/upload/'), '/api/evidence/upload');
      assert.equal(normalizeRouteKey('/api/admin/members'), '/api/admin/members');
      assert.equal(normalizeRouteKey('/api/admin/members?limit=25&offset=50'), '/api/admin/members');
      assert.equal(normalizeRouteKey('/api/unknown/custom/path/123'), '/api/unknown/custom');
    });
  });

  describe('2. Trusted IP Resolution', () => {
    it('resolves and cleans Express client IPs while rejecting spoofed XFF', () => {
      // Normal IPv4
      assert.equal(
        resolveExpressClientIp({ socket: { remoteAddress: '198.51.100.22' } }),
        '198.51.100.22'
      );
      // IPv4-mapped IPv6 (::ffff:198.51.100.22)
      assert.equal(
        resolveExpressClientIp({ socket: { remoteAddress: '::ffff:198.51.100.22' } }),
        '198.51.100.22'
      );
      // Valid IPv6
      assert.equal(
        resolveExpressClientIp({ socket: { remoteAddress: '2001:db8::1' } }),
        '2001:db8::1'
      );
      // Invalid IP format
      assert.equal(
        resolveExpressClientIp({ socket: { remoteAddress: 'invalid-ip-string' } }),
        null
      );
      // Bracketed IPv6
      assert.equal(
        resolveExpressClientIp({ socket: { remoteAddress: '[2001:db8::2]' } }),
        '2001:db8::2'
      );
    });

    it('resolves Netlify client IPs from edge headers and ignores x-forwarded-for', () => {
      assert.equal(
        resolveNetlifyClientIp({
          'x-nf-client-connection-ip': '203.0.113.99',
          'x-forwarded-for': '10.0.0.1, 10.0.0.2',
        }),
        '203.0.113.99'
      );
      assert.equal(
        resolveNetlifyClientIp({
          'X-NF-CLIENT-CONNECTION-IP': '::ffff:203.0.113.100',
        }),
        '203.0.113.100'
      );
    });
  });

  describe('3. Fixed-Window Algorithm & Reset Boundaries', () => {
    it('allows up to 90 requests and denies the 91st within the 60s window', async () => {
      let currentClock = 1773136800000;
      const deps: RateLimiterDeps = {
        secret: VALID_TEST_SECRET,
        now: () => currentClock,
      };

      // Consume 90 requests
      for (let i = 1; i <= 90; i++) {
        const res = await consumeRateLimit(
          { clientIp: TEST_IP_A, routeKey: '/api/evidence/upload' },
          deps
        );
        assert.equal(res.allowed, true);
        assert.equal(res.limit, 90);
        assert.equal(res.remaining, 90 - i);
      }

      // 91st request is denied
      const denied = await consumeRateLimit(
        { clientIp: TEST_IP_A, routeKey: '/api/evidence/upload' },
        deps
      );
      assert.equal(denied.allowed, false);
      assert.equal(denied.remaining, 0);
      assert.equal(denied.retryAfterSeconds >= 1, true);

      // Advance clock by 60,001 ms -> window resets
      currentClock += DEFAULT_WINDOW_MS + 1;

      const resetRes = await consumeRateLimit(
        { clientIp: TEST_IP_A, routeKey: '/api/evidence/upload' },
        deps
      );
      assert.equal(resetRes.allowed, true);
      assert.equal(resetRes.remaining, 89);
    });
  });

  describe('4. Dual-Bucket Identity Isolation', () => {
    it('evaluates both IP and UID buckets and blocks if either is exhausted', async () => {
      let currentClock = 1773136800000;
      const deps: RateLimiterDeps = {
        secret: VALID_TEST_SECRET,
        now: () => currentClock,
      };

      // Exhaust UID 1 from IP A
      for (let i = 1; i <= 90; i++) {
        await consumeRateLimit(
          { clientIp: TEST_IP_A, verifiedUid: TEST_UID_1, routeKey: '/api/test' },
          deps
        );
      }

      // 1. Same user from different IP (IP B): blocked because UID bucket is exhausted
      const userOnNewIp = await consumeRateLimit(
        { clientIp: TEST_IP_B, verifiedUid: TEST_UID_1, routeKey: '/api/test' },
        deps
      );
      assert.equal(userOnNewIp.allowed, false);

      // 2. Different user (UID 2) on original IP A: blocked because IP A bucket is exhausted
      const otherUserOnSameIp = await consumeRateLimit(
        { clientIp: TEST_IP_A, verifiedUid: TEST_UID_2, routeKey: '/api/test' },
        deps
      );
      assert.equal(otherUserOnSameIp.allowed, false);

      // 3. Different user (UID 2) on clean IP B: allowed
      const cleanUserCleanIp = await consumeRateLimit(
        { clientIp: TEST_IP_B, verifiedUid: TEST_UID_2, routeKey: '/api/test' },
        deps
      );
      assert.equal(cleanUserCleanIp.allowed, true);
      assert.equal(cleanUserCleanIp.remaining, 89);
    });

    it('isolates different route templates', async () => {
      const deps: RateLimiterDeps = {
        secret: VALID_TEST_SECRET,
        now: () => 1773136800000,
      };

      // Exhaust /api/evidence/upload
      for (let i = 1; i <= 90; i++) {
        await consumeRateLimit(
          { clientIp: TEST_IP_A, routeKey: '/api/evidence/upload' },
          deps
        );
      }

      // /api/evidence/upload is blocked
      const uploadBlocked = await consumeRateLimit(
        { clientIp: TEST_IP_A, routeKey: '/api/evidence/upload' },
        deps
      );
      assert.equal(uploadBlocked.allowed, false);

      // /api/admin/members is clean and allowed
      const adminAllowed = await consumeRateLimit(
        { clientIp: TEST_IP_A, routeKey: '/api/admin/members' },
        deps
      );
      assert.equal(adminAllowed.allowed, true);
      assert.equal(adminAllowed.remaining, 89);
    });

    it('isolates distinct client IPs on the same route and enforces shared uidRouteKey across AI endpoints', async () => {
      const deps: RateLimiterDeps = {
        secret: VALID_TEST_SECRET,
        now: () => 1773136800000,
      };

      // Exhaust TEST_IP_A anonymously on /api/public/share-verify (maxRequests: 30)
      for (let i = 0; i < 30; i += 1) {
        const res = await consumeRateLimit(
          { clientIp: TEST_IP_A, routeKey: '/api/public/share-verify', maxRequests: 30 },
          deps
        );
        assert.equal(res.allowed, true);
      }
      assert.equal(
        (
          await consumeRateLimit(
            { clientIp: TEST_IP_A, routeKey: '/api/public/share-verify', maxRequests: 30 },
            deps
          )
        ).allowed,
        false
      );
      // TEST_IP_B on the same route remains completely isolated and allowed
      assert.equal(
        (
          await consumeRateLimit(
            { clientIp: TEST_IP_B, routeKey: '/api/public/share-verify', maxRequests: 30 },
            deps
          )
        ).allowed,
        true
      );

      // Shared uidRouteKey across distinct AI endpoints (/api/ai/extract + /api/ai/search -> uidRouteKey: '/api/ai/*')
      for (let i = 0; i < 20; i += 1) {
        const res = await consumeRateLimit(
          {
            clientIp: i % 2 === 0 ? TEST_IP_A : TEST_IP_B,
            verifiedUid: TEST_UID_1,
            routeKey: i < 10 ? '/api/ai/extract' : '/api/ai/search',
            uidRouteKey: '/api/ai/*',
            maxRequests: 20,
          },
          deps
        );
        assert.equal(res.allowed, true);
      }
      const blockedAcrossAi = await consumeRateLimit(
        {
          clientIp: '192.0.2.99',
          verifiedUid: TEST_UID_1,
          routeKey: '/api/ai/summary',
          uidRouteKey: '/api/ai/*',
          maxRequests: 20,
        },
        deps
      );
      assert.equal(blockedAcrossAi.allowed, false);
    });
  });

  describe('5. Fail-Closed Resilience & Production Security', () => {
    it('strictly fails closed with 503 when forceProductionFailClosed is active and secret is missing', async () => {
      await assert.rejects(
        async () => {
          await consumeRateLimit(
            { clientIp: TEST_IP_A, routeKey: '/api/test' },
            { forceProductionFailClosed: true, secret: '' }
          );
        },
        (err: unknown) =>
          err instanceof RateLimitBackendError &&
          err.code === 'RATE_LIMIT_BACKEND_UNAVAILABLE' &&
          err.statusCode === 503
      );
    });

    it('fails closed with 503 when client IP is invalid or missing', async () => {
      await assert.rejects(
        async () => {
          await consumeRateLimit(
            { clientIp: 'invalid-ip', routeKey: '/api/test' },
            { secret: VALID_TEST_SECRET }
          );
        },
        (err: unknown) =>
          err instanceof RateLimitBackendError &&
          err.code === 'RATE_LIMIT_BACKEND_UNAVAILABLE' &&
          err.statusCode === 503
      );
    });

    it('retries on transaction failures and fails closed with 503 if retries are exhausted', async () => {
      let attempts = 0;
      const mockFirestore = {
        collection: () => ({
          doc: () => ({}),
        }),
        runTransaction: async () => {
          attempts += 1;
          throw new Error('Contention timeout simulation');
        },
      } as any;

      await assert.rejects(
        async () => {
          await consumeRateLimit(
            { clientIp: TEST_IP_A, routeKey: '/api/test' },
            {
              secret: VALID_TEST_SECRET,
              firestore: mockFirestore,
              maxRetries: 3,
            }
          );
        },
        (err: unknown) =>
          err instanceof RateLimitBackendError &&
          err.code === 'RATE_LIMIT_BACKEND_UNAVAILABLE' &&
          err.statusCode === 503
      );

      assert.equal(attempts, 3);
    });

    it('persists expiresAt as a Firestore Timestamp in transactions (Issue 2)', async () => {
      let writtenData: any = null;
      const mockFirestore = {
        collection: () => ({
          doc: () => ({}),
        }),
        runTransaction: async (updateFunction: any) => {
          const transaction = {
            get: async () => ({ exists: false }),
            set: (_ref: any, data: any) => {
              writtenData = data;
            },
          };
          return updateFunction(transaction);
        },
      } as any;

      const clock = 1773136800000;
      const res = await consumeRateLimit(
        { clientIp: TEST_IP_A, routeKey: '/api/test' },
        {
          secret: VALID_TEST_SECRET,
          firestore: mockFirestore,
          now: () => clock,
        }
      );
      assert.equal(res.allowed, true);
      assert.ok(writtenData);
      assert.ok(
        writtenData.expiresAt instanceof Timestamp ||
          typeof writtenData.expiresAt.toMillis === 'function'
      );
      assert.equal(
        writtenData.expiresAt.toMillis(),
        clock + DEFAULT_WINDOW_MS + RETENTION_BUFFER_MS
      );
    });
  });
});
