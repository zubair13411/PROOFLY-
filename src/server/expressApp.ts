import express, { type NextFunction, type Request, type Response } from 'express';
import {
  evaluateAppCheckRequest,
  verifyFirebaseBearerToken,
  type AppCheckTokenVerifierFn,
} from './firebaseTokenVerifier';
import {
  ALLOWED_API_CORS_HEADERS,
  buildDocumentCsp,
  getAllowedOrigins,
  isAiStudioPreviewMode,
  isOriginAllowed,
  isProductionCorsEnvironment,
  normalizeStrictCorsOrigin,
} from './securityMiddleware';
import {
  handleHealthCheck,
  handleValidateComplaintPayload,
  handleValidateEvidenceUploadPayload,
  handleValidateMatchingDecisionPayload,
  handleValidateRelationshipPayload,
  handleValidateTransactionPayload,
  handleVerifySession,
} from './handlers/apiHandlers';
import {
  handleAiExtractEvidence,
  handleAiCrossConsistency,
  handleAiTransactionSummary,
  handleAiComplaintAnalysis,
  handleAiEvidenceSearch,
  type AiHandlerDeps,
} from './handlers/aiHandlers';
import { handleVerifyPublicShare, type VerifyPublicShareDeps } from './handlers/shareHandler';
import {
  handlePublicContactSubmission,
  type ContactHandlerDeps,
} from './handlers/contactHandler';
import {
  handleEvidenceDelete,
  handleEvidenceIntegrityRecheck,
  handleEvidenceRetrieve,
  handleEvidenceSyncReconcile,
  handleEvidenceUpload,
  handlePublicShareFileRetrieve,
  type EvidenceGatewayDeps,
} from './handlers/evidenceGateway';
import {
  handleCompareEvidenceManifest,
  handleCreateEvidenceManifest,
  handleExportEvidenceManifestPackage,
  handleGetEvidenceManifestDetail,
  handleGetEvidenceMerkleProof,
  handleListEvidenceManifests,
  handleVerifyEvidenceManifest,
  type EvidenceManifestHandlerDeps,
} from './handlers/evidenceManifestHandler';
import {
  handleRedactionGetDetail,
  handleRedactionListJobs,
  handleRedactionReview,
  handleRedactionGenerate,
  handleRedactionScan,
  type RedactionHandlerDeps,
} from './handlers/redactionHandler';
import {
  handleAdminAcceptInvitation,
  handleAdminCreateInvitation,
  handleAdminCreateShare,
  handleAdminLeaveWorkspace,
  handleAdminListAuditLogs,
  handleAdminListInvitations,
  handleAdminListMembers,
  handleAdminListShares,
  handleAdminResendInvitation,
  handleAdminRevokeInvitation,
  handleAdminRevokeShare,
  handleAdminTransferOwnership,
  handleAdminUpdateMemberRole,
  handleAdminUpdateMemberStatus,
  handleAdminUpdateWorkspace,
  type AdminHandlerDeps,
} from './handlers/adminHandlers';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
} from '../utils/evidenceSizePolicy';
import {
  consumeRateLimit,
  resolveExpressClientIp,
  type RateLimiterDeps,
} from './rateLimiterService';
export {
  formatSanitizedConfigSummaryLines,
  validateServerConfiguration,
} from './envConfig';

export function createApiApp(options?: {
  evidenceGatewayDeps?: EvidenceGatewayDeps;
  manifestHandlerDeps?: EvidenceManifestHandlerDeps;
  redactionHandlerDeps?: RedactionHandlerDeps;
  adminHandlerDeps?: AdminHandlerDeps;
  shareHandlerDeps?: VerifyPublicShareDeps;
  contactHandlerDeps?: ContactHandlerDeps;
  aiHandlerDeps?: AiHandlerDeps;
  rateLimiterDeps?: RateLimiterDeps;
  appCheckVerifier?: AppCheckTokenVerifierFn;
}) {
  const app = express();
  const rateLimiterDeps = options?.rateLimiterDeps;
  const gatewayDeps = options?.evidenceGatewayDeps
    ? { ...options.evidenceGatewayDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;
  const manifestDeps = options?.manifestHandlerDeps
    ? { ...options.manifestHandlerDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;
  const redactionDeps = options?.redactionHandlerDeps
    ? { ...options.redactionHandlerDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;
  const adminDeps = options?.adminHandlerDeps
    ? { ...options.adminHandlerDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;
  const shareDeps = options?.shareHandlerDeps
    ? { ...options.shareHandlerDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;
  const aiDeps = options?.aiHandlerDeps
    ? { ...options.aiHandlerDeps, ...(rateLimiterDeps ? { rateLimiterDeps } : {}) }
    : rateLimiterDeps
      ? { rateLimiterDeps }
      : undefined;

  app.disable('x-powered-by');

  // Enforce HTTPS behind TLS proxies & apply baseline browser security headers
  app.use((req, res, next) => {
    const isApiRoute = req.path.startsWith('/api');
    const previewMode = isAiStudioPreviewMode();

    if (process.env.NODE_ENV === 'production' && !previewMode) {
      const xfProto = req.headers['x-forwarded-proto'];
      const proto = (Array.isArray(xfProto) ? xfProto[0] : xfProto || '')
        .split(',')[0]
        ?.trim()
        .toLowerCase();
      if (proto === 'http') {
        const rawHost = typeof req.headers.host === 'string' ? req.headers.host.trim() : '';
        const hostOnly = rawHost.split(':')[0]?.toLowerCase() ?? '';
        if (
          rawHost &&
          /^[a-zA-Z0-9.-]+(?::\d{1,5})?$/.test(rawHost) &&
          hostOnly !== 'localhost' &&
          hostOnly !== '127.0.0.1' &&
          hostOnly !== '::1'
        ) {
          const candidateOrigin = normalizeStrictCorsOrigin(`https://${rawHost}`, {
            allowLocalHttp: false,
          });
          if (candidateOrigin && getAllowedOrigins().includes(candidateOrigin)) {
            res.redirect(301, `${candidateOrigin}${req.originalUrl}`);
            return;
          }
        }
      }
    }

    res.setHeader('X-Content-Type-Options', 'nosniff');
    if (isApiRoute || !previewMode) {
      res.setHeader('X-Frame-Options', 'DENY');
    } else {
      res.removeHeader('X-Frame-Options');
    }
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production' && !previewMode) {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
    }
    if (!isApiRoute) {
      res.setHeader('Content-Security-Policy', buildDocumentCsp());
    }
    next();
  });

  // Restricted CORS, no-store cache control, and rate limiting before buffering request bodies
  app.use('/api', async (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && !isOriginAllowed(origin)) {
      res.status(403).json({ error: 'Origin not allowed.' });
      return;
    }
    if (origin) {
      const normalized = normalizeStrictCorsOrigin(origin, {
        allowLocalHttp: !isProductionCorsEnvironment(),
      });
      if (normalized) {
        res.setHeader('Access-Control-Allow-Origin', normalized);
        res.setHeader('Vary', 'Origin');
      }
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', ALLOWED_API_CORS_HEADERS);
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Content-Security-Policy', "default-src 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');

    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }

    const apiRouteKey = `${req.baseUrl}${req.path}`;

    const rawAppCheckHeader = req.headers['x-firebase-appcheck'];
    const appCheckHeader = Array.isArray(rawAppCheckHeader)
      ? rawAppCheckHeader[0]
      : rawAppCheckHeader;
    const appCheckResult = await evaluateAppCheckRequest({
      appCheckHeader,
      routeKey: apiRouteKey,
      verifyToken: options?.appCheckVerifier,
    });
    if (!appCheckResult.allowed) {
      res.status(appCheckResult.status ?? 401).json({
        error: appCheckResult.error || 'App Check verification required.',
        code: appCheckResult.code || 'APP_CHECK_REQUIRED',
      });
      return;
    }

    const clientIp = resolveExpressClientIp(req);
    if (!clientIp) {
      res.status(503).json({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      });
      return;
    }

    let verifiedUid: string | null = null;
    const authHeader = req.headers.authorization;
    if (authHeader && authHeader.startsWith('Bearer ')) {
      try {
        const caller = await verifyFirebaseBearerToken(authHeader);
        verifiedUid = caller.uid;
      } catch {
        // If Bearer token is malformed or invalid, rate limit as anonymous IP
        verifiedUid = null;
      }
    }

    try {
      const rate = await consumeRateLimit(
        {
          clientIp,
          verifiedUid,
          routeKey: apiRouteKey,
          maxRequests: 90,
          windowMs: 60_000,
        },
        rateLimiterDeps
      );

      if (!rate.allowed) {
        res.setHeader('Retry-After', String(rate.retryAfterSeconds));
        res.setHeader('X-RateLimit-Limit', String(rate.limit));
        res.setHeader('X-RateLimit-Remaining', '0');
        res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
        res.status(429).json({ error: 'Too many requests. Please slow down.' });
        return;
      }

      res.setHeader('X-RateLimit-Limit', String(rate.limit));
      res.setHeader('X-RateLimit-Remaining', String(rate.remaining));
      res.setHeader('X-RateLimit-Reset', String(Math.ceil(rate.resetAt / 1000)));
      next();
    } catch {
      res.status(503).json({
        error: 'Rate limit service unavailable.',
        code: 'RATE_LIMIT_BACKEND_UNAVAILABLE',
      });
    }
  });

  // 6,000,000-byte JSON body cap on /api/evidence/upload and /api/ai/extract matches Netlify's
  // synchronous limit for Base64-encoded individual files up to 4,200,000 raw bytes.
  const standardJsonParser = express.json({ limit: '256kb' });
  const aiExtractJsonParser = express.json({ limit: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES });
  const evidenceUploadJsonParser = express.json({ limit: MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES });

  app.use((req, res, next) => {
    if (req.path === '/api/evidence/upload') {
      evidenceUploadJsonParser(req, res, next);
      return;
    }
    if (req.path === '/api/ai/extract') {
      aiExtractJsonParser(req, res, next);
      return;
    }
    standardJsonParser(req, res, next);
  });

  app.get('/api/health', (_req, res) => {
    const result = handleHealthCheck();
    res.status(result.status).json(result.body);
  });

  app.get('/api/verify-session', async (req, res) => {
    const result = await handleVerifySession({
      authHeader: req.headers.authorization,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/public/share-verify', async (req, res) => {
    const result = await handleVerifyPublicShare({
      rawBody: req.body,
      authHeader: req.headers.authorization,
      clientIp: resolveExpressClientIp(req),
      deps: shareDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/public/contact', async (req, res) => {
    const result = await handlePublicContactSubmission({
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: {
        ...(options?.contactHandlerDeps ?? {}),
        ...(rateLimiterDeps ? { rateLimiterDeps } : {}),
      },
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/public/share-file', async (req, res) => {
    const result = await handlePublicShareFileRetrieve({
      rawBody: req.body,
      authHeader: req.headers.authorization,
      clientIp: resolveExpressClientIp(req),
      deps: gatewayDeps,
    });
    if (result.kind === 'json') {
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `${result.disposition}; filename="${result.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(result.buffer);
  });

  app.post('/api/admin/workspace/update', async (req, res) => {
    const result = await handleAdminUpdateWorkspace({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/members', async (req, res) => {
    const result = await handleAdminListMembers({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/members/role', async (req, res) => {
    const result = await handleAdminUpdateMemberRole({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/members/status', async (req, res) => {
    const result = await handleAdminUpdateMemberStatus({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/members/leave', async (req, res) => {
    const result = await handleAdminLeaveWorkspace({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/workspace/transfer-ownership', async (req, res) => {
    const result = await handleAdminTransferOwnership({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/invitations', async (req, res) => {
    const result = await handleAdminListInvitations({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/invitations/create', async (req, res) => {
    const result = await handleAdminCreateInvitation({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/invitations/resend', async (req, res) => {
    const result = await handleAdminResendInvitation({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/invitations/revoke', async (req, res) => {
    const result = await handleAdminRevokeInvitation({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/invitations/accept', async (req, res) => {
    const result = await handleAdminAcceptInvitation({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/shares', async (req, res) => {
    const result = await handleAdminListShares({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/shares/create', async (req, res) => {
    const result = await handleAdminCreateShare({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/admin/shares/revoke', async (req, res) => {
    const result = await handleAdminRevokeShare({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/admin/audit-logs', async (req, res) => {
    const result = await handleAdminListAuditLogs({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      deps: adminDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/upload', async (req, res) => {
    const result = await handleEvidenceUpload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/sync-reconcile', async (req, res) => {
    const result = await handleEvidenceSyncReconcile({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/file', async (req, res) => {
    const result = await handleEvidenceRetrieve({
      authHeader: req.headers.authorization,
      query: req.query,
      deps: gatewayDeps,
    });
    if (result.kind === 'json') {
      res.status(result.status).json(result.body);
      return;
    }
    res.setHeader('Content-Type', result.contentType);
    res.setHeader('Content-Disposition', `${result.disposition}; filename="${result.fileName}"`);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    res.setHeader('Cache-Control', 'no-store');
    res.status(200).send(result.buffer);
  });

  app.post('/api/evidence/recheck-integrity', async (req, res) => {
    const result = await handleEvidenceIntegrityRecheck({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.delete('/api/evidence/file', async (req, res) => {
    const payload =
      req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
        ? req.body
        : req.query;
    const result = await handleEvidenceDelete({
      authHeader: req.headers.authorization,
      rawBody: payload,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.delete('/api/evidence/delete', async (req, res) => {
    const payload =
      req.body && typeof req.body === 'object' && Object.keys(req.body).length > 0
        ? req.body
        : req.query;
    const result = await handleEvidenceDelete({
      authHeader: req.headers.authorization,
      rawBody: payload,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/delete', async (req, res) => {
    const result = await handleEvidenceDelete({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      deps: gatewayDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/manifests', async (req, res) => {
    const result = await handleListEvidenceManifests({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/manifests/create', async (req, res) => {
    const result = await handleCreateEvidenceManifest({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/manifests/detail', async (req, res) => {
    const result = await handleGetEvidenceManifestDetail({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/manifests/verify', async (req, res) => {
    const result = await handleVerifyEvidenceManifest({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/manifests/compare', async (req, res) => {
    const result = await handleCompareEvidenceManifest({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/manifests/proof', async (req, res) => {
    const result = await handleGetEvidenceMerkleProof({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/manifests/export', async (req, res) => {
    const result = await handleExportEvidenceManifestPackage({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: manifestDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/redaction/scan', async (req, res) => {
    const result = await handleRedactionScan({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: redactionDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/redaction/jobs', async (req, res) => {
    const result = await handleRedactionListJobs({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: redactionDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.get('/api/evidence/redaction/detail', async (req, res) => {
    const result = await handleRedactionGetDetail({
      authHeader: req.headers.authorization,
      query: req.query as Record<string, string | undefined>,
      clientIp: resolveExpressClientIp(req),
      deps: redactionDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/redaction/review', async (req, res) => {
    const result = await handleRedactionReview({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: redactionDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/evidence/redaction/generate', async (req, res) => {
    const result = await handleRedactionGenerate({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: redactionDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/validate-transaction', async (req, res) => {
    const result = await handleValidateTransactionPayload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/validate-evidence-upload', async (req, res) => {
    const result = await handleValidateEvidenceUploadPayload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/validate-complaint', async (req, res) => {
    const result = await handleValidateComplaintPayload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/validate-relationship', async (req, res) => {
    const result = await handleValidateRelationshipPayload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/validate-matching-decision', async (req, res) => {
    const result = await handleValidateMatchingDecisionPayload({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      verifyToken: verifyFirebaseBearerToken,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/extract', async (req, res) => {
    const result = await handleAiExtractEvidence({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: aiDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/consistency', async (req, res) => {
    const result = await handleAiCrossConsistency({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: aiDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/summary', async (req, res) => {
    const result = await handleAiTransactionSummary({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: aiDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/complaint', async (req, res) => {
    const result = await handleAiComplaintAnalysis({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: aiDeps,
    });
    res.status(result.status).json(result.body);
  });

  app.post('/api/ai/search', async (req, res) => {
    const result = await handleAiEvidenceSearch({
      authHeader: req.headers.authorization,
      rawBody: req.body,
      clientIp: resolveExpressClientIp(req),
      deps: aiDeps,
    });
    res.status(result.status).json(result.body);
  });

  // Ensure unknown /api/* paths return structured 404 JSON rather than falling through to SPA HTML
  app.all('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.', code: 'API_NOT_FOUND' });
  });

  // Structured JSON error handler for body-parser limits and malformed JSON payloads on /api routes
  app.use(
    '/api',
    (
      err: { type?: string; status?: number; statusCode?: number; message?: string },
      req: Request,
      res: Response,
      _next: NextFunction
    ) => {
      const errStatus = err?.status ?? err?.statusCode;
      if (err?.type === 'entity.too.large' || errStatus === 413) {
        const isEvidenceUpload =
          req.originalUrl.startsWith('/api/evidence/upload') ||
          req.originalUrl.startsWith('/api/ai/extract');
        res.status(413).json({
          error: isEvidenceUpload
            ? `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${MAX_EVIDENCE_FILE_BYTES.toLocaleString(
                'en-US'
              )} bytes). Request payload exceeds upload limit.`
            : 'Request payload exceeds allowed server limit.',
          code: isEvidenceUpload ? EVIDENCE_FILE_TOO_LARGE_CODE : 'PAYLOAD_TOO_LARGE',
          ...(isEvidenceUpload ? { maxFileBytes: MAX_EVIDENCE_FILE_BYTES } : {}),
        });
        return;
      }

      if (err instanceof SyntaxError && errStatus === 400) {
        res.status(400).json({ error: 'Invalid JSON request body.' });
        return;
      }

      res.status(500).json({ error: 'Unexpected API server error.' });
    }
  );

  return app;
}
