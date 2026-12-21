import {
  Timestamp,
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import {
  OperationType,
  handleFirestoreError,
  timestampToIso,
  toFriendlyFirestoreMessage,
} from '../firebase/firestore';
import type { WorkspaceMemberRecord } from '../../types/workspace';
import type { WorkspaceRole } from '../../types/auth';
import type { InvitationRecord } from '../../types/admin';
import {
  computeTokenHashAsync,
  generateCryptographicId,
  generateSecureTokenAsync,
} from '../../utils/tokenHash';
import { AdminCredentialsUnavailableError, callAdminApi } from './adminApiClient';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export type { InvitationRecord };

function mapMemberDoc(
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
    status: (data.status as WorkspaceMemberRecord['status']) ?? 'active',
    invitedBy: typeof data.invitedBy === 'string' ? data.invitedBy : undefined,
    invitationId: typeof data.invitationId === 'string' ? data.invitationId : undefined,
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    lastActiveAt: data.lastActiveAt ? timestampToIso(data.lastActiveAt) : undefined,
    joinedAt: timestampToIso(data.joinedAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function mapInviteDoc(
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
    role: (data.role as WorkspaceRole) ?? 'member',
    tokenHash: String(data.tokenHash ?? ''),
    status: (data.status as InvitationRecord['status']) ?? 'pending',
    invitedBy: String(data.invitedBy ?? ''),
    invitedByName: String(data.invitedByName ?? 'Admin'),
    expiresAt: timestampToIso(data.expiresAt),
    acceptedBy: typeof data.acceptedBy === 'string' ? data.acceptedBy : undefined,
    acceptedAt: data.acceptedAt ? timestampToIso(data.acceptedAt) : undefined,
    revokedBy: typeof data.revokedBy === 'string' ? data.revokedBy : undefined,
    revokedAt: data.revokedAt ? timestampToIso(data.revokedAt) : undefined,
    resentAt: data.resentAt ? timestampToIso(data.resentAt) : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function fetchWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listMembers();
  }
  try {
    const res = await callAdminApi<{ members: WorkspaceMemberRecord[] }>(
      `/api/admin/members?workspaceId=${encodeURIComponent(workspaceId)}`,
      { method: 'GET' }
    );
    if (Array.isArray(res.members)) return res.members;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const path = `workspaces/${workspaceId}/members`;
  try {
    const q = query(collection(db, 'workspaces', workspaceId, 'members'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapMemberDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchWorkspaceInvitations(workspaceId: string): Promise<InvitationRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listInvitations();
  }
  try {
    const res = await callAdminApi<{ invitations: InvitationRecord[] }>(
      `/api/admin/invitations?workspaceId=${encodeURIComponent(workspaceId)}`,
      { method: 'GET' }
    );
    if (Array.isArray(res.invitations)) return res.invitations;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const path = `workspaces/${workspaceId}/invitations`;
  try {
    const q = query(collection(db, 'workspaces', workspaceId, 'invitations'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapInviteDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function inviteMember(params: {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  actorUid: string;
  actorName: string;
  email: string;
  role: WorkspaceRole;
  expiresInDays?: number;
}): Promise<{ invitationId: string; plainToken: string }> {
  const { workspaceId, workspaceName, workspaceSlug, actorUid, actorName, email, role } = params;
  const cleanEmail = email.trim().toLowerCase();
  if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail) || cleanEmail.length > 254) {
    throw new Error('Please enter a valid email address.');
  }
  if (role === 'owner') {
    throw new Error('Cannot directly invite an owner. Invite as Admin and transfer ownership later.');
  }

  if (isDemoWorkspace(workspaceId)) {
    const inv = demoRepository.createInvitation({
      email: cleanEmail,
      role,
      actorUid,
      actorName,
    });
    return {
      invitationId: inv.id,
      plainToken: `vittore-demo-invite-${inv.id.toLowerCase()}`,
    };
  }

  try {
    const serverRes = await callAdminApi<{ invitation: InvitationRecord; plainToken: string }>(
      '/api/admin/invitations/create',
      {
        method: 'POST',
        body: {
          workspaceId,
          email: cleanEmail,
          role,
          expiresInDays: params.expiresInDays ?? 7,
        },
      }
    );
    if (serverRes.invitation && serverRes.plainToken) {
      return {
        invitationId: serverRes.invitation.id,
        plainToken: serverRes.plainToken,
      };
    }
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const [existingMembers, existingInvites] = await Promise.all([
    fetchWorkspaceMembers(workspaceId),
    fetchWorkspaceInvitations(workspaceId),
  ]);
  if (existingMembers.some((m) => m.email.toLowerCase() === cleanEmail && m.status === 'active')) {
    throw new Error('A user with this email is already an active member of this workspace.');
  }
  if (
    existingInvites.some(
      (i) =>
        i.email.toLowerCase() === cleanEmail &&
        i.status === 'pending' &&
        new Date(i.expiresAt).getTime() > Date.now()
    )
  ) {
    throw new Error('An active pending invitation already exists for this email address.');
  }

  const { plainToken, tokenHash } = await generateSecureTokenAsync();
  const invitationId = generateCryptographicId('inv');
  const eventId = generateCryptographicId('evt');

  const expiresDate = new Date();
  expiresDate.setDate(expiresDate.getDate() + Math.max(1, Math.min(30, params.expiresInDays ?? 7)));

  const batch = writeBatch(db);
  const invRef = doc(db, 'workspaces', workspaceId, 'invitations', invitationId);
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  batch.set(invRef, {
    id: invitationId,
    workspaceId,
    workspaceName: workspaceName.trim().slice(0, 100) || 'Workspace',
    workspaceSlug: workspaceSlug.trim().slice(0, 80) || 'workspace',
    email: cleanEmail,
    role,
    tokenHash,
    status: 'pending',
    invitedBy: actorUid,
    invitedByName: actorName.trim().slice(0, 80) || 'Admin',
    expiresAt: expiresDate.toISOString(),
    expiresAtTimestamp: Timestamp.fromDate(expiresDate),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: invitationId,
    eventType: 'workspace.updated',
    summary: `Created invitation link for ${cleanEmail} as ${role}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Admin',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.WRITE,
      `workspaces/${workspaceId}/invitations/${invitationId}`
    );
  }

  return { invitationId, plainToken };
}

export async function resendInvitation(params: {
  workspaceId: string;
  invitationId: string;
}): Promise<{ invitationId: string; plainToken: string; expiresAt: string }> {
  if (isDemoWorkspace(params.workspaceId)) {
    return {
      invitationId: params.invitationId,
      plainToken: `vittore-demo-invite-${params.invitationId.toLowerCase()}`,
      expiresAt: '2027-01-15T23:59:59.000Z',
    };
  }
  try {
    const serverRes = await callAdminApi<{
      invitationId: string;
      plainToken: string;
      expiresAt: string;
    }>('/api/admin/invitations/resend', {
      method: 'POST',
      body: params,
    });
    return serverRes;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const { workspaceId, invitationId } = params;
  const { plainToken, tokenHash } = await generateSecureTokenAsync();
  const expiresDate = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  const expiresAt = expiresDate.toISOString();
  const invRef = doc(db, 'workspaces', workspaceId, 'invitations', invitationId);

  const batch = writeBatch(db);
  batch.update(invRef, {
    tokenHash,
    expiresAt,
    expiresAtTimestamp: Timestamp.fromDate(expiresDate),
    resentAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/invitations/${invitationId}`
    );
  }

  return { invitationId, plainToken, expiresAt };
}

export async function revokeInvitation(params: {
  workspaceId: string;
  invitationId: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { workspaceId, invitationId, actorUid, actorName } = params;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.revokeInvitation(invitationId, actorUid);
    return;
  }

  try {
    await callAdminApi('/api/admin/invitations/revoke', {
      method: 'POST',
      body: { workspaceId, invitationId },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const invRef = doc(db, 'workspaces', workspaceId, 'invitations', invitationId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(invRef, {
    status: 'revoked',
    revokedBy: actorUid,
    revokedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: invitationId,
    eventType: 'workspace.updated',
    summary: `Revoked team invitation ${invitationId}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Admin',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/invitations/${invitationId}`
    );
  }
}

export async function acceptWorkspaceInvitation(params: {
  workspaceId: string;
  invitationId: string;
  plainToken: string;
  actorUid: string;
  actorEmail: string;
  actorDisplayName: string;
}): Promise<{ workspaceId: string; workspaceName: string; role: WorkspaceRole }> {
  const { workspaceId, invitationId, plainToken, actorUid, actorEmail, actorDisplayName } = params;

  try {
    const serverRes = await callAdminApi<{
      workspaceId: string;
      workspaceName: string;
      role: WorkspaceRole;
    }>('/api/admin/invitations/accept', {
      method: 'POST',
      body: {
        workspaceId,
        invitationId,
        token: plainToken.trim(),
        displayName: actorDisplayName,
      },
    });
    if (serverRes.workspaceId) {
      return serverRes;
    }
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const invPath = `workspaces/${workspaceId}/invitations/${invitationId}`;
  const invRef = doc(db, 'workspaces', workspaceId, 'invitations', invitationId);

  let invSnap;
  try {
    invSnap = await getDoc(invRef);
  } catch (error) {
    throw new Error(toFriendlyFirestoreMessage(error));
  }

  if (!invSnap.exists()) {
    throw new Error('Invitation record could not be found.');
  }

  const data = invSnap.data();
  const status = String(data.status ?? '');
  if (status !== 'pending') {
    throw new Error(`This invitation is already ${status}.`);
  }

  const invitedEmail = String(data.email ?? '').trim().toLowerCase();
  if (!invitedEmail || invitedEmail !== actorEmail.trim().toLowerCase()) {
    throw new Error('Your verified account email does not match the invited email address.');
  }

  const expiresAt = timestampToIso(data.expiresAt);
  const expiresAtMs = new Date(expiresAt).getTime();
  const rawExpiryTs = data.expiresAtTimestamp;
  const tsExpiryMs =
    rawExpiryTs instanceof Timestamp
      ? rawExpiryTs.toDate().getTime()
      : rawExpiryTs &&
          typeof rawExpiryTs === 'object' &&
          'toDate' in rawExpiryTs &&
          typeof (rawExpiryTs as { toDate?: unknown }).toDate === 'function'
        ? (rawExpiryTs as { toDate: () => Date }).toDate().getTime()
        : null;
  if (
    !Number.isFinite(expiresAtMs) ||
    expiresAtMs <= Date.now() ||
    (tsExpiryMs !== null && (!Number.isFinite(tsExpiryMs) || tsExpiryMs <= Date.now()))
  ) {
    throw new Error('This invitation has expired. Ask a workspace admin for a new invitation.');
  }

  const expectedHash = String(data.tokenHash ?? '').trim().toLowerCase();
  const presentedHash = await computeTokenHashAsync(plainToken.trim());
  if (!expectedHash || presentedHash !== expectedHash) {
    throw new Error('Invalid invitation security token.');
  }

  const role = (data.role as WorkspaceRole) || 'member';
  const workspaceName = String(data.workspaceName ?? 'Workspace');
  const workspaceSlug = String(data.workspaceSlug ?? 'workspace');
  const invitedBy = String(data.invitedBy ?? '');
  const cleanName = actorDisplayName.trim().slice(0, 80) || actorEmail.split('@')[0] || 'Member';
  const safeDisplayName = cleanName.length >= 2 ? cleanName : `${cleanName} User`;

  const memberRef = doc(db, 'workspaces', workspaceId, 'members', actorUid);
  const userMembershipRef = doc(db, 'users', actorUid, 'memberships', workspaceId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(invRef, {
    status: 'accepted',
    acceptedBy: actorUid,
    acceptedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(memberRef, {
    uid: actorUid,
    workspaceId,
    email: invitedEmail,
    displayName: safeDisplayName,
    role,
    status: 'active',
    invitationId,
    ...(invitedBy ? { invitedBy } : {}),
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(userMembershipRef, {
    workspaceId,
    workspaceName,
    workspaceSlug,
    role,
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: actorUid,
    eventType: 'workspace.updated',
    summary: `${safeDisplayName} accepted invitation and joined as ${role}.`,
    actorUid,
    actorName: safeDisplayName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, invPath);
  }

  return { workspaceId, workspaceName, role };
}

export async function updateMemberRole(params: {
  workspaceId: string;
  targetUid: string;
  newRole: WorkspaceRole;
  actorUid: string;
  actorName: string;
  ownerUid: string;
}): Promise<void> {
  const { workspaceId, targetUid, newRole, actorUid, actorName, ownerUid } = params;
  if (targetUid === ownerUid && newRole !== 'owner') {
    throw new Error('Cannot demote the primary workspace owner without transferring ownership first.');
  }
  if (newRole === 'owner') {
    throw new Error('Use Transfer Ownership to assign the Owner role.');
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.updateMemberRole({
      targetUid,
      newRole,
      actorUid,
    });
    return;
  }

  try {
    await callAdminApi('/api/admin/members/role', {
      method: 'POST',
      body: { workspaceId, targetUid, newRole },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const memberRef = doc(db, 'workspaces', workspaceId, 'members', targetUid);
  const userMembershipRef = doc(db, 'users', targetUid, 'memberships', workspaceId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(memberRef, {
    role: newRole,
    updatedAt: serverTimestamp(),
  });
  batch.update(userMembershipRef, {
    role: newRole,
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: targetUid,
    eventType: 'workspace.updated',
    summary: `Updated member role for user ${targetUid} to ${newRole}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Admin',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}/members/${targetUid}`);
  }
}

async function updateMemberStatusInternal(params: {
  workspaceId: string;
  targetUid: string;
  actorUid: string;
  actorName: string;
  ownerUid: string;
  action: 'suspend' | 'reactivate' | 'remove';
}): Promise<void> {
  const { workspaceId, targetUid, actorUid, actorName, ownerUid, action } = params;
  if (targetUid === ownerUid) {
    throw new Error('Cannot suspend or remove the primary workspace owner.');
  }
  if (targetUid === actorUid) {
    throw new Error('Cannot modify your own membership status here.');
  }

  if (isDemoWorkspace(workspaceId)) {
    if (action === 'remove') {
      demoRepository.removeMember(targetUid);
    } else {
      throw new Error('Only member removal is active in demo role preview.');
    }
    return;
  }

  try {
    await callAdminApi('/api/admin/members/status', {
      method: 'POST',
      body: { workspaceId, targetUid, action },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const nextStatus =
    action === 'suspend' ? 'suspended' : action === 'remove' ? 'removed' : 'active';
  const memberRef = doc(db, 'workspaces', workspaceId, 'members', targetUid);
  const userMembershipRef = doc(db, 'users', targetUid, 'memberships', workspaceId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(memberRef, {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  });
  batch.update(userMembershipRef, {
    status: nextStatus,
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: targetUid,
    eventType: 'workspace.updated',
    summary: `Updated member ${targetUid} status to ${nextStatus}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Admin',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}/members/${targetUid}`);
  }
}

export async function suspendMember(params: {
  workspaceId: string;
  targetUid: string;
  actorUid: string;
  actorName: string;
  ownerUid: string;
}): Promise<void> {
  return updateMemberStatusInternal({ ...params, action: 'suspend' });
}

export async function reactivateMember(params: {
  workspaceId: string;
  targetUid: string;
  actorUid: string;
  actorName: string;
  ownerUid: string;
}): Promise<void> {
  return updateMemberStatusInternal({ ...params, action: 'reactivate' });
}

export async function removeMember(params: {
  workspaceId: string;
  targetUid: string;
  actorUid: string;
  actorName: string;
  ownerUid: string;
}): Promise<void> {
  return updateMemberStatusInternal({ ...params, action: 'remove' });
}

export async function leaveWorkspace(params: {
  workspaceId: string;
  actorUid: string;
  ownerUid: string;
}): Promise<void> {
  const { workspaceId, actorUid, ownerUid } = params;
  if (actorUid === ownerUid) {
    throw new Error('Primary workspace owner cannot leave without transferring ownership first.');
  }

  if (isDemoWorkspace(workspaceId)) {
    throw new Error('Use Exit Demo in the top banner to leave the VITTORE demonstration workspace.');
  }

  try {
    await callAdminApi('/api/admin/members/leave', {
      method: 'POST',
      body: { workspaceId },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const memberRef = doc(db, 'workspaces', workspaceId, 'members', actorUid);
  const userMembershipRef = doc(db, 'users', actorUid, 'memberships', workspaceId);
  const batch = writeBatch(db);
  batch.update(memberRef, {
    status: 'removed',
    updatedAt: serverTimestamp(),
  });
  batch.update(userMembershipRef, {
    status: 'removed',
    updatedAt: serverTimestamp(),
  });
  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}/members/${actorUid}`);
  }
}

export async function transferOwnership(params: {
  workspaceId: string;
  newOwnerUid: string;
  currentOwnerUid: string;
  actorName: string;
  confirmationText?: string;
}): Promise<void> {
  const { workspaceId, newOwnerUid, currentOwnerUid, actorName, confirmationText } = params;
  if (newOwnerUid === currentOwnerUid) {
    throw new Error('You are already the owner of this workspace.');
  }

  if (isDemoWorkspace(workspaceId)) {
    throw new Error('Ownership of VITTORE (Demo) remains locked to founder Zubair.');
  }

  try {
    await callAdminApi('/api/admin/workspace/transfer-ownership', {
      method: 'POST',
      body: {
        workspaceId,
        newOwnerUid,
        confirmationText: confirmationText || 'TRANSFER',
      },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const wsRef = doc(db, 'workspaces', workspaceId);
  const oldOwnerMemberRef = doc(db, 'workspaces', workspaceId, 'members', currentOwnerUid);
  const newOwnerMemberRef = doc(db, 'workspaces', workspaceId, 'members', newOwnerUid);
  const oldOwnerUserMemRef = doc(db, 'users', currentOwnerUid, 'memberships', workspaceId);
  const newOwnerUserMemRef = doc(db, 'users', newOwnerUid, 'memberships', workspaceId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(wsRef, {
    ownerUid: newOwnerUid,
    updatedAt: serverTimestamp(),
  });
  batch.update(oldOwnerMemberRef, {
    role: 'admin',
    updatedAt: serverTimestamp(),
  });
  batch.update(oldOwnerUserMemRef, {
    role: 'admin',
    updatedAt: serverTimestamp(),
  });
  batch.update(newOwnerMemberRef, {
    role: 'owner',
    updatedAt: serverTimestamp(),
  });
  batch.update(newOwnerUserMemRef, {
    role: 'owner',
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: newOwnerUid,
    eventType: 'workspace.updated',
    summary: `Workspace ownership transferred to user ${newOwnerUid}.`,
    actorUid: currentOwnerUid,
    actorName: actorName.trim().slice(0, 80) || 'Owner',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}`);
  }
}
