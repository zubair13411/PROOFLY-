import crypto from 'node:crypto';
import { z } from 'zod';
import type { PermissionKey } from '../../types/auth';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  CustomRedactionRule,
  RedactionAuditAction,
  RedactionAuditRecord,
  RedactionCategoryCounts,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  RedactionReviewCounts,
  SensitiveCategory,
} from '../../types/redaction';
import { MAX_EVIDENCE_FILE_BYTES, MAX_EVIDENCE_FILE_LABEL } from '../../utils/evidenceSizePolicy';
import {
  buildEvidenceStoragePath,
  EXTENSION_TO_CANONICAL_MIME,
  sanitizeFileName,
} from '../../utils/evidenceValidation';
import { canAccessWorkspace, hasPermission } from '../../utils/permissions';
import {
  computeSensitiveMatchSha256,
  detectSensitiveSpansInText,
  validateCustomRulePattern,
} from '../../utils/redactionDetector';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import {
  hasFirestoreAdminCredentials,
  verifyFirebaseBearerToken,
  type VerifiedCaller,
} from '../firebaseTokenVerifier';
import {
  consumeRateLimit,
  RateLimitBackendError,
  type RateLimiterDeps,
} from '../rateLimiterService';
import {
  extractDocumentForRedaction,
  generateRedactedArtifact,
  RedactionEngineError,
  type ImageOcrRunner,
} from '../redactionEngine';
import {
  createAdminRedactionStore,
  type RedactionMemberDoc,
  type RedactionStore,
  type RedactionWorkspaceDoc,
} from '../redactionStore';
import { buildAuditLogPayload } from './auditLog';
import type { ApiResponsePayload } from './apiHandlers';

export interface RedactionHandlerDeps {
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  hasCredentials?: () => boolean;
  store?: RedactionStore;
  now?: () => Date;
  generateId?: (prefix: string) => string;
  ocrRunner?: ImageOcrRunner;
  rateLimiterDeps?: RateLimiterDeps;
}

const WorkspaceIdSchema = z
  .string()
  .min(BLUEPRINT_LIMITS.ID_MIN)
  .max(BLUEPRINT_LIMITS.ID_MAX)
  .regex(BLUEPRINT_LIMITS.ID_PATTERN);

const EntityIdSchema = z
  .string()
  .min(4)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);

const CategoryEnum = z.enum(['personal', 'financial', 'business', 'custom']);

const CustomRuleSchema = z.object({
  id: z.string().min(1).max(64),
  label: z.string().min(1).max(80),
  mode: z.enum(['literal', 'regex']),
  pattern: z.string().min(2).max(120),
  category: CategoryEnum.optional().default('custom'),
  enabled: z.boolean().default(true),
});

const ScanBodySchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    evidenceId: EntityIdSchema,
    enabledCategories: z
      .array(CategoryEnum)
      .min(1)
      .max(4)
      .optional()
      .default(['personal', 'financial', 'business', 'custom']),
    customRules: z.array(CustomRuleSchema).max(25).optional().default([]),
  })
  .strict();

const ListJobsQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  evidenceId: EntityIdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

const DetailQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  jobId: EntityIdSchema,
});

const ReviewBodySchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    jobId: EntityIdSchema,
    operation: z.enum([
      'approve_detection',
      'reject_detection',
      'reset_detection',
      'bulk_approve',
      'bulk_reject',
      'add_manual_box',
      'add_manual_text',
      'remove_manual',
    ]),
    detectionIds: z.array(EntityIdSchema).max(250).optional(),
    categoryFilter: CategoryEnum.optional(),
    manualBox: z
      .object({
        pageNumber: z.number().int().min(1).max(100),
        bbox: z.object({
          x: z.number().min(0).max(0.99),
          y: z.number().min(0).max(0.99),
          width: z.number().min(0.005).max(1),
          height: z.number().min(0.005).max(1),
        }),
        label: z.string().max(80).optional(),
        category: CategoryEnum.optional(),
      })
      .optional(),
    manualText: z
      .object({
        targetText: z.string().min(2).max(160),
        label: z.string().max(80).optional(),
        category: CategoryEnum.optional(),
      })
      .optional(),
  })
  .strict();

const GenerateBodySchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    jobId: EntityIdSchema,
    confirmed: z.boolean(),
    clientRequestId: z
      .string()
      .min(8)
      .max(80)
      .regex(/^[a-zA-Z0-9_-]+$/)
      .optional(),
    description: z.string().max(500).optional(),
    linkSameTransactions: z.boolean().optional().default(true),
  })
  .strict();

function defaultGenerateId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(10).toString('hex')}`;
}

export function computeDetectionCounts(detections: RedactionDetectionRecord[]): {
  categoryCounts: RedactionCategoryCounts;
  reviewCounts: RedactionReviewCounts;
} {
  const categoryCounts: RedactionCategoryCounts = {
    personal: 0,
    financial: 0,
    business: 0,
    custom: 0,
    total: detections.length,
  };
  const reviewCounts: RedactionReviewCounts = {
    pending: 0,
    approved: 0,
    rejected: 0,
    manual: 0,
  };

  for (const d of detections) {
    categoryCounts[d.category] += 1;
    if (d.reviewStatus === 'pending_review') reviewCounts.pending += 1;
    else if (d.reviewStatus === 'approved') reviewCounts.approved += 1;
    else if (d.reviewStatus === 'rejected') reviewCounts.rejected += 1;
    else if (d.reviewStatus === 'manually_added') reviewCounts.manual += 1;
  }

  return { categoryCounts, reviewCounts };
}

export function buildRedactionPlanSummary(
  job: RedactionJobRecord,
  detections: RedactionDetectionRecord[]
): RedactionPlanSummary {
  const { categoryCounts, reviewCounts } = computeDetectionCounts(detections);
  return {
    jobId: job.id,
    evidenceId: job.evidenceId,
    totalDetections: detections.length,
    willRedactCount: reviewCounts.approved + reviewCounts.manual,
    rejectedCount: reviewCounts.rejected,
    pendingCount: reviewCounts.pending,
    manualCount: reviewCounts.manual,
    categoryBreakdown: categoryCounts,
    hasPartialCoverageWarning:
      job.scanCompleteness === 'partial' || job.warnings.length > 0,
    warnings: [...job.warnings, ...job.limitations],
  };
}

function buildRedactionAuditRecord(params: {
  id: string;
  workspaceId: string;
  jobId: string;
  evidenceId: string;
  derivedEvidenceId?: string | null;
  action: RedactionAuditAction;
  actorUid: string;
  actorName: string;
  actorRole: string;
  summary: string;
  reviewCounts?: RedactionReviewCounts;
  totalDetections?: number;
  verificationStatus?: RedactionJobRecord['verificationStatus'] | null;
  originalSha256?: string | null;
  derivedSha256?: string | null;
  nowIso: string;
}): RedactionAuditRecord {
  return {
    id: params.id,
    workspaceId: params.workspaceId,
    jobId: params.jobId,
    evidenceId: params.evidenceId,
    derivedEvidenceId: params.derivedEvidenceId ?? null,
    action: params.action,
    actorUid: params.actorUid,
    actorName: params.actorName.slice(0, 80),
    actorRole: params.actorRole,
    summary: params.summary.slice(0, 320),
    ...(params.reviewCounts
      ? {
          counts: {
            totalDetections: params.totalDetections ?? 0,
            approvedCount: params.reviewCounts.approved,
            rejectedCount: params.reviewCounts.rejected,
            manualCount: params.reviewCounts.manual,
          },
        }
      : {}),
    verificationStatus: params.verificationStatus ?? null,
    originalSha256: params.originalSha256 ?? null,
    derivedSha256: params.derivedSha256 ?? null,
    createdAt: params.nowIso,
  };
}

function deriveRedactedFileName(originalName: string, version: number): {
  originalFileName: string;
  safeFileName: string;
} {
  const safeBase = sanitizeFileName(originalName);
  const dotIdx = safeBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeBase.slice(0, dotIdx) : safeBase;
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx) : '';
  const cleanStem = stem.replace(/_redacted_v\d+$/i, '').slice(0, 84);
  const derivedOrig = `${cleanStem}_redacted_v${version}${ext}`;
  return {
    originalFileName: derivedOrig.slice(0, 160),
    safeFileName: sanitizeFileName(derivedOrig),
  };
}

async function verifyRedactionCaller(params: {
  authHeader: string | undefined;
  deps?: RedactionHandlerDeps;
}): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; error: ApiResponsePayload }> {
  const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
  let caller: VerifiedCaller;
  try {
    caller = await verifyFn(params.authHeader);
  } catch {
    return {
      ok: false,
      error: {
        status: 401,
        body: { error: 'Valid Firebase Bearer token required.', code: 'UNAUTHENTICATED' },
      },
    };
  }

  if (!caller.emailVerified) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Verified email address is required for privacy redaction operations.',
          code: 'EMAIL_NOT_VERIFIED',
        },
      },
    };
  }

  return { ok: true, caller };
}

async function checkRedactionRateLimit(params: {
  callerUid: string;
  clientIp?: string | null;
  routeKey: string;
  maxRequests: number;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload | null> {
  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: params.callerUid,
        routeKey: params.routeKey,
        maxRequests: params.maxRequests,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return {
      status: 503,
      body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' },
    };
  }

  if (!rate.allowed) {
    return {
      status: 429,
      body: {
        error: 'Too many privacy redaction requests. Please wait a minute and retry.',
        code: 'RATE_LIMIT_EXCEEDED',
      },
    };
  }

  return null;
}

async function authorizeRedactionWorkspace(params: {
  caller: VerifiedCaller;
  workspaceId: string;
  requiredPermissions: PermissionKey[];
  deps?: RedactionHandlerDeps;
}): Promise<
  | {
      ok: true;
      caller: VerifiedCaller;
      workspace: RedactionWorkspaceDoc;
      member: RedactionMemberDoc;
      store: RedactionStore;
    }
  | { ok: false; error: ApiResponsePayload }
> {
  const { caller } = params;
  const hasCreds = params.deps?.hasCredentials ?? hasFirestoreAdminCredentials;
  if (!params.deps?.store && !hasCreds()) {
    return {
      ok: false,
      error: {
        status: 503,
        body: {
          error: 'Privacy redaction requires Firebase Admin SDK IAM credentials.',
          code: 'ADMIN_CREDENTIALS_REQUIRED',
        },
      },
    };
  }

  const store = params.deps?.store ?? createAdminRedactionStore();
  let workspace: RedactionWorkspaceDoc | null;
  let member: RedactionMemberDoc | null;
  try {
    [workspace, member] = await Promise.all([
      store.getWorkspace(params.workspaceId),
      store.getMember(params.workspaceId, caller.uid),
    ]);
  } catch {
    return {
      ok: false,
      error: {
        status: 503,
        body: {
          error: 'Unable to verify workspace membership.',
          code: 'REDACTION_STORE_UNAVAILABLE',
        },
      },
    };
  }

  if (!workspace || workspace.status !== 'active') {
    return {
      ok: false,
      error: {
        status: 403,
        body: { error: 'Workspace is inactive or unavailable.', code: 'WORKSPACE_INACTIVE' },
      },
    };
  }

  if (!member) {
    return {
      ok: false,
      error: {
        status: 403,
        body: { error: 'You are not a member of this workspace.', code: 'NOT_WORKSPACE_MEMBER' },
      },
    };
  }

  if (!canAccessWorkspace(workspace.status, member.status)) {
    return {
      ok: false,
      error: {
        status: 403,
        body: { error: 'Workspace membership is suspended or inactive.', code: 'MEMBER_SUSPENDED' },
      },
    };
  }

  for (const perm of params.requiredPermissions) {
    if (!hasPermission(member.role, perm)) {
      return {
        ok: false,
        error: {
          status: 403,
          body: {
            error: `Your workspace role (${member.role}) lacks permission '${perm}'.`,
            code: 'INSUFFICIENT_PERMISSIONS',
          },
        },
      };
    }
  }

  return { ok: true, caller, workspace, member, store };
}

export async function handleRedactionScan(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyRedactionCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkRedactionRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/redaction/scan',
    maxRequests: 15,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ScanBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid privacy scan request payload.',
        code: 'INVALID_SCAN_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }

  const { workspaceId, evidenceId, enabledCategories, customRules } = parsed.data;
  for (const rule of customRules) {
    if (!rule.enabled) continue;
    const validation = validateCustomRulePattern(rule);
    if (!validation.valid) {
      return {
        status: 400,
        body: {
          error: validation.reason ?? 'Invalid custom redaction rule.',
          code: 'INVALID_CUSTOM_RULE',
        },
      };
    }
  }

  const authz = await authorizeRedactionWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermissions: ['evidence:read', 'redaction:read', 'redaction:scan'],
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const evidence = await authz.store.getEvidence(workspaceId, evidenceId);
  if (!evidence || evidence.workspaceId !== workspaceId) {
    return {
      status: 404,
      body: { error: 'Evidence record not found in this workspace.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }
  if (evidence.isArchived) {
    return {
      status: 400,
      body: {
        error: 'Archived evidence cannot be scanned for redaction until restored.',
        code: 'EVIDENCE_ARCHIVED',
      },
    };
  }

  const expectedPrefix = `workspaces/${workspaceId}/evidence/${evidenceId}/`;
  if (!evidence.storagePath.startsWith(expectedPrefix)) {
    return {
      status: 403,
      body: {
        error: 'Evidence storage path violates tenant isolation boundary.',
        code: 'EVIDENCE_PATH_MISMATCH',
      },
    };
  }

  const rawBytes = await authz.store.readEvidenceBytes(evidence.storagePath);
  if (!rawBytes) {
    return {
      status: 404,
      body: {
        error: 'Stored evidence bytes were not found in Cloud Storage.',
        code: 'STORAGE_OBJECT_NOT_FOUND',
      },
    };
  }
  if (rawBytes.length > MAX_EVIDENCE_FILE_BYTES) {
    return {
      status: 413,
      body: {
        error: `Evidence exceeds ${MAX_EVIDENCE_FILE_LABEL} processing limit.`,
        code: 'EVIDENCE_TOO_LARGE',
      },
    };
  }

  const genId = params.deps?.generateId ?? defaultGenerateId;
  const nowIso = (params.deps?.now ?? (() => new Date()))().toISOString();
  const actorName = authz.member.displayName || authz.caller.email || 'Workspace Operator';
  const jobId = genId('redjob');

  let extraction;
  try {
    extraction = await extractDocumentForRedaction({
      bytes: rawBytes,
      fileExtension: evidence.fileExtension,
      enabledCategories: enabledCategories as SensitiveCategory[],
      customRules: customRules as CustomRedactionRule[],
      ocrRunner: params.deps?.ocrRunner,
    });
  } catch (err) {
    if (err instanceof RedactionEngineError) {
      return {
        status: err.statusCode,
        body: { error: err.message, code: err.code },
      };
    }
    return {
      status: 500,
      body: { error: 'Failed to inspect document for sensitive data.', code: 'SCAN_FAILED' },
    };
  }

  const detections: RedactionDetectionRecord[] = extraction.detections.map((item) => ({
    id: genId('det'),
    jobId,
    workspaceId,
    evidenceId,
    category: item.span.category,
    subType: item.span.subType,
    ruleId: item.span.ruleId,
    ruleLabel: item.span.ruleLabel,
    detectionMethod: item.span.detectionMethod,
    maskedPreview: item.span.maskedPreview,
    matchSha256: item.span.matchSha256,
    pageNumber: item.pageNumber,
    bbox: item.bbox,
    startOffset: item.span.startOffset,
    endOffset: item.span.endOffset,
    lineNumber: item.span.lineNumber,
    confidence: item.span.confidence,
    validationStatus: item.span.validationStatus,
    suggestedAction: item.span.suggestedAction,
    explanation: item.span.explanation,
    reviewStatus: 'pending_review',
    reviewedBy: null,
    reviewedAt: null,
    createdAt: nowIso,
    updatedAt: nowIso,
  }));

  const { categoryCounts, reviewCounts } = computeDetectionCounts(detections);

  const job: RedactionJobRecord = {
    id: jobId,
    workspaceId,
    evidenceId,
    originalFileName: evidence.originalFileName,
    originalContentType: evidence.contentType,
    originalFileExtension: evidence.fileExtension,
    originalFileSizeBytes: rawBytes.length,
    originalSha256: evidence.sha256 || crypto.createHash('sha256').update(rawBytes).digest('hex'),
    status: 'scanned',
    scanCompleteness: extraction.scanCompleteness,
    ocrStatus: extraction.ocrStatus,
    pageCount: extraction.pageCount,
    pages: extraction.pages,
    warnings: extraction.warnings,
    limitations: extraction.limitations,
    categoryCounts,
    reviewCounts,
    enabledCategories: enabledCategories as SensitiveCategory[],
    customRulesCount: customRules.filter((r) => r.enabled).length,
    confirmedBy: null,
    confirmedByName: null,
    confirmedAt: null,
    derivedEvidenceId: null,
    derivedStoragePath: null,
    derivedFileName: null,
    derivedFileSizeBytes: null,
    derivedSha256: null,
    redactionVersion: null,
    verificationStatus: 'pending',
    verificationSummary: null,
    strippedMetadataFields: [],
    failureReason: null,
    createdBy: authz.caller.uid,
    createdByName: actorName,
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const auditEntry = buildRedactionAuditRecord({
    id: genId('raud'),
    workspaceId,
    jobId,
    evidenceId,
    action: 'scan_completed',
    actorUid: authz.caller.uid,
    actorName,
    actorRole: authz.member.role,
    summary: `Scanned "${evidence.originalFileName}": ${detections.length} candidate sensitive item(s) detected (${extraction.scanCompleteness}).`,
    reviewCounts,
    totalDetections: detections.length,
    originalSha256: job.originalSha256,
    nowIso,
  });

  const workspaceAuditEntry = buildAuditLogPayload(
    {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName,
      actorRole: authz.member.role,
      action: 'redaction.scanned',
      category: 'redaction',
      targetType: 'evidence',
      targetId: evidenceId,
      targetLabel: evidence.originalFileName,
      outcome: 'success',
      summary: `Privacy scan completed on ${evidence.originalFileName} (${detections.length} masked findings).`,
      metadata: {
        jobId,
        totalDetections: detections.length,
        scanCompleteness: extraction.scanCompleteness,
      },
    },
    nowIso
  );

  const activityEvent = {
    id: genId('evt'),
    workspaceId,
    ...(evidence.primaryTransactionId ? { transactionId: evidence.primaryTransactionId } : {}),
    entityType: 'redaction' as const,
    entityId: jobId,
    eventType: 'redaction_scanned' as const,
    summary: `Privacy scan found ${detections.length} sensitive candidate(s) in ${evidence.originalFileName}.`.slice(
      0,
      240
    ),
    actorUid: authz.caller.uid,
    actorName,
  };

  await authz.store.saveScanJobAndDetections({
    workspaceId,
    job,
    detections,
    auditEntry,
    workspaceAuditEntry,
    activityEvent,
  });

  return {
    status: 201,
    body: {
      job,
      detections,
      planSummary: buildRedactionPlanSummary(job, detections),
      auditLogs: [auditEntry],
    },
  };
}

export async function handleRedactionListJobs(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyRedactionCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkRedactionRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/redaction/jobs',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ListJobsQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid redaction jobs query.', code: 'INVALID_QUERY' },
    };
  }

  const { workspaceId, evidenceId, limit } = parsed.data;
  const authz = await authorizeRedactionWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermissions: ['redaction:read', 'evidence:read'],
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const [jobs, auditLogs] = await Promise.all([
    authz.store.listJobs(workspaceId, evidenceId, limit),
    authz.store.listAuditLogs(workspaceId, { evidenceId, limit: 30 }),
  ]);

  return {
    status: 200,
    body: {
      workspaceId,
      jobs,
      auditLogs,
    },
  };
}

export async function handleRedactionGetDetail(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyRedactionCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkRedactionRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/redaction/detail',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = DetailQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid workspaceId or jobId query.', code: 'INVALID_QUERY' },
    };
  }

  const { workspaceId, jobId } = parsed.data;
  const authz = await authorizeRedactionWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermissions: ['redaction:read', 'evidence:read'],
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const job = await authz.store.getJob(workspaceId, jobId);
  if (!job || job.workspaceId !== workspaceId) {
    return {
      status: 404,
      body: { error: 'Redaction job not found in this workspace.', code: 'JOB_NOT_FOUND' },
    };
  }

  const [detections, auditLogs] = await Promise.all([
    authz.store.listDetections(workspaceId, jobId),
    authz.store.listAuditLogs(workspaceId, { jobId, limit: 50 }),
  ]);

  return {
    status: 200,
    body: {
      job,
      detections,
      planSummary: buildRedactionPlanSummary(job, detections),
      auditLogs,
    },
  };
}

export async function handleRedactionReview(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyRedactionCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkRedactionRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/redaction/review',
    maxRequests: 40,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ReviewBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid redaction review payload.',
        code: 'INVALID_REVIEW_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }

  const body = parsed.data;
  const requiresApprovePerm =
    body.operation === 'approve_detection' ||
    body.operation === 'bulk_approve' ||
    body.operation === 'reset_detection';

  const authz = await authorizeRedactionWorkspace({
    caller: callerCheck.caller,
    workspaceId: body.workspaceId,
    requiredPermissions: requiresApprovePerm
      ? ['redaction:read', 'redaction:approve']
      : ['redaction:read', 'redaction:scan'],
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const job = await authz.store.getJob(body.workspaceId, body.jobId);
  if (!job || job.workspaceId !== body.workspaceId) {
    return {
      status: 404,
      body: { error: 'Redaction job not found in this workspace.', code: 'JOB_NOT_FOUND' },
    };
  }

  if (job.status === 'completed' && job.derivedEvidenceId) {
    return {
      status: 409,
      body: {
        error:
          'This redaction job has already generated a sealed derivative. Start a new scan if another version is required.',
        code: 'JOB_ALREADY_SEALED',
      },
    };
  }

  const detections = await authz.store.listDetections(body.workspaceId, body.jobId);
  const nowIso = (params.deps?.now ?? (() => new Date()))().toISOString();
  const genId = params.deps?.generateId ?? defaultGenerateId;
  const actorName = authz.member.displayName || authz.caller.email || 'Workspace Operator';

  const updatedDetections: RedactionDetectionRecord[] = [];
  const addedDetections: RedactionDetectionRecord[] = [];
  const removedDetectionIds: string[] = [];
  let auditAction: RedactionAuditAction = 'detections_bulk_updated';
  let summary = '';

  const nextList = detections.map((d) => ({ ...d }));

  if (
    body.operation === 'approve_detection' ||
    body.operation === 'reject_detection' ||
    body.operation === 'reset_detection'
  ) {
    const idSet = new Set(body.detectionIds ?? []);
    if (idSet.size === 0) {
      return {
        status: 400,
        body: { error: 'detectionIds required for individual review.', code: 'MISSING_DETECTION_IDS' },
      };
    }

    const nextStatus =
      body.operation === 'approve_detection'
        ? 'approved'
        : body.operation === 'reject_detection'
          ? 'rejected'
          : 'pending_review';

    for (const det of nextList) {
      if (!idSet.has(det.id)) continue;
      if (det.reviewStatus === 'manually_added' && nextStatus !== 'rejected') continue;
      det.reviewStatus = nextStatus;
      det.reviewedBy = authz.caller.uid;
      det.reviewedAt = nowIso;
      det.updatedAt = nowIso;
      updatedDetections.push(det);
    }

    auditAction =
      body.operation === 'approve_detection'
        ? 'detection_approved'
        : body.operation === 'reject_detection'
          ? 'detection_rejected'
          : 'detections_bulk_updated';
    summary = `${
      body.operation === 'approve_detection'
        ? 'Approved'
        : body.operation === 'reject_detection'
          ? 'Rejected'
          : 'Reset'
    } ${updatedDetections.length} detection(s) in job ${job.id}.`;
  } else if (body.operation === 'bulk_approve' || body.operation === 'bulk_reject') {
    const targetStatus = body.operation === 'bulk_approve' ? 'approved' : 'rejected';
    for (const det of nextList) {
      if (det.reviewStatus === 'manually_added') continue;
      if (body.categoryFilter && det.category !== body.categoryFilter) continue;
      det.reviewStatus = targetStatus;
      det.reviewedBy = authz.caller.uid;
      det.reviewedAt = nowIso;
      det.updatedAt = nowIso;
      updatedDetections.push(det);
    }
    auditAction = 'detections_bulk_updated';
    summary = `${body.operation === 'bulk_approve' ? 'Bulk approved' : 'Bulk rejected'} ${
      updatedDetections.length
    } detection(s)${body.categoryFilter ? ` in category ${body.categoryFilter}` : ''}.`;
  } else if (body.operation === 'add_manual_box') {
    if (!body.manualBox) {
      return {
        status: 400,
        body: { error: 'manualBox coordinates are required.', code: 'MISSING_MANUAL_BOX' },
      };
    }
    if (body.manualBox.pageNumber > job.pageCount) {
      return {
        status: 400,
        body: {
          error: `Page number ${body.manualBox.pageNumber} exceeds document page count (${job.pageCount}).`,
          code: 'INVALID_PAGE_NUMBER',
        },
      };
    }

    const newDet: RedactionDetectionRecord = {
      id: genId('det'),
      jobId: job.id,
      workspaceId: job.workspaceId,
      evidenceId: job.evidenceId,
      category: body.manualBox.category ?? 'custom',
      subType: 'manual_region',
      ruleId: 'manual_box',
      ruleLabel: body.manualBox.label?.trim() || 'Manual Redaction Box',
      detectionMethod: 'manual_box',
      maskedPreview: '[MANUAL BOX]',
      matchSha256: computeSensitiveMatchSha256('manual_box'),
      pageNumber: body.manualBox.pageNumber,
      bbox: {
        x: Number(body.manualBox.bbox.x.toFixed(4)),
        y: Number(body.manualBox.bbox.y.toFixed(4)),
        width: Number(
          Math.min(1 - body.manualBox.bbox.x, body.manualBox.bbox.width).toFixed(4)
        ),
        height: Number(
          Math.min(1 - body.manualBox.bbox.y, body.manualBox.bbox.height).toFixed(4)
        ),
      },
      startOffset: null,
      endOffset: null,
      lineNumber: null,
      confidence: 1,
      validationStatus: 'manual',
      suggestedAction: 'manual_redact',
      explanation: 'Manually drawn redaction bounding box by workspace reviewer.',
      reviewStatus: 'manually_added',
      reviewedBy: authz.caller.uid,
      reviewedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    addedDetections.push(newDet);
    nextList.push(newDet);
    auditAction = 'manual_box_added';
    summary = `Added manual redaction box on page ${newDet.pageNumber}.`;
  } else if (body.operation === 'add_manual_text') {
    if (!body.manualText) {
      return {
        status: 400,
        body: { error: 'manualText target is required.', code: 'MISSING_MANUAL_TEXT' },
      };
    }

    const evidence = await authz.store.getEvidence(body.workspaceId, job.evidenceId);
    if (!evidence) {
      return {
        status: 404,
        body: { error: 'Source evidence not found.', code: 'EVIDENCE_NOT_FOUND' },
      };
    }

    const bytes = await authz.store.readEvidenceBytes(evidence.storagePath);
    if (!bytes) {
      return {
        status: 404,
        body: { error: 'Source evidence bytes missing in Storage.', code: 'STORAGE_OBJECT_NOT_FOUND' },
      };
    }

    const manualExtract = await extractDocumentForRedaction({
      bytes,
      fileExtension: evidence.fileExtension,
      enabledCategories: ['custom'],
      manualTextTargets: [
        {
          targetText: body.manualText.targetText,
          label: body.manualText.label,
          category: body.manualText.category ?? 'custom',
        },
      ],
      ocrRunner: params.deps?.ocrRunner,
    });

    const manualHits = manualExtract.detections.filter(
      (d) => d.span.detectionMethod === 'manual_text'
    );
    if (manualHits.length === 0) {
      return {
        status: 400,
        body: {
          error:
            'The specified manual text string was not found in the extractable text of this document.',
          code: 'MANUAL_TEXT_NOT_FOUND',
        },
      };
    }

    for (const hit of manualHits) {
      const det: RedactionDetectionRecord = {
        id: genId('det'),
        jobId: job.id,
        workspaceId: job.workspaceId,
        evidenceId: job.evidenceId,
        category: body.manualText.category ?? 'custom',
        subType: 'custom_pattern',
        ruleId: hit.span.ruleId,
        ruleLabel: body.manualText.label?.trim() || 'Manual Text Redaction',
        detectionMethod: 'manual_text',
        maskedPreview: hit.span.maskedPreview,
        matchSha256: hit.span.matchSha256,
        pageNumber: hit.pageNumber,
        bbox: hit.bbox,
        startOffset: hit.span.startOffset,
        endOffset: hit.span.endOffset,
        lineNumber: hit.span.lineNumber,
        confidence: 1,
        validationStatus: 'manual',
        suggestedAction: 'manual_redact',
        explanation: 'Manually added text redaction target matched cleanly in document text.',
        reviewStatus: 'manually_added',
        reviewedBy: authz.caller.uid,
        reviewedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      };
      addedDetections.push(det);
      nextList.push(det);
    }

    auditAction = 'manual_text_added';
    summary = `Added ${addedDetections.length} manual text redaction match(es).`;
  } else if (body.operation === 'remove_manual') {
    const idSet = new Set(body.detectionIds ?? []);
    if (idSet.size === 0) {
      return {
        status: 400,
        body: { error: 'detectionIds required to remove manual regions.', code: 'MISSING_DETECTION_IDS' },
      };
    }
    for (let i = nextList.length - 1; i >= 0; i -= 1) {
      if (idSet.has(nextList[i].id) && nextList[i].reviewStatus === 'manually_added') {
        removedDetectionIds.push(nextList[i].id);
        nextList.splice(i, 1);
      }
    }
    if (removedDetectionIds.length === 0) {
      return {
        status: 400,
        body: {
          error: 'Only manually added detections can be removed; use reject for automated detections.',
          code: 'MANUAL_REMOVE_NOT_FOUND',
        },
      };
    }
    auditAction = 'manual_detection_removed';
    summary = `Removed ${removedDetectionIds.length} manual redaction item(s).`;
  }

  const { categoryCounts, reviewCounts } = computeDetectionCounts(nextList);
  const nextJobStatus = 'in_review' as const;

  const auditEntry = buildRedactionAuditRecord({
    id: genId('raud'),
    workspaceId: body.workspaceId,
    jobId: job.id,
    evidenceId: job.evidenceId,
    action: auditAction,
    actorUid: authz.caller.uid,
    actorName,
    actorRole: authz.member.role,
    summary,
    reviewCounts,
    totalDetections: nextList.length,
    originalSha256: job.originalSha256,
    nowIso,
  });

  const workspaceAuditEntry = buildAuditLogPayload(
    {
      workspaceId: body.workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName,
      actorRole: authz.member.role,
      action: `redaction.${auditAction}`,
      category: 'redaction',
      targetType: 'redaction_job',
      targetId: job.id,
      targetLabel: job.originalFileName,
      outcome: 'success',
      summary,
      metadata: {
        jobId: job.id,
        approvedCount: reviewCounts.approved,
        manualCount: reviewCounts.manual,
        rejectedCount: reviewCounts.rejected,
      },
    },
    nowIso
  );

  const activityEvent = {
    id: genId('evt'),
    workspaceId: body.workspaceId,
    entityType: 'redaction' as const,
    entityId: job.id,
    eventType: 'redaction_reviewed' as const,
    summary: summary.slice(0, 240),
    actorUid: authz.caller.uid,
    actorName,
  };

  await authz.store.updateDetectionsReview({
    workspaceId: body.workspaceId,
    jobId: job.id,
    updatedDetections,
    addedDetections,
    removedDetectionIds,
    categoryCounts,
    reviewCounts,
    jobStatus: nextJobStatus,
    updatedAt: nowIso,
    auditEntry,
    workspaceAuditEntry,
    activityEvent,
  });

  const updatedJob: RedactionJobRecord = {
    ...job,
    categoryCounts,
    reviewCounts,
    status: nextJobStatus,
    updatedAt: nowIso,
  };

  return {
    status: 200,
    body: {
      job: updatedJob,
      detections: nextList,
      planSummary: buildRedactionPlanSummary(updatedJob, nextList),
      auditEntry,
    },
  };
}

export async function handleRedactionGenerate(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: RedactionHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyRedactionCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkRedactionRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/redaction/generate',
    maxRequests: 15,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = GenerateBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid redacted derivative generation payload.',
        code: 'INVALID_GENERATE_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }

  const body = parsed.data;
  if (!body.confirmed) {
    return {
      status: 400,
      body: {
        error: 'Explicit human confirmation is required before generating a redacted derivative.',
        code: 'CONFIRMATION_REQUIRED',
      },
    };
  }

  const authz = await authorizeRedactionWorkspace({
    caller: callerCheck.caller,
    workspaceId: body.workspaceId,
    requiredPermissions: ['evidence:read', 'redaction:read', 'redaction:approve'],
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const job = await authz.store.getJob(body.workspaceId, body.jobId);
  if (!job || job.workspaceId !== body.workspaceId) {
    return {
      status: 404,
      body: { error: 'Redaction job not found in this workspace.', code: 'JOB_NOT_FOUND' },
    };
  }

  // Idempotent replay protection if already generated
  if (job.status === 'completed' && job.derivedEvidenceId) {
    const existingDerived = await authz.store.getEvidence(
      body.workspaceId,
      job.derivedEvidenceId
    );
    return {
      status: 200,
      body: {
        job,
        derivedEvidence: existingDerived,
        idempotentReplay: true,
      },
    };
  }

  const detections = await authz.store.listDetections(body.workspaceId, body.jobId);
  const approvedOrManual = detections.filter(
    (d) => d.reviewStatus === 'approved' || d.reviewStatus === 'manually_added'
  );
  if (approvedOrManual.length === 0) {
    return {
      status: 400,
      body: {
        error:
          'Approve at least one sensitive detection or add a manual redaction box before generating a derivative.',
        code: 'NO_APPROVED_REDACTIONS',
      },
    };
  }

  const originalEvidence = await authz.store.getEvidence(body.workspaceId, job.evidenceId);
  if (!originalEvidence || originalEvidence.workspaceId !== body.workspaceId) {
    return {
      status: 404,
      body: { error: 'Original evidence record not found.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }

  const originalBytes = await authz.store.readEvidenceBytes(originalEvidence.storagePath);
  if (!originalBytes) {
    return {
      status: 404,
      body: {
        error: 'Original evidence bytes are unavailable in Storage.',
        code: 'STORAGE_OBJECT_NOT_FOUND',
      },
    };
  }

  const currentOriginalSha256 = crypto
    .createHash('sha256')
    .update(originalBytes)
    .digest('hex');

  if (originalEvidence.sha256 && originalEvidence.sha256 !== currentOriginalSha256) {
    return {
      status: 409,
      body: {
        error:
          'Original evidence SHA-256 mismatch detected; refusing to derive from altered source bytes.',
        code: 'ORIGINAL_INTEGRITY_MISMATCH',
      },
    };
  }

  const genId = params.deps?.generateId ?? defaultGenerateId;
  const nowIso = (params.deps?.now ?? (() => new Date()))().toISOString();
  const actorName = authz.member.displayName || authz.caller.email || 'Workspace Operator';

  let executionResult;
  try {
    executionResult = await generateRedactedArtifact({
      originalBytes,
      fileExtension: originalEvidence.fileExtension,
      detections,
    });
  } catch (err) {
    const code = err instanceof RedactionEngineError ? err.code : 'REDACTION_EXECUTION_FAILED';
    const message =
      err instanceof Error
        ? err.message
        : 'Redaction engine failed to produce a verified derivative.';
    const statusCode = err instanceof RedactionEngineError ? err.statusCode : 500;

    const failAudit = buildRedactionAuditRecord({
      id: genId('raud'),
      workspaceId: body.workspaceId,
      jobId: job.id,
      evidenceId: originalEvidence.id,
      action: 'derivative_verification_failed',
      actorUid: authz.caller.uid,
      actorName,
      actorRole: authz.member.role,
      summary: `Redacted derivative generation failed (${code}): ${message}`,
      verificationStatus: 'failed',
      originalSha256: currentOriginalSha256,
      nowIso,
    });

    const failWorkspaceAudit = buildAuditLogPayload(
      {
        workspaceId: body.workspaceId,
        actorUid: authz.caller.uid,
        actorEmail: authz.caller.email,
        actorName,
        actorRole: authz.member.role,
        action: 'redaction.generate_failed',
        category: 'redaction',
        targetType: 'redaction_job',
        targetId: job.id,
        targetLabel: originalEvidence.originalFileName,
        outcome: 'failed',
        summary: message,
        metadata: { jobId: job.id, code },
      },
      nowIso
    );

    await authz.store.markJobGenerationFailed({
      workspaceId: body.workspaceId,
      jobId: job.id,
      failureReason: message,
      updatedAt: nowIso,
      auditEntry: failAudit,
      workspaceAuditEntry: failWorkspaceAudit,
      activityEvent: {
        id: genId('evt'),
        workspaceId: body.workspaceId,
        entityType: 'redaction',
        entityId: job.id,
        eventType: 'redaction_failed',
        summary: `Redaction failed for ${originalEvidence.originalFileName}: ${message}`.slice(0, 240),
        actorUid: authz.caller.uid,
        actorName,
      },
    });

    return {
      status: statusCode,
      body: { error: message, code },
    };
  }

  if (executionResult.outputBuffer.length > MAX_EVIDENCE_FILE_BYTES) {
    return {
      status: 413,
      body: {
        error: `Generated redacted file exceeds ${MAX_EVIDENCE_FILE_LABEL} ceiling.`,
        code: 'DERIVATIVE_TOO_LARGE',
      },
    };
  }

  const priorDerivatives = await authz.store.countDerivativesForOriginal(
    body.workspaceId,
    originalEvidence.id
  );
  const redactionVersion = priorDerivatives + 1;
  const derivedEvidenceId = genId('ev');
  const named = deriveRedactedFileName(originalEvidence.originalFileName, redactionVersion);
  const derivedStoragePath = buildEvidenceStoragePath(
    body.workspaceId,
    derivedEvidenceId,
    named.safeFileName
  );
  const canonicalContentType =
    EXTENSION_TO_CANONICAL_MIME[originalEvidence.fileExtension.toLowerCase()] ||
    originalEvidence.contentType;

  await authz.store.putRedactedStorageObject({
    storagePath: derivedStoragePath,
    buffer: executionResult.outputBuffer,
    contentType: canonicalContentType,
    metadata: {
      workspaceId: body.workspaceId,
      evidenceId: derivedEvidenceId,
      originalEvidenceId: originalEvidence.id,
      redactionJobId: job.id,
      redactionVersion: String(redactionVersion),
      sha256: executionResult.derivedSha256,
    },
  });

  const linkedTransactions = body.linkSameTransactions
    ? await authz.store.getLinkedTransactions(body.workspaceId, originalEvidence.transactionIds)
    : [];
  const linkedTxIds = linkedTransactions.map((t) => t.id);

  const derivedDescription =
    body.description?.trim() ||
    `Privacy-redacted derivative (v${redactionVersion}) of "${originalEvidence.originalFileName}". Original evidence preserved unmodified.`;

  const derivedEvidenceRecord: EvidenceRecord = {
    id: derivedEvidenceId,
    workspaceId: body.workspaceId,
    originalFileName: named.originalFileName,
    safeFileName: named.safeFileName,
    storagePath: derivedStoragePath,
    fileSizeBytes: executionResult.outputBuffer.length,
    contentType: canonicalContentType,
    fileExtension: originalEvidence.fileExtension,
    category: originalEvidence.category,
    description: derivedDescription.slice(0, 1000),
    documentDate: originalEvidence.documentDate,
    uploadedBy: authz.caller.uid,
    uploadedByName: actorName,
    uploadedAt: nowIso,
    updatedAt: nowIso,
    updatedBy: authz.caller.uid,
    transactionIds: linkedTxIds,
    primaryTransactionId: linkedTxIds[0] ?? null,
    reviewStatus: 'verified',
    extractionStatus: 'completed',
    integrityStatus: 'hash_recorded',
    sha256: executionResult.derivedSha256,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: nowIso,
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    isRedactedDerivative: true,
    originalEvidenceId: originalEvidence.id,
    redactionJobId: job.id,
    redactionVersion,
    redactionVerificationStatus: executionResult.verificationStatus,
    approvedDetectionCount: approvedOrManual.length,
    redactedAt: nowIso,
    redactedBy: authz.caller.uid,
  };

  const { categoryCounts, reviewCounts } = computeDetectionCounts(detections);
  const jobCompletionPatch: Partial<RedactionJobRecord> = {
    status: 'completed',
    confirmedBy: authz.caller.uid,
    confirmedByName: actorName,
    confirmedAt: nowIso,
    derivedEvidenceId,
    derivedStoragePath,
    derivedFileName: named.originalFileName,
    derivedFileSizeBytes: executionResult.outputBuffer.length,
    derivedSha256: executionResult.derivedSha256,
    redactionVersion,
    verificationStatus: executionResult.verificationStatus,
    verificationSummary: executionResult.verificationSummary,
    strippedMetadataFields: executionResult.strippedMetadataFields,
    limitations: Array.from(new Set([...job.limitations, ...executionResult.limitations])),
    categoryCounts,
    reviewCounts,
    updatedAt: nowIso,
  };

  const auditEntry = buildRedactionAuditRecord({
    id: genId('raud'),
    workspaceId: body.workspaceId,
    jobId: job.id,
    evidenceId: originalEvidence.id,
    derivedEvidenceId,
    action: 'derivative_generated',
    actorUid: authz.caller.uid,
    actorName,
    actorRole: authz.member.role,
    summary: `Generated verified redacted derivative v${redactionVersion} (${named.originalFileName}) removing ${approvedOrManual.length} approved item(s).`,
    reviewCounts,
    totalDetections: detections.length,
    verificationStatus: executionResult.verificationStatus,
    originalSha256: currentOriginalSha256,
    derivedSha256: executionResult.derivedSha256,
    nowIso,
  });

  const workspaceAuditEntry = buildAuditLogPayload(
    {
      workspaceId: body.workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName,
      actorRole: authz.member.role,
      action: 'redaction.derivative_generated',
      category: 'redaction',
      targetType: 'evidence',
      targetId: derivedEvidenceId,
      targetLabel: named.originalFileName,
      outcome: 'success',
      summary: `Sealed verified redacted derivative ${named.originalFileName} from original ${originalEvidence.id}.`,
      metadata: {
        jobId: job.id,
        originalEvidenceId: originalEvidence.id,
        derivedEvidenceId,
        redactionVersion,
        approvedCount: approvedOrManual.length,
        verificationStatus: executionResult.verificationStatus,
      },
    },
    nowIso
  );

  const activityEvent = {
    id: genId('evt'),
    workspaceId: body.workspaceId,
    ...(linkedTransactions[0]
      ? {
          transactionId: linkedTransactions[0].id,
          transactionReference: linkedTransactions[0].transactionReference,
        }
      : {}),
    entityType: 'redaction' as const,
    entityId: derivedEvidenceId,
    eventType: 'redaction_generated' as const,
    summary: `Generated redacted derivative v${redactionVersion} (${named.originalFileName}) from ${originalEvidence.originalFileName}.`.slice(
      0,
      240
    ),
    actorUid: authz.caller.uid,
    actorName,
  };

  await authz.store.commitGeneratedDerivative({
    workspaceId: body.workspaceId,
    jobId: job.id,
    derivedEvidenceRecord,
    linkedTransactions,
    jobCompletionPatch,
    auditEntry,
    workspaceAuditEntry,
    activityEvent,
  });

  return {
    status: 201,
    body: {
      job: {
        ...job,
        ...jobCompletionPatch,
      },
      derivedEvidence: derivedEvidenceRecord,
      originalEvidence,
      auditEntry,
      idempotentReplay: false,
    },
  };
}
