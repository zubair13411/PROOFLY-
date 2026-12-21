import React, { useEffect, useState } from 'react';
import { Key, ShieldCheck, AlertTriangle } from 'lucide-react';
import { SettingsLayout } from '../../components/settings/SettingsLayout';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Checkbox, Select, TextInput } from '../../components/ui/FormControls';
import { SUPPORTED_CURRENCIES } from '../../utils/money';
import { WORKSPACE_ROLE_LABELS } from '../../utils/permissions';
import { useToast } from '../../components/ui/Toast';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { fetchWorkspaceMembers, transferOwnership } from '../../services/workspace/teamService';
import type { TransactionCategory, WorkspaceMemberRecord } from '../../types/workspace';

export const SettingsPage: React.FC = () => {
  const { firebaseUser, userProfile, updateProfile } = useAuth();
  const { activeWorkspace, activeRole, can, updateWorkspace, refreshWorkspaces } = useWorkspace();
  const { notify } = useToast();

  const [displayName, setDisplayName] = useState(
    userProfile?.displayName || firebaseUser?.displayName || ''
  );
  const [jobTitle, setJobTitle] = useState(userProfile?.jobTitle || '');
  const [savingProfile, setSavingProfile] = useState(false);

  const [wsName, setWsName] = useState(activeWorkspace?.name ?? '');
  const [wsCurrency, setWsCurrency] = useState(activeWorkspace?.currency ?? 'USD');
  const [wsTimezone, setWsTimezone] = useState(activeWorkspace?.timezone ?? 'UTC');
  const [wsPrefix, setWsPrefix] = useState(activeWorkspace?.referencePrefix ?? 'TX');
  const [wsCategory, setWsCategory] = useState<TransactionCategory>(
    activeWorkspace?.defaultTransactionCategory ?? 'physical_goods'
  );
  const [aiOptIn, setAiOptIn] = useState(Boolean(activeWorkspace?.aiAutoSuggestEnabled));
  const [savingWorkspace, setSavingWorkspace] = useState(false);

  const [members, setMembers] = useState<WorkspaceMemberRecord[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [showTransferModal, setShowTransferModal] = useState(false);
  const [transferTargetUid, setTransferTargetUid] = useState('');
  const [transferConfirmText, setTransferConfirmText] = useState('');
  const [transferring, setTransferring] = useState(false);

  const canManageWorkspace = can('workspace:update');
  const isOwner = activeRole === 'owner' && activeWorkspace?.ownerUid === firebaseUser?.uid;

  useEffect(() => {
    setDisplayName(userProfile?.displayName || firebaseUser?.displayName || '');
    setJobTitle(userProfile?.jobTitle || '');
  }, [userProfile?.displayName, userProfile?.jobTitle, firebaseUser?.displayName]);

  useEffect(() => {
    if (!activeWorkspace) return;
    setWsName(activeWorkspace.name);
    setWsCurrency(activeWorkspace.currency);
    setWsTimezone(activeWorkspace.timezone);
    setWsPrefix(activeWorkspace.referencePrefix);
    setWsCategory(activeWorkspace.defaultTransactionCategory);
    setAiOptIn(Boolean(activeWorkspace.aiAutoSuggestEnabled));
  }, [activeWorkspace]);

  useEffect(() => {
    let active = true;
    if (!activeWorkspace?.id || !can('members:read')) {
      setMembers([]);
      return;
    }
    setLoadingMembers(true);
    fetchWorkspaceMembers(activeWorkspace.id)
      .then((list) => {
        if (active) setMembers(list);
      })
      .catch(() => {
        if (active) setMembers([]);
      })
      .finally(() => {
        if (active) setLoadingMembers(false);
      });
    return () => {
      active = false;
    };
  }, [activeWorkspace?.id, can]);

  useEffect(() => {
    if (!showTransferModal) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !transferring) {
        setShowTransferModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showTransferModal, transferring]);

  const ownerRecord = members.find((m) => m.uid === activeWorkspace?.ownerUid);
  const transferableMembers = members.filter(
    (m) => m.uid !== activeWorkspace?.ownerUid && m.status === 'active'
  );

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    try {
      await updateProfile({ displayName, jobTitle });
      notify({ variant: 'success', title: 'Account profile saved' });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to save profile',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setSavingProfile(false);
    }
  };

  const handleSaveWorkspace = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canManageWorkspace) return;
    setSavingWorkspace(true);
    try {
      await updateWorkspace({
        name: wsName,
        currency: wsCurrency,
        timezone: wsTimezone,
        referencePrefix: wsPrefix,
        defaultTransactionCategory: wsCategory,
        aiAutoSuggestEnabled: aiOptIn,
      });
      notify({ variant: 'success', title: 'Workspace defaults updated' });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to update workspace',
        description: err instanceof Error ? err.message : 'Try again.',
      });
    } finally {
      setSavingWorkspace(false);
    }
  };

  const confirmationValid =
    transferConfirmText.trim().toUpperCase() === 'TRANSFER' ||
    (Boolean(activeWorkspace?.name) &&
      transferConfirmText.trim().toLowerCase() === activeWorkspace?.name.trim().toLowerCase());

  const handleTransferOwnership = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !firebaseUser || !transferTargetUid || !confirmationValid) return;
    setTransferring(true);
    try {
      await transferOwnership({
        workspaceId: activeWorkspace.id,
        newOwnerUid: transferTargetUid,
        currentOwnerUid: activeWorkspace.ownerUid,
        actorName: userProfile?.displayName || firebaseUser.email || 'Owner',
        confirmationText: transferConfirmText.trim(),
      });
      notify({ variant: 'success', title: 'Workspace ownership transferred' });
      setShowTransferModal(false);
      setTransferConfirmText('');
      await refreshWorkspaces();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to transfer ownership',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setTransferring(false);
    }
  };

  return (
    <SettingsLayout
      title="Account & Workspace Settings"
      subtitle="Manage your personal identity, isolated business workspace defaults, and workspace ownership."
    >
      <div className="space-y-6">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="rounded-[6px] border border-neutral-border bg-white p-6">
            <h2 className="font-display text-base font-semibold text-ink">Personal Profile</h2>
            <p className="mt-1 text-xs text-slate">
              Stored privately under your user record with strict owner-only PII protection.
            </p>

            <form onSubmit={handleSaveProfile} className="mt-5 space-y-4">
              <TextInput
                label="Account email"
                value={firebaseUser?.email ?? ''}
                disabled
              />
              <TextInput
                label="Display name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
              <TextInput
                label="Role / Job title"
                value={jobTitle}
                onChange={(e) => setJobTitle(e.target.value)}
                placeholder="Operations Manager"
              />
              <PrimaryButton type="submit" loading={savingProfile} size="sm">
                Save Personal Profile
              </PrimaryButton>
            </form>
          </section>

          <section className="rounded-[6px] border border-neutral-border bg-white p-6">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-ink">
                  Workspace Defaults
                </h2>
                <p className="mt-1 text-xs text-slate">
                  Your active role:{' '}
                  <span className="font-medium text-ink">
                    {activeRole ? WORKSPACE_ROLE_LABELS[activeRole] : 'Unknown'}
                  </span>
                </p>
              </div>
              <ShieldCheck className="h-5 w-5 text-[#1C5332] shrink-0" aria-hidden="true" />
            </div>

            <form onSubmit={handleSaveWorkspace} className="mt-5 space-y-4">
              <TextInput
                label="Business workspace name"
                value={wsName}
                onChange={(e) => setWsName(e.target.value)}
                disabled={!canManageWorkspace}
                required
              />
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Select
                  label="Default currency"
                  value={wsCurrency}
                  onChange={(e) => setWsCurrency(e.target.value)}
                  disabled={!canManageWorkspace}
                  options={SUPPORTED_CURRENCIES.map((c) => ({
                    value: c.code,
                    label: c.label,
                  }))}
                />
                <TextInput
                  label="Reference prefix"
                  value={wsPrefix}
                  onChange={(e) => setWsPrefix(e.target.value.toUpperCase())}
                  disabled={!canManageWorkspace}
                  required
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <TextInput
                  label="Timezone"
                  value={wsTimezone}
                  onChange={(e) => setWsTimezone(e.target.value)}
                  disabled={!canManageWorkspace}
                  required
                />
                <Select
                  label="Default category"
                  value={wsCategory}
                  onChange={(e) => setWsCategory(e.target.value as TransactionCategory)}
                  disabled={!canManageWorkspace}
                  options={[
                    { value: 'physical_goods', label: 'Physical Goods' },
                    { value: 'digital_goods', label: 'Digital Goods' },
                    { value: 'service', label: 'Service / Milestone' },
                    { value: 'wholesale', label: 'Wholesale / B2B' },
                    { value: 'other', label: 'Other' },
                  ]}
                />
              </div>
              <Checkbox
                label="Opt-in to human-reviewed AI suggestions for intelligence modules."
                checked={aiOptIn}
                onChange={(e) => setAiOptIn(e.target.checked)}
                disabled={!canManageWorkspace}
              />

              {canManageWorkspace ? (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <PrimaryButton type="submit" loading={savingWorkspace} size="sm">
                    Save Workspace Settings
                  </PrimaryButton>
                  <SecondaryButton to="/onboarding" size="sm">
                    Create Additional Workspace
                  </SecondaryButton>
                </div>
              ) : (
                <p className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-slate">
                  Only workspace Owners and Admins can modify workspace defaults.
                </p>
              )}
            </form>
          </section>
        </div>

        {/* Workspace Governance & Ownership */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <Key className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
                <h2 className="font-display text-base font-semibold text-ink">
                  Workspace Governance & Ownership
                </h2>
              </div>
              <p className="mt-1 text-xs text-slate">
                Primary owner accountability, tenant identifier metadata, and explicit ownership transfer.
              </p>
            </div>
            {isOwner && (
              <SecondaryButton
                size="sm"
                disabled={transferableMembers.length === 0 || loadingMembers}
                onClick={() => {
                  setTransferTargetUid(transferableMembers[0]?.uid ?? '');
                  setTransferConfirmText('');
                  setShowTransferModal(true);
                }}
              >
                Transfer Ownership...
              </SecondaryButton>
            )}
          </div>

          <div className="mt-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 border-t border-neutral-border pt-4 text-xs">
            <div>
              <div className="text-slate">Workspace ID</div>
              <div className="mt-0.5 font-mono text-ink break-all">{activeWorkspace?.id ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate">Workspace Slug</div>
              <div className="mt-0.5 font-mono text-ink">{activeWorkspace?.slug ?? '—'}</div>
            </div>
            <div>
              <div className="text-slate">Status</div>
              <div className="mt-0.5 capitalize font-medium text-ink">
                {activeWorkspace?.status ?? '—'}
              </div>
            </div>
            <div>
              <div className="text-slate">Primary Owner</div>
              <div className="mt-0.5 font-medium text-ink">
                {ownerRecord
                  ? `${ownerRecord.displayName} (${ownerRecord.email})`
                  : activeWorkspace?.ownerUid
                    ? `User ${activeWorkspace.ownerUid}`
                    : '—'}
              </div>
            </div>
          </div>

          {isOwner && !loadingMembers && transferableMembers.length === 0 && (
            <p className="mt-4 rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-slate">
              Invite and activate at least one other workspace member before transferring primary ownership.
            </p>
          )}
        </section>
      </div>

      {/* Ownership Transfer Modal */}
      {showTransferModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !transferring) setShowTransferModal(false);
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
            <div className="flex items-start gap-2.5">
              <AlertTriangle className="h-5 w-5 text-amber-600 shrink-0 mt-0.5" aria-hidden="true" />
              <div>
                <h3 className="font-display text-base font-semibold text-ink">
                  Confirm Ownership Transfer
                </h3>
                <p className="mt-1 text-xs text-slate leading-relaxed">
                  Transferring ownership updates the workspace owner immediately and demotes your role to Admin. This action is logged in the immutable workspace audit trail.
                </p>
              </div>
            </div>

            <form onSubmit={handleTransferOwnership} className="space-y-4">
              <Select
                label="New Primary Owner"
                value={transferTargetUid}
                onChange={(e) => setTransferTargetUid(e.target.value)}
                options={transferableMembers.map((m) => ({
                  value: m.uid,
                  label: `${m.displayName} (${m.email}) — ${WORKSPACE_ROLE_LABELS[m.role]}`,
                }))}
                required
              />

              <TextInput
                label={`Type TRANSFER or "${activeWorkspace?.name}" to confirm`}
                value={transferConfirmText}
                onChange={(e) => setTransferConfirmText(e.target.value)}
                placeholder="TRANSFER"
                required
              />

              <div className="flex justify-end gap-2.5 pt-2">
                <SecondaryButton
                  type="button"
                  size="sm"
                  onClick={() => setShowTransferModal(false)}
                >
                  Cancel
                </SecondaryButton>
                <PrimaryButton
                  type="submit"
                  size="sm"
                  loading={transferring}
                  disabled={!transferTargetUid || !confirmationValid}
                >
                  Transfer Ownership
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}
    </SettingsLayout>
  );
};
