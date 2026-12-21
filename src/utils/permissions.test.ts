import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  ALL_VALID_WORKSPACE_ROLES,
  PERMISSION_MATRIX_GROUPS,
  assertRolePermission,
  canAccessWorkspace,
  canManageTargetRole,
  hasPermission,
  isValidWorkspaceRole,
} from './permissions.ts';

describe('Workspace Role-Based Access Control (Least Privilege)', () => {
  it('recognizes all supported Prompt 09 roles plus legacy member role', () => {
    for (const role of ALL_VALID_WORKSPACE_ROLES) {
      assert.equal(isValidWorkspaceRole(role), true);
    }
    assert.equal(isValidWorkspaceRole('superadmin'), false);
    assert.equal(isValidWorkspaceRole(null), false);
    assert.ok(PERMISSION_MATRIX_GROUPS.length >= 5);
  });

  it('enforces read-only access for viewer role', () => {
    assert.equal(hasPermission('viewer', 'workspace:read'), true);
    assert.equal(hasPermission('viewer', 'transactions:read'), true);
    assert.equal(hasPermission('viewer', 'analytics:read'), true);
    assert.equal(hasPermission('viewer', 'reports:read'), true);
    assert.equal(hasPermission('viewer', 'transactions:create'), false);
    assert.equal(hasPermission('viewer', 'transactions:update'), false);
    assert.equal(hasPermission('viewer', 'transactions:archive'), false);
    assert.equal(hasPermission('viewer', 'shares:create'), false);
    assert.equal(hasPermission('viewer', 'audit:read'), false);
    assert.throws(() => assertRolePermission('viewer', 'transactions:create'));
  });

  it('enforces contributor, analyst, manager, admin, and owner boundaries', () => {
    // Contributor can create/update/upload but cannot review AI, archive, share, or read audit logs
    assert.equal(hasPermission('contributor', 'transactions:create'), true);
    assert.equal(hasPermission('contributor', 'evidence:upload'), true);
    assert.equal(hasPermission('contributor', 'transactions:archive'), false);
    assert.equal(hasPermission('contributor', 'intelligence:review'), false);
    assert.equal(hasPermission('contributor', 'shares:create'), false);
    assert.equal(hasPermission('contributor', 'audit:read'), false);

    // Analyst can review AI, investigate complaints, verify integrity, create reports, but cannot edit workspace or manage team
    assert.equal(hasPermission('analyst', 'intelligence:review'), true);
    assert.equal(hasPermission('analyst', 'reports:create'), true);
    assert.equal(hasPermission('analyst', 'reports:export'), true);
    assert.equal(hasPermission('analyst', 'integrity:recheck'), true);
    assert.equal(hasPermission('analyst', 'transactions:create'), false);
    assert.equal(hasPermission('analyst', 'members:invite'), false);
    assert.equal(hasPermission('analyst', 'audit:read'), false);

    // Manager can archive/restore and create/revoke shares, but cannot manage workspace settings, members, or audit logs
    assert.equal(hasPermission('manager', 'transactions:archive'), true);
    assert.equal(hasPermission('manager', 'transactions:restore'), true);
    assert.equal(hasPermission('manager', 'shares:create'), true);
    assert.equal(hasPermission('manager', 'shares:revoke'), true);
    assert.equal(hasPermission('manager', 'workspace:update'), false);
    assert.equal(hasPermission('manager', 'members:invite'), false);
    assert.equal(hasPermission('manager', 'audit:read'), false);

    // Admin has full operational + team + sharing + audit log rights except ownership transfer
    assert.equal(hasPermission('admin', 'workspace:update'), true);
    assert.equal(hasPermission('admin', 'members:invite'), true);
    assert.equal(hasPermission('admin', 'members:update_role'), true);
    assert.equal(hasPermission('admin', 'members:remove'), true);
    assert.equal(hasPermission('admin', 'audit:read'), true);
    assert.equal(hasPermission('admin', 'workspace:transfer_ownership'), false);

    // Owner has all permissions including ownership transfer
    assert.equal(hasPermission('owner', 'workspace:transfer_ownership'), true);
    assert.equal(hasPermission('owner', 'audit:read'), true);
  });

  it('preserves legacy member role compatibility', () => {
    assert.equal(hasPermission('member', 'transactions:create'), true);
    assert.equal(hasPermission('member', 'transactions:update'), true);
    assert.equal(hasPermission('member', 'transactions:archive'), false);
    assert.equal(hasPermission('member', 'workspace:update'), false);
    assert.equal(hasPermission('member', 'shares:create'), false);
  });

  it('denies access whenever workspace or member is suspended, invited, or removed', () => {
    assert.equal(canAccessWorkspace('active', 'active'), true);
    assert.equal(canAccessWorkspace('suspended', 'active'), false);
    assert.equal(canAccessWorkspace('active', 'suspended'), false);
    assert.equal(canAccessWorkspace('active', 'invited'), false);
    assert.equal(canAccessWorkspace('active', 'removed'), false);
  });

  it('enforces canManageTargetRole privilege escalation and owner protection rules', () => {
    // Owner cannot be modified or demoted directly
    assert.equal(
      canManageTargetRole({
        actorRole: 'admin',
        actorUid: 'u_admin',
        targetCurrentRole: 'owner',
        targetNewRole: 'viewer',
        targetUid: 'u_owner',
        ownerUid: 'u_owner',
      }).allowed,
      false
    );

    // Assigning owner role directly via role edit is blocked
    assert.equal(
      canManageTargetRole({
        actorRole: 'owner',
        actorUid: 'u_owner',
        targetCurrentRole: 'admin',
        targetNewRole: 'owner',
        targetUid: 'u_admin',
        ownerUid: 'u_owner',
      }).allowed,
      false
    );

    // Self-edit is blocked
    assert.equal(
      canManageTargetRole({
        actorRole: 'admin',
        actorUid: 'u_admin',
        targetCurrentRole: 'admin',
        targetNewRole: 'viewer',
        targetUid: 'u_admin',
        ownerUid: 'u_owner',
      }).allowed,
      false
    );

    // Non-admin manager cannot change roles
    assert.equal(
      canManageTargetRole({
        actorRole: 'manager',
        actorUid: 'u_mgr',
        targetCurrentRole: 'viewer',
        targetNewRole: 'contributor',
        targetUid: 'u_viewer',
        ownerUid: 'u_owner',
      }).allowed,
      false
    );

    // Admin can manage viewer -> analyst
    assert.equal(
      canManageTargetRole({
        actorRole: 'admin',
        actorUid: 'u_admin',
        targetCurrentRole: 'viewer',
        targetNewRole: 'analyst',
        targetUid: 'u_viewer',
        ownerUid: 'u_owner',
      }).allowed,
      true
    );
  });
});
