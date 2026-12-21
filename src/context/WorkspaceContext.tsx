import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useAuth } from './AuthContext';
import {
  createWorkspaceAtomic,
  getUserMemberships,
  getWorkspaceAndMember,
  updateWorkspaceSettings,
} from '../services/workspace/workspaceService';
import type { PermissionKey, WorkspaceRole } from '../types/auth';
import type {
  CreateWorkspaceInput,
  UpdateWorkspaceInput,
  UserMembershipRecord,
  WorkspaceMemberRecord,
  WorkspaceRecord,
  WorkspaceResolutionState,
} from '../types/workspace';
import { canAccessWorkspace, getPermissionsForRole, hasPermission } from '../utils/permissions';
import { toFriendlyFirestoreMessage } from '../services/firebase/firestore';
import { ensureFreshVerifiedIdToken } from '../services/firebase/tokenSync';
import { auth } from '../services/firebase/firebase';
import { resolveVerifiedUserEmail } from '../utils/workspaceValidation';
import { useDemoMode } from '../demo/DemoModeContext';
import { demoRepository } from '../demo/DemoRepository';
import { getDemoActorForRole } from '../demo/fixtures/team';

interface WorkspaceContextValue {
  workspaceState: WorkspaceResolutionState;
  memberships: UserMembershipRecord[];
  activeWorkspace: WorkspaceRecord | null;
  activeMembership: WorkspaceMemberRecord | null;
  activeRole: WorkspaceRole | null;
  permissions: PermissionKey[];
  isOfflineFallback: boolean;
  errorMessage: string | null;
  can: (permission: PermissionKey) => boolean;
  selectWorkspace: (workspaceId: string) => Promise<void>;
  refreshWorkspaces: () => Promise<void>;
  createWorkspace: (input: CreateWorkspaceInput) => Promise<WorkspaceRecord>;
  updateWorkspace: (updates: UpdateWorkspaceInput) => Promise<WorkspaceRecord>;
}

const WorkspaceContext = createContext<WorkspaceContextValue | null>(null);

function activeWorkspaceStorageKey(uid: string): string {
  return `proofly:activeWorkspace:${uid}`;
}

function offlineWorkspaceCacheKey(uid: string): string {
  return `proofly:offlineWorkspaceCache:${uid}`;
}

interface NonSecretOfflineWorkspaceCache {
  ownerUid: string;
  workspace: WorkspaceRecord;
  member: WorkspaceMemberRecord;
  memberships: UserMembershipRecord[];
  cachedAt: string;
}

function saveOfflineWorkspaceSnapshot(payload: NonSecretOfflineWorkspaceCache): void {
  try {
    window.localStorage.setItem(
      offlineWorkspaceCacheKey(payload.ownerUid),
      JSON.stringify(payload)
    );
  } catch {
    // ignore storage limits
  }
}

function loadOfflineWorkspaceSnapshot(uid: string): NonSecretOfflineWorkspaceCache | null {
  try {
    const raw = window.localStorage.getItem(offlineWorkspaceCacheKey(uid));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NonSecretOfflineWorkspaceCache>;
    if (
      parsed.ownerUid === uid &&
      parsed.workspace &&
      parsed.member &&
      Array.isArray(parsed.memberships)
    ) {
      return parsed as NonSecretOfflineWorkspaceCache;
    }
    return null;
  } catch {
    return null;
  }
}

export const WorkspaceProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isDemoMode, activeRole: demoActiveRole, sessionRevision } = useDemoMode();
  const { status, firebaseUser, userProfile, emailVerified } = useAuth();
  const [workspaceState, setWorkspaceState] = useState<WorkspaceResolutionState>('idle');
  const [memberships, setMemberships] = useState<UserMembershipRecord[]>([]);
  const [activeWorkspace, setActiveWorkspace] = useState<WorkspaceRecord | null>(null);
  const [activeMembership, setActiveMembership] = useState<WorkspaceMemberRecord | null>(null);
  const [isOfflineFallback, setIsOfflineFallback] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const uid = firebaseUser?.uid ?? null;
  const userProfileStatus = userProfile?.status ?? null;
  const userDefaultWorkspaceId = userProfile?.defaultWorkspaceId ?? null;
  const userProfileDisplayNameRef = React.useRef(userProfile?.displayName);
  userProfileDisplayNameRef.current = userProfile?.displayName;

  const clearWorkspaceState = useCallback(() => {
    setMemberships([]);
    setActiveWorkspace(null);
    setActiveMembership(null);
    setIsOfflineFallback(false);
    setErrorMessage(null);
    setWorkspaceState('idle');
  }, []);

  const loadSpecificWorkspace = useCallback(
    async (
      targetUid: string,
      targetWorkspaceId: string,
      resolvedMemberships?: UserMembershipRecord[]
    ) => {
      const { workspace, member } = await getWorkspaceAndMember(targetWorkspaceId, targetUid);
      if (!member || !workspace) {
        setActiveWorkspace(null);
        setActiveMembership(null);
        setIsOfflineFallback(false);
        setWorkspaceState('permission_denied');
        setErrorMessage('You do not have active access to the selected workspace.');
        return;
      }

      if (member.status === 'removed') {
        setActiveWorkspace(null);
        setActiveMembership(null);
        setIsOfflineFallback(false);
        setWorkspaceState('permission_denied');
        setErrorMessage('Your membership in this workspace has ended.');
        return;
      }

      if (member.status === 'suspended') {
        setActiveWorkspace(workspace);
        setActiveMembership(member);
        setIsOfflineFallback(false);
        setWorkspaceState('suspended_account');
        return;
      }

      if (workspace.status === 'suspended') {
        setActiveWorkspace(workspace);
        setActiveMembership(member);
        setIsOfflineFallback(false);
        setWorkspaceState('suspended_workspace');
        return;
      }

      setActiveWorkspace(workspace);
      setActiveMembership(member);
      setIsOfflineFallback(false);

      if (!workspace.onboardingCompleted) {
        setWorkspaceState('onboarding_incomplete');
        return;
      }

      try {
        window.sessionStorage.setItem(activeWorkspaceStorageKey(targetUid), workspace.id);
      } catch {
        // ignore storage restrictions
      }

      if (resolvedMemberships) {
        saveOfflineWorkspaceSnapshot({
          ownerUid: targetUid,
          workspace,
          member,
          memberships: resolvedMemberships,
          cachedAt: new Date().toISOString(),
        });
      }

      setErrorMessage(null);
      setWorkspaceState('workspace_ready');
    },
    []
  );

  const refreshWorkspaces = useCallback(async () => {
    if (isDemoMode) {
      return;
    }
    if (status !== 'authenticated' || !uid || !emailVerified) {
      clearWorkspaceState();
      return;
    }

    if (userProfileStatus === 'suspended') {
      setWorkspaceState('suspended_account');
      setActiveWorkspace(null);
      setActiveMembership(null);
      setIsOfflineFallback(false);
      return;
    }

    setWorkspaceState('workspace_loading');
    setErrorMessage(null);

    try {
      const list = await getUserMemberships(uid);
      const nonRemoved = list.filter((m) => m.status !== 'removed');
      const activeOrInvited = nonRemoved.filter((m) => m.status !== 'suspended');
      setMemberships(nonRemoved);

      if (nonRemoved.length === 0) {
        setActiveWorkspace(null);
        setActiveMembership(null);
        setIsOfflineFallback(false);
        setWorkspaceState('no_workspace');
        return;
      }

      if (activeOrInvited.length === 0) {
        setActiveWorkspace(null);
        setActiveMembership(null);
        setIsOfflineFallback(false);
        setWorkspaceState('suspended_account');
        return;
      }

      let preferredId: string | null = null;
      try {
        preferredId = window.sessionStorage.getItem(activeWorkspaceStorageKey(uid));
      } catch {
        preferredId = null;
      }

      const validPreferred =
        activeOrInvited.find((m) => m.workspaceId === preferredId)?.workspaceId ??
        activeOrInvited.find((m) => m.workspaceId === userDefaultWorkspaceId)?.workspaceId ??
        activeOrInvited[0].workspaceId;

      await loadSpecificWorkspace(uid, validPreferred, nonRemoved);
    } catch (err) {
      console.error('Workspace resolution error:', err);
      const friendly = toFriendlyFirestoreMessage(err);
      const appearsOffline =
        (typeof navigator !== 'undefined' && !navigator.onLine) ||
        friendly.toLowerCase().includes('offline') ||
        friendly.toLowerCase().includes('unavailable');

      if (appearsOffline) {
        const cached = loadOfflineWorkspaceSnapshot(uid);
        if (cached && cached.workspace.onboardingCompleted) {
          setMemberships(cached.memberships);
          setActiveWorkspace(cached.workspace);
          setActiveMembership(cached.member);
          setIsOfflineFallback(true);
          setErrorMessage(null);
          setWorkspaceState('workspace_ready');
          return;
        }
      }

      setIsOfflineFallback(false);
      setErrorMessage(friendly);
      setWorkspaceState(
        friendly.toLowerCase().includes('access denied')
          ? 'permission_denied'
          : 'recoverable_error'
      );
    }
  }, [
    isDemoMode,
    status,
    uid,
    emailVerified,
    userProfileStatus,
    userDefaultWorkspaceId,
    clearWorkspaceState,
    loadSpecificWorkspace,
  ]);

  useEffect(() => {
    if (isDemoMode) return;
    if (status === 'logged_out') {
      clearWorkspaceState();
      return;
    }
    if (status === 'authenticated' && uid && emailVerified) {
      void refreshWorkspaces();
    }
  }, [isDemoMode, status, uid, emailVerified, clearWorkspaceState, refreshWorkspaces]);

  const selectWorkspace = useCallback(
    async (workspaceId: string) => {
      if (isDemoMode) return;
      if (!uid) return;
      setWorkspaceState('workspace_loading');
      try {
        await loadSpecificWorkspace(uid, workspaceId);
      } catch (err) {
        setErrorMessage(toFriendlyFirestoreMessage(err));
        setWorkspaceState('recoverable_error');
      }
    },
    [isDemoMode, uid, loadSpecificWorkspace]
  );

  const createWorkspace = useCallback(
    async (input: CreateWorkspaceInput) => {
      if (isDemoMode) {
        throw new Error('Exit Demo Mode first to create a persistent real business workspace.');
      }
      const activeUser = auth.currentUser ?? firebaseUser;
      if (!activeUser || !activeUser.emailVerified) {
        throw new Error('Please sign in with a verified email before creating a workspace.');
      }

      await ensureFreshVerifiedIdToken(activeUser);

      const resolvedEmail = resolveVerifiedUserEmail(activeUser);
      if (!resolvedEmail) {
        throw new Error(
          'Your verified account email address is unavailable. Please sign out and sign in again.'
        );
      }

      const { workspace, member } = await createWorkspaceAtomic({
        uid: activeUser.uid,
        email: resolvedEmail,
        displayName: userProfileDisplayNameRef.current || activeUser.displayName || 'Workspace Owner',
        input,
      });

      setActiveWorkspace(workspace);
      setActiveMembership(member);
      setMemberships((prev) => [
        {
          workspaceId: workspace.id,
          workspaceName: workspace.name,
          workspaceSlug: workspace.slug,
          role: member.role,
          status: member.status,
          joinedAt: member.joinedAt,
          updatedAt: member.updatedAt,
        },
        ...prev.filter((m) => m.workspaceId !== workspace.id),
      ]);
      try {
        window.sessionStorage.setItem(activeWorkspaceStorageKey(activeUser.uid), workspace.id);
      } catch {
        // ignore
      }
      setErrorMessage(null);
      setWorkspaceState('workspace_ready');
      return workspace;
    },
    [isDemoMode, firebaseUser]
  );

  const updateWorkspace = useCallback(
    async (updates: UpdateWorkspaceInput) => {
      if (isDemoMode) {
        return demoRepository.updateWorkspace(updates);
      }
      if (!firebaseUser || !activeWorkspace || !activeMembership) {
        throw new Error('No active workspace selected.');
      }
      const updated = await updateWorkspaceSettings({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName: userProfileDisplayNameRef.current || activeMembership.displayName || 'Member',
        updates,
      });
      setActiveWorkspace(updated);
      setMemberships((prev) =>
        prev.map((m) =>
          m.workspaceId === updated.id
            ? { ...m, workspaceName: updated.name, workspaceSlug: updated.slug, updatedAt: updated.updatedAt }
            : m
        )
      );
      if (updated.onboardingCompleted && canAccessWorkspace(updated.status, activeMembership.status)) {
        setWorkspaceState('workspace_ready');
      }
      return updated;
    },
    [isDemoMode, firebaseUser, activeWorkspace, activeMembership]
  );

  const effectiveWorkspace = useMemo(
    () => (isDemoMode ? demoRepository.getWorkspace() : activeWorkspace),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [isDemoMode, sessionRevision, activeWorkspace]
  );

  const demoActor = useMemo(() => getDemoActorForRole(demoActiveRole), [demoActiveRole]);
  const effectiveMembership = isDemoMode ? demoActor.membership : activeMembership;
  const effectiveMemberships = isDemoMode ? [demoActor.userMembership] : memberships;
  const effectiveState: WorkspaceResolutionState = isDemoMode
    ? 'workspace_ready'
    : workspaceState;
  const activeRole = effectiveMembership?.role ?? null;

  const permissions = useMemo(() => getPermissionsForRole(activeRole), [activeRole]);

  const can = useCallback(
    (permission: PermissionKey) => hasPermission(activeRole, permission),
    [activeRole]
  );

  const value = useMemo<WorkspaceContextValue>(
    () => ({
      workspaceState: effectiveState,
      memberships: effectiveMemberships,
      activeWorkspace: effectiveWorkspace,
      activeMembership: effectiveMembership,
      activeRole,
      permissions,
      isOfflineFallback: isDemoMode ? false : isOfflineFallback,
      errorMessage: isDemoMode ? null : errorMessage,
      can,
      selectWorkspace,
      refreshWorkspaces,
      createWorkspace,
      updateWorkspace,
    }),
    [
      effectiveState,
      effectiveMemberships,
      effectiveWorkspace,
      effectiveMembership,
      activeRole,
      permissions,
      isDemoMode,
      isOfflineFallback,
      errorMessage,
      can,
      selectWorkspace,
      refreshWorkspaces,
      createWorkspace,
      updateWorkspace,
    ]
  );

  return <WorkspaceContext.Provider value={value}>{children}</WorkspaceContext.Provider>;
};

export function useWorkspace(): WorkspaceContextValue {
  const ctx = useContext(WorkspaceContext);
  if (!ctx) {
    throw new Error('useWorkspace must be used inside WorkspaceProvider');
  }
  return ctx;
}
