import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatEvidenceFileSize,
} from '../utils/evidenceSizePolicy';
import {
  buildApiSecurityHeaders,
  isOriginAllowed,
} from './securityMiddleware';
import {
  evaluateAppCheckRequest,
  verifyFirebaseBearerToken,
  type AppCheckTokenVerifierFn,
} from './firebaseTokenVerifier';
import {
  consumeRateLimit,
  resolveNetlifyClientIp,
  type RateLimiterDeps,
} from './rateLimiterService';
import type { ApiResponsePayload } from './handlers/apiHandlers';
import type { FileGatewayResponse } from './handlers/evidenceGateway';

export interface NetlifyEventLike {
  httpMethod?: string;
  headers?: Record<string, string | undefined>;
  queryStringParameters?: Record<string, string | undefined> | null;
  body?: string | null;
  isBase64Encoded?: boolean;
}

export interface NetlifyResponseLike {
  statusCode: number;
  headers: Record<string, string>;
  body: string;
  isBase64Encoded?: boolean;
}

function getHeader(
  headers: Record<string, string | undefined> | undefined,
  name: string
): string | undefined {
  if (!headers) return undefined;
  const target = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === target) return v;
  }
  return undefined;
}

export type NetlifyHttpMethod = 'GET' | 'POST' | 'DELETE';

export async function dispatchNetlifyFunction(
  event: NetlifyEventLike,
  options: {
    allowedMethod: NetlifyHttpMethod | ReadonlyArray<NetlifyHttpMethod>;
    routeKey: string;
    maxBodyBytes?: number;
    rateLimiterDeps?: RateLimiterDeps;
    appCheckVerifier?: AppCheckTokenVerifierFn;
    handler: (ctx: {
      authHeader: string | undefined;
      rawBody: unknown;
      query: Record<string, string | undefined>;
      clientIp: string;
    }) => Promise<ApiResponsePayload> | ApiResponsePayload;
  }
): Promise<NetlifyResponseLike> {
  const origin = getHeader(event.headers, 'origin');
  const allowedMethods: ReadonlyArray<NetlifyHttpMethod> = Array.isArray(options.allowedMethod)
    ? options.allowedMethod
    : [options.allowedMethod];
  const headers = buildApiSecurityHeaders(origin, `${allowedMethods.join(', ')}, OPTIONS`);

  if (origin && !isOriginAllowed(origin)) {
    return {
      statusCode: 403,
      headers: {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify({ error: 'Origin not allowed.' }),
    };
  }

  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (!allowedMethods.includes(method as NetlifyHttpMethod)) {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed.' }),
    };
  }

  const appCheckResult = await evaluateAppCheckRequest({
    appCheckHeader: getHeader(event.headers, 'x-firebase-appcheck'),
    routeKey: options.routeKey,
    verifyToken: options.appCheckVerifier,
  });
  if (!appCheckResult.allowed) {
    return {
      statusCode: appCheckResult.status ?? 401,
      headers,
      body: JSON.stringify({
        error: appCheckResult.error || 'App Check verification required.',
        code: appCheckResult.code || 'APP_CHECK_REQUIRED',
      }),
    };
  }

  const clientIp = resolveNetlifyClientIp(event.headers);
  if (!clientIp) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      }),
    };
  }

  let verifiedUid: string | null = null;
  const authHeader = getHeader(event.headers, 'authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const caller = await verifyFirebaseBearerToken(authHeader);
      verifiedUid = caller.uid;
    } catch {
      verifiedUid = null;
    }
  }

  try {
    const rate = await consumeRateLimit(
      {
        clientIp,
        verifiedUid,
        routeKey: options.routeKey,
        maxRequests: 90,
        windowMs: 60_000,
      },
      options.rateLimiterDeps
    );

    if (!rate.allowed) {
      return {
        statusCode: 429,
        headers: {
          ...headers,
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Limit': String(rate.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(rate.resetAt / 1000)),
        },
        body: JSON.stringify({ error: 'Too many requests. Please slow down.' }),
      };
    }

    headers['X-RateLimit-Limit'] = String(rate.limit);
    headers['X-RateLimit-Remaining'] = String(rate.remaining);
    headers['X-RateLimit-Reset'] = String(Math.ceil(rate.resetAt / 1000));
  } catch {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      }),
    };
  }

  let parsedBody: unknown = {};
  if (method === 'POST' || method === 'DELETE') {
    const rawStr = event.body ?? '';
    const maxBytes = options.maxBodyBytes ?? 262_144;
    if (Buffer.byteLength(rawStr, 'utf8') > maxBytes) {
      const isEvidenceUpload =
        options.routeKey === '/api/evidence/upload' || options.routeKey === '/api/ai/extract';
      return {
        statusCode: 413,
        headers,
        body: JSON.stringify({
          error: isEvidenceUpload
            ? `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${MAX_EVIDENCE_FILE_BYTES.toLocaleString(
                'en-US'
              )} bytes). Request payload exceeds upload size limit.`
            : 'Request payload exceeds Netlify function size limit.',
          code: isEvidenceUpload ? EVIDENCE_FILE_TOO_LARGE_CODE : 'PAYLOAD_TOO_LARGE',
          ...(isEvidenceUpload ? { maxFileBytes: MAX_EVIDENCE_FILE_BYTES } : {}),
        }),
      };
    }
    try {
      parsedBody = rawStr ? JSON.parse(rawStr) : {};
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid JSON request body.' }),
      };
    }
  }

  const result = await options.handler({
    authHeader: getHeader(event.headers, 'authorization'),
    rawBody: parsedBody,
    query: event.queryStringParameters ?? {},
    clientIp,
  });

  return {
    statusCode: result.status,
    headers,
    body: JSON.stringify(result.body),
  };
}

export async function dispatchBinaryNetlifyFunction(
  event: NetlifyEventLike,
  options: {
    allowedMethod: 'GET' | 'POST';
    routeKey: string;
    maxBodyBytes?: number;
    maxBinaryBytes?: number;
    rateLimiterDeps?: RateLimiterDeps;
    appCheckVerifier?: AppCheckTokenVerifierFn;
    handler: (ctx: {
      authHeader: string | undefined;
      rawBody: unknown;
      query: Record<string, string | undefined>;
      clientIp: string;
    }) => Promise<FileGatewayResponse> | FileGatewayResponse;
  }
): Promise<NetlifyResponseLike> {
  const origin = getHeader(event.headers, 'origin');
  const headers = buildApiSecurityHeaders(origin, `${options.allowedMethod}, OPTIONS`);

  if (origin && !isOriginAllowed(origin)) {
    return {
      statusCode: 403,
      headers: {
        'Content-Type': 'application/json',
        'X-Content-Type-Options': 'nosniff',
        'Cache-Control': 'no-store',
      },
      body: JSON.stringify({ error: 'Origin not allowed.' }),
    };
  }

  const method = (event.httpMethod || 'GET').toUpperCase();
  if (method === 'OPTIONS') {
    return { statusCode: 204, headers, body: '' };
  }

  if (method !== options.allowedMethod) {
    return {
      statusCode: 405,
      headers,
      body: JSON.stringify({ error: 'Method not allowed.' }),
    };
  }

  const appCheckResult = await evaluateAppCheckRequest({
    appCheckHeader: getHeader(event.headers, 'x-firebase-appcheck'),
    routeKey: options.routeKey,
    verifyToken: options.appCheckVerifier,
  });
  if (!appCheckResult.allowed) {
    return {
      statusCode: appCheckResult.status ?? 401,
      headers,
      body: JSON.stringify({
        error: appCheckResult.error || 'App Check verification required.',
        code: appCheckResult.code || 'APP_CHECK_REQUIRED',
      }),
    };
  }

  const clientIp = resolveNetlifyClientIp(event.headers);
  if (!clientIp) {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      }),
    };
  }

  let verifiedUid: string | null = null;
  const authHeader = getHeader(event.headers, 'authorization');
  if (authHeader && authHeader.startsWith('Bearer ')) {
    try {
      const caller = await verifyFirebaseBearerToken(authHeader);
      verifiedUid = caller.uid;
    } catch {
      verifiedUid = null;
    }
  }

  try {
    const rate = await consumeRateLimit(
      {
        clientIp,
        verifiedUid,
        routeKey: options.routeKey,
        maxRequests: 90,
        windowMs: 60_000,
      },
      options.rateLimiterDeps
    );

    if (!rate.allowed) {
      return {
        statusCode: 429,
        headers: {
          ...headers,
          'Retry-After': String(rate.retryAfterSeconds),
          'X-RateLimit-Limit': String(rate.limit),
          'X-RateLimit-Remaining': '0',
          'X-RateLimit-Reset': String(Math.ceil(rate.resetAt / 1000)),
        },
        body: JSON.stringify({ error: 'Too many requests. Please slow down.' }),
      };
    }

    headers['X-RateLimit-Limit'] = String(rate.limit);
    headers['X-RateLimit-Remaining'] = String(rate.remaining);
    headers['X-RateLimit-Reset'] = String(Math.ceil(rate.resetAt / 1000));
  } catch {
    return {
      statusCode: 503,
      headers,
      body: JSON.stringify({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      }),
    };
  }

  let parsedBody: unknown = {};
  if (options.allowedMethod === 'POST') {
    const rawStr = event.body ?? '';
    const maxBytes = options.maxBodyBytes ?? 262_144;
    if (Buffer.byteLength(rawStr, 'utf8') > maxBytes) {
      return {
        statusCode: 413,
        headers,
        body: JSON.stringify({
          error: 'Request payload exceeds allowed size limit.',
          code: 'PAYLOAD_TOO_LARGE',
        }),
      };
    }
    try {
      parsedBody = rawStr ? JSON.parse(rawStr) : {};
    } catch {
      return {
        statusCode: 400,
        headers,
        body: JSON.stringify({ error: 'Invalid JSON request body.' }),
      };
    }
  }

  const result = await options.handler({
    authHeader: getHeader(event.headers, 'authorization'),
    rawBody: parsedBody,
    query: event.queryStringParameters ?? {},
    clientIp,
  });

  if (result.kind === 'json') {
    return {
      statusCode: result.status,
      headers,
      body: JSON.stringify(result.body),
    };
  }

  const maxBinaryBytes =
    typeof options.maxBinaryBytes === 'number' && options.maxBinaryBytes > 0
      ? Math.min(options.maxBinaryBytes, MAX_EVIDENCE_FILE_BYTES)
      : MAX_EVIDENCE_FILE_BYTES;
  if (result.buffer.length > maxBinaryBytes) {
    return {
      statusCode: 413,
      headers,
      body: JSON.stringify({
        error: `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${maxBinaryBytes.toLocaleString(
          'en-US'
        )} bytes). Stored object is ${formatEvidenceFileSize(result.buffer.length)}.`,
        code: EVIDENCE_FILE_TOO_LARGE_CODE,
        maxFileBytes: maxBinaryBytes,
      }),
    };
  }

  return {
    statusCode: result.status,
    headers: {
      ...headers,
      'Content-Type': result.contentType,
      'Content-Disposition': `${result.disposition}; filename="${result.fileName}"`,
      'X-Content-Type-Options': 'nosniff',
      'Content-Security-Policy':
        "default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
      'Cache-Control': 'no-store',
    },
    body: result.buffer.toString('base64'),
    isBase64Encoded: true,
  };
}
