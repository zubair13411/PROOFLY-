import crypto from 'node:crypto';
import { z } from 'zod';
import type { PermissionKey, WorkspaceRole } from '../../types/auth';
import type { UpdateWorkspaceInput, WorkspaceMemberRecord, WorkspaceRecord } from '../../types/workspace';
import { isValidCurrencyCode } from '../../utils/money';
import {
  canAccessWorkspace,
  canManageTargetRole,
  hasPermission,
} from '../../utils/permissions';
import { BLUEPRINT_LIMITS, slugifyWorkspaceName } from '../../utils/transactionValidation';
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
  generateServerSecureToken,
  hashSharePassword,
  hashSha256Hex,
  timingSafeHexEqual,
} from '../sharePassword';
import type { ApiResponsePayload } from './apiHandlers';
import {
  createFirestoreAdminStore,
  type AdminWorkspaceStore,
  type StoredShareLinkInternal,
} from './adminStore';

export interface AdminHandlerDeps {
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  hasCredentials?: () => boolean;
  store?: AdminWorkspaceStore;
  now?: () => Date;
  rateLimiterDeps?: RateLimiterDeps;
}

const WorkspaceIdSchema = z
  .string()
  .min(BLUEPRINT_LIMITS.ID_MIN)
  .max(BLUEPRINT_LIMITS.ID_MAX)
  .regex(BLUEPRINT_LIMITS.ID_PATTERN);

const WorkspaceUpdateSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  updates: z.object({
    name: z.string().min(2).max(100).optional(),
    businessType: z
      .enum([
        'ecommerce',
        'clothing_brand',
        'electronics_retail',
        'distributor',
        'freelancer',
        'agency',
        'other',
      ])
      .optional(),
    industry: z.string().max(80).optional(),
    country: z.string().min(2).max(64).optional(),
    currency: z.string().length(3).optional(),
    timezone: z.string().min(2).max(64).optional(),
    referencePrefix: z.string().min(2).max(8).optional(),
    defaultTransactionCategory: z
      .enum(['physical_goods', 'digital_goods', 'service', 'wholesale', 'other'])
      .optional(),
    aiAutoSuggestEnabled: z.boolean().optional(),
  }),
});

const AssignableRoleEnum = z.enum([
  'admin',
  'manager',
  'analyst',
  'contributor',
  'member',
  'viewer',
]);

const CreateInviteSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  email: z.string().email().max(254),
  role: AssignableRoleEnum,
  expiresInDays: z.number().int().min(1).max(30).optional().default(7),
});

const InviteActionSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  invitationId: WorkspaceIdSchema,
});

const AcceptInviteSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  invitationId: WorkspaceIdSchema,
  token: z.string().min(16).max(256).regex(/^[a-fA-F0-9]+$/),
  displayName: z.string().max(80).optional(),
});

const UpdateMemberRoleSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  targetUid: z.string().min(6).max(128),
  newRole: AssignableRoleEnum,
});

const UpdateMemberStatusSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  targetUid: z.string().min(6).max(128),
  action: z.enum(['suspend', 'reactivate', 'remove']),
});

const LeaveWorkspaceSchema = z.object({
  workspaceId: WorkspaceIdSchema,
});

const TransferOwnershipSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  newOwnerUid: z.string().min(6).max(128),
  confirmationText: z.string().min(2).max(100),
});

const CreateShareSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  resourceType: z.enum(['bundle', 'transaction', 'evidence', 'report', 'dispute_packet']),
  resourceIds: z.array(WorkspaceIdSchema).min(1).max(25),
  title: z.string().min(1).max(120),
  description: z.string().max(500).optional(),
  expiresInDays: z.number().int().min(1).max(90).optional().default(7),
  maxUses: z.number().int().min(1).max(1000).optional().default(25),
  allowDownload: z.boolean().optional().default(false),
  redactedOnly: z.boolean().optional().default(false),
  recipientEmail: z.string().email().max(254).optional().or(z.literal('')),
  password: z.string().min(6).max(128).optional().or(z.literal('')),
});

const ShareActionSchema = z.object({
  workspaceId: WorkspaceIdSchema,
  shareId: WorkspaceIdSchema,
});

async function verifyAdminCaller(params: {
  authHeader: string | undefined;
  deps?: AdminHandlerDeps;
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
          error: 'Verified email address required for workspace administration.',
          code: 'EMAIL_NOT_VERIFIED',
        },
      },
    };
  }

  return { ok: true, caller };
}

async function authorizeAdminCall(params: {
  caller: VerifiedCaller;
  workspaceId: string;
  requiredPermission: PermissionKey;
  action: string;
  deps?: AdminHandlerDeps;
}): Promise<
  | {
      ok: true;
      caller: VerifiedCaller;
      workspace: WorkspaceRecord;
      member: WorkspaceMemberRecord;
      store: AdminWorkspaceStore;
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
            'Server-enforced admin and audit operations require Firebase Admin SDK IAM credentials.',
          code: 'ADMIN_CREDENTIALS_REQUIRED',
        },
      },
    };
  }

  const store = params.deps?.store ?? createFirestoreAdminStore();
  const [workspace, member] = await Promise.all([
    store.getWorkspace(params.workspaceId),
    store.getMember(params.workspaceId, caller.uid),
  ]);

  if (!workspace || workspace.status !== 'active') {
    return {
      ok: false,
      error: {
        status: 403,
        body: { error: 'Workspace does not exist or is not active.', code: 'WORKSPACE_INACTIVE' },
      },
    };
  }

  if (!member || !canAccessWorkspace(workspace.status, member.status)) {
    try {
      await store.appendAuditLog({
        workspaceId: params.workspaceId,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorName: caller.email || caller.uid,
        actorRole: member?.role ?? 'system',
        action: 'authz.access_denied',
        category: 'security',
        targetType: 'workspace',
        targetId: params.workspaceId,
        outcome: 'denied',
        summary: `Denied non-active member attempt for action ${params.action}.`,
        metadata: { attemptedAction: params.action },
      });
    } catch {
      // ignore audit side-failure
    }
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Active membership in this workspace is required.',
          code: 'WORKSPACE_MEMBERSHIP_DENIED',
        },
      },
    };
  }

  if (!hasPermission(member.role, params.requiredPermission)) {
    try {
      await store.appendAuditLog({
        workspaceId: params.workspaceId,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorName: member.displayName || caller.email || caller.uid,
        actorRole: member.role,
        action: 'authz.access_denied',
        category: 'security',
        targetType: 'permission',
        targetId: params.requiredPermission,
        outcome: 'denied',
        summary: `Role '${member.role}' denied permission '${params.requiredPermission}' for ${params.action}.`,
        metadata: { attemptedAction: params.action, requiredPermission: params.requiredPermission },
      });
    } catch {
      // ignore
    }
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: `Permission denied: role '${member.role}' lacks '${params.requiredPermission}'.`,
          code: 'INSUFFICIENT_ROLE_PERMISSION',
        },
      },
    };
  }

  return { ok: true, caller, workspace, member, store };
}

function projectSafeShareLink(share: StoredShareLinkInternal) {
  const { passwordHash: _passwordHash, tokenHash: _tokenHash, ...rest } = share;
  return {
    ...rest,
    requiresPassword: Boolean(share.passwordHash || share.requiresPassword),
  };
}

export async function handleAdminUpdateWorkspace(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = WorkspaceUpdateSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid workspace update payload.', code: 'INVALID_WORKSPACE_PAYLOAD' },
    };
  }

  const { workspaceId, updates } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'workspace:update',
    action: 'workspace.settings_updated',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const patch: Partial<WorkspaceRecord> = {};
  if (updates.name !== undefined) {
    const clean = updates.name.trim();
    if (clean.length < 2 || clean.length > 100) {
      return { status: 400, body: { error: 'Workspace name must be 2–100 characters.' } };
    }
    patch.name = clean;
    patch.slug = slugifyWorkspaceName(clean);
  }
  if (updates.currency !== undefined) {
    const code = updates.currency.trim().toUpperCase();
    if (!isValidCurrencyCode(code)) {
      return { status: 400, body: { error: `Unsupported ISO currency code: ${code}` } };
    }
    patch.currency = code;
  }
  if (updates.referencePrefix !== undefined) {
    const prefix = updates.referencePrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (prefix.length < 2 || prefix.length > 8) {
      return { status: 400, body: { error: 'Reference prefix must be 2–8 alphanumeric chars.' } };
    }
    patch.referencePrefix = prefix;
  }
  if (updates.businessType !== undefined) patch.businessType = updates.businessType;
  if (updates.industry !== undefined) patch.industry = updates.industry.trim().slice(0, 80);
  if (updates.country !== undefined) patch.country = updates.country.trim().slice(0, 64);
  if (updates.timezone !== undefined) patch.timezone = updates.timezone.trim().slice(0, 64);
  if (updates.defaultTransactionCategory !== undefined) {
    patch.defaultTransactionCategory = updates.defaultTransactionCategory;
  }
  if (updates.aiAutoSuggestEnabled !== undefined) {
    patch.aiAutoSuggestEnabled = Boolean(updates.aiAutoSuggestEnabled);
  }

  const updated = await authz.store.updateWorkspaceSettings({
    workspaceId,
    patch,
    actorUid: authz.caller.uid,
    actorName: authz.member.displayName,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'workspace.settings_updated',
      category: 'workspace',
      targetType: 'workspace',
      targetId: workspaceId,
      targetLabel: patch.name || authz.workspace.name,
      outcome: 'success',
      summary: `Updated workspace configuration (${Object.keys(patch).join(', ') || 'settings'}).`,
      metadata: { changedFields: Object.keys(patch).join(', ') },
    },
  });

  return { status: 200, body: { workspace: updated } };
}

export async function handleAdminListMembers(params: {
  authHeader: string | undefined;
  query: Record<string, string | undefined>;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const wsCheck = WorkspaceIdSchema.safeParse(params.query.workspaceId);
  if (!wsCheck.success) {
    return { status: 400, body: { error: 'Invalid workspaceId parameter.' } };
  }
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId: wsCheck.data,
    requiredPermission: 'members:read',
    action: 'members.list',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const members = await authz.store.listMembers(wsCheck.data);
  return {
    status: 200,
    body: {
      ownerUid: authz.workspace.ownerUid,
      members,
    },
  };
}

export async function handleAdminListInvitations(params: {
  authHeader: string | undefined;
  query: Record<string, string | undefined>;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const wsCheck = WorkspaceIdSchema.safeParse(params.query.workspaceId);
  if (!wsCheck.success) {
    return { status: 400, body: { error: 'Invalid workspaceId parameter.' } };
  }
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId: wsCheck.data,
    requiredPermission: 'members:invite',
    action: 'invitation.list',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const nowMs = (params.deps?.now ?? (() => new Date()))().getTime();
  const invitations = (await authz.store.listInvitations(wsCheck.data)).map((inv) => {
    const { tokenHash: _hash, ...safe } = inv;
    const effectiveStatus =
      inv.status === 'pending' && new Date(inv.expiresAt).getTime() <= nowMs
        ? ('expired' as const)
        : inv.status;
    return { ...safe, status: effectiveStatus };
  });
  return { status: 200, body: { invitations } };
}

export async function handleAdminCreateInvitation(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = CreateInviteSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid invitation parameters.' } };
  }
  const { workspaceId, email, role, expiresInDays } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'members:invite',
    action: 'invitation.created',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: authz.caller.uid,
        routeKey: '/api/admin/invitations/create',
        maxRequests: 20,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return { status: 503, body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' } };
  }
  if (!rate.allowed) {
    return { status: 429, body: { error: 'Invitation rate limit exceeded. Wait a minute.' } };
  }

  const cleanEmail = email.trim().toLowerCase();
  const [members, invitations] = await Promise.all([
    authz.store.listMembers(workspaceId),
    authz.store.listInvitations(workspaceId),
  ]);

  const activeMember = members.find(
    (m) => m.email.trim().toLowerCase() === cleanEmail && m.status === 'active'
  );
  if (activeMember) {
    return {
      status: 409,
      body: { error: `${cleanEmail} is already an active member of this workspace.` },
    };
  }

  const nowDate = (params.deps?.now ?? (() => new Date()))();
  const duplicatePending = invitations.find(
    (inv) =>
      inv.email.trim().toLowerCase() === cleanEmail &&
      inv.status === 'pending' &&
      new Date(inv.expiresAt).getTime() > nowDate.getTime()
  );
  if (duplicatePending) {
    return {
      status: 409,
      body: {
        error: `An active pending invitation already exists for ${cleanEmail}. Revoke or resend the existing invitation.`,
        code: 'DUPLICATE_PENDING_INVITATION',
      },
    };
  }

  const { plainToken, tokenHash } = generateServerSecureToken();
  const invitationId = `inv_${crypto.randomBytes(12).toString('hex')}`;
  const expiresAt = new Date(
    nowDate.getTime() + expiresInDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const created = await authz.store.createInvitation({
    invitation: {
      id: invitationId,
      workspaceId,
      workspaceName: authz.workspace.name,
      workspaceSlug: authz.workspace.slug,
      email: cleanEmail,
      role,
      tokenHash,
      status: 'pending',
      invitedBy: authz.caller.uid,
      invitedByName: authz.member.displayName,
      expiresAt,
    },
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'invitation.created',
      category: 'invitation',
      targetType: 'invitation',
      targetId: invitationId,
      targetLabel: cleanEmail,
      outcome: 'success',
      summary: `Created ${role} invitation for ${cleanEmail} (manual link sharing).`,
      metadata: { invitedEmail: cleanEmail, assignedRole: role, expiresAt },
    },
  });

  const { tokenHash: _omitHash, ...safeInv } = created;
  return {
    status: 201,
    body: {
      invitation: safeInv,
      plainToken,
      deliveryMethod: 'copy_link',
    },
  };
}

export async function handleAdminResendInvitation(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = InviteActionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid invitation resend payload.' } };
  }
  const { workspaceId, invitationId } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'members:invite',
    action: 'invitation.resent',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: authz.caller.uid,
        routeKey: '/api/admin/invitations/resend',
        maxRequests: 15,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return { status: 503, body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' } };
  }
  if (!rate.allowed) {
    return { status: 429, body: { error: 'Too many resend attempts. Wait a minute.' } };
  }

  const existing = await authz.store.getInvitation(workspaceId, invitationId);
  if (!existing || existing.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Invitation not found in this workspace.' } };
  }
  if (existing.status === 'accepted' || existing.status === 'revoked') {
    return {
      status: 409,
      body: { error: `Cannot resend an invitation that was already ${existing.status}.` },
    };
  }

  const { plainToken, tokenHash } = generateServerSecureToken();
  const nowDate = (params.deps?.now ?? (() => new Date()))();
  const expiresAt = new Date(nowDate.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();

  const updated = await authz.store.resendInvitation({
    workspaceId,
    invitationId,
    tokenHash,
    expiresAt,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'invitation.resent',
      category: 'invitation',
      targetType: 'invitation',
      targetId: invitationId,
      targetLabel: existing.email,
      outcome: 'success',
      summary: `Rotated cryptographic token and extended expiry for ${existing.email}.`,
      metadata: { invitedEmail: existing.email, role: existing.role, expiresAt },
    },
  });

  const { tokenHash: _omitHash, ...safeInv } = updated;
  return {
    status: 200,
    body: {
      invitation: safeInv,
      plainToken,
      deliveryMethod: 'copy_link',
    },
  };
}

export async function handleAdminRevokeInvitation(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = InviteActionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid invitation revoke payload.' } };
  }
  const { workspaceId, invitationId } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'members:invite',
    action: 'invitation.revoked',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const existing = await authz.store.getInvitation(workspaceId, invitationId);
  if (!existing || existing.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Invitation not found in this workspace.' } };
  }
  if (existing.status !== 'pending') {
    return { status: 409, body: { error: `Invitation is already ${existing.status}.` } };
  }

  await authz.store.revokeInvitation({
    workspaceId,
    invitationId,
    actorUid: authz.caller.uid,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'invitation.revoked',
      category: 'invitation',
      targetType: 'invitation',
      targetId: invitationId,
      targetLabel: existing.email,
      outcome: 'success',
      summary: `Revoked pending invitation for ${existing.email}.`,
      metadata: { invitedEmail: existing.email, role: existing.role },
    },
  });

  return { status: 200, body: { revoked: true, invitationId } };
}

export async function handleAdminAcceptInvitation(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
  let caller: VerifiedCaller;
  try {
    caller = await verifyFn(params.authHeader);
  } catch {
    return { status: 401, body: { error: 'Sign in with Firebase Auth to accept an invitation.' } };
  }
  if (!caller.emailVerified || !caller.email) {
    return {
      status: 403,
      body: { error: 'Verified email address required before accepting workspace invitations.' },
    };
  }

  const parsed = AcceptInviteSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid invitation acceptance parameters.' } };
  }
  const { workspaceId, invitationId, token, displayName } = parsed.data;

  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: caller.uid,
        routeKey: '/api/admin/invitations/accept',
        maxRequests: 10,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return { status: 503, body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' } };
  }
  if (!rate.allowed) {
    return { status: 429, body: { error: 'Too many acceptance attempts. Wait a minute.' } };
  }

  const hasCreds = params.deps?.hasCredentials ?? hasFirestoreAdminCredentials;
  if (!params.deps?.store && !hasCreds()) {
    return {
      status: 503,
      body: {
        error: 'Server invitation verification requires Firebase Admin SDK IAM credentials.',
        code: 'ADMIN_CREDENTIALS_REQUIRED',
      },
    };
  }

  const store = params.deps?.store ?? createFirestoreAdminStore();
  const inv = await store.getInvitation(workspaceId, invitationId);
  if (!inv || inv.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Invitation not found for this workspace.' } };
  }

  const presentedHash = hashSha256Hex(token);
  if (!timingSafeHexEqual(presentedHash, inv.tokenHash)) {
    try {
      await store.appendAuditLog({
        workspaceId,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorName: caller.email,
        actorRole: 'system',
        action: 'invitation.rejected',
        category: 'security',
        targetType: 'invitation',
        targetId: invitationId,
        outcome: 'denied',
        summary: `Rejected invitation acceptance due to invalid security token.`,
      });
    } catch {
      // ignore
    }
    return { status: 403, body: { error: 'Invalid invitation security token.' } };
  }

  if (inv.email.trim().toLowerCase() !== caller.email.trim().toLowerCase()) {
    try {
      await store.appendAuditLog({
        workspaceId,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorName: caller.email,
        actorRole: 'system',
        action: 'invitation.rejected',
        category: 'security',
        targetType: 'invitation',
        targetId: invitationId,
        outcome: 'denied',
        summary: `Rejected invitation acceptance because authenticated email did not match invited address.`,
      });
    } catch {
      // ignore
    }
    return {
      status: 403,
      body: { error: 'Your verified email address does not match the invited recipient email.' },
    };
  }

  try {
    const res = await store.acceptInvitation({
      workspaceId,
      invitationId,
      actorUid: caller.uid,
      actorEmail: caller.email,
      actorDisplayName: displayName || caller.email.split('@')[0] || 'Member',
      auditInput: {
        workspaceId,
        actorUid: caller.uid,
        actorEmail: caller.email,
        actorName: displayName || caller.email,
        actorRole: inv.role,
        action: 'invitation.accepted',
        category: 'invitation',
        targetType: 'member',
        targetId: caller.uid,
        targetLabel: caller.email,
        outcome: 'success',
        summary: `${caller.email} accepted invitation ${invitationId} and joined as ${inv.role}.`,
        metadata: { invitationId, role: inv.role },
      },
    });
    return { status: 200, body: res };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Unable to accept invitation.';
    if (msg.startsWith('EXPIRED:')) return { status: 410, body: { error: msg.slice(8).trim() } };
    if (msg.startsWith('CONFLICT:')) return { status: 409, body: { error: msg.slice(9).trim() } };
    if (msg.startsWith('FORBIDDEN:')) return { status: 403, body: { error: msg.slice(10).trim() } };
    if (msg.startsWith('NOT_FOUND:')) return { status: 404, body: { error: msg.slice(10).trim() } };
    return { status: 400, body: { error: msg } };
  }
}

export async function handleAdminUpdateMemberRole(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = UpdateMemberRoleSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid role update parameters.' } };
  }
  const { workspaceId, targetUid, newRole } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'members:update_role',
    action: 'member.role_updated',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const target = await authz.store.getMember(workspaceId, targetUid);
  if (!target || target.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Member not found in this workspace.' } };
  }

  const check = canManageTargetRole({
    actorRole: authz.member.role,
    actorUid: authz.caller.uid,
    targetCurrentRole: target.role,
    targetNewRole: newRole as WorkspaceRole,
    targetUid,
    ownerUid: authz.workspace.ownerUid,
  });
  if (!check.allowed) {
    return { status: 403, body: { error: check.reason ?? 'Role update denied.' } };
  }

  await authz.store.updateMemberRole({
    workspaceId,
    targetUid,
    newRole,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'member.role_updated',
      category: 'team',
      targetType: 'member',
      targetId: targetUid,
      targetLabel: target.email,
      outcome: 'success',
      summary: `Changed role for ${target.displayName} from ${target.role} to ${newRole}.`,
      metadata: { priorRole: target.role, newRole, targetEmail: target.email },
    },
  });

  return { status: 200, body: { updated: true, targetUid, role: newRole } };
}

export async function handleAdminUpdateMemberStatus(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = UpdateMemberStatusSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid member status action.' } };
  }
  const { workspaceId, targetUid, action } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'members:remove',
    action: `member.${action}`,
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const target = await authz.store.getMember(workspaceId, targetUid);
  if (!target || target.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Member not found in this workspace.' } };
  }

  const check = canManageTargetRole({
    actorRole: authz.member.role,
    actorUid: authz.caller.uid,
    targetCurrentRole: target.role,
    targetUid,
    ownerUid: authz.workspace.ownerUid,
  });
  if (!check.allowed) {
    return { status: 403, body: { error: check.reason ?? 'Action denied.' } };
  }

  const nextStatus =
    action === 'suspend' ? 'suspended' : action === 'remove' ? 'removed' : 'active';
  const auditAction =
    action === 'suspend'
      ? 'member.suspended'
      : action === 'remove'
        ? 'member.removed'
        : 'member.reactivated';

  await authz.store.updateMemberStatus({
    workspaceId,
    targetUid,
    status: nextStatus,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: auditAction,
      category: 'team',
      targetType: 'member',
      targetId: targetUid,
      targetLabel: target.email,
      outcome: 'success',
      summary: `Set membership status for ${target.displayName} (${target.email}) to ${nextStatus}.`,
      metadata: { priorStatus: target.status, nextStatus, targetEmail: target.email },
    },
  });

  return { status: 200, body: { updated: true, targetUid, status: nextStatus } };
}

export async function handleAdminLeaveWorkspace(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = LeaveWorkspaceSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid leave workspace payload.' } };
  }
  const { workspaceId } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'workspace:read',
    action: 'member.left',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  if (authz.caller.uid === authz.workspace.ownerUid || authz.member.role === 'owner') {
    return {
      status: 403,
      body: {
        error: 'The primary workspace owner cannot leave without transferring ownership first.',
        code: 'FINAL_OWNER_PROTECTED',
      },
    };
  }

  await authz.store.updateMemberStatus({
    workspaceId,
    targetUid: authz.caller.uid,
    status: 'removed',
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'member.left',
      category: 'team',
      targetType: 'member',
      targetId: authz.caller.uid,
      targetLabel: authz.member.email,
      outcome: 'success',
      summary: `${authz.member.displayName} voluntarily left workspace ${authz.workspace.name}.`,
      metadata: { previousRole: authz.member.role },
    },
  });

  return { status: 200, body: { left: true, workspaceId } };
}

export async function handleAdminTransferOwnership(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = TransferOwnershipSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid ownership transfer parameters.' } };
  }
  const { workspaceId, newOwnerUid, confirmationText } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'workspace:transfer_ownership',
    action: 'workspace.ownership_transferred',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  if (authz.workspace.ownerUid !== authz.caller.uid) {
    return {
      status: 403,
      body: { error: 'Only the current primary owner may transfer workspace ownership.' },
    };
  }

  const trimmedConfirm = confirmationText.trim();
  if (trimmedConfirm !== 'TRANSFER' && trimmedConfirm !== authz.workspace.name) {
    return {
      status: 400,
      body: {
        error: `Confirmation mismatch. Enter "${authz.workspace.name}" or "TRANSFER" to confirm.`,
      },
    };
  }

  if (newOwnerUid === authz.caller.uid) {
    return { status: 400, body: { error: 'You are already the workspace owner.' } };
  }

  const target = await authz.store.getMember(workspaceId, newOwnerUid);
  if (!target || target.workspaceId !== workspaceId || target.status !== 'active') {
    return {
      status: 400,
      body: { error: 'Target recipient must be an active member of this workspace.' },
    };
  }

  try {
    await authz.store.transferOwnership({
      workspaceId,
      currentOwnerUid: authz.caller.uid,
      newOwnerUid,
      auditInput: {
        workspaceId,
        actorUid: authz.caller.uid,
        actorEmail: authz.caller.email,
        actorName: authz.member.displayName,
        actorRole: authz.member.role,
        action: 'workspace.ownership_transferred',
        category: 'workspace',
        targetType: 'workspace',
        targetId: workspaceId,
        targetLabel: target.email,
        outcome: 'success',
        summary: `Transferred workspace ownership from ${authz.member.email} to ${target.email}.`,
        metadata: {
          priorOwnerUid: authz.caller.uid,
          newOwnerUid,
          newOwnerEmail: target.email,
        },
      },
    });
    return { status: 200, body: { transferred: true, newOwnerUid } };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Ownership transfer failed.';
    if (msg.startsWith('CONFLICT:')) return { status: 409, body: { error: msg.slice(9).trim() } };
    if (msg.startsWith('NOT_FOUND:')) return { status: 404, body: { error: msg.slice(10).trim() } };
    return { status: 500, body: { error: 'Unable to complete atomic ownership transfer.' } };
  }
}

export async function handleAdminListShares(params: {
  authHeader: string | undefined;
  query: Record<string, string | undefined>;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const wsCheck = WorkspaceIdSchema.safeParse(params.query.workspaceId);
  if (!wsCheck.success) {
    return { status: 400, body: { error: 'Invalid workspaceId parameter.' } };
  }
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId: wsCheck.data,
    requiredPermission: 'shares:read',
    action: 'share.list',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const shares = await authz.store.listShareLinks(wsCheck.data);
  return {
    status: 200,
    body: {
      shares: shares.map(projectSafeShareLink),
    },
  };
}

export async function handleAdminCreateShare(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  clientIp?: string | null;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = CreateShareSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid share link parameters.',
        issues: parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })),
      },
    };
  }
  const data = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId: data.workspaceId,
    requiredPermission: 'shares:create',
    action: 'share.created',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        verifiedUid: authz.caller.uid,
        routeKey: '/api/admin/shares/create',
        maxRequests: 25,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return { status: 503, body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' } };
  }
  if (!rate.allowed) {
    return { status: 429, body: { error: 'Share creation rate limit exceeded.' } };
  }

  const uniqueResourceIds = Array.from(new Set(data.resourceIds));
  for (const resId of uniqueResourceIds) {
    const exists = await authz.store.verifyScopedResourceExists(
      data.workspaceId,
      data.resourceType,
      resId
    );
    if (!exists) {
      return {
        status: 404,
        body: {
          error: `Selected resource '${resId}' does not exist or is archived in this workspace.`,
          code: 'RESOURCE_NOT_SHAREABLE',
        },
      };
    }
  }

  const { plainToken, tokenHash } = generateServerSecureToken();
  const shareId = `share_${crypto.randomBytes(12).toString('hex')}`;
  const nowDate = (params.deps?.now ?? (() => new Date()))();
  const expiresAt = new Date(
    nowDate.getTime() + data.expiresInDays * 24 * 60 * 60 * 1000
  ).toISOString();

  const cleanRecipient = data.recipientEmail?.trim().toLowerCase() || null;
  const passwordHash = data.password?.trim() ? hashSharePassword(data.password.trim()) : null;

  const created = await authz.store.createShareLink({
    share: {
      id: shareId,
      workspaceId: data.workspaceId,
      resourceType: data.resourceType,
      resourceIds: uniqueResourceIds,
      title: data.title.trim().slice(0, 120) || 'Shared PROOFLY Record',
      ...(data.description?.trim() ? { description: data.description.trim().slice(0, 500) } : {}),
      tokenHash,
      passwordHash,
      requiresPassword: Boolean(passwordHash),
      recipientEmail: cleanRecipient,
      expiresAt,
      maxUses: data.maxUses,
      useCount: 0,
      isRevoked: false,
      allowDownload: data.allowDownload,
      redactedOnly: Boolean(data.redactedOnly),
      createdBy: authz.caller.uid,
      createdByName: authz.member.displayName,
    },
    auditInput: {
      workspaceId: data.workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'share.created',
      category: 'sharing',
      targetType: 'share',
      targetId: shareId,
      targetLabel: data.title.trim().slice(0, 120),
      outcome: 'success',
      summary: `Created scoped ${data.resourceType} share (${uniqueResourceIds.length} resource(s), expires ${expiresAt.slice(0, 10)}${data.redactedOnly ? ', redacted-only restricted' : ''}).`,
      metadata: {
        resourceType: data.resourceType,
        resourceCount: uniqueResourceIds.length,
        allowDownload: data.allowDownload,
        redactedOnly: Boolean(data.redactedOnly),
        passwordProtected: Boolean(passwordHash),
        recipientRestricted: Boolean(cleanRecipient),
        maxUses: data.maxUses,
      },
    },
  });

  return {
    status: 201,
    body: {
      share: projectSafeShareLink(created),
      plainToken,
    },
  };
}

export async function handleAdminRevokeShare(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const parsed = ShareActionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return { status: 400, body: { error: 'Invalid share revocation parameters.' } };
  }
  const { workspaceId, shareId } = parsed.data;
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'shares:revoke',
    action: 'share.revoked',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const existing = await authz.store.getShareLink(workspaceId, shareId);
  if (!existing || existing.workspaceId !== workspaceId) {
    return { status: 404, body: { error: 'Share link not found in this workspace.' } };
  }
  if (existing.isRevoked) {
    return { status: 200, body: { revoked: true, shareId } };
  }

  await authz.store.revokeShareLink({
    workspaceId,
    shareId,
    actorUid: authz.caller.uid,
    auditInput: {
      workspaceId,
      actorUid: authz.caller.uid,
      actorEmail: authz.caller.email,
      actorName: authz.member.displayName,
      actorRole: authz.member.role,
      action: 'share.revoked',
      category: 'sharing',
      targetType: 'share',
      targetId: shareId,
      targetLabel: existing.title,
      outcome: 'success',
      summary: `Revoked external share "${existing.title}".`,
      metadata: { resourceType: existing.resourceType },
    },
  });

  return { status: 200, body: { revoked: true, shareId } };
}

export async function handleAdminListAuditLogs(params: {
  authHeader: string | undefined;
  query: Record<string, string | undefined>;
  deps?: AdminHandlerDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyAdminCaller({ authHeader: params.authHeader, deps: params.deps });
  if (!callerCheck.ok) return callerCheck.error;

  const wsCheck = WorkspaceIdSchema.safeParse(params.query.workspaceId);
  if (!wsCheck.success) {
    return { status: 400, body: { error: 'Invalid workspaceId parameter.' } };
  }
  const authz = await authorizeAdminCall({
    caller: callerCheck.caller,
    workspaceId: wsCheck.data,
    requiredPermission: 'audit:read',
    action: 'audit.list',
    deps: params.deps,
  });
  if (!authz.ok) return authz.error;

  const limitNum = Number(params.query.limit ?? 100);
  const logs = await authz.store.listAuditLogs({
    workspaceId: wsCheck.data,
    limitCount: Number.isFinite(limitNum) ? limitNum : 100,
  });

  return {
    status: 200,
    body: { logs },
  };
}
