import { z } from 'zod';
import { canAccessWorkspace, hasPermission } from '../../utils/permissions';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import {
  compareVaultToWorkspaceManifest,
  createAdminEvidenceManifestStore,
  createWorkspaceEvidenceManifest,
  exportWorkspaceManifestPackage,
  getWorkspaceManifestProof,
  ManifestServiceError,
  serverSha256Hex,
  verifyWorkspaceEvidenceManifest,
  type EvidenceManifestStore,
  type ManifestMemberDoc,
  type ManifestWorkspaceDoc,
} from '../evidenceManifestService';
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
import type { ApiResponsePayload } from './apiHandlers';
import type { Sha256HexFn } from '../../types/evidenceManifest';

export interface EvidenceManifestHandlerDeps {
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  hasCredentials?: () => boolean;
  store?: EvidenceManifestStore;
  now?: () => Date;
  generateId?: (prefix: string) => string;
  sha256Fn?: Sha256HexFn;
  rateLimiterDeps?: RateLimiterDeps;
}

const WorkspaceIdSchema = z
  .string()
  .min(BLUEPRINT_LIMITS.ID_MIN)
  .max(BLUEPRINT_LIMITS.ID_MAX)
  .regex(BLUEPRINT_LIMITS.ID_PATTERN);

const ManifestIdSchema = z
  .string()
  .min(4)
  .max(80)
  .regex(/^[a-zA-Z0-9_-]+$/);

const EvidenceIdSchema = z
  .string()
  .min(3)
  .max(128)
  .regex(/^[a-zA-Z0-9_-]+$/);

const ListManifestsQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  limit: z.coerce.number().int().min(1).max(100).optional().default(25),
});

const CreateManifestBodySchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    includesArchived: z.boolean().optional().default(true),
    clientRequestId: z
      .string()
      .min(8)
      .max(80)
      .regex(/^[a-zA-Z0-9_-]+$/)
      .optional(),
    label: z.string().max(100).optional(),
    notes: z.string().max(500).optional(),
  })
  .strict();

const ManifestDetailQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  manifestId: ManifestIdSchema,
  includeLeaves: z
    .enum(['true', 'false', '1', '0'])
    .optional()
    .default('true'),
});

const ManifestActionBodySchema = z
  .object({
    workspaceId: WorkspaceIdSchema,
    manifestId: ManifestIdSchema,
  })
  .strict();

const ManifestProofQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  manifestId: ManifestIdSchema,
  evidenceId: EvidenceIdSchema,
});

const ManifestExportQuerySchema = z.object({
  workspaceId: WorkspaceIdSchema,
  manifestId: ManifestIdSchema,
});

async function verifyManifestCaller(params: {
  authHeader: string | undefined;
  deps?: EvidenceManifestHandlerDeps;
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
          error: 'Verified email address is required to access evidence integrity manifests.',
          code: 'EMAIL_NOT_VERIFIED',
        },
      },
    };
  }

  return { ok: true, caller };
}

async function checkManifestRateLimit(params: {
  callerUid: string;
  clientIp?: string | null;
  routeKey: string;
  maxRequests: number;
  deps?: EvidenceManifestHandlerDeps;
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
        error: 'Too many integrity manifest requests. Please wait a minute and retry.',
        code: 'RATE_LIMIT_EXCEEDED',
      },
    };
  }

  return null;
}

async function authorizeManifestWorkspace(params: {
  caller: VerifiedCaller;
  workspaceId: string;
  mode: 'read' | 'create';
  deps?: EvidenceManifestHandlerDeps;
}): Promise<
  | {
      ok: true;
      caller: VerifiedCaller;
      workspace: ManifestWorkspaceDoc;
      member: ManifestMemberDoc;
      store: EvidenceManifestStore;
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
          error:
            'Evidence integrity manifest operations require Firebase Admin SDK IAM credentials.',
          code: 'ADMIN_CREDENTIALS_REQUIRED',
        },
      },
    };
  }

  const store = params.deps?.store ?? createAdminEvidenceManifestStore();
  let workspace: ManifestWorkspaceDoc | null;
  let member: ManifestMemberDoc | null;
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
          error: 'Unable to verify workspace membership for manifest access.',
          code: 'LEDGER_STORE_UNAVAILABLE',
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

  const canRead =
    hasPermission(member.role, 'integrity:read') && hasPermission(member.role, 'evidence:read');
  const canCreate =
    canRead &&
    hasPermission(member.role, 'integrity:recheck') &&
    hasPermission(member.role, 'evidence:recheck_integrity');

  if (params.mode === 'read' && !canRead) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Your workspace role does not permit viewing integrity manifests.',
          code: 'INSUFFICIENT_PERMISSIONS',
        },
      },
    };
  }

  if (params.mode === 'create' && !canCreate) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error:
            'Your workspace role does not permit sealing new tamper-evident integrity manifests.',
          code: 'INSUFFICIENT_PERMISSIONS',
        },
      },
    };
  }

  return { ok: true, caller, workspace, member, store };
}

function mapServiceErrorToResponse(err: unknown, fallbackMessage: string): ApiResponsePayload {
  if (err instanceof ManifestServiceError) {
    return {
      status: err.statusCode,
      body: {
        error: err.message,
        code: err.code,
        ...(err.details ? { details: err.details } : {}),
      },
    };
  }
  return {
    status: 500,
    body: {
      error: fallbackMessage,
      code: 'MANIFEST_INTERNAL_ERROR',
    },
  };
}

export async function handleListEvidenceManifests(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ListManifestsQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid workspaceId or pagination limit for manifest listing.',
        code: 'INVALID_MANIFEST_QUERY',
      },
    };
  }

  const { workspaceId, limit } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  try {
    const [head, manifests] = await Promise.all([
      authz.store.getChainHead(workspaceId),
      authz.store.listManifests(workspaceId, limit),
    ]);
    return {
      status: 200,
      body: {
        workspaceId,
        head,
        manifests,
      },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to list workspace evidence integrity manifests.');
  }
}

export async function handleCreateEvidenceManifest(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/create',
    maxRequests: 20,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = CreateManifestBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error:
          'Invalid manifest snapshot creation payload. Cryptographic fields and actor identities cannot be client-supplied.',
        code: 'INVALID_CREATE_MANIFEST_PAYLOAD',
      },
    };
  }

  const { workspaceId, includesArchived, clientRequestId, label, notes } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'create',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const actorName =
    authz.member.displayName || authz.caller.email || 'Workspace Operator';

  try {
    const res = await createWorkspaceEvidenceManifest({
      store: authz.store,
      workspaceId,
      actorUid: authz.caller.uid,
      actorName,
      includesArchived,
      clientRequestId,
      label,
      notes,
      now: params.deps?.now,
      generateId: params.deps?.generateId,
      sha256Fn: params.deps?.sha256Fn ?? serverSha256Hex,
    });

    return {
      status: res.idempotentReplay ? 200 : 201,
      body: {
        manifest: res.manifest,
        head: res.head,
        idempotentReplay: res.idempotentReplay,
      },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to create workspace evidence integrity manifest.');
  }
}

export async function handleGetEvidenceManifestDetail(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/detail',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ManifestDetailQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid workspaceId or manifestId parameters.',
        code: 'INVALID_MANIFEST_DETAIL_QUERY',
      },
    };
  }

  const { workspaceId, manifestId, includeLeaves } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  try {
    const manifest = await authz.store.getManifest(workspaceId, manifestId);
    if (!manifest || manifest.workspaceId !== workspaceId) {
      return {
        status: 404,
        body: {
          error: 'Evidence manifest not found in this workspace.',
          code: 'MANIFEST_NOT_FOUND',
        },
      };
    }

    const wantsLeaves = includeLeaves === 'true' || includeLeaves === '1';
    const [head, leafRead] = await Promise.all([
      authz.store.getChainHead(workspaceId),
      wantsLeaves
        ? authz.store.readManifestLeaves(workspaceId, manifestId)
        : Promise.resolve({ leaves: [], truncated: false }),
    ]);

    return {
      status: 200,
      body: {
        manifest,
        head,
        leaves: leafRead.leaves,
        leavesTruncated: leafRead.truncated,
      },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to load evidence manifest details.');
  }
}

export async function handleVerifyEvidenceManifest(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/verify',
    maxRequests: 20,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ManifestActionBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid manifest verification request payload.',
        code: 'INVALID_VERIFY_MANIFEST_PAYLOAD',
      },
    };
  }

  const { workspaceId, manifestId } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  try {
    const [manifest, verification] = await Promise.all([
      authz.store.getManifest(workspaceId, manifestId),
      verifyWorkspaceEvidenceManifest({
        store: authz.store,
        workspaceId,
        manifestId,
        now: params.deps?.now,
        sha256Fn: params.deps?.sha256Fn ?? serverSha256Hex,
      }),
    ]);

    return {
      status: 200,
      body: {
        manifest,
        verification,
      },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to verify evidence manifest.');
  }
}

export async function handleCompareEvidenceManifest(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/compare',
    maxRequests: 20,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ManifestActionBodySchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid manifest comparison request payload.',
        code: 'INVALID_COMPARE_MANIFEST_PAYLOAD',
      },
    };
  }

  const { workspaceId, manifestId } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  try {
    const comparison = await compareVaultToWorkspaceManifest({
      store: authz.store,
      workspaceId,
      manifestId,
      now: params.deps?.now,
      sha256Fn: params.deps?.sha256Fn ?? serverSha256Hex,
    });

    return {
      status: 200,
      body: { comparison },
    };
  } catch (err) {
    return mapServiceErrorToResponse(
      err,
      'Failed to compare evidence manifest against current vault.'
    );
  }
}

export async function handleGetEvidenceMerkleProof(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/proof',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ManifestProofQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid workspaceId, manifestId, or evidenceId parameters.',
        code: 'INVALID_PROOF_QUERY',
      },
    };
  }

  const { workspaceId, manifestId, evidenceId } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  try {
    const proof = await getWorkspaceManifestProof({
      store: authz.store,
      workspaceId,
      manifestId,
      evidenceId,
      sha256Fn: params.deps?.sha256Fn ?? serverSha256Hex,
    });

    return {
      status: 200,
      body: { proof },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to generate Merkle inclusion proof.');
  }
}

export async function handleExportEvidenceManifestPackage(params: {
  authHeader: string | undefined;
  query: unknown;
  clientIp?: string | null;
  deps?: EvidenceManifestHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyManifestCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) return callerCheck.error;

  const rateErr = await checkManifestRateLimit({
    callerUid: callerCheck.caller.uid,
    clientIp: params.clientIp,
    routeKey: '/api/evidence/manifests/export',
    maxRequests: 60,
    deps: params.deps,
  });
  if (rateErr) return rateErr;

  const parsed = ManifestExportQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid workspaceId or manifestId parameters.',
        code: 'INVALID_EXPORT_QUERY',
      },
    };
  }

  const { workspaceId, manifestId } = parsed.data;
  const authz = await authorizeManifestWorkspace({
    caller: callerCheck.caller,
    workspaceId,
    mode: 'read',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const actorName = authz.member.displayName || authz.caller.email || 'Workspace Operator';

  try {
    const pkg = await exportWorkspaceManifestPackage({
      store: authz.store,
      workspaceId,
      manifestId,
      exportedBy: `${actorName} (${authz.caller.uid})`,
      now: params.deps?.now,
    });

    return {
      status: 200,
      body: { package: pkg },
    };
  } catch (err) {
    return mapServiceErrorToResponse(err, 'Failed to export portable verification package.');
  }
}
