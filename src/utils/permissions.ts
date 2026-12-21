import type { PermissionKey, WorkspaceRole } from '../types/auth';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../types/workspace';

export const WORKSPACE_ROLE_LABELS: Record<WorkspaceRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  manager: 'Manager',
  analyst: 'Analyst',
  contributor: 'Contributor',
  member: 'Member (Standard)',
  viewer: 'Viewer',
};

export const WORKSPACE_ROLE_DESCRIPTIONS: Record<WorkspaceRole, string> = {
  owner:
    'Full workspace administration, ownership transfer, member/role governance, sharing, reports, and audit logs.',
  admin:
    'Manage workspace settings, team invitations, role assignments (excluding owner), external shares, and audit logs.',
  manager:
    'Manage daily transactions, evidence archive/restore, checklists, complaints assignment, reports, integrity checks, and resource shares.',
  analyst:
    'Review evidence, run and review AI/consistency intelligence, investigate complaints, verify SHA-256 integrity, and export reports.',
  contributor:
    'Create and update transactions, upload and link evidence, manage checklists, and log customer complaints.',
  member:
    'Legacy standard workspace contributor role with operational permissions across transactions, evidence, complaints, and reports.',
  viewer:
    'Strictly read-only access to workspace records, intelligence summaries, integrity status, and reports.',
};

export const WORKSPACE_ROLE_RANK: Record<WorkspaceRole, number> = {
  owner: 100,
  admin: 80,
  manager: 60,
  analyst: 50,
  contributor: 40,
  member: 40,
  viewer: 10,
};

export const ASSIGNABLE_WORKSPACE_ROLES: Exclude<WorkspaceRole, 'owner'>[] = [
  'admin',
  'manager',
  'analyst',
  'contributor',
  'viewer',
];

export const ALL_VALID_WORKSPACE_ROLES: WorkspaceRole[] = [
  'owner',
  'admin',
  'manager',
  'analyst',
  'contributor',
  'member',
  'viewer',
];

const OWNER_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'workspace:update',
  'workspace:manage_members',
  'workspace:transfer_ownership',
  'members:read',
  'members:invite',
  'members:update_role',
  'members:remove',
  'transactions:read',
  'transactions:create',
  'transactions:update',
  'transactions:change_status',
  'transactions:archive',
  'transactions:restore',
  'evidence:read',
  'evidence:upload',
  'evidence:update',
  'evidence:link',
  'evidence:archive',
  'evidence:restore',
  'evidence:recheck_integrity',
  'checklists:manage',
  'intelligence:read',
  'intelligence:run',
  'intelligence:review',
  'intelligence:suggest',
  'relationships:confirm',
  'suggestions:reject',
  'complaints:read',
  'complaints:create',
  'complaints:update',
  'complaints:assign',
  'complaints:resolve',
  'complaints:manage',
  'reports:read',
  'reports:create',
  'reports:export',
  'analytics:read',
  'integrity:read',
  'integrity:recheck',
  'shares:create',
  'shares:read',
  'shares:revoke',
  'audit:read',
  'redaction:read',
  'redaction:scan',
  'redaction:approve',
];

const ADMIN_PERMISSIONS: PermissionKey[] = OWNER_PERMISSIONS.filter(
  (p) => p !== 'workspace:transfer_ownership'
);

const MANAGER_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'members:read',
  'transactions:read',
  'transactions:create',
  'transactions:update',
  'transactions:change_status',
  'transactions:archive',
  'transactions:restore',
  'evidence:read',
  'evidence:upload',
  'evidence:update',
  'evidence:link',
  'evidence:archive',
  'evidence:restore',
  'evidence:recheck_integrity',
  'checklists:manage',
  'intelligence:read',
  'intelligence:run',
  'intelligence:review',
  'intelligence:suggest',
  'relationships:confirm',
  'suggestions:reject',
  'complaints:read',
  'complaints:create',
  'complaints:update',
  'complaints:assign',
  'complaints:resolve',
  'complaints:manage',
  'reports:read',
  'reports:create',
  'reports:export',
  'analytics:read',
  'integrity:read',
  'integrity:recheck',
  'shares:create',
  'shares:read',
  'shares:revoke',
  'redaction:read',
  'redaction:scan',
  'redaction:approve',
];

const ANALYST_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'members:read',
  'transactions:read',
  'evidence:read',
  'evidence:update',
  'evidence:link',
  'evidence:recheck_integrity',
  'intelligence:read',
  'intelligence:run',
  'intelligence:review',
  'intelligence:suggest',
  'relationships:confirm',
  'suggestions:reject',
  'complaints:read',
  'complaints:update',
  'complaints:resolve',
  'complaints:manage',
  'reports:read',
  'reports:create',
  'reports:export',
  'analytics:read',
  'integrity:read',
  'integrity:recheck',
  'redaction:read',
  'redaction:scan',
  'redaction:approve',
];

const CONTRIBUTOR_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'members:read',
  'transactions:read',
  'transactions:create',
  'transactions:update',
  'transactions:change_status',
  'evidence:read',
  'evidence:upload',
  'evidence:update',
  'evidence:link',
  'evidence:recheck_integrity',
  'checklists:manage',
  'intelligence:read',
  'intelligence:suggest',
  'complaints:read',
  'complaints:create',
  'complaints:update',
  'reports:read',
  'analytics:read',
  'integrity:read',
  'integrity:recheck',
  'redaction:read',
  'redaction:scan',
];

// Preserved backward-compatible permissions for legacy 'member' role
const MEMBER_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'members:read',
  'transactions:read',
  'transactions:create',
  'transactions:update',
  'transactions:change_status',
  'evidence:read',
  'evidence:upload',
  'evidence:update',
  'evidence:link',
  'evidence:recheck_integrity',
  'checklists:manage',
  'intelligence:read',
  'intelligence:run',
  'intelligence:review',
  'intelligence:suggest',
  'relationships:confirm',
  'suggestions:reject',
  'complaints:read',
  'complaints:create',
  'complaints:update',
  'complaints:resolve',
  'reports:read',
  'reports:create',
  'reports:export',
  'analytics:read',
  'integrity:read',
  'integrity:recheck',
  'redaction:read',
  'redaction:scan',
];

const VIEWER_PERMISSIONS: PermissionKey[] = [
  'workspace:read',
  'members:read',
  'transactions:read',
  'evidence:read',
  'intelligence:read',
  'complaints:read',
  'reports:read',
  'analytics:read',
  'integrity:read',
  'redaction:read',
];

const ROLE_PERMISSION_MAP: Record<WorkspaceRole, ReadonlySet<PermissionKey>> = {
  owner: new Set<PermissionKey>(OWNER_PERMISSIONS),
  admin: new Set<PermissionKey>(ADMIN_PERMISSIONS),
  manager: new Set<PermissionKey>(MANAGER_PERMISSIONS),
  analyst: new Set<PermissionKey>(ANALYST_PERMISSIONS),
  contributor: new Set<PermissionKey>(CONTRIBUTOR_PERMISSIONS),
  member: new Set<PermissionKey>(MEMBER_PERMISSIONS),
  viewer: new Set<PermissionKey>(VIEWER_PERMISSIONS),
};

export interface PermissionMatrixGroup {
  category: string;
  permissions: {
    key: PermissionKey;
    label: string;
    description: string;
  }[];
}

export const PERMISSION_MATRIX_GROUPS: PermissionMatrixGroup[] = [
  {
    category: 'Workspace Governance & Audit',
    permissions: [
      { key: 'workspace:read', label: 'View workspace', description: 'Access workspace settings and profile.' },
      { key: 'workspace:update', label: 'Edit workspace settings', description: 'Modify business defaults, prefix, and currency.' },
      { key: 'workspace:transfer_ownership', label: 'Transfer ownership', description: 'Transfer primary workspace ownership to an active member.' },
      { key: 'audit:read', label: 'Read audit log', description: 'Inspect immutable admin, team, sharing, and security logs.' },
    ],
  },
  {
    category: 'Team & Roles',
    permissions: [
      { key: 'members:read', label: 'View directory', description: 'View workspace team members and assigned roles.' },
      { key: 'members:invite', label: 'Invite members', description: 'Create, resend, and revoke workspace invitations.' },
      { key: 'members:update_role', label: 'Change member roles', description: 'Promote or demote non-owner roles.' },
      { key: 'members:remove', label: 'Suspend / remove members', description: 'Suspend or remove non-owner workspace access.' },
    ],
  },
  {
    category: 'Transactions & Evidence',
    permissions: [
      { key: 'transactions:read', label: 'Read transactions', description: 'View transaction ledger and timelines.' },
      { key: 'transactions:create', label: 'Create transactions', description: 'Record new business transactions.' },
      { key: 'transactions:update', label: 'Update transactions', description: 'Edit details and payment/delivery statuses.' },
      { key: 'transactions:archive', label: 'Archive / restore transactions', description: 'Soft-archive or restore transaction records.' },
      { key: 'evidence:read', label: 'Read evidence vault', description: 'View evidence files and metadata.' },
      { key: 'evidence:upload', label: 'Upload evidence', description: 'Upload documents into Evidence Vault.' },
      { key: 'evidence:update', label: 'Review & edit evidence', description: 'Update evidence metadata and review status.' },
      { key: 'evidence:archive', label: 'Archive / restore evidence', description: 'Soft-archive or restore evidence records.' },
    ],
  },
  {
    category: 'Intelligence, Complaints & Integrity',
    permissions: [
      { key: 'intelligence:read', label: 'View intelligence', description: 'View matching suggestions and consistency findings.' },
      { key: 'intelligence:run', label: 'Run AI & matching', description: 'Trigger AI extraction, search, and cross-checks.' },
      { key: 'intelligence:review', label: 'Review AI findings', description: 'Confirm or reject matching and relationship links.' },
      { key: 'complaints:read', label: 'View complaints', description: 'Inspect customer complaint logs.' },
      { key: 'complaints:manage', label: 'Manage & resolve complaints', description: 'Triage, assign, and resolve complaints.' },
      { key: 'integrity:read', label: 'View integrity ledger', description: 'Inspect SHA-256 verification state.' },
      { key: 'integrity:recheck', label: 'Run integrity recheck', description: 'Verify stored bytes against baseline SHA-256 digest.' },
    ],
  },
  {
    category: 'Reports, Analytics & Sharing',
    permissions: [
      { key: 'reports:read', label: 'View reports', description: 'Access generated report snapshots.' },
      { key: 'reports:create', label: 'Generate reports', description: 'Create new transaction dossiers and dispute packets.' },
      { key: 'reports:export', label: 'Export PDF & CSV', description: 'Download formatted PDF dossiers and CSV tables.' },
      { key: 'analytics:read', label: 'View analytics', description: 'View operational risk, compliance, and volume analytics.' },
      { key: 'shares:read', label: 'View external shares', description: 'List active, expired, and revoked external share links.' },
      { key: 'shares:create', label: 'Create external shares', description: 'Issue scoped external read-only share links.' },
      { key: 'shares:revoke', label: 'Revoke external shares', description: 'Immediately revoke active share links.' },
    ],
  },
  {
    category: 'Privacy & Redaction',
    permissions: [
      { key: 'redaction:read', label: 'View redaction jobs', description: 'View privacy scan summaries, derivative provenance, and redaction audit logs.' },
      { key: 'redaction:scan', label: 'Scan & propose redactions', description: 'Run local sensitive data scans and draw manual redaction boxes.' },
      { key: 'redaction:approve', label: 'Approve & generate redacted derivatives', description: 'Approve sensitive detections and seal permanently redacted derivative files.' },
    ],
  },
];

export function isValidWorkspaceRole(role: unknown): role is WorkspaceRole {
  return typeof role === 'string' && (ALL_VALID_WORKSPACE_ROLES as string[]).includes(role);
}

export function getPermissionsForRole(role: WorkspaceRole | null | undefined): PermissionKey[] {
  if (!role) return [];
  return Array.from(ROLE_PERMISSION_MAP[role] ?? []);
}

export function hasPermission(
  role: WorkspaceRole | null | undefined,
  permission: PermissionKey
): boolean {
  if (!role) return false;
  return ROLE_PERMISSION_MAP[role]?.has(permission) ?? false;
}

export function canAccessWorkspace(
  workspaceStatus: WorkspaceStatus | null | undefined,
  memberStatus: WorkspaceMemberStatus | null | undefined
): boolean {
  return workspaceStatus === 'active' && memberStatus === 'active';
}

export function assertRolePermission(
  role: WorkspaceRole | null | undefined,
  permission: PermissionKey
): void {
  if (!hasPermission(role, permission)) {
    throw new Error(`Permission denied: role '${role ?? 'none'}' lacks '${permission}'.`);
  }
}

export function canManageTargetRole(params: {
  actorRole: WorkspaceRole;
  actorUid: string;
  targetCurrentRole: WorkspaceRole;
  targetNewRole?: WorkspaceRole;
  targetUid: string;
  ownerUid: string;
}): { allowed: boolean; reason?: string } {
  const { actorRole, actorUid, targetCurrentRole, targetNewRole, targetUid, ownerUid } = params;

  if (targetUid === ownerUid || targetCurrentRole === 'owner') {
    return {
      allowed: false,
      reason: 'Primary workspace owner cannot be modified, demoted, suspended, or removed. Use Ownership Transfer.',
    };
  }

  if (targetNewRole === 'owner') {
    return {
      allowed: false,
      reason: 'Owner role can only be assigned through explicit Ownership Transfer.',
    };
  }

  if (actorUid === targetUid) {
    return {
      allowed: false,
      reason: 'You cannot modify your own role or suspend yourself.',
    };
  }

  if (actorRole !== 'owner' && actorRole !== 'admin') {
    return {
      allowed: false,
      reason: 'Only workspace owners and admins can manage team roles.',
    };
  }

  // Prevent privilege escalation: admins cannot modify members to a role higher than admin (already capped since owner is blocked)
  // Also enforce role ceiling
  if (targetNewRole && WORKSPACE_ROLE_RANK[targetNewRole] > WORKSPACE_ROLE_RANK[actorRole]) {
    return {
      allowed: false,
      reason: 'Cannot assign a role higher than your own.',
    };
  }

  return { allowed: true };
}
