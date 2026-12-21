import crypto from 'node:crypto';
import { isProductionEnvironment } from './envConfig';
import { validateHmacSecret } from './rateLimiterService';

export interface ShareSessionGrantPayload {
  v: 1;
  wid: string;
  sid: string;
  n: number;
  max: number;
  rcp: string | null;
  exp: number;
}

const SHARE_GRANT_TTL_MS = 15 * 60 * 1000;
let cachedDevFallbackKey: string | null = null;

/**
 * Process-local CSPRNG fallback used strictly outside production for local development and unit tests.
 * Production always enforces a configured persistent RATE_LIMIT_HMAC_SECRET (32+ bytes).
 * Multi-instance or restart-persistent grants require RATE_LIMIT_HMAC_SECRET.
 */
function getDevFallbackKey(): string {
  if (!cachedDevFallbackKey) {
    cachedDevFallbackKey = crypto.randomBytes(32).toString('hex');
  }
  return cachedDevFallbackKey;
}

function resolveShareGrantSigningSecret(customSecret?: string): string {
  const explicit = customSecret?.trim();
  if (explicit) {
    return explicit;
  }
  const envSecret = (process.env.RATE_LIMIT_HMAC_SECRET ?? '').trim();
  if (envSecret) {
    return validateHmacSecret(envSecret);
  }
  if (isProductionEnvironment()) {
    return validateHmacSecret('');
  }
  return getDevFallbackKey();
}

function signGrantPayload(encodedPayload: string, secret: string): string {
  return crypto
    .createHmac('sha256', `share-session:${secret}`)
    .update(encodedPayload, 'utf8')
    .digest('base64url');
}

export function createShareSessionGrant(
  params: {
    workspaceId: string;
    shareId: string;
    useNumber: number;
    maxUses: number;
    recipientEmail?: string | null;
    expiresAt?: string;
    nowMs?: number;
    secret?: string;
  }
): string {
  const nowMs = params.nowMs ?? Date.now();
  const shareExpMs = params.expiresAt ? new Date(params.expiresAt).getTime() : NaN;
  const exp = Number.isFinite(shareExpMs) && shareExpMs > nowMs
    ? Math.min(nowMs + SHARE_GRANT_TTL_MS, shareExpMs)
    : nowMs + SHARE_GRANT_TTL_MS;

  const payload: ShareSessionGrantPayload = {
    v: 1,
    wid: params.workspaceId,
    sid: params.shareId,
    n: params.useNumber,
    max: params.maxUses,
    rcp: params.recipientEmail ? params.recipientEmail.trim().toLowerCase() : null,
    exp,
  };

  const encoded = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const secret = resolveShareGrantSigningSecret(params.secret);
  const sig = signGrantPayload(encoded, secret);
  return `${encoded}.${sig}`;
}

export function verifyShareSessionGrant(params: {
  grant: string;
  workspaceId: string;
  shareId: string;
  recipientEmail?: string | null;
  nowMs?: number;
  secret?: string;
}):
  | { valid: true; payload: ShareSessionGrantPayload }
  | { valid: false; reason: string } {
  const raw = params.grant.trim();
  const dotIdx = raw.indexOf('.');
  if (dotIdx <= 0 || dotIdx === raw.length - 1) {
    return { valid: false, reason: 'MALFORMED_GRANT' };
  }

  const encoded = raw.slice(0, dotIdx);
  const providedSig = raw.slice(dotIdx + 1);
  if (!encoded || !providedSig) {
    return { valid: false, reason: 'MALFORMED_GRANT' };
  }

  let secret: string;
  try {
    secret = resolveShareGrantSigningSecret(params.secret);
  } catch {
    return { valid: false, reason: 'SIGNING_SECRET_UNAVAILABLE' };
  }

  const expectedSig = signGrantPayload(encoded, secret);
  const providedBuf = Buffer.from(providedSig, 'utf8');
  const expectedBuf = Buffer.from(expectedSig, 'utf8');
  if (
    providedBuf.length !== expectedBuf.length ||
    !crypto.timingSafeEqual(providedBuf, expectedBuf)
  ) {
    return { valid: false, reason: 'SIGNATURE_MISMATCH' };
  }

  let payload: ShareSessionGrantPayload;
  try {
    const parsed = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8')) as Partial<ShareSessionGrantPayload>;
    if (
      parsed.v !== 1 ||
      typeof parsed.wid !== 'string' ||
      typeof parsed.sid !== 'string' ||
      typeof parsed.n !== 'number' ||
      typeof parsed.max !== 'number' ||
      typeof parsed.exp !== 'number' ||
      (parsed.rcp !== null && typeof parsed.rcp !== 'string')
    ) {
      return { valid: false, reason: 'INVALID_GRANT_SCHEMA' };
    }
    payload = parsed as ShareSessionGrantPayload;
  } catch {
    return { valid: false, reason: 'INVALID_GRANT_JSON' };
  }

  const nowMs = params.nowMs ?? Date.now();
  if (payload.exp <= nowMs) {
    return { valid: false, reason: 'GRANT_EXPIRED' };
  }
  if (payload.wid !== params.workspaceId || payload.sid !== params.shareId) {
    return { valid: false, reason: 'GRANT_SCOPE_MISMATCH' };
  }
  const expectedRcp = params.recipientEmail ? params.recipientEmail.trim().toLowerCase() : null;
  if (payload.rcp !== expectedRcp) {
    return { valid: false, reason: 'GRANT_RECIPIENT_MISMATCH' };
  }

  return { valid: true, payload };
}
