import crypto from 'node:crypto';
import net from 'node:net';
import type { Firestore } from 'firebase-admin/firestore';
import { Timestamp } from 'firebase-admin/firestore';
import { isPlaceholderConfigValue } from './envConfig';
import {
  getNamedAdminFirestore,
} from './firebaseTokenVerifier';

export const DEFAULT_WINDOW_MS = 60_000;
export const DEFAULT_MAX_REQUESTS = 90;
export const RETENTION_BUFFER_MS = 15 * 60 * 1000; // 15 minutes TTL retention buffer
export const RATE_LIMIT_COLLECTION = '_rateLimits';
export const MIN_SECRET_BYTES = 32;
export const DEFAULT_MAX_RETRIES = 3;

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  resetAt: number;
  retryAfterSeconds: number;
}

export interface RateLimitRequest {
  clientIp: string;
  verifiedUid?: string | null;
  routeKey: string;
  uidRouteKey?: string;
  maxRequests?: number;
  windowMs?: number;
}

export interface RateLimiterDeps {
  firestore?: Firestore;
  now?: () => number;
  secret?: string;
  databaseId?: string;
  maxRetries?: number;
  forceProductionFailClosed?: boolean;
}

export interface StoredRateLimitDoc {
  count: number;
  windowStart: number;
  resetAt: number;
  expiresAt: number | Timestamp;
  updatedAt: number;
}

export class RateLimitBackendError extends Error {
  readonly code: string;
  readonly statusCode: number;

  constructor(message: string, code = 'RATE_LIMIT_BACKEND_UNAVAILABLE', statusCode = 503) {
    super(message);
    this.name = 'RateLimitBackendError';
    this.code = code;
    this.statusCode = statusCode;
  }
}

/**
 * Validates the HMAC secret for rate limiting. Must be at least 32 bytes (256 bits) and non-placeholder.
 * Fails closed if missing, placeholder, or insufficient length.
 */
export function validateHmacSecret(rawSecret?: string): string {
  const secret = (rawSecret ?? process.env.RATE_LIMIT_HMAC_SECRET ?? '').trim();
  if (!secret || isPlaceholderConfigValue(secret)) {
    throw new RateLimitBackendError(
      'RATE_LIMIT_SECRET_MISSING: Server RATE_LIMIT_HMAC_SECRET is not configured.',
      'RATE_LIMIT_BACKEND_UNAVAILABLE',
      503
    );
  }
  const byteLength = Buffer.byteLength(secret, 'utf8');
  if (byteLength < MIN_SECRET_BYTES) {
    throw new RateLimitBackendError(
      `RATE_LIMIT_SECRET_TOO_SHORT: Server RATE_LIMIT_HMAC_SECRET must be at least ${MIN_SECRET_BYTES} bytes (got ${byteLength}).`,
      'RATE_LIMIT_BACKEND_UNAVAILABLE',
      503
    );
  }
  return secret;
}

/**
 * Sanitizes and validates an IP string using standard node:net.
 * Strips IPv4-mapped IPv6 prefix (::ffff:) and verifies net.isIP(ip) !== 0.
 */
export function cleanIpAddress(raw: string | undefined | null): string | null {
  if (!raw || typeof raw !== 'string') return null;
  let clean = raw.trim();
  if (clean.startsWith('::ffff:')) {
    clean = clean.slice(7);
  }
  if (clean.startsWith('[') && clean.endsWith(']')) {
    clean = clean.slice(1, -1);
  }
  if (net.isIP(clean) === 0) {
    return null;
  }
  return clean;
}

/**
 * Resolves the client IP for Express.
 * Strictly inspects req.socket.remoteAddress and rejects spoofable client-supplied XFF.
 */
export function resolveExpressClientIp(req: {
  socket?: { remoteAddress?: string };
  ip?: string;
}): string | null {
  const remote = req.socket?.remoteAddress || req.ip;
  return cleanIpAddress(remote);
}

/**
 * Resolves the client IP for Netlify Functions.
 * Reads x-nf-client-connection-ip injected by Netlify edge.
 */
export function resolveNetlifyClientIp(
  headers: Record<string, string | undefined> | undefined
): string | null {
  if (headers) {
    for (const [k, v] of Object.entries(headers)) {
      if (k.toLowerCase() === 'x-nf-client-connection-ip') {
        return cleanIpAddress(v);
      }
    }
  }
  if (process.env.NETLIFY !== 'true' && process.env.NODE_ENV !== 'production') {
    return '127.0.0.1';
  }
  return null;
}

/**
 * Maps raw paths to canonical route templates to prevent cardinality explosions.
 */
export function normalizeRouteKey(rawPath: string): string {
  if (!rawPath || typeof rawPath !== 'string') return '/api/unknown';
  const pathOnly = rawPath.split('?')[0].trim();
  const normalized = pathOnly.length > 1 && pathOnly.endsWith('/') ? pathOnly.slice(0, -1) : pathOnly;

  const exactRoutes = new Set([
    '/api/health',
    '/api/verify-session',
    '/api/public/share-verify',
    '/api/public/share-file',
    '/api/public/contact',
    '/api/admin/workspace/update',
    '/api/admin/workspace/transfer-ownership',
    '/api/admin/members',
    '/api/admin/members/role',
    '/api/admin/members/status',
    '/api/admin/members/leave',
    '/api/admin/invitations',
    '/api/admin/invitations/create',
    '/api/admin/invitations/resend',
    '/api/admin/invitations/revoke',
    '/api/admin/invitations/accept',
    '/api/admin/shares',
    '/api/admin/shares/create',
    '/api/admin/shares/revoke',
    '/api/admin/audit-logs',
    '/api/evidence/upload',
    '/api/evidence/sync-reconcile',
    '/api/evidence/file',
    '/api/evidence/recheck-integrity',
    '/api/evidence/delete',
    '/api/evidence/manifests',
    '/api/evidence/manifests/create',
    '/api/evidence/manifests/detail',
    '/api/evidence/manifests/verify',
    '/api/evidence/manifests/compare',
    '/api/evidence/manifests/proof',
    '/api/evidence/manifests/export',
    '/api/evidence/redaction/scan',
    '/api/evidence/redaction/jobs',
    '/api/evidence/redaction/detail',
    '/api/evidence/redaction/review',
    '/api/evidence/redaction/generate',
    '/api/validate-transaction',
    '/api/validate-evidence-upload',
    '/api/validate-complaint',
    '/api/validate-relationship',
    '/api/validate-matching-decision',
    '/api/ai/*',
    '/api/ai/extract',
    '/api/ai/consistency',
    '/api/ai/summary',
    '/api/ai/complaint',
    '/api/ai/search',
  ]);

  if (exactRoutes.has(normalized)) {
    return normalized;
  }

  if (normalized.startsWith('/api/admin/')) {
    return normalized.split('/').slice(0, 4).join('/');
  }
  if (normalized.startsWith('/api/evidence/')) {
    return normalized.split('/').slice(0, 4).join('/');
  }
  if (normalized.startsWith('/api/ai/')) {
    return normalized.split('/').slice(0, 4).join('/');
  }
  if (normalized.startsWith('/api/public/')) {
    return normalized.split('/').slice(0, 4).join('/');
  }
  if (normalized.startsWith('/api/')) {
    return normalized.split('/').slice(0, 4).join('/');
  }

  return '/api/unknown';
}

/**
 * Derives a pseudonymous, zero-PII HMAC-SHA256 key with domain separation.
 * Resulting Firestore document ID is rl_{dimension}_{64hex}.
 */
export function deriveRateLimitKey(
  secret: string,
  dimension: 'ip' | 'uid',
  value: string,
  routeKey: string
): { docId: string; hmacHex: string } {
  const cleanVal = dimension === 'ip' ? value.trim().toLowerCase() : value.trim();
  const normalizedRoute = normalizeRouteKey(routeKey);
  const domainString = `proofly:ratelimit:v1:${dimension}|${dimension}:${cleanVal}|route:${normalizedRoute}`;

  const hmacHex = crypto
    .createHmac('sha256', secret)
    .update(domainString, 'utf8')
    .digest('hex');

  const docId = `rl_${dimension}_${hmacHex}`;
  return { docId, hmacHex };
}

// In-memory test store used ONLY during headless unit tests when Firestore is not provided
const testMemoryBuckets = new Map<string, StoredRateLimitDoc>();

export function resetTestMemoryStore(): void {
  testMemoryBuckets.clear();
}

function executeMemoryRateLimit(
  docIds: { ipDocId: string; uidDocId?: string | null },
  now: number,
  maxRequests: number,
  windowMs: number
): RateLimitResult {
  const ipData = testMemoryBuckets.get(docIds.ipDocId);
  const ipExpired = !ipData || now >= ipData.resetAt;
  const ipCount = ipExpired ? 0 : ipData.count;
  const ipResetAt = ipExpired ? now + windowMs : ipData.resetAt;
  const ipStart = ipExpired ? now : ipData.windowStart;

  let uidExpired = false;
  let uidCount = 0;
  let uidResetAt = now + windowMs;
  let uidStart = now;
  if (docIds.uidDocId) {
    const uidData = testMemoryBuckets.get(docIds.uidDocId);
    uidExpired = !uidData || now >= uidData.resetAt;
    uidCount = uidExpired || !uidData ? 0 : uidData.count;
    uidResetAt = uidExpired || !uidData ? now + windowMs : uidData.resetAt;
    uidStart = uidExpired || !uidData ? now : uidData.windowStart;
  }

  const ipExceeded = ipCount >= maxRequests;
  const uidExceeded = docIds.uidDocId ? uidCount >= maxRequests : false;

  if (ipExceeded || uidExceeded) {
    const effectiveResetAt = Math.max(ipResetAt, docIds.uidDocId ? uidResetAt : 0);
    return {
      allowed: false,
      limit: maxRequests,
      remaining: 0,
      resetAt: effectiveResetAt,
      retryAfterSeconds: Math.max(1, Math.ceil((effectiveResetAt - now) / 1000)),
    };
  }

  const nextIpCount = ipCount + 1;
  testMemoryBuckets.set(docIds.ipDocId, {
    count: nextIpCount,
    windowStart: ipStart,
    resetAt: ipResetAt,
    expiresAt: ipResetAt + RETENTION_BUFFER_MS,
    updatedAt: now,
  });

  let effectiveRemaining = maxRequests - nextIpCount;
  let effectiveResetAt = ipResetAt;

  if (docIds.uidDocId) {
    const nextUidCount = uidCount + 1;
    testMemoryBuckets.set(docIds.uidDocId, {
      count: nextUidCount,
      windowStart: uidStart,
      resetAt: uidResetAt,
      expiresAt: uidResetAt + RETENTION_BUFFER_MS,
      updatedAt: now,
    });
    effectiveRemaining = Math.min(maxRequests - nextIpCount, maxRequests - nextUidCount);
    effectiveResetAt = Math.max(ipResetAt, uidResetAt);
  }

  return {
    allowed: true,
    limit: maxRequests,
    remaining: Math.max(0, effectiveRemaining),
    resetAt: effectiveResetAt,
    retryAfterSeconds: 0,
  };
}

/**
 * Consumes a rate limit unit across the client IP and optional verified UID buckets.
 * Executes atomically in a Firestore transaction on the named database.
 * Fails closed with RateLimitBackendError (HTTP 503) if backend or secret is unavailable.
 */
export async function consumeRateLimit(
  req: RateLimitRequest,
  deps?: RateLimiterDeps
): Promise<RateLimitResult> {
  const isProduction =
    process.env.NODE_ENV === 'production' ||
    process.env.NETLIFY === 'true' ||
    deps?.forceProductionFailClosed === true;

  // Validate client IP
  const cleanIp = cleanIpAddress(req.clientIp);
  if (!cleanIp) {
    throw new RateLimitBackendError(
      'RATE_LIMIT_INVALID_IP: Client IP is missing, unresolvable, or malformed.',
      'RATE_LIMIT_BACKEND_UNAVAILABLE',
      503
    );
  }

  // Validate or load HMAC secret
  let secret: string;
  try {
    secret = validateHmacSecret(deps?.secret);
  } catch (err) {
    // If running outside production without explicit fail-closed, allow memory test secret
    if (!isProduction && !deps?.forceProductionFailClosed) {
      secret = 'test-environment-mock-secret-at-least-32-bytes-long';
    } else {
      throw err;
    }
  }

  const maxRequests = req.maxRequests ?? DEFAULT_MAX_REQUESTS;
  const windowMs = req.windowMs ?? DEFAULT_WINDOW_MS;
  const nowFn = deps?.now ?? (() => Date.now());
  const now = nowFn();

  const ipKey = deriveRateLimitKey(secret, 'ip', cleanIp, req.routeKey);
  const uidKey =
    req.verifiedUid && req.verifiedUid.trim().length > 0
      ? deriveRateLimitKey(secret, 'uid', req.verifiedUid, req.uidRouteKey ?? req.routeKey)
      : null;

  // In non-production environments without Firestore emulator, use test memory store unless firestore dep is explicitly passed
  const shouldUseMemoryStoreInTests =
    !isProduction &&
    !deps?.forceProductionFailClosed &&
    !deps?.firestore &&
    !process.env.FIRESTORE_EMULATOR_HOST;

  if (shouldUseMemoryStoreInTests) {
    return executeMemoryRateLimit(
      { ipDocId: ipKey.docId, uidDocId: uidKey?.docId },
      now,
      maxRequests,
      windowMs
    );
  }

  // Obtain Firestore instance
  let firestore: Firestore | null = null;
  try {
    if (deps?.firestore) {
      firestore = deps.firestore;
    } else {
      firestore = getNamedAdminFirestore();
    }
  } catch (dbInitErr) {
    throw new RateLimitBackendError(
      `RATE_LIMIT_FIRESTORE_INIT_FAILED: ${dbInitErr instanceof Error ? dbInitErr.message : String(dbInitErr)}`,
      'RATE_LIMIT_BACKEND_UNAVAILABLE',
      503
    );
  }

  const collectionRef = firestore.collection(RATE_LIMIT_COLLECTION);
  const ipDocRef = collectionRef.doc(ipKey.docId);
  const uidDocRef = uidKey ? collectionRef.doc(uidKey.docId) : null;

  const maxRetries = deps?.maxRetries ?? DEFAULT_MAX_RETRIES;
  let lastError: unknown = null;

  for (let attempt = 1; attempt <= maxRetries; attempt += 1) {
    try {
      const result = await firestore.runTransaction(async (transaction) => {
        // Step 1: Read all documents first (Firestore transaction contract: all reads before writes)
        const ipSnap = await transaction.get(ipDocRef);
        const uidSnap = uidDocRef ? await transaction.get(uidDocRef) : null;

        // Step 2: Evaluate IP bucket
        const ipData = ipSnap.exists ? (ipSnap.data() as StoredRateLimitDoc) : null;
        const ipExpired = !ipData || now >= ipData.resetAt;
        const ipCount = ipExpired ? 0 : ipData.count;
        const ipResetAt = ipExpired ? now + windowMs : ipData.resetAt;
        const ipStart = ipExpired ? now : ipData.windowStart;

        // Step 3: Evaluate UID bucket (if authenticated)
        let uidExpired = false;
        let uidCount = 0;
        let uidResetAt = now + windowMs;
        let uidStart = now;
        if (uidDocRef && uidSnap) {
          const uidData = uidSnap.exists ? (uidSnap.data() as StoredRateLimitDoc) : null;
          uidExpired = !uidData || now >= uidData.resetAt;
          uidCount = uidExpired || !uidData ? 0 : uidData.count;
          uidResetAt = uidExpired || !uidData ? now + windowMs : uidData.resetAt;
          uidStart = uidExpired || !uidData ? now : uidData.windowStart;
        }

        const ipExceeded = ipCount >= maxRequests;
        const uidExceeded = uidDocRef ? uidCount >= maxRequests : false;

        // If either bucket is exceeded, deny request and perform NO writes
        if (ipExceeded || uidExceeded) {
          const effectiveResetAt = Math.max(ipResetAt, uidDocRef ? uidResetAt : 0);
          return {
            allowed: false,
            limit: maxRequests,
            remaining: 0,
            resetAt: effectiveResetAt,
            retryAfterSeconds: Math.max(1, Math.ceil((effectiveResetAt - now) / 1000)),
          };
        }

        // Both buckets allowed: write updates to both atomically
        const nextIpCount = ipCount + 1;
        const ipExpiresAtMillis = ipResetAt + RETENTION_BUFFER_MS;
        const ipExpiresAtTimestamp = Timestamp.fromMillis(ipExpiresAtMillis);
        transaction.set(ipDocRef, {
          count: nextIpCount,
          windowStart: ipStart,
          resetAt: ipResetAt,
          expiresAt: ipExpiresAtTimestamp,
          updatedAt: now,
        });

        let effectiveRemaining = maxRequests - nextIpCount;
        let effectiveResetAt = ipResetAt;

        if (uidDocRef) {
          const nextUidCount = uidCount + 1;
          const uidExpiresAtMillis = uidResetAt + RETENTION_BUFFER_MS;
          const uidExpiresAtTimestamp = Timestamp.fromMillis(uidExpiresAtMillis);
          transaction.set(uidDocRef, {
            count: nextUidCount,
            windowStart: uidStart,
            resetAt: uidResetAt,
            expiresAt: uidExpiresAtTimestamp,
            updatedAt: now,
          });
          effectiveRemaining = Math.min(maxRequests - nextIpCount, maxRequests - nextUidCount);
          effectiveResetAt = Math.max(ipResetAt, uidResetAt);
        }

        return {
          allowed: true,
          limit: maxRequests,
          remaining: Math.max(0, effectiveRemaining),
          resetAt: effectiveResetAt,
          retryAfterSeconds: 0,
        };
      });

      return result;
    } catch (txnErr) {
      lastError = txnErr;
      if (attempt < maxRetries) {
        // Exponential backoff with jitter
        const delay = Math.min(40 * Math.pow(2, attempt) + Math.random() * 20, 400);
        await new Promise((resolve) => setTimeout(resolve, delay));
      }
    }
  }

  // If retries exhausted or transaction failed permanently: fail closed
  throw new RateLimitBackendError(
    `RATE_LIMIT_TRANSACTION_FAILED: Exhausted ${maxRetries} transaction attempts. ${
      lastError instanceof Error ? lastError.message : String(lastError)
    }`,
    'RATE_LIMIT_BACKEND_UNAVAILABLE',
    503
  );
}
