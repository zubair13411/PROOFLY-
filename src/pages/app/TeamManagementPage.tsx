import React, { useEffect, useMemo, useState } from 'react';
import {
  UserPlus,
  Users,
  Copy,
  Check,
  Ban,
  RotateCw,
  Trash2,
  Eye,
  LogOut,
  AlertTriangle,
} from 'lucide-react';
import { SettingsLayout } from '../../components/settings/SettingsLayout';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { TextInput, Select } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';
import {
  ASSIGNABLE_WORKSPACE_ROLES,
  WORKSPACE_ROLE_DESCRIPTIONS,
  WORKSPACE_ROLE_LABELS,
  canManageTargetRole,
} from '../../utils/permissions';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import {
  fetchWorkspaceMembers,
  fetchWorkspaceInvitations,
  inviteMember,
  resendInvitation,
  revokeInvitation,
  updateMemberRole,
  suspendMember,
  reactivateMember,
  removeMember,
  leaveWorkspace,
  type InvitationRecord,
} from '../../services/workspace/teamService';
import type { WorkspaceMemberRecord } from '../../types/workspace';
import type { WorkspaceRole } from '../../types/auth';
import { copyToClipboard } from '../../utils/clipboard';

function getMemberInitials(name: string, email: string): string {
  const source = (name || email || 'U').trim();
  const parts = source.split(/\s+/).filter(Boolean);
  if (parts.length >= 2) {
    return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  }
  return source.slice(0, 2).toUpperCase();
}

export const TeamManagementPage: React.FC = () => {
  const { activeWorkspace, activeRole, can, refreshWorkspaces } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [invitations, setInvitations] = useState<InvitationRecord[]>([]);
  const [loading, setLoading] = useState(true);

  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState<string>('all');
  const [statusFilter, setStatusFilter] = useState<string>('non_removed');

  const [showInviteModal, setShowInviteModal] = useState(false);
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteRole, setInviteRole] = useState<WorkspaceRole>('contributor');
  const [inviteExpiryDays, setInviteExpiryDays] = useState<string>('7');
  const [inviting, setInviting] = useState(false);
  const [lastInviteUrl, setLastInviteUrl] = useState<string | null>(null);
  const [lastInviteNote, setLastInviteNote] = useState<string | null>(null);
  const [copiedLink, setCopiedLink] = useState(false);

  const [selectedMemberDetail, setSelectedMemberDetail] = useState<WorkspaceMemberRecord | null>(null);
  const [pendingStatusAction, setPendingStatusAction] = useState<{
    member: WorkspaceMemberRecord;
    action: 'suspend' | 'reactivate' | 'remove';
  } | null>(null);
  const [processingStatusAction, setProcessingStatusAction] = useState(false);
  const [resendingInviteId, setResendingInviteId] = useState<string | null>(null);

  const [showLeaveConfirm, setShowLeaveConfirm] = useState(false);
  const [leavingWorkspace, setLeavingWorkspace] = useState(false);

  const isOwner = activeRole === 'owner' && activeWorkspace?.ownerUid === firebaseUser?.uid;
  const canInvite = can('members:invite');
  const canUpdateRole = can('members:update_role');
  const canRemoveMember = can('members:remove');

  const loadDirectory = async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    try {
      const [membersResult, invitesResult] = await Promise.allSettled([
        fetchWorkspaceMembers(activeWorkspace.id),
        canInvite ? fetchWorkspaceInvitations(activeWorkspace.id) : Promise.resolve([]),
      ]);

      if (membersResult.status === 'fulfilled') {
        setMembers(membersResult.value);
      } else {
        notify({
          variant: 'error',
          title: 'Unable to load team members',
          description: toFriendlyFirestoreMessage(membersResult.reason),
        });
      }

      if (invitesResult.status === 'fulfilled') {
        setInvitations(invitesResult.value);
      } else if (canInvite) {
        setInvitations([]);
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadDirectory();
  }, [activeWorkspace?.id, canInvite]);

  useEffect(() => {
    if (!showInviteModal && !selectedMemberDetail && !pendingStatusAction && !showLeaveConfirm) {
      return;
    }
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (pendingStatusAction && !processingStatusAction) setPendingStatusAction(null);
      else if (showLeaveConfirm && !leavingWorkspace) setShowLeaveConfirm(false);
      else if (selectedMemberDetail) setSelectedMemberDetail(null);
      else if (showInviteModal && !inviting) {
        setShowInviteModal(false);
        setLastInviteUrl(null);
        setLastInviteNote(null);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [
    showInviteModal,
    selectedMemberDetail,
    pendingStatusAction,
    showLeaveConfirm,
    processingStatusAction,
    leavingWorkspace,
    inviting,
  ]);

  const filteredMembers = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return members.filter((m) => {
      if (statusFilter === 'non_removed' && m.status === 'removed') return false;
      if (statusFilter !== 'all' && statusFilter !== 'non_removed' && m.status !== statusFilter) {
        return false;
      }
      if (roleFilter !== 'all' && m.role !== roleFilter) return false;
      if (
        q &&
        !m.displayName.toLowerCase().includes(q) &&
        !m.email.toLowerCase().includes(q)
      ) {
        return false;
      }
      return true;
    });
  }, [members, searchQuery, roleFilter, statusFilter]);

  const handleInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !firebaseUser) return;
    setInviting(true);
    try {
      const expiresInDays = Number(inviteExpiryDays) || 7;
      const { invitationId, plainToken } = await inviteMember({
        workspaceId: activeWorkspace.id,
        workspaceName: activeWorkspace.name,
        workspaceSlug: activeWorkspace.slug,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || firebaseUser.email || 'Admin',
        email: inviteEmail,
        role: inviteRole,
        expiresInDays,
      });
      const shareUrl = `${window.location.origin}/invite/accept?w=${encodeURIComponent(
        activeWorkspace.id
      )}&inv=${encodeURIComponent(invitationId)}#token=${plainToken}`;
      setLastInviteUrl(shareUrl);
      setLastInviteNote(
        `One-time invitation generated for ${inviteEmail.trim().toLowerCase()} (${WORKSPACE_ROLE_LABELS[inviteRole]}).`
      );
      notify({ variant: 'success', title: 'Invitation link generated' });
      setInviteEmail('');
      void loadDirectory();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to invite member',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setInviting(false);
    }
  };

  const handleResendInvite = async (inv: InvitationRecord) => {
    if (!activeWorkspace) return;
    setResendingInviteId(inv.id);
    try {
      const res = await resendInvitation({
        workspaceId: activeWorkspace.id,
        invitationId: inv.id,
      });
      const rotatedUrl = `${window.location.origin}/invite/accept?w=${encodeURIComponent(
        activeWorkspace.id
      )}&inv=${encodeURIComponent(inv.id)}#token=${res.plainToken}`;
      setLastInviteUrl(rotatedUrl);
      setLastInviteNote(
        `Rotated token for ${inv.email} (valid until ${new Date(res.expiresAt).toLocaleDateString()}). Prior link is now invalidated.`
      );
      setShowInviteModal(true);
      notify({ variant: 'success', title: 'Invitation token rotated' });
      void loadDirectory();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to resend invitation',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setResendingInviteId(null);
    }
  };

  const handleRevokeInvite = async (invitationId: string) => {
    if (!activeWorkspace || !firebaseUser) return;
    try {
      await revokeInvitation({
        workspaceId: activeWorkspace.id,
        invitationId,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || 'Admin',
      });
      notify({ variant: 'success', title: 'Invitation revoked' });
      void loadDirectory();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to revoke invitation',
        description: toFriendlyFirestoreMessage(err),
      });
    }
  };

  const handleRoleChange = async (targetMember: WorkspaceMemberRecord, newRole: WorkspaceRole) => {
    if (!activeWorkspace || !firebaseUser) return;
    try {
      await updateMemberRole({
        workspaceId: activeWorkspace.id,
        targetUid: targetMember.uid,
        newRole,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || 'Admin',
        ownerUid: activeWorkspace.ownerUid,
      });
      notify({
        variant: 'success',
        title: `Updated ${targetMember.displayName} to ${WORKSPACE_ROLE_LABELS[newRole]}`,
      });
      void loadDirectory();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to update role',
        description: toFriendlyFirestoreMessage(err),
      });
    }
  };

  const handleConfirmMemberStatusAction = async () => {
    if (!activeWorkspace || !firebaseUser || !pendingStatusAction) return;
    setProcessingStatusAction(true);
    try {
      const common = {
        workspaceId: activeWorkspace.id,
        targetUid: pendingStatusAction.member.uid,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || 'Admin',
        ownerUid: activeWorkspace.ownerUid,
      };
      if (pendingStatusAction.action === 'suspend') {
        await suspendMember(common);
        notify({ variant: 'success', title: 'Member access suspended' });
      } else if (pendingStatusAction.action === 'reactivate') {
        await reactivateMember(common);
        notify({ variant: 'success', title: 'Member access reactivated' });
      } else {
        await removeMember(common);
        notify({ variant: 'success', title: 'Member removed from workspace' });
      }
      setPendingStatusAction(null);
      void loadDirectory();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to update member status',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setProcessingStatusAction(false);
    }
  };

  const handleLeaveWorkspace = async () => {
    if (!activeWorkspace || !firebaseUser) return;
    setLeavingWorkspace(true);
    try {
      await leaveWorkspace({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        ownerUid: activeWorkspace.ownerUid,
      });
      notify({ variant: 'success', title: `Left ${activeWorkspace.name}` });
      setShowLeaveConfirm(false);
      await refreshWorkspaces();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to leave workspace',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setLeavingWorkspace(false);
    }
  };

  return (
    <SettingsLayout
      title="Team Directory & Invitations"
      subtitle="Manage workspace members, least-privilege roles, cryptographic invitations, and membership lifecycle."
      actions={
        canInvite ? (
          <PrimaryButton
            onClick={() => {
              setLastInviteUrl(null);
              setLastInviteNote(null);
              setShowInviteModal(true);
            }}
            size="sm"
          >
            <UserPlus className="h-4 w-4 mr-1.5" />
            Invite Member
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-6">
        {/* Search & Filters */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-4">
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
            <div className="sm:col-span-2 relative">
              <TextInput
                label="Search members"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by display name or email..."
              />
            </div>
            <Select
              label="Role filter"
              value={roleFilter}
              onChange={(e) => setRoleFilter(e.target.value)}
              options={[
                { value: 'all', label: 'All roles' },
                { value: 'owner', label: 'Owner' },
                { value: 'admin', label: 'Admin' },
                { value: 'manager', label: 'Manager' },
                { value: 'analyst', label: 'Analyst' },
                { value: 'contributor', label: 'Contributor' },
                { value: 'member', label: 'Member (Legacy)' },
                { value: 'viewer', label: 'Viewer' },
              ]}
            />
            <Select
              label="Status filter"
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              options={[
                { value: 'non_removed', label: 'Active & Suspended' },
                { value: 'active', label: 'Active only' },
                { value: 'suspended', label: 'Suspended only' },
                { value: 'removed', label: 'Removed only' },
                { value: 'all', label: 'All statuses' },
              ]}
            />
          </div>
        </section>

        {/* Directory Table */}
        <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-neutral-border bg-ivory/50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Users className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <span className="font-display text-sm font-semibold text-ink">
                {activeWorkspace?.name} Directory ({filteredMembers.length})
              </span>
            </div>
            <span className="text-xs text-slate">Least-Privilege RBAC Enforced</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate">Loading team directory...</div>
          ) : filteredMembers.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate">
              No members match your current filters.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-ivory text-slate font-medium border-b border-neutral-border">
                  <tr>
                    <th className="px-5 py-3">Member</th>
                    <th className="px-5 py-3">Email</th>
                    <th className="px-5 py-3">Role</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3">Last Active</th>
                    <th className="px-5 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-border">
                  {filteredMembers.map((m) => {
                    const isWorkspaceOwner = m.uid === activeWorkspace?.ownerUid;
                    const isSelf = m.uid === firebaseUser?.uid;
                    const roleManageCheck = activeRole
                      ? canManageTargetRole({
                          actorRole: activeRole,
                          actorUid: firebaseUser?.uid ?? '',
                          targetCurrentRole: m.role,
                          targetUid: m.uid,
                          ownerUid: activeWorkspace?.ownerUid ?? '',
                        })
                      : { allowed: false };
                    const canEditTarget =
                      canUpdateRole && roleManageCheck.allowed && m.status !== 'removed';
                    const canChangeStatus =
                      canRemoveMember && roleManageCheck.allowed && m.status !== 'removed';

                    return (
                      <tr key={m.uid} className="hover:bg-ivory/30">
                        <td className="px-5 py-3.5">
                          <div className="flex items-center gap-2.5">
                            <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-[4px] bg-ink text-[11px] font-semibold text-ivory">
                              {getMemberInitials(m.displayName, m.email)}
                            </div>
                            <div className="min-w-0">
                              <div className="flex flex-wrap items-center gap-1.5 font-medium text-ink">
                                <span className="truncate">{m.displayName}</span>
                                {isWorkspaceOwner && (
                                  <span className="rounded-[3px] bg-brass/20 text-brass-text px-1.5 py-0.5 text-[10px] font-semibold">
                                    Owner
                                  </span>
                                )}
                                {isSelf && (
                                  <span className="rounded-[3px] bg-neutral-border/50 text-slate px-1.5 py-0.5 text-[10px]">
                                    You
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-slate">{m.email}</td>
                        <td className="px-5 py-3.5">
                          {canEditTarget ? (
                            <select
                              aria-label={`Role for ${m.displayName}`}
                              value={m.role}
                              onChange={(e) =>
                                void handleRoleChange(m, e.target.value as WorkspaceRole)
                              }
                              className="rounded-[4px] border border-neutral-border bg-white px-2 py-1 text-xs text-ink"
                            >
                              {m.role === 'member' && (
                                <option value="member">Member (Legacy)</option>
                              )}
                              {ASSIGNABLE_WORKSPACE_ROLES.map((r) => (
                                <option key={r} value={r}>
                                  {WORKSPACE_ROLE_LABELS[r]}
                                </option>
                              ))}
                            </select>
                          ) : (
                            <span className="font-medium text-ink">
                              {WORKSPACE_ROLE_LABELS[m.role] ?? m.role}
                            </span>
                          )}
                        </td>
                        <td className="px-5 py-3.5">
                          <span
                            className={`inline-block rounded-[3px] px-2 py-0.5 text-[11px] font-medium capitalize ${
                              m.status === 'active'
                                ? 'bg-[#1C5332]/10 text-[#1C5332]'
                                : m.status === 'removed'
                                  ? 'bg-neutral-border/60 text-slate'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {m.status}
                          </span>
                        </td>
                        <td className="px-5 py-3.5 text-slate">
                          {m.lastActiveAt
                            ? new Date(m.lastActiveAt).toLocaleDateString()
                            : 'Not recorded'}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setSelectedMemberDetail(m)}
                              className="rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] text-ink hover:bg-ivory inline-flex items-center gap-1"
                              title="View member details"
                            >
                              <Eye className="h-3.5 w-3.5 text-slate" aria-hidden="true" />
                              Details
                            </button>
                            {canChangeStatus && m.status === 'active' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingStatusAction({ member: m, action: 'suspend' })
                                }
                                className="rounded-[3px] border border-neutral-border bg-white p-1.5 text-amber-700 hover:bg-amber-50"
                                title="Suspend member"
                                aria-label={`Suspend ${m.displayName}`}
                              >
                                <Ban className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                            {canChangeStatus && m.status === 'suspended' && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingStatusAction({ member: m, action: 'reactivate' })
                                }
                                className="rounded-[3px] border border-neutral-border bg-white px-2 py-1 text-[11px] text-[#1C5332] hover:bg-[#1C5332]/10"
                                title="Reactivate member"
                              >
                                Reactivate
                              </button>
                            )}
                            {canChangeStatus && (
                              <button
                                type="button"
                                onClick={() =>
                                  setPendingStatusAction({ member: m, action: 'remove' })
                                }
                                className="rounded-[3px] border border-neutral-border bg-white p-1.5 text-red-600 hover:bg-red-50"
                                title="Remove member"
                                aria-label={`Remove ${m.displayName}`}
                              >
                                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Invitations Table */}
        {canInvite && (
          <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
            <div className="px-6 py-4 border-b border-neutral-border bg-ivory/50 flex flex-wrap items-center justify-between gap-2">
              <span className="font-display text-sm font-semibold text-ink">
                Workspace Invitations ({invitations.length})
              </span>
              <span className="text-xs text-slate">
                256-bit SHA-256 Token Hashed · Manual Link Sharing Only
              </span>
            </div>
            {invitations.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate">
                No workspace invitations created yet.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-ivory text-slate font-medium border-b border-neutral-border">
                    <tr>
                      <th className="px-5 py-3">Invited Email</th>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-5 py-3">Status</th>
                      <th className="px-5 py-3">Expires</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border">
                    {invitations.map((inv) => {
                      const isExpired =
                        inv.status === 'pending' && new Date(inv.expiresAt).getTime() <= Date.now();
                      return (
                        <tr key={inv.id} className="hover:bg-ivory/30">
                          <td className="px-5 py-3 text-ink font-medium">{inv.email}</td>
                          <td className="px-5 py-3 text-slate">
                            {WORKSPACE_ROLE_LABELS[inv.role] ?? inv.role}
                          </td>
                          <td className="px-5 py-3 capitalize">
                            <span
                              className={`inline-block rounded-[3px] px-2 py-0.5 text-[11px] font-medium ${
                                inv.status === 'accepted'
                                  ? 'bg-[#1C5332]/10 text-[#1C5332]'
                                  : inv.status === 'pending' && !isExpired
                                    ? 'bg-brass/20 text-brass-text'
                                    : 'bg-neutral-border/50 text-slate'
                              }`}
                            >
                              {isExpired ? 'expired' : inv.status}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-slate">
                            {new Date(inv.expiresAt).toLocaleDateString()}
                          </td>
                          <td className="px-5 py-3 text-right">
                            {(inv.status === 'pending' || inv.status === 'expired') && (
                              <div className="inline-flex items-center gap-3">
                                <button
                                  type="button"
                                  disabled={resendingInviteId === inv.id}
                                  onClick={() => void handleResendInvite(inv)}
                                  className="inline-flex items-center gap-1 text-ink hover:underline font-medium disabled:opacity-50"
                                >
                                  <RotateCw className="h-3 w-3" aria-hidden="true" />
                                  {resendingInviteId === inv.id ? 'Rotating...' : 'Resend / Rotate'}
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void handleRevokeInvite(inv.id)}
                                  className="text-red-600 hover:underline font-medium"
                                >
                                  Revoke
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Leave Workspace Card */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-6 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
          <div>
            <h2 className="font-display text-sm font-semibold text-ink">Leave Workspace</h2>
            <p className="mt-1 text-xs text-slate">
              {isOwner
                ? 'As the primary workspace owner, transfer ownership to another active member under Workspace Settings before leaving.'
                : 'Remove your own membership from this workspace. Past evidence and activity attributions remain preserved for integrity.'}
            </p>
          </div>
          {!isOwner && (
            <SecondaryButton size="sm" onClick={() => setShowLeaveConfirm(true)}>
              <LogOut className="h-3.5 w-3.5 mr-1.5" aria-hidden="true" />
              Leave Workspace
            </SecondaryButton>
          )}
        </section>
      </div>

      {/* Invite Modal */}
      {showInviteModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !inviting) {
              setShowInviteModal(false);
              setLastInviteUrl(null);
              setLastInviteNote(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl">
            <h3 className="font-display text-base font-semibold text-ink">
              Generate Team Invitation
            </h3>
            <p className="mt-1 text-xs text-slate">
              Creates a single-use SHA-256 hashed invitation bound strictly to the recipient&apos;s verified account email.
            </p>

            <form onSubmit={handleInvite} className="mt-4 space-y-4">
              <TextInput
                label="Invited Email Address"
                type="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="colleague@business.com"
                required
              />
              <Select
                label="Assigned Role"
                value={inviteRole}
                onChange={(e) => setInviteRole(e.target.value as WorkspaceRole)}
                options={ASSIGNABLE_WORKSPACE_ROLES.map((r) => ({
                  value: r,
                  label: `${WORKSPACE_ROLE_LABELS[r]} — ${WORKSPACE_ROLE_DESCRIPTIONS[r].slice(0, 48)}...`,
                }))}
              />
              <Select
                label="Invitation Expiry"
                value={inviteExpiryDays}
                onChange={(e) => setInviteExpiryDays(e.target.value)}
                options={[
                  { value: '1', label: '24 hours' },
                  { value: '7', label: '7 days' },
                  { value: '14', label: '14 days' },
                  { value: '30', label: '30 days' },
                ]}
              />

              {lastInviteUrl && (
                <div className="rounded-[4px] border border-[#C6DEC9] bg-[#EEF7F0] p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-[#1C5332]">
                    {lastInviteNote || 'One-Time Invitation Link Ready:'}
                  </div>
                  <p className="text-[11px] text-[#1C5332]/90">
                    Copy and deliver this link manually — PROOFLY does not send automated invitation emails, and this secret token cannot be viewed again after closing.
                  </p>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      value={lastInviteUrl}
                      className="w-full rounded-[4px] border border-neutral-border bg-white px-2.5 py-1 text-xs font-mono text-ink select-all"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        const ok = await copyToClipboard(lastInviteUrl);
                        if (ok) {
                          setCopiedLink(true);
                          setTimeout(() => setCopiedLink(false), 2000);
                        } else {
                          notify({
                            variant: 'error',
                            title: 'Clipboard blocked — copy the link manually from the input field.',
                          });
                        }
                      }}
                      className="rounded-[4px] border border-neutral-border bg-white p-1.5 hover:bg-ivory cursor-pointer"
                      title="Copy invite link"
                    >
                      {copiedLink ? (
                        <Check className="h-4 w-4 text-[#1C5332]" />
                      ) : (
                        <Copy className="h-4 w-4 text-slate" />
                      )}
                    </button>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <SecondaryButton
                  type="button"
                  onClick={() => {
                    setShowInviteModal(false);
                    setLastInviteUrl(null);
                    setLastInviteNote(null);
                  }}
                  size="sm"
                >
                  Close
                </SecondaryButton>
                <PrimaryButton type="submit" loading={inviting} size="sm">
                  Create Invite Link
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Member Details Drawer / Modal */}
      {selectedMemberDetail && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget) setSelectedMemberDetail(null);
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-center gap-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-[4px] bg-ink text-sm font-semibold text-ivory">
                {getMemberInitials(selectedMemberDetail.displayName, selectedMemberDetail.email)}
              </div>
              <div>
                <h3 className="font-display text-base font-semibold text-ink">
                  {selectedMemberDetail.displayName}
                </h3>
                <p className="text-xs text-slate">{selectedMemberDetail.email}</p>
              </div>
            </div>

            <dl className="grid grid-cols-2 gap-3 rounded-[4px] border border-neutral-border bg-ivory/60 p-4 text-xs">
              <div>
                <dt className="text-slate">Role</dt>
                <dd className="mt-0.5 font-medium text-ink">
                  {WORKSPACE_ROLE_LABELS[selectedMemberDetail.role] ?? selectedMemberDetail.role}
                </dd>
              </div>
              <div>
                <dt className="text-slate">Status</dt>
                <dd className="mt-0.5 font-medium capitalize text-ink">
                  {selectedMemberDetail.status}
                </dd>
              </div>
              <div>
                <dt className="text-slate">Joined</dt>
                <dd className="mt-0.5 text-ink">
                  {selectedMemberDetail.joinedAt
                    ? new Date(selectedMemberDetail.joinedAt).toLocaleString()
                    : 'Not recorded'}
                </dd>
              </div>
              <div>
                <dt className="text-slate">Last Active</dt>
                <dd className="mt-0.5 text-ink">
                  {selectedMemberDetail.lastActiveAt
                    ? new Date(selectedMemberDetail.lastActiveAt).toLocaleString()
                    : 'Not recorded'}
                </dd>
              </div>
              <div className="col-span-2">
                <dt className="text-slate">Member UID</dt>
                <dd className="mt-0.5 font-mono text-[11px] text-ink break-all">
                  {selectedMemberDetail.uid}
                </dd>
              </div>
              {selectedMemberDetail.invitationId && (
                <div className="col-span-2">
                  <dt className="text-slate">Source Invitation</dt>
                  <dd className="mt-0.5 font-mono text-[11px] text-ink">
                    {selectedMemberDetail.invitationId}
                  </dd>
                </div>
              )}
            </dl>

            <div className="flex justify-end">
              <SecondaryButton size="sm" onClick={() => setSelectedMemberDetail(null)}>
                Close
              </SecondaryButton>
            </div>
          </div>
        </div>
      )}

      {/* Suspend / Reactivate / Remove Confirmation Modal */}
      {pendingStatusAction && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !processingStatusAction) {
              setPendingStatusAction(null);
            }
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
            <h3 className="font-display text-base font-semibold text-ink capitalize">
              {pendingStatusAction.action} Member Access
            </h3>
            <p className="text-xs text-slate leading-relaxed">
              {pendingStatusAction.action === 'suspend' &&
                `Suspend workspace access for ${pendingStatusAction.member.displayName} (${pendingStatusAction.member.email})? They can be reactivated later while historical evidence remains intact.`}
              {pendingStatusAction.action === 'reactivate' &&
                `Restore active workspace access for ${pendingStatusAction.member.displayName} (${pendingStatusAction.member.email}) with their assigned role (${WORKSPACE_ROLE_LABELS[pendingStatusAction.member.role]})?`}
              {pendingStatusAction.action === 'remove' &&
                `Remove ${pendingStatusAction.member.displayName} (${pendingStatusAction.member.email}) from this workspace? Their historical transaction and evidence attribution will be preserved, and they would require a new invitation to rejoin.`}
            </p>
            <div className="flex justify-end gap-2.5">
              <SecondaryButton
                type="button"
                size="sm"
                onClick={() => setPendingStatusAction(null)}
              >
                Cancel
              </SecondaryButton>
              <PrimaryButton
                type="button"
                size="sm"
                loading={processingStatusAction}
                onClick={() => void handleConfirmMemberStatusAction()}
              >
                Confirm
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}

      {/* Leave Workspace Confirmation Modal */}
      {showLeaveConfirm && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !leavingWorkspace) setShowLeaveConfirm(false);
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="font-display text-base font-semibold text-ink">
                  Leave {activeWorkspace?.name}?
                </h3>
                <p className="mt-1 text-xs text-slate leading-relaxed">
                  You will lose access to this workspace immediately and need a new invitation from an admin to rejoin.
                </p>
              </div>
            </div>
            <div className="flex justify-end gap-2.5">
              <SecondaryButton size="sm" onClick={() => setShowLeaveConfirm(false)}>
                Cancel
              </SecondaryButton>
              <PrimaryButton
                size="sm"
                loading={leavingWorkspace}
                onClick={() => void handleLeaveWorkspace()}
              >
                Confirm Leave
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}
    </SettingsLayout>
  );
};
