export type WorkspaceRole =
  | 'owner'
  | 'admin'
  | 'manager'
  | 'analyst'
  | 'contributor'
  | 'member'
  | 'viewer';

export type AssignableWorkspaceRole =
  | 'admin'
  | 'manager'
  | 'analyst'
  | 'contributor'
  | 'member'
  | 'viewer';

export type UserStatus = 'active' | 'suspended';

export type PlatformRole = 'user' | 'super_admin';

export type AuthStatus = 'initializing' | 'logged_out' | 'authenticated';

export type PermissionKey =
  | 'workspace:read'
  | 'workspace:update'
  | 'workspace:manage_members'
  | 'workspace:transfer_ownership'
  | 'members:read'
  | 'members:invite'
  | 'members:update_role'
  | 'members:remove'
  | 'transactions:read'
  | 'transactions:create'
  | 'transactions:update'
  | 'transactions:change_status'
  | 'transactions:archive'
  | 'transactions:restore'
  | 'evidence:read'
  | 'evidence:upload'
  | 'evidence:update'
  | 'evidence:link'
  | 'evidence:archive'
  | 'evidence:restore'
  | 'evidence:recheck_integrity'
  | 'checklists:manage'
  | 'intelligence:read'
  | 'intelligence:run'
  | 'intelligence:review'
  | 'intelligence:suggest'
  | 'relationships:confirm'
  | 'suggestions:reject'
  | 'complaints:read'
  | 'complaints:create'
  | 'complaints:update'
  | 'complaints:assign'
  | 'complaints:resolve'
  | 'complaints:manage'
  | 'reports:read'
  | 'reports:create'
  | 'reports:export'
  | 'analytics:read'
  | 'integrity:read'
  | 'integrity:recheck'
  | 'shares:create'
  | 'shares:read'
  | 'shares:revoke'
  | 'audit:read'
  | 'redaction:read'
  | 'redaction:scan'
  | 'redaction:approve';

export interface UserProfile {
  uid: string;
  email: string;
  displayName: string;
  jobTitle?: string;
  photoUrl?: string;
  status: UserStatus;
  platformRole: PlatformRole;
  defaultWorkspaceId?: string;
  createdAt: string;
  updatedAt: string;
}
