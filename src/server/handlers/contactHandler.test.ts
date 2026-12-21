import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { beforeEach, describe, it } from 'node:test';
import {
  handlePublicContactSubmission,
  type ContactSubmissionRecord,
} from './contactHandler';
import { resetTestMemoryStore } from '../rateLimiterService';

const TEST_HMAC_SECRET = 'test-hmac-secret-at-least-32-bytes-long-proofly';

const VALID_BODY = {
  name: 'Nadia Rahman',
  email: 'nadia@example-company.test',
  subject: 'Security & onboarding inquiry',
  company: 'Northwind Retail',
  teamSize: '100-500',
  message: 'We handle 300 orders a month and want structured courier proof checklists.',
  turnstileToken: 'valid-turnstile-token',
  website: '',
};

beforeEach(() => {
  resetTestMemoryStore();
});

function makeDeps(overrides: Partial<Parameters<typeof handlePublicContactSubmission>[0]['deps']> = {}) {
  const saved: ContactSubmissionRecord[] = [];
  const duplicateCache = new Map<string, number>();
  return {
    saved,
    deps: {
      env: {
        NODE_ENV: 'production',
        CLOUDFLARE_TURNSTILE_SECRET_KEY: 'test-secret-key-not-real',
        PUBLIC_SITE_URL: 'https://proofly.example',
      },
      expectedHostnames: ['proofly.example'],
      rateLimiterDeps: { secret: TEST_HMAC_SECRET },
      duplicateCache,
      hasCredentials: () => true,
      store: {
        async save(record: ContactSubmissionRecord) {
          saved.push(record);
        },
      },
      fetchFn: async () =>
        new Response(
          JSON.stringify({ success: true, hostname: 'proofly.example' }),
          { status: 200, headers: { 'Content-Type': 'application/json' } }
        ),
      ...overrides,
    },
  };
}

describe('POST /api/public/contact handler', () => {
  it('accepts valid submission after server-side Turnstile verification and stores record', async () => {
    const { deps, saved } = makeDeps();
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.10',
      deps,
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.accepted, true);
    assert.match(String(res.body.submissionId), /^INQ-[A-F0-9]{12}$/);
    assert.equal(saved.length, 1);
    assert.equal(saved[0].email, 'nadia@example-company.test');
    assert.notEqual(saved[0].clientIpHash, '203.0.113.10');
  });

  it('rejects invalid payload with field errors without calling Turnstile', async () => {
    let called = false;
    const { deps } = makeDeps({
      fetchFn: async () => {
        called = true;
        return new Response('{}', { status: 200 });
      },
    });
    const res = await handlePublicContactSubmission({
      rawBody: { ...VALID_BODY, email: 'not-an-email', subject: 'x', message: 'short' },
      clientIp: '203.0.113.11',
      deps,
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'CONTACT_VALIDATION_FAILED');
    assert.equal(called, false);
  });

  it('rejects honeypot bot submissions', async () => {
    const { deps, saved } = makeDeps();
    const res = await handlePublicContactSubmission({
      rawBody: { ...VALID_BODY, website: 'https://spam.example' },
      clientIp: '203.0.113.12',
      deps,
    });
    assert.equal(res.status, 400);
    assert.equal(saved.length, 0);
  });

  it('fails closed when CLOUDFLARE_TURNSTILE_SECRET_KEY is missing', async () => {
    const { deps, saved } = makeDeps({
      env: { NODE_ENV: 'production' },
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.13',
      deps,
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'TURNSTILE_NOT_CONFIGURED');
    assert.equal(saved.length, 0);
  });

  it('rejects missing Turnstile token', async () => {
    const { deps, saved } = makeDeps();
    const res = await handlePublicContactSubmission({
      rawBody: { ...VALID_BODY, turnstileToken: '' },
      clientIp: '203.0.113.14',
      deps,
    });
    assert.equal(res.status, 400);
    assert.equal(res.body.code, 'TURNSTILE_TOKEN_MISSING');
    assert.equal(saved.length, 0);
  });

  it('rejects invalid Turnstile token', async () => {
    const { deps, saved } = makeDeps({
      fetchFn: async () =>
        new Response(JSON.stringify({ success: false, 'error-codes': ['invalid-input-response'] }), {
          status: 200,
        }),
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.15',
      deps,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'TURNSTILE_VERIFICATION_FAILED');
    assert.equal(saved.length, 0);
  });

  it('rejects expired or reused Turnstile token', async () => {
    const { deps, saved } = makeDeps({
      fetchFn: async () =>
        new Response(JSON.stringify({ success: false, 'error-codes': ['timeout-or-duplicate'] }), {
          status: 200,
        }),
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.16',
      deps,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'TURNSTILE_TOKEN_EXPIRED_OR_REUSED');
    assert.equal(saved.length, 0);
  });

  it('rejects Turnstile hostname mismatch', async () => {
    const { deps, saved } = makeDeps({
      fetchFn: async () =>
        new Response(JSON.stringify({ success: true, hostname: 'evil.example' }), {
          status: 200,
        }),
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.17',
      deps,
    });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'TURNSTILE_HOSTNAME_MISMATCH');
    assert.equal(saved.length, 0);
  });

  it('fails honestly when storage backend credentials are missing', async () => {
    const { deps } = makeDeps({
      store: undefined,
      hasCredentials: () => false,
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.18',
      deps,
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'CONTACT_STORAGE_NOT_CONFIGURED');
  });

  it('blocks duplicate submission within cooldown window', async () => {
    const { deps } = makeDeps();
    const first = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.19',
      deps,
    });
    assert.equal(first.status, 201);

    const second = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.19',
      deps,
    });
    assert.equal(second.status, 409);
    assert.equal(second.body.code, 'CONTACT_DUPLICATE_SUBMISSION');
  });

  it('enforces per-IP rate limiting', async () => {
    const { deps } = makeDeps();
    for (let i = 0; i < 5; i += 1) {
      const res = await handlePublicContactSubmission({
        rawBody: { ...VALID_BODY, message: `Unique workflow inquiry number ${i} with enough detail.` },
        clientIp: '203.0.113.20',
        deps,
      });
      assert.equal(res.status, 201);
    }
    const blocked = await handlePublicContactSubmission({
      rawBody: { ...VALID_BODY, message: 'Sixth request should be blocked by rate limit policy.' },
      clientIp: '203.0.113.20',
      deps,
    });
    assert.equal(blocked.status, 429);
    assert.equal(blocked.body.code, 'CONTACT_RATE_LIMITED');
  });

  it('fails closed when CLOUDFLARE_TURNSTILE_SECRET_KEY is a placeholder value', async () => {
    const { deps, saved } = makeDeps({
      env: {
        NODE_ENV: 'production',
        CLOUDFLARE_TURNSTILE_SECRET_KEY: 'MY_TURNSTILE_SECRET_KEY',
        PUBLIC_SITE_URL: 'https://proofly.example',
      },
    });
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: '203.0.113.21',
      deps,
    });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'TURNSTILE_NOT_CONFIGURED');
    assert.equal(saved.length, 0);
  });

  it('hashes client IP with keyed HMAC-SHA256 instead of static-salt SHA-256', async () => {
    const { deps, saved } = makeDeps();
    const ip = '203.0.113.22';
    const res = await handlePublicContactSubmission({
      rawBody: VALID_BODY,
      clientIp: ip,
      deps,
    });
    assert.equal(res.status, 201);
    assert.equal(saved.length, 1);

    const legacyStaticHash = crypto
      .createHash('sha256')
      .update(`proofly-contact-ip:${ip}`)
      .digest('hex');
    const expectedHmac = crypto
      .createHmac('sha256', TEST_HMAC_SECRET)
      .update(`proofly:contact:v2:ip|${ip}`, 'utf8')
      .digest('hex');

    assert.notEqual(saved[0].clientIpHash, legacyStaticHash);
    assert.equal(saved[0].clientIpHash, expectedHmac);
  });

  it('fails closed in production when RATE_LIMIT_HMAC_SECRET is missing', async () => {
    const prevSecret = process.env.RATE_LIMIT_HMAC_SECRET;
    delete process.env.RATE_LIMIT_HMAC_SECRET;
    try {
      const { deps, saved } = makeDeps({
        rateLimiterDeps: {},
      });
      const res = await handlePublicContactSubmission({
        rawBody: VALID_BODY,
        clientIp: '203.0.113.23',
        deps,
      });
      assert.equal(res.status, 503);
      assert.equal(res.body.code, 'RATE_LIMIT_BACKEND_UNAVAILABLE');
      assert.equal(saved.length, 0);
    } finally {
      if (prevSecret === undefined) {
        delete process.env.RATE_LIMIT_HMAC_SECRET;
      } else {
        process.env.RATE_LIMIT_HMAC_SECRET = prevSecret;
      }
    }
  });
});
