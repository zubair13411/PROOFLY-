import crypto from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import {
  getNamedAdminFirestore,
  hasFirestoreAdminCredentials,
} from '../firebaseTokenVerifier';
import {
  consumeRateLimit,
  RateLimitBackendError,
  type RateLimiterDeps,
} from '../rateLimiterService';
import {
  isPlaceholderConfigValue,
  isProductionEnvironment,
  resolveAllowedOrigins,
} from '../envConfig';
import type { ApiResponsePayload } from './apiHandlers';

const TURNSTILE_SITEVERIFY_URL = 'https://challenges.cloudflare.com/turnstile/v0/siteverify';
const DUPLICATE_WINDOW_MS = 10 * 60_000;
const MAX_DUPLICATE_CACHE = 2000;

export const CONTACT_TEAM_SIZES = [
  'under-100',
  '100-500',
  '500-2500',
  '2500-plus',
] as const;

const ContactPayloadSchema = z.object({
  name: z.string().trim().min(2).max(120),
  email: z.string().trim().email().max(254),
  subject: z.string().trim().min(3).max(140),
  company: z.string().trim().min(2).max(120),
  teamSize: z.enum(CONTACT_TEAM_SIZES),
  message: z.string().trim().min(15).max(3000),
  turnstileToken: z.string().trim().max(4096).optional().default(''),
  website: z.string().max(200).optional().default(''), // Honeypot field
});

export interface ContactSubmissionRecord {
  id: string;
  name: string;
  email: string;
  subject: string;
  company: string;
  teamSize: (typeof CONTACT_TEAM_SIZES)[number];
  message: string;
  sourcePath: string;
  submittedAtIso: string;
  clientIpHash: string;
  turnstileHostname?: string;
}

export interface ContactSubmissionStore {
  save(record: ContactSubmissionRecord): Promise<void>;
}

export interface TurnstileVerifyResult {
  success: boolean;
  hostname?: string;
  action?: string;
  'error-codes'?: string[];
}

export interface ContactHandlerDeps {
  hasCredentials?: () => boolean;
  store?: ContactSubmissionStore;
  rateLimiterDeps?: RateLimiterDeps;
  env?: NodeJS.ProcessEnv;
  fetchFn?: typeof fetch;
  now?: () => number;
  expectedHostnames?: string[];
  duplicateCache?: Map<string, number>;
}

const defaultDuplicateCache = new Map<string, number>();
let cachedContactDevHmacKey: string | null = null;

function resolveContactHashKey(
  env: NodeJS.ProcessEnv,
  explicitSecret?: string
): string {
  const candidate = (explicitSecret ?? env.RATE_LIMIT_HMAC_SECRET ?? '').trim();
  if (candidate && !isPlaceholderConfigValue(candidate) && Buffer.byteLength(candidate, 'utf8') >= 32) {
    return candidate;
  }
  if (isProductionEnvironment(env)) {
    throw new RateLimitBackendError(
      'RATE_LIMIT_SECRET_MISSING: Server RATE_LIMIT_HMAC_SECRET is not configured.',
      'RATE_LIMIT_BACKEND_UNAVAILABLE',
      503
    );
  }
  if (!cachedContactDevHmacKey) {
    cachedContactDevHmacKey = crypto.randomBytes(32).toString('hex');
  }
  return cachedContactDevHmacKey;
}

function hmacContactValue(input: string, purpose: string, key: string): string {
  return crypto
    .createHmac('sha256', key)
    .update(`proofly:contact:v2:${purpose}|${input}`, 'utf8')
    .digest('hex');
}

function pruneDuplicateCache(cache: Map<string, number>, nowMs: number): void {
  for (const [key, expiresAt] of cache.entries()) {
    if (expiresAt <= nowMs) cache.delete(key);
  }
  if (cache.size >= MAX_DUPLICATE_CACHE) {
    const oldest = cache.keys().next().value;
    if (oldest) cache.delete(oldest);
  }
}

function deriveAllowedHostnames(
  env: NodeJS.ProcessEnv,
  explicit?: string[]
): string[] {
  if (explicit && explicit.length > 0) {
    return explicit.map((h) => h.trim().toLowerCase()).filter(Boolean);
  }
  const hosts = new Set<string>();
  const { origins } = resolveAllowedOrigins(env);
  for (const origin of origins) {
    try {
      hosts.add(new URL(origin).hostname.toLowerCase());
    } catch {
      continue;
    }
  }
  const extraPublic = (env.PUBLIC_SITE_URL || '').trim();
  if (extraPublic) {
    try {
      hosts.add(new URL(extraPublic).hostname.toLowerCase());
    } catch {
      // ignore invalid
    }
  }
  return Array.from(hosts);
}

export function createFirestoreContactStore(dbArg?: Firestore): ContactSubmissionStore {
  const db = dbArg ?? getNamedAdminFirestore();
  return {
    async save(record) {
      await db
        .collection('publicContactInquiries')
        .doc(record.id)
        .set({
          ...record,
          createdAt: FieldValue.serverTimestamp(),
        });
    },
  };
}

export async function verifyTurnstileToken(params: {
  secretKey: string;
  token: string;
  remoteIp?: string | null;
  fetchFn?: typeof fetch;
}): Promise<{ ok: true; hostname?: string } | { ok: false; status: number; code: string; error: string }> {
  if (!params.token) {
    return {
      ok: false,
      status: 400,
      code: 'TURNSTILE_TOKEN_MISSING',
      error: 'Please complete the spam verification challenge before submitting.',
    };
  }

  const doFetch = params.fetchFn ?? fetch;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);

  try {
    const body = new URLSearchParams({
      secret: params.secretKey,
      response: params.token,
    });
    if (params.remoteIp && params.remoteIp !== 'unknown') {
      body.set('remoteip', params.remoteIp);
    }

    const response = await doFetch(TURNSTILE_SITEVERIFY_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      return {
        ok: false,
        status: 502,
        code: 'TURNSTILE_UNAVAILABLE',
        error: 'Spam verification service is temporarily unavailable. Please try again.',
      };
    }

    const payload = (await response.json()) as TurnstileVerifyResult;
    if (!payload || payload.success !== true) {
      const codes = Array.isArray(payload?.['error-codes']) ? payload['error-codes'] : [];
      if (codes.includes('timeout-or-duplicate')) {
        return {
          ok: false,
          status: 403,
          code: 'TURNSTILE_TOKEN_EXPIRED_OR_REUSED',
          error: 'Verification token expired or was already used. Please complete the challenge again.',
        };
      }
      return {
        ok: false,
        status: 403,
        code: 'TURNSTILE_VERIFICATION_FAILED',
        error: 'Spam verification failed. Please retry the challenge and submit again.',
      };
    }

    return {
      ok: true,
      hostname: typeof payload.hostname === 'string' ? payload.hostname.toLowerCase() : undefined,
    };
  } catch {
    return {
      ok: false,
      status: 502,
      code: 'TURNSTILE_UNAVAILABLE',
      error: 'Unable to reach spam verification service. Please try again shortly.',
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function handlePublicContactSubmission(params: {
  rawBody: unknown;
  clientIp?: string | null;
  deps?: ContactHandlerDeps;
}): Promise<ApiResponsePayload> {
  const deps = params.deps ?? {};
  const env = deps.env ?? process.env;
  const nowMs = (deps.now ?? Date.now)();

  const parsed = ContactPayloadSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    const fieldErrors: Record<string, string> = {};
    for (const issue of parsed.error.issues) {
      const field = String(issue.path[0] ?? 'form');
      if (!fieldErrors[field]) {
        fieldErrors[field] = issue.message;
      }
    }
    return {
      status: 400,
      body: {
        error: 'Please check the highlighted form fields and try again.',
        code: 'CONTACT_VALIDATION_FAILED',
        fieldErrors,
      },
    };
  }

  const data = parsed.data;

  // Reject automated honeypot fills silently without storing
  if (data.website && data.website.trim().length > 0) {
    return {
      status: 400,
      body: {
        error: 'Submission rejected by automated abuse protection.',
        code: 'CONTACT_REJECTED',
      },
    };
  }

  // Rate limit strictly before invoking external Turnstile API
  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        routeKey: '/api/public/contact',
        maxRequests: 5,
        windowMs: 15 * 60_000,
      },
      deps.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return {
      status: 503,
      body: {
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      },
    };
  }

  if (!rate.allowed) {
    return {
      status: 429,
      body: {
        error: 'Too many contact submissions from this network. Please wait before trying again.',
        code: 'CONTACT_RATE_LIMITED',
      },
    };
  }

  // Derive keyed HMAC secret for zero-PII duplicate detection & IP hashing (fail closed in production)
  let contactHashKey: string;
  try {
    contactHashKey = resolveContactHashKey(env, deps.rateLimiterDeps?.secret);
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return {
      status: 503,
      body: {
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      },
    };
  }

  // Duplicate submission guard using keyed HMAC hash only (no plaintext PII retained in memory)
  const dupCache = deps.duplicateCache ?? defaultDuplicateCache;
  pruneDuplicateCache(dupCache, nowMs);
  const dupKey = hmacContactValue(
    `${data.email.toLowerCase()}|${data.subject.toLowerCase()}|${data.message.toLowerCase()}`,
    'dedup',
    contactHashKey
  );
  const existingExp = dupCache.get(dupKey);
  if (existingExp && existingExp > nowMs) {
    return {
      status: 409,
      body: {
        error: 'This exact inquiry was already submitted recently. Please wait before resending.',
        code: 'CONTACT_DUPLICATE_SUBMISSION',
      },
    };
  }

  // Server-side Cloudflare Turnstile check — fail closed if secret key missing or placeholder
  const turnstileSecret = (env.CLOUDFLARE_TURNSTILE_SECRET_KEY || '').trim();
  if (!turnstileSecret || isPlaceholderConfigValue(turnstileSecret)) {
    return {
      status: 503,
      body: {
        error:
          'Contact form spam verification is not configured on this server (missing CLOUDFLARE_TURNSTILE_SECRET_KEY).',
        code: 'TURNSTILE_NOT_CONFIGURED',
      },
    };
  }

  const verification = await verifyTurnstileToken({
    secretKey: turnstileSecret,
    token: data.turnstileToken,
    remoteIp: params.clientIp,
    fetchFn: deps.fetchFn,
  });

  if (!verification.ok) {
    return {
      status: verification.status,
      body: {
        error: verification.error,
        code: verification.code,
      },
    };
  }

  const allowedHosts = deriveAllowedHostnames(env, deps.expectedHostnames);
  if (
    verification.hostname &&
    allowedHosts.length > 0 &&
    !allowedHosts.includes(verification.hostname)
  ) {
    return {
      status: 403,
      body: {
        error: 'Spam verification hostname did not match this site.',
        code: 'TURNSTILE_HOSTNAME_MISMATCH',
      },
    };
  }

  // Persist honestly — never fake success if storage backend is unconfigured
  const credsCheck = deps.hasCredentials ?? hasFirestoreAdminCredentials;
  if (!deps.store && !credsCheck()) {
    return {
      status: 503,
      body: {
        error:
          'Inquiry delivery storage is not configured on this server (missing Firebase Admin SDK credentials).',
        code: 'CONTACT_STORAGE_NOT_CONFIGURED',
      },
    };
  }

  const submissionId = `INQ-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;
  const store = deps.store ?? createFirestoreContactStore();

  try {
    await store.save({
      id: submissionId,
      name: data.name,
      email: data.email.toLowerCase(),
      subject: data.subject,
      company: data.company,
      teamSize: data.teamSize,
      message: data.message,
      sourcePath: '/contact',
      submittedAtIso: new Date(nowMs).toISOString(),
      clientIpHash: hmacContactValue(params.clientIp ?? 'unknown', 'ip', contactHashKey),
      ...(verification.hostname ? { turnstileHostname: verification.hostname } : {}),
    });
  } catch {
    return {
      status: 500,
      body: {
        error: 'Unable to save your inquiry right now. Please try again shortly.',
        code: 'CONTACT_SAVE_FAILED',
      },
    };
  }

  dupCache.set(dupKey, nowMs + DUPLICATE_WINDOW_MS);

  return {
    status: 201,
    body: {
      accepted: true,
      submissionId,
      mode: 'stored',
    },
  };
}
