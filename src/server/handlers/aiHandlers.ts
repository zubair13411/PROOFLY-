import { z } from 'zod';
import type { WorkspaceRole } from '../../types/auth';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../../types/workspace';
import {
  getNamedAdminFirestore,
  hasFirestoreAdminCredentials,
  verifyFirebaseBearerToken,
  type VerifiedCaller,
} from '../firebaseTokenVerifier';
import {
  analyzeEvidenceDocumentWithGemini,
  analyzeCrossEvidenceConsistencyWithGemini,
  generateAiTransactionSummaryWithGemini,
  analyzeComplaintWithGemini,
  queryEvidenceWithGemini,
} from '../ai/geminiService';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_BASE64_CHARS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatEvidenceFileSize,
} from '../../utils/evidenceSizePolicy';
import {
  extractFileExtension,
  validateEvidenceMagicBytes,
} from '../../utils/evidenceValidation';
import { canAccessWorkspace, hasPermission } from '../../utils/permissions';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import {
  consumeRateLimit,
  RateLimitBackendError,
  type RateLimiterDeps,
} from '../rateLimiterService';
import type { ApiResponsePayload } from './apiHandlers';
import { decodeStrictBase64 } from './evidenceGateway';

export interface AiWorkspaceDoc {
  id: string;
  status: WorkspaceStatus;
}

export interface AiMemberDoc {
  uid: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
}

export interface AiWorkspaceStore {
  getWorkspace(workspaceId: string): Promise<AiWorkspaceDoc | null>;
  getMember(workspaceId: string, uid: string): Promise<AiMemberDoc | null>;
}

export interface AiHandlerDeps {
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  hasCredentials?: () => boolean;
  store?: AiWorkspaceStore;
  rateLimiterDeps?: RateLimiterDeps;
  extractEvidence?: typeof analyzeEvidenceDocumentWithGemini;
  crossConsistency?: typeof analyzeCrossEvidenceConsistencyWithGemini;
  transactionSummary?: typeof generateAiTransactionSummaryWithGemini;
  complaintAnalysis?: typeof analyzeComplaintWithGemini;
  evidenceSearch?: typeof queryEvidenceWithGemini;
}

export function createFirestoreAiWorkspaceStore(): AiWorkspaceStore {
  const db = getNamedAdminFirestore();
  return {
    async getWorkspace(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        status: (data.status as WorkspaceStatus) ?? 'active',
      };
    },
    async getMember(workspaceId, uid) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('members')
        .doc(uid)
        .get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        uid: String(data.uid ?? snap.id),
        role: (data.role as WorkspaceRole) ?? 'viewer',
        status: (data.status as WorkspaceMemberStatus) ?? 'suspended',
      };
    },
  };
}

const WorkspaceIdSchema = z
  .string()
  .min(BLUEPRINT_LIMITS.ID_MIN)
  .max(BLUEPRINT_LIMITS.ID_MAX)
  .regex(BLUEPRINT_LIMITS.ID_PATTERN);

const ExtractSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  mimeType: z.enum(['application/pdf', 'image/jpeg', 'image/png', 'image/webp']),
  base64Data: z.string(),
  fileName: z.string().min(1).max(160),
});

const AI_MIME_TO_EXTENSION: Record<
  'application/pdf' | 'image/jpeg' | 'image/png' | 'image/webp',
  string
> = {
  'application/pdf': 'pdf',
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
};

const CrossConsistencySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  transactionContext: z.string().min(5).max(8000),
  evidenceItemsSummary: z.string().min(5).max(20_000),
});

const TransactionSummarySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  transactionDetails: z.string().min(5).max(8000),
  evidenceList: z.string().min(2).max(20_000),
  complaintsList: z.string().min(2).max(12_000),
});

const ComplaintAnalysisSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  complaintDetails: z.string().min(5).max(8000),
  associatedEvidence: z.string().min(2).max(20_000),
});

const EvidenceSearchSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  searchQuery: z.string().min(2).max(500),
  workspaceContext: z.string().min(5).max(30_000),
});

function sanitizeAiError(error: unknown, fallbackMessage: string): ApiResponsePayload {
  const raw = error instanceof Error ? error.message : String(error);
  const lower = raw.toLowerCase();
  if (raw.startsWith('TIMEOUT:')) {
    return { status: 504, body: { error: 'AI analysis request timed out. Please retry.' } };
  }
  if (lower.includes('quota') || lower.includes('429') || lower.includes('resource_exhausted')) {
    return {
      status: 429,
      body: { error: 'AI service rate limit or quota reached. Please try again shortly.' },
    };
  }
  if (
    lower.includes('gemini_api_key') ||
    lower.includes('api_key_invalid') ||
    lower.includes('api key not valid') ||
    lower.includes('permission_denied')
  ) {
    return {
      status: 503,
      body: { error: 'Server AI capability is not configured or credentials are unavailable.' },
    };
  }
  return { status: 500, body: { error: fallbackMessage } };
}

async function authenticateAndRateLimitAiCaller(params: {
  authHeader: string | undefined;
  clientIp?: string | null;
  routeKey: string;
  actionName: string;
  deps?: AiHandlerDeps;
}): Promise<{ caller?: VerifiedCaller; errorResponse?: ApiResponsePayload }> {
  const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
  let caller: VerifiedCaller;
  try {
    caller = await verifyFn(params.authHeader);
  } catch {
    return {
      errorResponse: {
        status: 401,
        body: { error: 'Valid Firebase Bearer token required.', code: 'UNAUTHENTICATED' },
      },
    };
  }
  if (!caller.emailVerified) {
    return {
      errorResponse: {
        status: 403,
        body: {
          error: `Verified email required for ${params.actionName}.`,
          code: 'EMAIL_NOT_VERIFIED',
        },
      },
    };
  }
  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: caller.uid,
        routeKey: params.routeKey,
        uidRouteKey: '/api/ai/*',
        maxRequests: 20,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return {
        errorResponse: { status: err.statusCode, body: { error: err.message, code: err.code } },
      };
    }
    return {
      errorResponse: {
        status: 503,
        body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' },
      },
    };
  }
  if (!rate.allowed) {
    return {
      errorResponse: {
        status: 429,
        body: { error: 'AI request rate limit exceeded. Please wait a minute and retry.' },
      },
    };
  }
  return { caller };
}

async function authorizeAiWorkspace(params: {
  caller: VerifiedCaller;
  workspaceId: string;
  actionName: string;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload | null> {
  const hasCreds = params.deps?.hasCredentials ?? hasFirestoreAdminCredentials;
  if (!params.deps?.store && !hasCreds()) {
    return {
      status: 503,
      body: {
        error: `Workspace authorization for ${params.actionName} requires Firebase Admin SDK IAM credentials.`,
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      },
    };
  }

  const store = params.deps?.store ?? createFirestoreAiWorkspaceStore();
  let workspace: AiWorkspaceDoc | null;
  let member: AiMemberDoc | null;
  try {
    [workspace, member] = await Promise.all([
      store.getWorkspace(params.workspaceId),
      store.getMember(params.workspaceId, params.caller.uid),
    ]);
  } catch {
    return {
      status: 503,
      body: {
        error: 'Unable to verify workspace membership for AI execution.',
        code: 'AI_AUTHZ_UNAVAILABLE',
      },
    };
  }

  if (!workspace || workspace.status !== 'active') {
    return {
      status: 403,
      body: { error: 'Workspace does not exist or is not active.', code: 'WORKSPACE_INACTIVE' },
    };
  }

  if (!member || !canAccessWorkspace(workspace.status, member.status)) {
    return {
      status: 403,
      body: {
        error: 'Active membership in this workspace is required for AI execution.',
        code: 'WORKSPACE_MEMBERSHIP_DENIED',
      },
    };
  }

  if (!hasPermission(member.role, 'intelligence:run')) {
    return {
      status: 403,
      body: {
        error: `Permission denied: role '${member.role}' lacks 'intelligence:run'.`,
        code: 'INSUFFICIENT_ROLE_PERMISSION',
      },
    };
  }

  return null;
}

export async function handleAiExtractEvidence(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload> {
  const authResult = await authenticateAndRateLimitAiCaller({
    authHeader: params.authHeader,
    clientIp: params.clientIp,
    routeKey: '/api/ai/extract',
    actionName: 'AI analysis',
    deps: params.deps,
  });
  if (authResult.errorResponse) return authResult.errorResponse;
  const caller = authResult.caller!;

  const parsed = ExtractSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid evidence extraction request payload.',
        code: 'INVALID_AI_EXTRACT_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }

  const authzErr = await authorizeAiWorkspace({
    caller,
    workspaceId: parsed.data.workspaceId,
    actionName: 'AI evidence extraction',
    deps: params.deps,
  });
  if (authzErr) return authzErr;

  const strippedBase64 = parsed.data.base64Data.replace(/\s+/g, '');
  if (strippedBase64.length === 0) {
    return {
      status: 400,
      body: { error: 'Empty files (0 bytes) cannot be analyzed.', code: 'EMPTY_FILE' },
    };
  }

  if (strippedBase64.length > MAX_EVIDENCE_BASE64_CHARS) {
    const estimatedBytes = Math.floor((strippedBase64.length * 3) / 4);
    return {
      status: 413,
      body: {
        error: `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${MAX_EVIDENCE_FILE_BYTES.toLocaleString(
          'en-US'
        )} bytes). Received ${formatEvidenceFileSize(estimatedBytes)} (${estimatedBytes.toLocaleString('en-US')} bytes).`,
        code: EVIDENCE_FILE_TOO_LARGE_CODE,
        maxFileBytes: MAX_EVIDENCE_FILE_BYTES,
      },
    };
  }

  const decodedBuffer = decodeStrictBase64(strippedBase64, true);
  if (!decodedBuffer) {
    return {
      status: 400,
      body: { error: 'Malformed Base64 file payload.', code: 'INVALID_FILE_ENCODING' },
    };
  }

  if (decodedBuffer.length === 0) {
    return {
      status: 400,
      body: { error: 'Empty files (0 bytes) cannot be analyzed.', code: 'EMPTY_FILE' },
    };
  }

  if (decodedBuffer.length > MAX_EVIDENCE_FILE_BYTES) {
    return {
      status: 413,
      body: {
        error: `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${MAX_EVIDENCE_FILE_BYTES.toLocaleString(
          'en-US'
        )} bytes). Received ${formatEvidenceFileSize(decodedBuffer.length)} (${decodedBuffer.length.toLocaleString('en-US')} bytes).`,
        code: EVIDENCE_FILE_TOO_LARGE_CODE,
        maxFileBytes: MAX_EVIDENCE_FILE_BYTES,
      },
    };
  }

  const expectedExt = AI_MIME_TO_EXTENSION[parsed.data.mimeType];
  const fileExt = extractFileExtension(parsed.data.fileName);
  if (fileExt && !(fileExt === expectedExt || (expectedExt === 'jpg' && fileExt === 'jpeg'))) {
    return {
      status: 400,
      body: {
        error: `Filename extension '.${fileExt}' does not match declared MIME type '${parsed.data.mimeType}'.`,
        code: 'INVALID_EVIDENCE_FILE',
      },
    };
  }

  const magicCheck = validateEvidenceMagicBytes({
    bytes: decodedBuffer,
    extension: expectedExt,
  });
  if (!magicCheck.valid) {
    return {
      status: 400,
      body: {
        error: magicCheck.error ?? 'Uploaded file contents do not match the declared MIME type.',
        code: 'INVALID_EVIDENCE_FILE',
      },
    };
  }

  try {
    const fn = params.deps?.extractEvidence ?? analyzeEvidenceDocumentWithGemini;
    const result = await fn({
      mimeType: parsed.data.mimeType,
      base64Data: strippedBase64,
      fileName: parsed.data.fileName,
    });
    return { status: 200, body: { success: true, extraction: result } };
  } catch (error) {
    return sanitizeAiError(error, 'AI evidence extraction failed.');
  }
}

export async function handleAiCrossConsistency(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload> {
  const authResult = await authenticateAndRateLimitAiCaller({
    authHeader: params.authHeader,
    clientIp: params.clientIp,
    routeKey: '/api/ai/consistency',
    actionName: 'AI consistency checks',
    deps: params.deps,
  });
  if (authResult.errorResponse) return authResult.errorResponse;
  const caller = authResult.caller!;

  const parsed = CrossConsistencySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid cross-evidence consistency request payload.',
        code: 'INVALID_AI_CONSISTENCY_PAYLOAD',
      },
    };
  }

  const authzErr = await authorizeAiWorkspace({
    caller,
    workspaceId: parsed.data.workspaceId,
    actionName: 'AI consistency checks',
    deps: params.deps,
  });
  if (authzErr) return authzErr;

  try {
    const fn = params.deps?.crossConsistency ?? analyzeCrossEvidenceConsistencyWithGemini;
    const { workspaceId: _workspaceId, ...payload } = parsed.data;
    const result = await fn(payload);
    return { status: 200, body: { success: true, analysis: result } };
  } catch (error) {
    return sanitizeAiError(error, 'AI cross-evidence consistency analysis failed.');
  }
}

export async function handleAiTransactionSummary(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload> {
  const authResult = await authenticateAndRateLimitAiCaller({
    authHeader: params.authHeader,
    clientIp: params.clientIp,
    routeKey: '/api/ai/summary',
    actionName: 'AI transaction summary',
    deps: params.deps,
  });
  if (authResult.errorResponse) return authResult.errorResponse;
  const caller = authResult.caller!;

  const parsed = TransactionSummarySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid transaction summary request payload.',
        code: 'INVALID_AI_SUMMARY_PAYLOAD',
      },
    };
  }

  const authzErr = await authorizeAiWorkspace({
    caller,
    workspaceId: parsed.data.workspaceId,
    actionName: 'AI transaction summary',
    deps: params.deps,
  });
  if (authzErr) return authzErr;

  try {
    const fn = params.deps?.transactionSummary ?? generateAiTransactionSummaryWithGemini;
    const { workspaceId: _workspaceId, ...payload } = parsed.data;
    const result = await fn(payload);
    return { status: 200, body: { success: true, summary: result } };
  } catch (error) {
    return sanitizeAiError(error, 'AI transaction summary generation failed.');
  }
}

export async function handleAiComplaintAnalysis(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload> {
  const authResult = await authenticateAndRateLimitAiCaller({
    authHeader: params.authHeader,
    clientIp: params.clientIp,
    routeKey: '/api/ai/complaint',
    actionName: 'AI complaint analysis',
    deps: params.deps,
  });
  if (authResult.errorResponse) return authResult.errorResponse;
  const caller = authResult.caller!;

  const parsed = ComplaintAnalysisSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid complaint analysis request payload.',
        code: 'INVALID_AI_COMPLAINT_PAYLOAD',
      },
    };
  }

  const authzErr = await authorizeAiWorkspace({
    caller,
    workspaceId: parsed.data.workspaceId,
    actionName: 'AI complaint analysis',
    deps: params.deps,
  });
  if (authzErr) return authzErr;

  try {
    const fn = params.deps?.complaintAnalysis ?? analyzeComplaintWithGemini;
    const { workspaceId: _workspaceId, ...payload } = parsed.data;
    const result = await fn(payload);
    return { status: 200, body: { success: true, analysis: result } };
  } catch (error) {
    return sanitizeAiError(error, 'AI complaint analysis failed.');
  }
}

export async function handleAiEvidenceSearch(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AiHandlerDeps;
}): Promise<ApiResponsePayload> {
  const authResult = await authenticateAndRateLimitAiCaller({
    authHeader: params.authHeader,
    clientIp: params.clientIp,
    routeKey: '/api/ai/search',
    actionName: 'AI evidence search',
    deps: params.deps,
  });
  if (authResult.errorResponse) return authResult.errorResponse;
  const caller = authResult.caller!;

  const parsed = EvidenceSearchSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid AI search request payload.',
        code: 'INVALID_AI_SEARCH_PAYLOAD',
      },
    };
  }

  const authzErr = await authorizeAiWorkspace({
    caller,
    workspaceId: parsed.data.workspaceId,
    actionName: 'AI evidence search',
    deps: params.deps,
  });
  if (authzErr) return authzErr;

  try {
    const fn = params.deps?.evidenceSearch ?? queryEvidenceWithGemini;
    const { workspaceId: _workspaceId, ...payload } = parsed.data;
    const result = await fn(payload);
    return { status: 200, body: { success: true, search: result } };
  } catch (error) {
    return sanitizeAiError(error, 'AI evidence search failed.');
  }
}
