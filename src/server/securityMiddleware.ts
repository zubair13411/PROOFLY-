import {
  isProductionEnvironment,
  normalizeStrictOrigin,
  resolveAllowedOrigins,
} from './envConfig';

export const ALLOWED_API_CORS_HEADERS = 'Content-Type, Authorization, X-Firebase-AppCheck';

export function isProductionCorsEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  return isProductionEnvironment(env);
}

export function normalizeStrictCorsOrigin(
  rawUrl: string | undefined,
  options: { allowLocalHttp?: boolean } = {}
): string | null {
  return normalizeStrictOrigin(rawUrl, options);
}

export function getAllowedOrigins(env: NodeJS.ProcessEnv = process.env): string[] {
  return resolveAllowedOrigins(env).origins;
}

export function isOriginAllowed(
  origin: string | undefined,
  env: NodeJS.ProcessEnv = process.env
): boolean {
  if (!origin) return true; // Same-origin server requests or non-browser CLI calls without Origin
  const isProd = isProductionCorsEnvironment(env);
  const normalized = normalizeStrictCorsOrigin(origin, { allowLocalHttp: !isProd });
  if (!normalized) {
    return false;
  }
  const allowed = getAllowedOrigins(env);
  return allowed.includes(normalized);
}

export const VERIFIED_AI_STUDIO_PREVIEW_ORIGINS = [
  'https://aistudio.google.com',
  'https://makersuite.google.com',
  'https://aistudio.corp.google.com',
  'https://aistudio-prod.corp.google.com',
  'https://aistudio-preprod.corp.google.com',
  'https://aistudio-staging.corp.google.com',
  'https://aistudio-autopush.corp.google.com',
  'https://aistudio-dev.corp.google.com',
  'https://aistudio-internal.corp.google.com',
  'https://aistudio-preprod-internal.corp.google.com',
  'https://aistudio-staging-internal.corp.google.com',
  'https://aistudio-autopush-internal.corp.google.com',
  'https://aistudio-dev-internal.corp.google.com',
  'https://localhost.corp.google.com:26001',
] as const;

function parseStrictOrigin(rawUrl: string | undefined): string | null {
  return normalizeStrictCorsOrigin(rawUrl, { allowLocalHttp: true });
}

export function isAiStudioPreviewMode(env: NodeJS.ProcessEnv = process.env): boolean {
  // Never allow preview framing relaxation on Netlify deployments
  if (env.NETLIFY === 'true') {
    return false;
  }
  const kService = (env.K_SERVICE || '').trim();
  const appUrlOrigin = parseStrictOrigin(env.APP_URL);
  const isAiStudioCloudRunHost =
    kService.startsWith('ais-dev-') ||
    kService.startsWith('ais-pre-') ||
    Boolean(appUrlOrigin && /^https:\/\/ais-(?:dev|pre)-[^.]+\.[^/]+\.run\.app$/i.test(appUrlOrigin));

  return env.NODE_ENV !== 'production' || isAiStudioCloudRunHost;
}

export function getPreviewFrameAncestors(env: NodeJS.ProcessEnv = process.env): string[] {
  if (!isAiStudioPreviewMode(env)) {
    return [];
  }
  const ancestors = new Set<string>(VERIFIED_AI_STUDIO_PREVIEW_ORIGINS);
  const appOrigin = parseStrictOrigin(env.APP_URL);
  if (appOrigin) {
    ancestors.add(appOrigin);
  }
  if (env.CSP_HEADER_VALUE) {
    const tokens = env.CSP_HEADER_VALUE.split(/\s+/);
    for (const token of tokens) {
      const cleanToken = token.replace(/[;,]$/, '').trim();
      if (cleanToken.startsWith('http://') || cleanToken.startsWith('https://')) {
        const parsed = parseStrictOrigin(cleanToken);
        if (parsed) {
          ancestors.add(parsed);
        }
      }
    }
  }
  if (env.PREVIEW_FRAME_ANCESTORS) {
    for (const entry of env.PREVIEW_FRAME_ANCESTORS.split(',')) {
      const parsed = parseStrictOrigin(entry);
      if (parsed) {
        ancestors.add(parsed);
      }
    }
  }
  return Array.from(ancestors);
}

export function buildDocumentCsp(env: NodeJS.ProcessEnv = process.env): string {
  const isPreview = isAiStudioPreviewMode(env);
  const previewAncestors = getPreviewFrameAncestors(env);
  const frameAncestorsDirective =
    previewAncestors.length > 0
      ? `frame-ancestors 'self' ${previewAncestors.join(' ')}`
      : "frame-ancestors 'none'";

  const connectSrcDirective =
    isPreview || env.NODE_ENV !== 'production'
      ? "connect-src 'self' ws: wss: http://localhost:* http://127.0.0.1:* ws://localhost:* ws://127.0.0.1:* https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://*.firebasestorage.app https://www.google.com/recaptcha/ https://challenges.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com"
      : "connect-src 'self' https://*.googleapis.com https://*.firebaseio.com wss://*.firebaseio.com https://*.firebaseapp.com https://*.firebasestorage.app https://www.google.com/recaptcha/ https://challenges.cloudflare.com https://www.google-analytics.com https://*.google-analytics.com https://*.analytics.google.com";

  const scriptSrcDirective =
    isPreview || env.NODE_ENV !== 'production'
      ? "script-src 'self' 'unsafe-inline' 'unsafe-eval' https://apis.google.com https://www.gstatic.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://challenges.cloudflare.com https://www.googletagmanager.com"
      : "script-src 'self' https://apis.google.com https://www.gstatic.com https://www.google.com/recaptcha/ https://www.gstatic.com/recaptcha/ https://challenges.cloudflare.com https://www.googletagmanager.com";

  const directives = [
    "default-src 'self'",
    scriptSrcDirective,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com data:",
    "img-src 'self' data: blob: https://*.googleusercontent.com https://www.gstatic.com https://www.google-analytics.com",
    connectSrcDirective,
    "frame-src 'self' blob: https://*.firebaseapp.com https://accounts.google.com https://www.google.com/recaptcha/ https://recaptcha.google.com/recaptcha/ https://challenges.cloudflare.com",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    frameAncestorsDirective,
  ];
  if (env.NODE_ENV === 'production' && !isPreview) {
    directives.push('upgrade-insecure-requests');
  }
  return directives.join('; ');
}

export function buildApiSecurityHeaders(
  origin: string | undefined,
  methods = 'GET, POST, OPTIONS',
  env: NodeJS.ProcessEnv = process.env
): Record<string, string> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Methods': methods,
    'Access-Control-Allow-Headers': ALLOWED_API_CORS_HEADERS,
    'X-Content-Type-Options': 'nosniff',
    'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
    'Strict-Transport-Security': 'max-age=31536000; includeSubDomains',
    'Content-Security-Policy': "default-src 'none'; frame-ancestors 'none'",
    'Cache-Control': 'no-store',
  };
  if (origin && isOriginAllowed(origin, env)) {
    const normalized = normalizeStrictCorsOrigin(origin, {
      allowLocalHttp: !isProductionCorsEnvironment(env),
    });
    if (normalized) {
      headers['Access-Control-Allow-Origin'] = normalized;
      headers.Vary = 'Origin';
    }
  }
  return headers;
}

interface RateBucket {
  count: number;
  resetAt: number;
}

const MAX_BUCKET_ENTRIES = 5000;
const buckets = new Map<string, RateBucket>();

function pruneExpiredBuckets(now: number): void {
  if (buckets.size < 250) return;
  for (const [k, v] of buckets.entries()) {
    if (v.resetAt <= now) {
      buckets.delete(k);
    }
  }
  if (buckets.size >= MAX_BUCKET_ENTRIES) {
    const excess = buckets.size - MAX_BUCKET_ENTRIES + 1;
    let removed = 0;
    for (const k of buckets.keys()) {
      buckets.delete(k);
      removed += 1;
      if (removed >= excess) break;
    }
  }
}

export function checkRateLimit(
  key: string,
  maxRequests = 60,
  windowMs = 60_000
): { allowed: boolean; remaining: number } {
  const now = Date.now();
  pruneExpiredBuckets(now);

  const existing = buckets.get(key);
  if (!existing || existing.resetAt <= now) {
    buckets.set(key, { count: 1, resetAt: now + windowMs });
    return { allowed: true, remaining: Math.max(0, maxRequests - 1) };
  }
  if (existing.count >= maxRequests) {
    return { allowed: false, remaining: 0 };
  }
  existing.count += 1;
  return { allowed: true, remaining: Math.max(0, maxRequests - existing.count) };
}

export function resetRateLimiterForTests(): void {
  buckets.clear();
}

export function getRateLimiterSizeForTests(): number {
  return buckets.size;
}
