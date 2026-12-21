import {
  collection,
  doc,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { OperationType, handleFirestoreError, timestampToIso } from '../firebase/firestore';
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  UserMembershipRecord,
  WorkspaceMemberRecord,
  WorkspaceRecord,
} from '../../types/workspace';
import { BLUEPRINT_LIMITS, slugifyWorkspaceName } from '../../utils/transactionValidation';
import { validateAndNormalizeWorkspaceCreation } from '../../utils/workspaceValidation';
import { isValidCurrencyCode } from '../../utils/money';
import { AdminCredentialsUnavailableError, callAdminApi } from './adminApiClient';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function mapWorkspaceDoc(id: string, data: Record<string, unknown>): WorkspaceRecord {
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
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function mapWorkspaceMemberDoc(
  workspaceId: string,
  uid: string,
  data: Record<string, unknown>
): WorkspaceMemberRecord {
  return {
    uid: String(data.uid ?? uid),
    workspaceId: String(data.workspaceId ?? workspaceId),
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? ''),
    role: (data.role as WorkspaceMemberRecord['role']) ?? 'viewer',
    status: (data.status as WorkspaceMemberRecord['status']) ?? 'active',
    invitedBy: typeof data.invitedBy === 'string' ? data.invitedBy : undefined,
    invitationId: typeof data.invitationId === 'string' ? data.invitationId : undefined,
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    lastActiveAt: data.lastActiveAt ? timestampToIso(data.lastActiveAt) : undefined,
    joinedAt: timestampToIso(data.joinedAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function getUserMemberships(uid: string): Promise<UserMembershipRecord[]> {
  const path = `users/${uid}/memberships`;
  try {
    const q = query(collection(db, 'users', uid, 'memberships'), orderBy('joinedAt', 'desc'), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        workspaceId: String(data.workspaceId ?? d.id),
        workspaceName: String(data.workspaceName ?? 'Workspace'),
        workspaceSlug: String(data.workspaceSlug ?? 'workspace'),
        role: (data.role as UserMembershipRecord['role']) ?? 'viewer',
        status: (data.status as UserMembershipRecord['status']) ?? 'active',
        joinedAt: timestampToIso(data.joinedAt),
        updatedAt: timestampToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function getWorkspaceAndMember(
  workspaceId: string,
  uid: string
): Promise<{
  workspace: WorkspaceRecord | null;
  member: WorkspaceMemberRecord | null;
}> {
  if (isDemoWorkspace(workspaceId)) {
    const ws = demoRepository.getWorkspace();
    const members = demoRepository.listMembers();
    const member = members.find((m) => m.uid === uid) ?? members[0] ?? null;
    return { workspace: ws, member };
  }
  const workspacePath = `workspaces/${workspaceId}`;
  const memberPath = `workspaces/${workspaceId}/members/${uid}`;
  const [memberResult, wsResult] = await Promise.allSettled([
    getDoc(doc(db, 'workspaces', workspaceId, 'members', uid)),
    getDoc(doc(db, 'workspaces', workspaceId)),
  ]);

  if (memberResult.status === 'rejected') {
    handleFirestoreError(memberResult.reason, OperationType.GET, memberPath);
  }

  const member = memberResult.value.exists()
    ? mapWorkspaceMemberDoc(workspaceId, uid, memberResult.value.data())
    : null;

  if (!member) {
    return { workspace: null, member: null };
  }

  if (wsResult.status === 'rejected') {
    handleFirestoreError(wsResult.reason, OperationType.GET, workspacePath);
  }

  const workspace = wsResult.value.exists()
    ? mapWorkspaceDoc(workspaceId, wsResult.value.data())
    : null;

  return { workspace, member };
}

export async function createWorkspaceAtomic(params: {
  uid: string;
  email: string;
  displayName: string;
  input: CreateWorkspaceInput;
}): Promise<{ workspace: WorkspaceRecord; member: WorkspaceMemberRecord }> {
  const normalized = validateAndNormalizeWorkspaceCreation(params);
  const {
    uid,
    email,
    displayName: cleanDisplayName,
    jobTitle,
    name: cleanName,
    slug,
    businessType,
    industry,
    country,
    currency,
    timezone,
    referencePrefix: prefix,
    defaultTransactionCategory,
    aiAutoSuggestEnabled,
  } = normalized;

  const workspaceId = generateId('ws');
  const eventId = generateId('evt');

  const batch = writeBatch(db);
  const wsRef = doc(db, 'workspaces', workspaceId);
  const memberRef = doc(db, 'workspaces', workspaceId, 'members', uid);
  const userMembershipRef = doc(db, 'users', uid, 'memberships', workspaceId);

  const wsPayload: Record<string, unknown> = {
    id: workspaceId,
    name: cleanName,
    slug,
    businessType,
    country,
    currency,
    timezone,
    referencePrefix: prefix,
    defaultTransactionCategory,
    aiHumanReviewRequired: true,
    aiAutoSuggestEnabled,
    onboardingCompleted: true,
    status: 'active',
    ownerUid: uid,
    createdBy: uid,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };
  if (industry) {
    wsPayload.industry = industry;
  }

  batch.set(wsRef, wsPayload);
  batch.set(memberRef, {
    uid,
    workspaceId,
    email,
    displayName: cleanDisplayName,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(userMembershipRef, {
    workspaceId,
    workspaceName: cleanName,
    workspaceSlug: slug,
    role: 'owner',
    status: 'active',
    joinedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}`);
  }

  // Record initial workspace.created activity event without bloating the core provisioning batch.
  try {
    await setDoc(doc(db, 'workspaces', workspaceId, 'activityEvents', eventId), {
      id: eventId,
      workspaceId,
      entityType: 'workspace',
      entityId: workspaceId,
      eventType: 'workspace.created',
      summary: `Workspace "${cleanName}" initialized (${currency}).`,
      actorUid: uid,
      actorName: cleanDisplayName,
      createdAt: serverTimestamp(),
    });
  } catch (eventErr) {
    console.warn('Non-fatal workspace.created activity event write failed:', eventErr);
  }

  // Sync user's defaultWorkspaceId and profile details post-commit so profile edge cases cannot block workspace creation.
  try {
    const userRef = doc(db, 'users', uid);
    const userSnap = await getDoc(userRef);
    if (!userSnap.exists()) {
      const userPayload: Record<string, unknown> = {
        uid,
        email,
        displayName: cleanDisplayName,
        status: 'active',
        platformRole: 'user',
        defaultWorkspaceId: workspaceId,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      };
      if (jobTitle) {
        userPayload.jobTitle = jobTitle;
      }
      await setDoc(userRef, userPayload);
    } else {
      const profileUpdate: Record<string, unknown> = {
        defaultWorkspaceId: workspaceId,
        updatedAt: serverTimestamp(),
      };
      if (params.input.displayName?.trim() && params.input.displayName.trim().length >= 2) {
        profileUpdate.displayName = cleanDisplayName;
      }
      if (jobTitle) {
        profileUpdate.jobTitle = jobTitle;
      }
      await updateDoc(userRef, profileUpdate);
    }
  } catch (profileErr) {
    console.warn('Non-fatal user profile defaultWorkspaceId sync failed:', profileErr);
  }

  const { workspace, member } = await getWorkspaceAndMember(workspaceId, uid);
  if (!workspace || !member) {
    throw new Error('Workspace was created but could not be reloaded.');
  }
  return { workspace, member };
}

export async function updateWorkspaceSettings(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  updates: UpdateWorkspaceInput;
}): Promise<WorkspaceRecord> {
  const { workspaceId, actorUid, actorName, updates } = params;

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.updateWorkspace(updates);
  }

  try {
    const serverRes = await callAdminApi<{ workspace: WorkspaceRecord }>(
      '/api/admin/workspace/update',
      {
        method: 'POST',
        body: { workspaceId, updates },
      }
    );
    if (serverRes.workspace) {
      return serverRes.workspace;
    }
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const wsRef = doc(db, 'workspaces', workspaceId);
  const membershipRef = doc(db, 'users', actorUid, 'memberships', workspaceId);
  const eventId = generateId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const patch: Record<string, unknown> = {
    updatedAt: serverTimestamp(),
  };
  let nextName: string | null = null;
  let nextSlug: string | null = null;

  if (updates.name !== undefined) {
    const clean = updates.name.trim();
    if (
      clean.length < BLUEPRINT_LIMITS.WORKSPACE_NAME_MIN ||
      clean.length > BLUEPRINT_LIMITS.WORKSPACE_NAME_MAX
    ) {
      throw new Error('Workspace name must be between 2 and 100 characters.');
    }
    nextName = clean;
    nextSlug = slugifyWorkspaceName(clean);
    patch.name = clean;
    patch.slug = nextSlug;
  }

  if (updates.businessType !== undefined) patch.businessType = updates.businessType;
  if (updates.industry !== undefined) patch.industry = updates.industry.trim().slice(0, 80);
  if (updates.country !== undefined) patch.country = updates.country.trim().slice(0, 64);
  if (updates.currency !== undefined) {
    const currency = updates.currency.trim().toUpperCase();
    if (!isValidCurrencyCode(currency)) throw new Error('Invalid ISO currency code.');
    patch.currency = currency;
  }
  if (updates.timezone !== undefined) patch.timezone = updates.timezone.trim().slice(0, 64);
  if (updates.referencePrefix !== undefined) {
    const cleanPrefix = updates.referencePrefix.trim().toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (
      cleanPrefix.length < BLUEPRINT_LIMITS.REFERENCE_PREFIX_MIN ||
      cleanPrefix.length > BLUEPRINT_LIMITS.REFERENCE_PREFIX_MAX
    ) {
      throw new Error('Reference prefix must be 2–8 alphanumeric uppercase characters.');
    }
    patch.referencePrefix = cleanPrefix;
  }
  if (updates.defaultTransactionCategory !== undefined) {
    patch.defaultTransactionCategory = updates.defaultTransactionCategory;
  }
  if (updates.aiAutoSuggestEnabled !== undefined) {
    patch.aiAutoSuggestEnabled = Boolean(updates.aiAutoSuggestEnabled);
  }
  if (updates.onboardingCompleted !== undefined) {
    patch.onboardingCompleted = Boolean(updates.onboardingCompleted);
  }

  const batch = writeBatch(db);
  batch.update(wsRef, patch);
  if (nextName && nextSlug) {
    batch.update(membershipRef, {
      workspaceName: nextName,
      workspaceSlug: nextSlug,
      updatedAt: serverTimestamp(),
    });
  }
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    eventType: 'workspace.updated',
    summary: 'Workspace configuration updated.',
    actorUid,
    actorName: actorName.slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}`);
  }

  const updated = await getWorkspaceAndMember(workspaceId, actorUid);
  if (!updated.workspace) {
    throw new Error('Workspace updated but could not be reloaded.');
  }
  return updated.workspace;
}

export async function listWorkspaceMembers(workspaceId: string): Promise<WorkspaceMemberRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository
      .listMembers()
      .filter((m) => m.status === 'active')
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  }
  const path = `workspaces/${workspaceId}/members`;
  try {
    const q = query(collection(db, 'workspaces', workspaceId, 'members'), limit(50));
    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapWorkspaceMemberDoc(workspaceId, d.id, d.data()))
      .filter((m) => m.status === 'active')
      .sort((a, b) => a.displayName.localeCompare(b.displayName));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
