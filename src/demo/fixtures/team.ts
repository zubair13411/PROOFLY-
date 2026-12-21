import type { InvitationRecord } from '../../types/admin';
import type { UserProfile, WorkspaceRole } from '../../types/auth';
import type { UserMembershipRecord, WorkspaceMemberRecord } from '../../types/workspace';
import { DEMO_WORKSPACE_ID, DEMO_WORKSPACE_SLUG } from '../demoRuntimeGuard';

export const VITTORE_TEAM_MEMBERS: WorkspaceMemberRecord[] = [
  {
    uid: 'demo_uid_zubair',
    workspaceId: DEMO_WORKSPACE_ID,
    email: 'zubair.owner@example.com',
    displayName: 'Zubair (Founder & Owner)',
    role: 'owner',
    status: 'active',
    lastActiveAt: '2026-12-20T08:30:00.000Z',
    joinedAt: '2026-11-25T09:00:00.000Z',
    updatedAt: '2026-12-20T08:30:00.000Z',
  },
  {
    uid: 'demo_uid_ayesha',
    workspaceId: DEMO_WORKSPACE_ID,
    email: 'ayesha.manager@example.com',
    displayName: 'Ayesha Karim',
    role: 'manager',
    status: 'active',
    invitedBy: 'demo_uid_zubair',
    lastActiveAt: '2026-12-19T18:10:00.000Z',
    joinedAt: '2026-11-26T10:15:00.000Z',
    updatedAt: '2026-12-19T18:10:00.000Z',
  },
  {
    uid: 'demo_uid_tariq',
    workspaceId: DEMO_WORKSPACE_ID,
    email: 'tariq.member@example.com',
    displayName: 'Tariq Hasan',
    role: 'member',
    status: 'active',
    invitedBy: 'demo_uid_zubair',
    lastActiveAt: '2026-12-19T15:40:00.000Z',
    joinedAt: '2026-11-27T11:00:00.000Z',
    updatedAt: '2026-12-19T15:40:00.000Z',
  },
  {
    uid: 'demo_uid_nabila',
    workspaceId: DEMO_WORKSPACE_ID,
    email: 'nabila.member@example.com',
    displayName: 'Nabila Rahman',
    role: 'member',
    status: 'active',
    invitedBy: 'demo_uid_ayesha',
    lastActiveAt: '2026-12-18T14:25:00.000Z',
    joinedAt: '2026-11-28T09:45:00.000Z',
    updatedAt: '2026-12-18T14:25:00.000Z',
  },
  {
    uid: 'demo_uid_imran',
    workspaceId: DEMO_WORKSPACE_ID,
    email: 'imran.viewer@example.com',
    displayName: 'Imran Sayeed',
    role: 'viewer',
    status: 'active',
    invitedBy: 'demo_uid_zubair',
    lastActiveAt: '2026-12-19T12:00:00.000Z',
    joinedAt: '2026-12-01T08:00:00.000Z',
    updatedAt: '2026-12-19T12:00:00.000Z',
  },
];

export const VITTORE_INVITATIONS: InvitationRecord[] = [
  {
    id: 'inv_vittore_001',
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: 'VITTORE',
    workspaceSlug: DEMO_WORKSPACE_SLUG,
    email: 'farhana.audit@example.com',
    role: 'analyst',
    tokenHash: 'demo_invite_hash_001',
    status: 'pending',
    invitedBy: 'demo_uid_zubair',
    invitedByName: 'Zubair (Founder & Owner)',
    expiresAt: '2026-12-30T23:59:59.000Z',
    createdAt: '2026-12-18T11:20:00.000Z',
    updatedAt: '2026-12-18T11:20:00.000Z',
  },
];

export function getDemoActorForRole(role: WorkspaceRole): {
  uid: string;
  email: string;
  displayName: string;
  jobTitle: string;
  role: WorkspaceRole;
  userProfile: UserProfile;
  membership: WorkspaceMemberRecord;
  userMembership: UserMembershipRecord;
} {
  const byRole: Record<
    WorkspaceRole,
    { uid: string; email: string; displayName: string; jobTitle: string }
  > = {
    owner: {
      uid: 'demo_uid_zubair',
      email: 'zubair.owner@example.com',
      displayName: 'Zubair (Founder & Owner)',
      jobTitle: 'Founder & Owner — VITTORE',
    },
    admin: {
      uid: 'demo_uid_zubair_admin',
      email: 'zubair.admin@example.com',
      displayName: 'Zubair (Admin Preview)',
      jobTitle: 'Platform Administrator — VITTORE',
    },
    manager: {
      uid: 'demo_uid_ayesha',
      email: 'ayesha.manager@example.com',
      displayName: 'Ayesha Karim',
      jobTitle: 'Operations & Dispute Manager — VITTORE',
    },
    analyst: {
      uid: 'demo_uid_ayesha',
      email: 'ayesha.manager@example.com',
      displayName: 'Ayesha Karim (Analyst Preview)',
      jobTitle: 'Compliance Analyst — VITTORE',
    },
    contributor: {
      uid: 'demo_uid_tariq',
      email: 'tariq.member@example.com',
      displayName: 'Tariq Hasan (Contributor Preview)',
      jobTitle: 'Warehouse Contributor — VITTORE',
    },
    member: {
      uid: 'demo_uid_tariq',
      email: 'tariq.member@example.com',
      displayName: 'Tariq Hasan',
      jobTitle: 'Fulfillment & Evidence Coordinator — VITTORE',
    },
    viewer: {
      uid: 'demo_uid_imran',
      email: 'imran.viewer@example.com',
      displayName: 'Imran Sayeed',
      jobTitle: 'External Auditor (Read-Only) — VITTORE',
    },
  };

  const identity = byRole[role] ?? byRole.owner;
  const now = '2026-12-20T08:30:00.000Z';

  return {
    ...identity,
    role,
    userProfile: {
      uid: identity.uid,
      email: identity.email,
      displayName: identity.displayName,
      jobTitle: identity.jobTitle,
      status: 'active',
      platformRole: 'user',
      defaultWorkspaceId: DEMO_WORKSPACE_ID,
      createdAt: '2026-11-25T09:00:00.000Z',
      updatedAt: now,
    },
    membership: {
      uid: identity.uid,
      workspaceId: DEMO_WORKSPACE_ID,
      email: identity.email,
      displayName: identity.displayName,
      role,
      status: 'active',
      lastActiveAt: now,
      joinedAt: '2026-11-25T09:00:00.000Z',
      updatedAt: now,
    },
    userMembership: {
      workspaceId: DEMO_WORKSPACE_ID,
      workspaceName: 'VITTORE',
      workspaceSlug: DEMO_WORKSPACE_SLUG,
      role,
      status: 'active',
      joinedAt: '2026-11-25T09:00:00.000Z',
      updatedAt: now,
    },
  };
}
