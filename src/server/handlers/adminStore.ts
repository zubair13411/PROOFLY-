import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { AuditLogRecord, InvitationRecord, ShareLinkRecord } from '../../types/admin';
import type { WorkspaceRole } from '../../types/auth';
import type {
  UpdateWorkspaceInput,
  WorkspaceMemberRecord,
  WorkspaceMemberStatus,
  WorkspaceRecord,
} from '../../types/workspace';
import { getNamedAdminFirestore } from '../firebaseTokenVerifier';
import { buildAuditLogPayload, type CreateAuditLogInput } from './auditLog';

export interface StoredShareLinkInternal extends ShareLinkRecord {
  tokenHash: string;
  passwordHash?: string | null;
}

export interface AdminWorkspaceStore {
  getWorkspace(workspaceId: string): Promise<WorkspaceRecord | null>;
  updateWorkspaceSettings(params: {
    workspaceId: string;
    patch: Partial<WorkspaceRecord>;
    actorUid: string;
    actorName: string;
    auditInput: CreateAuditLogInput;
  }): Promise<WorkspaceRecord>;
  listMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]>;
  getMember(workspaceId: string, uid: string): Promise<WorkspaceMemberRecord | null>;
  updateMemberRole(params: {
    workspaceId: string;
    targetUid: string;
    newRole: WorkspaceRole;
    auditInput: CreateAuditLogInput;
  }): Promise<void>;
  updateMemberStatus(params: {
    workspaceId: string;
    targetUid: string;
    status: WorkspaceMemberStatus;
    auditInput: CreateAuditLogInput;
  }): Promise<void>;
  transferOwnership(params: {
    workspaceId: string;
    currentOwnerUid: string;
    newOwnerUid: string;
    auditInput: CreateAuditLogInput;
  }): Promise<void>;
  listInvitations(workspaceId: string): Promise<InvitationRecord[]>;
  getInvitation(workspaceId: string, invitationId: string): Promise<InvitationRecord | null>;
  createInvitation(params: {
    invitation: Omit<InvitationRecord, 'createdAt' | 'updatedAt'>;
    auditInput: CreateAuditLogInput;
  }): Promise<InvitationRecord>;
  resendInvitation(params: {
    workspaceId: string;
    invitationId: string;
    tokenHash: string;
    expiresAt: string;
    auditInput: CreateAuditLogInput;
  }): Promise<InvitationRecord>;
  revokeInvitation(params: {
    workspaceId: string;
    invitationId: string;
    actorUid: string;
    auditInput: CreateAuditLogInput;
  }): Promise<void>;
  acceptInvitation(params: {
    workspaceId: string;
    invitationId: string;
    actorUid: string;
    actorEmail: string;
    actorDisplayName: string;
    auditInput: CreateAuditLogInput;
  }): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }>;
  listShareLinks(workspaceId: string): Promise<StoredShareLinkInternal[]>;
  getShareLink(workspaceId: string, shareId: string): Promise<StoredShareLinkInternal | null>;
  verifyScopedResourceExists(
    workspaceId: string,
    resourceType: ShareLinkRecord['resourceType'],
    resourceId: string
  ): Promise<boolean>;
  createShareLink(params: {
    share: Omit<StoredShareLinkInternal, 'createdAt' | 'updatedAt'>;
    auditInput: CreateAuditLogInput;
  }): Promise<StoredShareLinkInternal>;
  revokeShareLink(params: {
    workspaceId: string;
    shareId: string;
    actorUid: string;
    auditInput: CreateAuditLogInput;
  }): Promise<void>;
  appendAuditLog(input: CreateAuditLogInput): Promise<AuditLogRecord>;
  listAuditLogs(params: {
    workspaceId: string;
    limitCount?: number;
  }): Promise<AuditLogRecord[]>;
}

function adminTsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date(0).toISOString();
}

function nullableAdminTsToIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return null;
}

function mapAdminWorkspace(id: string, data: Record<string, unknown>): WorkspaceRecord {
  return {
    id: String(data.id ?? id),
    name: String(data.name ?? ''),
    slug: String(data.slug ?? ''),
    businessType: (data.businessType as WorkspaceRecord['businessType']) ?? 'other',
    industry: typeof data.industry === 'string' ? data.industry : undefined,
    country: String(data.country ?? ''),
    currency: String(data.currency ?? 'USD'),
    timezone: String(data.timezone ?? 'UTC'),
    referencePrefix: String(data.referencePrefix ?? 'TX'),
    defaultTransactionCategory:
      (data.defaultTransactionCategory as WorkspaceRecord['defaultTransactionCategory']) ??
      'physical_goods',
    aiHumanReviewRequired: data.aiHumanReviewRequired !== false,
    aiAutoSuggestEnabled: Boolean(data.aiAutoSuggestEnabled),
    onboardingCompleted: Boolean(data.onboardingCompleted),
    status: data.status === 'suspended' ? 'suspended' : 'active',
    ownerUid: String(data.ownerUid ?? ''),
    createdBy: String(data.createdBy ?? ''),
    createdAt: adminTsToIso(data.createdAt),
    updatedAt: adminTsToIso(data.updatedAt),
  };
}

function mapAdminMember(
  workspaceId: string,
  uid: string,
  data: Record<string, unknown>
): WorkspaceMemberRecord {
  return {
    uid: String(data.uid ?? uid),
    workspaceId: String(data.workspaceId ?? workspaceId),
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    role: (data.role as WorkspaceRole) ?? 'viewer',
    status: (data.status as WorkspaceMemberStatus) ?? 'active',
    invitedBy: typeof data.invitedBy === 'string' ? data.invitedBy : undefined,
    invitationId: typeof data.invitationId === 'string' ? data.invitationId : undefined,
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    lastActiveAt: nullableAdminTsToIso(data.lastActiveAt),
    joinedAt: adminTsToIso(data.joinedAt),
    updatedAt: adminTsToIso(data.updatedAt),
  };
}

function mapAdminInvitation(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): InvitationRecord {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    workspaceName: String(data.workspaceName ?? 'Workspace'),
    workspaceSlug: String(data.workspaceSlug ?? 'workspace'),
    email: String(data.email ?? ''),
    role: (data.role as WorkspaceRole) ?? 'contributor',
    tokenHash: String(data.tokenHash ?? ''),
    status: (data.status as InvitationRecord['status']) ?? 'pending',
    invitedBy: String(data.invitedBy ?? ''),
    invitedByName: String(data.invitedByName ?? 'Admin'),
    expiresAt: adminTsToIso(data.expiresAt),
    acceptedBy: typeof data.acceptedBy === 'string' ? data.acceptedBy : null,
    acceptedAt: nullableAdminTsToIso(data.acceptedAt),
    revokedBy: typeof data.revokedBy === 'string' ? data.revokedBy : null,
    revokedAt: nullableAdminTsToIso(data.revokedAt),
    resentAt: nullableAdminTsToIso(data.resentAt),
    createdAt: adminTsToIso(data.createdAt),
    updatedAt: adminTsToIso(data.updatedAt),
  };
}

function mapAdminShare(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): StoredShareLinkInternal {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    resourceType: (data.resourceType as ShareLinkRecord['resourceType']) ?? 'bundle',
    resourceIds: Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [],
    title: String(data.title ?? 'Shared Resource'),
    description: typeof data.description === 'string' ? data.description : undefined,
    tokenHash: String(data.tokenHash ?? ''),
    passwordHash: typeof data.passwordHash === 'string' ? data.passwordHash : null,
    requiresPassword: Boolean(data.passwordHash || data.requiresPassword),
    recipientEmail: typeof data.recipientEmail === 'string' ? data.recipientEmail : null,
    expiresAt: adminTsToIso(data.expiresAt),
    maxUses: Number(data.maxUses ?? 1),
    useCount: Number(data.useCount ?? 0),
    isRevoked: Boolean(data.isRevoked),
    allowDownload: Boolean(data.allowDownload),
    redactedOnly: Boolean(data.redactedOnly),
    lastAccessedAt: nullableAdminTsToIso(data.lastAccessedAt),
    revokedAt: nullableAdminTsToIso(data.revokedAt),
    revokedBy: typeof data.revokedBy === 'string' ? data.revokedBy : null,
    createdBy: String(data.createdBy ?? ''),
    createdByName: typeof data.createdByName === 'string' ? data.createdByName : undefined,
    createdAt: adminTsToIso(data.createdAt),
    updatedAt: adminTsToIso(data.updatedAt),
  };
}

export function createFirestoreAdminStore(dbArg?: Firestore): AdminWorkspaceStore {
  const db = dbArg ?? getNamedAdminFirestore();

  return {
    async getWorkspace(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      if (!snap.exists) return null;
      return mapAdminWorkspace(snap.id, snap.data() ?? {});
    },

    async updateWorkspaceSettings({ workspaceId, patch, actorUid, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const batch = db.batch();
      const safePatch: Record<string, unknown> = {
        ...patch,
        updatedAt: FieldValue.serverTimestamp(),
      };
      batch.update(wsRef, safePatch);

      if (patch.name && patch.slug) {
        const membersSnap = await wsRef.collection('members').limit(200).get();
        for (const mDoc of membersSnap.docs) {
          batch.update(db.collection('users').doc(mDoc.id).collection('memberships').doc(workspaceId), {
            workspaceName: patch.name,
            workspaceSlug: patch.slug,
            updatedAt: FieldValue.serverTimestamp(),
          });
        }
      }

      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });

      const evtId = `evt_${logPayload.id.slice(4)}`;
      batch.set(wsRef.collection('activityEvents').doc(evtId), {
        id: evtId,
        workspaceId,
        entityType: 'workspace',
        entityId: workspaceId,
        eventType: 'workspace.updated',
        summary: 'Workspace settings updated.',
        actorUid,
        actorName: auditInput.actorName,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
      const reloaded = await wsRef.get();
      return mapAdminWorkspace(reloaded.id, reloaded.data() ?? {});
    },

    async listMembers(workspaceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('members')
        .limit(200)
        .get();
      return snap.docs.map((d) => mapAdminMember(workspaceId, d.id, d.data() ?? {}));
    },

    async getMember(workspaceId, uid) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('members')
        .doc(uid)
        .get();
      if (!snap.exists) return null;
      return mapAdminMember(workspaceId, snap.id, snap.data() ?? {});
    },

    async updateMemberRole({ workspaceId, targetUid, newRole, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const batch = db.batch();
      batch.update(wsRef.collection('members').doc(targetUid), {
        role: newRole,
        updatedAt: FieldValue.serverTimestamp(),
      });
      batch.update(db.collection('users').doc(targetUid).collection('memberships').doc(workspaceId), {
        role: newRole,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    },

    async updateMemberStatus({ workspaceId, targetUid, status, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const batch = db.batch();
      batch.update(wsRef.collection('members').doc(targetUid), {
        status,
        updatedAt: FieldValue.serverTimestamp(),
      });
      batch.update(db.collection('users').doc(targetUid).collection('memberships').doc(workspaceId), {
        status,
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    },

    async transferOwnership({ workspaceId, currentOwnerUid, newOwnerUid, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const oldMemRef = wsRef.collection('members').doc(currentOwnerUid);
      const newMemRef = wsRef.collection('members').doc(newOwnerUid);
      const oldUserMemRef = db
        .collection('users')
        .doc(currentOwnerUid)
        .collection('memberships')
        .doc(workspaceId);
      const newUserMemRef = db
        .collection('users')
        .doc(newOwnerUid)
        .collection('memberships')
        .doc(workspaceId);

      await db.runTransaction(async (tx) => {
        const [wsSnap, oldSnap, newSnap] = await Promise.all([
          tx.get(wsRef),
          tx.get(oldMemRef),
          tx.get(newMemRef),
        ]);
        if (!wsSnap.exists || String(wsSnap.data()?.status) !== 'active') {
          throw new Error('CONFLICT: Workspace is not active.');
        }
        if (String(wsSnap.data()?.ownerUid) !== currentOwnerUid) {
          throw new Error('CONFLICT: Ownership changed concurrently.');
        }
        if (!oldSnap.exists || !newSnap.exists) {
          throw new Error('NOT_FOUND: Owner or target member record missing.');
        }
        if (String(newSnap.data()?.status) !== 'active') {
          throw new Error('CONFLICT: Target member is not active.');
        }

        tx.update(wsRef, {
          ownerUid: newOwnerUid,
          updatedAt: FieldValue.serverTimestamp(),
        });
        tx.update(oldMemRef, { role: 'admin', updatedAt: FieldValue.serverTimestamp() });
        tx.update(oldUserMemRef, { role: 'admin', updatedAt: FieldValue.serverTimestamp() });
        tx.update(newMemRef, { role: 'owner', updatedAt: FieldValue.serverTimestamp() });
        tx.update(newUserMemRef, { role: 'owner', updatedAt: FieldValue.serverTimestamp() });

        const logPayload = buildAuditLogPayload(auditInput);
        tx.set(wsRef.collection('auditLogs').doc(logPayload.id), {
          ...logPayload,
          createdAt: FieldValue.serverTimestamp(),
        });
      });
    },

    async listInvitations(workspaceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('invitations')
        .orderBy('createdAt', 'desc')
        .limit(100)
        .get();
      return snap.docs.map((d) => mapAdminInvitation(workspaceId, d.id, d.data() ?? {}));
    },

    async getInvitation(workspaceId, invitationId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('invitations')
        .doc(invitationId)
        .get();
      if (!snap.exists) return null;
      return mapAdminInvitation(workspaceId, snap.id, snap.data() ?? {});
    },

    async createInvitation({ invitation, auditInput }) {
      const wsRef = db.collection('workspaces').doc(invitation.workspaceId);
      const invRef = wsRef.collection('invitations').doc(invitation.id);
      const expiresDate = new Date(invitation.expiresAt);
      if (!Number.isFinite(expiresDate.getTime())) {
        throw new Error('Invalid invitation expiration date.');
      }
      const batch = db.batch();
      batch.set(invRef, {
        ...invitation,
        expiresAtTimestamp: Timestamp.fromDate(expiresDate),
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      const nowIso = new Date().toISOString();
      return { ...invitation, createdAt: nowIso, updatedAt: nowIso };
    },

    async resendInvitation({ workspaceId, invitationId, tokenHash, expiresAt, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const invRef = wsRef.collection('invitations').doc(invitationId);
      const expiresDate = new Date(expiresAt);
      if (!Number.isFinite(expiresDate.getTime())) {
        throw new Error('Invalid invitation expiration date.');
      }
      const batch = db.batch();
      batch.update(invRef, {
        tokenHash,
        expiresAt,
        expiresAtTimestamp: Timestamp.fromDate(expiresDate),
        status: 'pending',
        resentAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      const reloaded = await invRef.get();
      return mapAdminInvitation(workspaceId, reloaded.id, reloaded.data() ?? {});
    },

    async revokeInvitation({ workspaceId, invitationId, actorUid, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const invRef = wsRef.collection('invitations').doc(invitationId);
      const batch = db.batch();
      batch.update(invRef, {
        status: 'revoked',
        revokedBy: actorUid,
        revokedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    },

    async acceptInvitation({
      workspaceId,
      invitationId,
      actorUid,
      actorEmail,
      actorDisplayName,
      auditInput,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const invRef = wsRef.collection('invitations').doc(invitationId);
      const memberRef = wsRef.collection('members').doc(actorUid);
      const userMembershipRef = db
        .collection('users')
        .doc(actorUid)
        .collection('memberships')
        .doc(workspaceId);

      return db.runTransaction(async (tx) => {
        const [wsSnap, invSnap, existingMemSnap] = await Promise.all([
          tx.get(wsRef),
          tx.get(invRef),
          tx.get(memberRef),
        ]);
        if (!wsSnap.exists || String(wsSnap.data()?.status) !== 'active') {
          throw new Error('FORBIDDEN: Workspace is inactive or unavailable.');
        }
        if (!invSnap.exists) {
          throw new Error('NOT_FOUND: Invitation record not found.');
        }
        const rawInvData = invSnap.data() ?? {};
        const inv = mapAdminInvitation(workspaceId, invSnap.id, rawInvData);
        if (inv.status !== 'pending') {
          throw new Error(`CONFLICT: This invitation has already been ${inv.status}.`);
        }
        const expiresAtMs = new Date(inv.expiresAt).getTime();
        const rawTs = rawInvData.expiresAtTimestamp;
        const tsMs =
          rawTs instanceof Timestamp
            ? rawTs.toDate().getTime()
            : rawTs &&
                typeof rawTs === 'object' &&
                'toDate' in rawTs &&
                typeof (rawTs as { toDate?: unknown }).toDate === 'function'
              ? (rawTs as { toDate: () => Date }).toDate().getTime()
              : null;
        if (
          !Number.isFinite(expiresAtMs) ||
          expiresAtMs <= Date.now() ||
          (tsMs !== null && (!Number.isFinite(tsMs) || tsMs <= Date.now()))
        ) {
          tx.update(invRef, { status: 'expired', updatedAt: FieldValue.serverTimestamp() });
          throw new Error('EXPIRED: This invitation has expired.');
        }
        if (inv.email.trim().toLowerCase() !== actorEmail.trim().toLowerCase()) {
          throw new Error('FORBIDDEN: Verified email does not match the invited address.');
        }
        if (existingMemSnap.exists && String(existingMemSnap.data()?.status) === 'active') {
          throw new Error('CONFLICT: You are already an active member of this workspace.');
        }

        const safeName = actorDisplayName.trim().slice(0, 80) || actorEmail.split('@')[0] || 'Member';
        const displayName = safeName.length >= 2 ? safeName : `${safeName} User`;

        tx.update(invRef, {
          status: 'accepted',
          acceptedBy: actorUid,
          acceptedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(memberRef, {
          uid: actorUid,
          workspaceId,
          email: inv.email,
          displayName,
          role: inv.role,
          status: 'active',
          invitationId,
          ...(inv.invitedBy ? { invitedBy: inv.invitedBy } : {}),
          joinedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        tx.set(userMembershipRef, {
          workspaceId,
          workspaceName: inv.workspaceName,
          workspaceSlug: inv.workspaceSlug,
          role: inv.role,
          status: 'active',
          joinedAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp(),
        });

        const logPayload = buildAuditLogPayload(auditInput);
        tx.set(wsRef.collection('auditLogs').doc(logPayload.id), {
          ...logPayload,
          createdAt: FieldValue.serverTimestamp(),
        });

        return {
          workspaceId,
          workspaceName: inv.workspaceName,
          role: inv.role,
        };
      });
    },

    async listShareLinks(workspaceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('shareLinks')
        .orderBy('createdAt', 'desc')
        .limit(100)
        .get();
      return snap.docs.map((d) => mapAdminShare(workspaceId, d.id, d.data() ?? {}));
    },

    async getShareLink(workspaceId, shareId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('shareLinks')
        .doc(shareId)
        .get();
      if (!snap.exists) return null;
      return mapAdminShare(workspaceId, snap.id, snap.data() ?? {});
    },

    async verifyScopedResourceExists(workspaceId, resourceType, resourceId) {
      const colName =
        resourceType === 'transaction' || resourceType === 'dispute_packet'
          ? 'transactions'
          : resourceType === 'report'
            ? 'reports'
            : 'evidence';
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection(colName)
        .doc(resourceId)
        .get();
      if (!snap.exists) return false;
      const d = snap.data() ?? {};
      if (String(d.workspaceId ?? workspaceId) !== workspaceId) return false;
      if (Boolean(d.isArchived)) return false;
      return true;
    },

    async createShareLink({ share, auditInput }) {
      const wsRef = db.collection('workspaces').doc(share.workspaceId);
      const shareRef = wsRef.collection('shareLinks').doc(share.id);
      const batch = db.batch();
      const docPayload: Record<string, unknown> = {
        id: share.id,
        workspaceId: share.workspaceId,
        resourceType: share.resourceType,
        resourceIds: share.resourceIds,
        title: share.title,
        tokenHash: share.tokenHash,
        expiresAt: share.expiresAt,
        maxUses: share.maxUses,
        useCount: 0,
        isRevoked: false,
        allowDownload: share.allowDownload,
        redactedOnly: Boolean(share.redactedOnly),
        createdBy: share.createdBy,
        createdAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      };
      if (share.description) docPayload.description = share.description;
      if (share.recipientEmail) docPayload.recipientEmail = share.recipientEmail;
      if (share.passwordHash) {
        docPayload.passwordHash = share.passwordHash;
        docPayload.requiresPassword = true;
      }
      if (share.createdByName) docPayload.createdByName = share.createdByName;

      batch.set(shareRef, docPayload);
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
      const nowIso = new Date().toISOString();
      return { ...share, createdAt: nowIso, updatedAt: nowIso };
    },

    async revokeShareLink({ workspaceId, shareId, actorUid, auditInput }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const shareRef = wsRef.collection('shareLinks').doc(shareId);
      const batch = db.batch();
      batch.update(shareRef, {
        isRevoked: true,
        revokedBy: actorUid,
        revokedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
      });
      const logPayload = buildAuditLogPayload(auditInput);
      batch.set(wsRef.collection('auditLogs').doc(logPayload.id), {
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
      await batch.commit();
    },

    async appendAuditLog(input) {
      const entry = buildAuditLogPayload(input);
      await db
        .collection('workspaces')
        .doc(input.workspaceId)
        .collection('auditLogs')
        .doc(entry.id)
        .set({
          ...entry,
          createdAt: FieldValue.serverTimestamp(),
        });
      return entry;
    },

    async listAuditLogs({ workspaceId, limitCount = 100 }) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('auditLogs')
        .orderBy('createdAt', 'desc')
        .limit(Math.max(1, Math.min(200, limitCount)))
        .get();
      return snap.docs.map((d) => {
        const data = d.data() ?? {};
        return {
          id: String(data.id ?? d.id),
          workspaceId: String(data.workspaceId ?? workspaceId),
          actorUid: String(data.actorUid ?? ''),
          actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : undefined,
          actorName: String(data.actorName ?? 'System'),
          actorRole: (data.actorRole as AuditLogRecord['actorRole']) ?? 'system',
          action: String(data.action ?? ''),
          category: (data.category as AuditLogRecord['category']) ?? 'workspace',
          targetType: String(data.targetType ?? ''),
          targetId: String(data.targetId ?? ''),
          targetLabel: typeof data.targetLabel === 'string' ? data.targetLabel : undefined,
          outcome: (data.outcome as AuditLogRecord['outcome']) ?? 'success',
          summary: String(data.summary ?? ''),
          metadata:
            data.metadata && typeof data.metadata === 'object'
              ? (data.metadata as AuditLogRecord['metadata'])
              : undefined,
          createdAt: adminTsToIso(data.createdAt),
        };
      });
    },
  };
}
