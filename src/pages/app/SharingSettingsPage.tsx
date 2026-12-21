import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  Ban,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Lock,
  Mail,
  Plus,
  Share2,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import { SettingsLayout } from '../../components/settings/SettingsLayout';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Checkbox, Select, TextInput, TextAreaInput } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';
import {
  createShareLink,
  listShareLinks,
  revokeShareLink,
  type ShareLinkRecord,
  type ShareResourceType,
} from '../../services/sharing/sharingService';
import { listWorkspaceReports } from '../../services/reports/reportService';
import { queryTransactionsPage } from '../../services/transactions/transactionService';
import { queryEvidencePage } from '../../services/evidence/evidenceService';
import { copyToClipboard } from '../../utils/clipboard';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

interface PickerOption {
  id: string;
  label: string;
  sublabel?: string;
}

type ShareStatusFilter = 'active' | 'expired' | 'revoked' | 'all';

function deriveShareStatus(share: ShareLinkRecord): 'active' | 'expired' | 'revoked' {
  if (share.isRevoked) return 'revoked';
  if (new Date(share.expiresAt).getTime() <= Date.now() || share.useCount >= share.maxUses) {
    return 'expired';
  }
  return 'active';
}

export const SharingSettingsPage: React.FC = () => {
  const { activeWorkspace, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();

  const canReadShares = can('shares:read');
  const canCreateShare = can('shares:create');
  const canRevokeShare = can('shares:revoke');
  const [searchParams, setSearchParams] = useSearchParams();
  const deepLinkedTxIdRef = useRef<string | null>(null);

  const [shares, setShares] = useState<ShareLinkRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<ShareStatusFilter>('active');
  const [search, setSearch] = useState('');

  // Create Share Modal state
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [resourceType, setResourceType] = useState<ShareResourceType>('transaction');
  const [resourceOptions, setResourceOptions] = useState<PickerOption[]>([]);
  const [loadingOptions, setLoadingOptions] = useState(false);
  const [selectedResourceIds, setSelectedResourceIds] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [expiresInDays, setExpiresInDays] = useState('7');
  const [maxUses, setMaxUses] = useState('25');
  const [allowDownload, setAllowDownload] = useState(false);
  const [redactedOnly, setRedactedOnly] = useState(false);
  const [recipientEmail, setRecipientEmail] = useState('');
  const [password, setPassword] = useState('');
  const [creating, setCreating] = useState(false);

  const [createdShareUrl, setCreatedShareUrl] = useState<string | null>(null);
  const [copiedUrl, setCopiedUrl] = useState(false);

  const [shareToRevoke, setShareToRevoke] = useState<ShareLinkRecord | null>(null);
  const [revoking, setRevoking] = useState(false);

  const loadShares = useCallback(async () => {
    if (!activeWorkspace || !canReadShares) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const items = await listShareLinks(activeWorkspace.id);
      setShares(items);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to load share links',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, canReadShares, notify]);

  useEffect(() => {
    void loadShares();
  }, [loadShares]);

  const loadPickerResources = useCallback(
    async (type: ShareResourceType) => {
      if (!activeWorkspace) return;
      setLoadingOptions(true);
      setSelectedResourceIds((prev) =>
        deepLinkedTxIdRef.current && (type === 'dispute_packet' || type === 'transaction')
          ? prev.length > 0
            ? prev
            : [deepLinkedTxIdRef.current]
          : []
      );
      try {
        if (type === 'report') {
          const reports = await listWorkspaceReports(activeWorkspace.id, 40);
          setResourceOptions(
            reports.map((r) => ({
              id: r.id,
              label: `${r.reportNumber} — ${r.title}`,
              sublabel: `${r.reportType.replace(/_/g, ' ')} · Created ${new Date(
                r.createdAt
              ).toLocaleDateString()}`,
            }))
          );
        } else if (type === 'transaction' || type === 'dispute_packet') {
          const page = await queryTransactionsPage({
            workspaceId: activeWorkspace.id,
            filters: {
              search: '',
              archivedScope: 'active',
              transactionStatus: 'all',
              paymentStatus: 'all',
              deliveryStatus: 'all',
              dateFrom: '',
              dateTo: '',
              sortField: 'orderDate',
              sortDirection: 'desc',
            },
            pageSize: 40,
          });
          setResourceOptions(
            page.items.map((tx) => ({
              id: tx.id,
              label: `${tx.transactionReference} — ${tx.customerName}`,
              sublabel: `${tx.currency} ${(tx.totalAmountMinor / 100).toFixed(2)} · Status: ${
                tx.transactionStatus
              }`,
            }))
          );
        } else {
          const page = await queryEvidencePage({
            workspaceId: activeWorkspace.id,
            filters: {
              search: '',
              archivedScope: 'active',
              category: 'all',
              reviewStatus: 'all',
              integrityStatus: 'all',
              linkedScope: 'all',
              transactionId: '',
              sortField: 'uploadedAt',
              sortDirection: 'desc',
            },
            pageSize: 40,
          });
          setResourceOptions(
            page.items.map((ev) => ({
              id: ev.id,
              label: ev.originalFileName,
              sublabel: `${
                ev.isRedactedDerivative
                  ? `[REDACTED DERIVATIVE v${ev.redactionVersion ?? 1}]`
                  : '[ORIGINAL]'
              } · ${ev.category.replace(/_/g, ' ')} · ${Math.max(
                1,
                Math.round(ev.fileSizeBytes / 1024)
              )} KB`,
            }))
          );
        }
      } catch {
        setResourceOptions([]);
      } finally {
        setLoadingOptions(false);
      }
    },
    [activeWorkspace]
  );

  useEffect(() => {
    const qpTxId = searchParams.get('transactionId')?.trim();
    if (!qpTxId || !canCreateShare) return;
    deepLinkedTxIdRef.current = qpTxId;
    setResourceType('dispute_packet');
    setSelectedResourceIds([qpTxId]);
    setCreatedShareUrl(null);
    setShowCreateModal(true);
    const next = new URLSearchParams(searchParams);
    next.delete('transactionId');
    setSearchParams(next, { replace: true });
  }, [searchParams, setSearchParams, canCreateShare]);

  useEffect(() => {
    if (showCreateModal) {
      void loadPickerResources(resourceType);
    }
  }, [showCreateModal, resourceType, loadPickerResources]);

  useEffect(() => {
    if (!showCreateModal && !shareToRevoke) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (shareToRevoke && !revoking) setShareToRevoke(null);
        else if (showCreateModal && !creating) setShowCreateModal(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [showCreateModal, shareToRevoke, revoking, creating]);

  const toggleResourceSelection = (id: string) => {
    const singleOnly = resourceType === 'report' || resourceType === 'transaction' || resourceType === 'dispute_packet';
    setSelectedResourceIds((prev) => {
      if (prev.includes(id)) return prev.filter((item) => item !== id);
      if (singleOnly) return [id];
      if (prev.length >= 25) return prev;
      return [...prev, id];
    });
  };

  const handleCreateShare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeWorkspace || !firebaseUser) return;
    if (selectedResourceIds.length === 0) {
      notify({ variant: 'error', title: 'Select at least one record to share' });
      return;
    }
    if (password && password.trim().length > 0 && password.trim().length < 6) {
      notify({ variant: 'error', title: 'Share password must be at least 6 characters' });
      return;
    }

    setCreating(true);
    try {
      const res = await createShareLink({
        workspaceId: activeWorkspace.id,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || firebaseUser.email || 'Member',
        resourceType,
        resourceIds: selectedResourceIds,
        title,
        description,
        expiresInDays: Number(expiresInDays) || 7,
        maxUses: Number(maxUses) || 25,
        allowDownload,
        redactedOnly,
        recipientEmail: recipientEmail.trim() || undefined,
        password: password.trim() || undefined,
      });
      setCreatedShareUrl(res.shareUrl);
      notify({ variant: 'success', title: 'Scoped external share link created' });
      await loadShares();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to create share link',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setCreating(false);
    }
  };

  const handleConfirmRevoke = async () => {
    if (!activeWorkspace || !firebaseUser || !shareToRevoke) return;
    setRevoking(true);
    try {
      await revokeShareLink({
        workspaceId: activeWorkspace.id,
        shareId: shareToRevoke.id,
        actorUid: firebaseUser.uid,
        actorName: userProfile?.displayName || firebaseUser.email || 'Admin',
      });
      notify({ variant: 'success', title: 'Share link revoked immediately' });
      setShareToRevoke(null);
      await loadShares();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to revoke share link',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setRevoking(false);
    }
  };

  const filteredShares = useMemo(() => {
    const q = search.trim().toLowerCase();
    return shares.filter((s) => {
      const derived = deriveShareStatus(s);
      if (statusFilter !== 'all' && derived !== statusFilter) return false;
      if (!q) return true;
      return (
        s.title.toLowerCase().includes(q) ||
        s.resourceType.toLowerCase().includes(q) ||
        (s.recipientEmail ?? '').toLowerCase().includes(q)
      );
    });
  }, [shares, statusFilter, search]);

  if (!canReadShares) {
    return (
      <SettingsLayout
        title="Secure External Sharing"
        subtitle="Manage scoped, time-limited, revocable read-only links for external counterparties."
      >
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center max-w-lg mx-auto space-y-3">
          <ShieldAlert className="h-9 w-9 text-amber-600 mx-auto" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-ink">
            External Sharing Restricted
          </h2>
          <p className="text-xs text-slate leading-relaxed">
            Your current role does not permit viewing or creating external share links. Contact a
            workspace Manager, Admin, or Owner to manage external shares.
          </p>
        </div>
      </SettingsLayout>
    );
  }

  return (
    <SettingsLayout
      title="Secure External Sharing"
      subtitle="Share strictly scoped records, reports, or dispute packets with optional password, email restriction, expiry, and download controls."
      actions={
        canCreateShare ? (
          <PrimaryButton
            size="sm"
            onClick={() => {
              deepLinkedTxIdRef.current = null;
              setCreatedShareUrl(null);
              setSelectedResourceIds([]);
              setTitle('');
              setDescription('');
              setPassword('');
              setRecipientEmail('');
              setAllowDownload(false);
              setRedactedOnly(false);
              setShowCreateModal(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            New Secure Share Link
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Controls */}
        <div className="rounded-[6px] border border-neutral-border bg-white p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(['active', 'expired', 'revoked', 'all'] as ShareStatusFilter[]).map((tab) => (
              <button
                key={tab}
                type="button"
                onClick={() => setStatusFilter(tab)}
                className={`rounded-[4px] px-3 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                  statusFilter === tab
                    ? 'bg-ink text-ivory'
                    : 'bg-ivory border border-neutral-border text-slate hover:text-ink'
                }`}
              >
                {tab}
              </button>
            ))}
          </div>

          <input
            type="text"
            aria-label="Filter share links"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search share title or recipient..."
            className="h-9 w-full sm:w-64 rounded-[4px] border border-neutral-border bg-white px-3 text-xs text-ink placeholder:text-slate/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
          />
        </div>

        {/* Share List */}
        <div className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="px-6 py-3.5 border-b border-neutral-border bg-ivory/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Share2 className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <span className="font-display text-sm font-semibold text-ink">
                Scoped Share Links ({filteredShares.length})
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate">
              SHA-256 token-hashed · Never workspace-wide
            </span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate">Loading workspace share links...</div>
          ) : filteredShares.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate">
              No share links match the current filter.
            </div>
          ) : (
            <div className="divide-y divide-neutral-border">
              {filteredShares.map((share) => {
                const status = deriveShareStatus(share);
                return (
                  <div
                    key={share.id}
                    className="p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-ivory/25"
                  >
                    <div className="space-y-1.5 min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-display text-sm font-semibold text-ink">
                          {share.title}
                        </span>
                        <span
                          className={`rounded-[3px] px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                            status === 'active'
                              ? 'bg-[#1C5332]/10 text-[#1C5332]'
                              : status === 'revoked'
                                ? 'bg-[#FBECEC] text-[#8C2323]'
                                : 'bg-amber-100 text-amber-800'
                          }`}
                        >
                          {status}
                        </span>
                        <span className="rounded-[3px] bg-ivory border border-neutral-border px-1.5 py-0.5 text-[10px] font-mono text-slate uppercase">
                          {share.resourceType.replace(/_/g, ' ')} ({share.resourceIds.length})
                        </span>
                        {share.requiresPassword && (
                          <span className="inline-flex items-center gap-1 rounded-[3px] bg-ink/5 px-1.5 py-0.5 text-[10px] font-medium text-ink">
                            <Lock className="h-3 w-3" aria-hidden="true" />
                            Password
                          </span>
                        )}
                        {share.redactedOnly && (
                          <span className="inline-flex items-center gap-1 rounded-[3px] border border-[#9EC5B2] bg-[#E8F5EE] px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#134E2E]">
                            Redacted-Only
                          </span>
                        )}
                        {share.recipientEmail && (
                          <span className="inline-flex items-center gap-1 rounded-[3px] bg-ink/5 px-1.5 py-0.5 text-[10px] font-medium text-ink">
                            <Mail className="h-3 w-3" aria-hidden="true" />
                            {share.recipientEmail}
                          </span>
                        )}
                      </div>

                      {share.description && (
                        <p className="text-xs text-slate">{share.description}</p>
                      )}

                      <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate">
                        <span className="inline-flex items-center gap-1">
                          <Eye className="h-3 w-3" aria-hidden="true" />
                          Views: {share.useCount} / {share.maxUses}
                        </span>
                        <span>
                          Expires: {new Date(share.expiresAt).toLocaleDateString()}
                        </span>
                        <span>
                          Downloads: {share.allowDownload ? 'Allowed' : 'Preview-only'}
                        </span>
                        <span>
                          Last accessed:{' '}
                          {share.lastAccessedAt
                            ? new Date(share.lastAccessedAt).toLocaleString()
                            : 'Never viewed'}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {isDemoWorkspace(activeWorkspace?.id) &&
                        status === 'active' &&
                        (() => {
                          const demoToken = demoRepository.getSnapshot().shareTokens[share.id];
                          if (!demoToken || !activeWorkspace) return null;
                          const relativeShareUrl = `/share/${activeWorkspace.id}/${share.id}#token=${demoToken}`;
                          return (
                            <>
                              <SecondaryButton
                                size="sm"
                                onClick={async () => {
                                  const ok = await copyToClipboard(
                                    `${window.location.origin}${relativeShareUrl}`
                                  );
                                  notify({
                                    variant: ok ? 'success' : 'info',
                                    title: ok
                                      ? `Copied ${share.id} demo link`
                                      : 'Copy blocked by browser',
                                    description: ok ? undefined : relativeShareUrl,
                                  });
                                }}
                              >
                                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                                Copy Demo URL
                              </SecondaryButton>
                              <Link
                                to={relativeShareUrl}
                                className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs font-medium text-ink hover:bg-ivory transition-colors"
                              >
                                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                                Open Portal
                              </Link>
                            </>
                          );
                        })()}
                      {status === 'active' && canRevokeShare && (
                        <SecondaryButton
                          size="sm"
                          onClick={() => setShareToRevoke(share)}
                          aria-label={`Revoke ${share.title}`}
                        >
                          <Ban className="h-3.5 w-3.5 text-[#8C2323]" aria-hidden="true" />
                          Revoke
                        </SecondaryButton>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Create Share Modal */}
      {showCreateModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4 overflow-y-auto"
          onClick={(e) => {
            if (e.target === e.currentTarget && !creating) setShowCreateModal(false);
          }}
        >
          <div className="w-full max-w-2xl rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl my-8">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="font-display text-base font-semibold text-ink">
                  Create Scoped External Share
                </h2>
                <p className="mt-1 text-xs text-slate">
                  Select specific authorized records. Share links never expose full workspace data.
                </p>
              </div>
              <ShieldCheck className="h-5 w-5 text-[#1C5332]" aria-hidden="true" />
            </div>

            <form onSubmit={handleCreateShare} className="mt-5 space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Select
                  label="Resource scope"
                  value={resourceType}
                  onChange={(e) => setResourceType(e.target.value as ShareResourceType)}
                  options={[
                    { value: 'transaction', label: 'Transaction Summary' },
                    { value: 'dispute_packet', label: 'Dispute Packet (Tx + Evidence + Findings)' },
                    { value: 'report', label: 'Generated Report Snapshot' },
                    { value: 'evidence', label: 'Single Evidence File' },
                    { value: 'bundle', label: 'Evidence Bundle (up to 25 files)' },
                  ]}
                />
                <TextInput
                  label="Share title"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder="Order #PO-1042 Dispute Packet"
                  required
                />
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <span className="text-xs font-medium text-ink">
                    Select {resourceType.replace(/_/g, ' ')} record(s) *
                  </span>
                  <span className="text-[11px] font-mono text-slate">
                    {selectedResourceIds.length} selected
                  </span>
                </div>
                <div className="max-h-44 overflow-y-auto rounded-[4px] border border-neutral-border bg-ivory/40 divide-y divide-neutral-border">
                  {loadingOptions ? (
                    <div className="p-4 text-center text-xs text-slate">Loading workspace records...</div>
                  ) : resourceOptions.length === 0 ? (
                    <div className="p-4 text-center text-xs text-slate">
                      No active {resourceType.replace(/_/g, ' ')} records found in this workspace.
                    </div>
                  ) : (
                    resourceOptions.map((opt) => {
                      const checked = selectedResourceIds.includes(opt.id);
                      return (
                        <label
                          key={opt.id}
                          className="flex items-start gap-2.5 p-2.5 hover:bg-white cursor-pointer"
                        >
                          <input
                            type="checkbox"
                            checked={checked}
                            onChange={() => toggleResourceSelection(opt.id)}
                            className="mt-0.5 h-4 w-4 rounded-[3px] border border-neutral-border accent-ink"
                          />
                          <div className="min-w-0">
                            <div className="text-xs font-medium text-ink truncate">{opt.label}</div>
                            {opt.sublabel && (
                              <div className="text-[11px] text-slate truncate">{opt.sublabel}</div>
                            )}
                          </div>
                        </label>
                      );
                    })
                  )}
                </div>
              </div>

              <TextAreaInput
                label="Recipient note (optional)"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Context shown to external viewer inside the read-only snapshot..."
                className="min-h-[72px]"
              />

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <Select
                  label="Expiration"
                  value={expiresInDays}
                  onChange={(e) => setExpiresInDays(e.target.value)}
                  options={[
                    { value: '1', label: '24 hours (1 day)' },
                    { value: '7', label: '7 days (Recommended)' },
                    { value: '14', label: '14 days' },
                    { value: '30', label: '30 days' },
                    { value: '90', label: '90 days' },
                  ]}
                />
                <TextInput
                  label="Maximum views"
                  type="number"
                  min={1}
                  max={1000}
                  value={maxUses}
                  onChange={(e) => setMaxUses(e.target.value)}
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                <TextInput
                  label="Restrict to recipient email (optional)"
                  type="email"
                  value={recipientEmail}
                  onChange={(e) => setRecipientEmail(e.target.value)}
                  placeholder="auditor@counterparty.com"
                  hint="Requires verified Firebase sign-in matching this email."
                />
                <TextInput
                  label="Optional password protection"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Min 6 characters (optional)"
                  hint="Hashed with scrypt on the server."
                />
              </div>

              <div className="space-y-2.5">
                <Checkbox
                  label="Allow evidence file downloads (unchecked enforces preview-only mode)"
                  checked={allowDownload}
                  onChange={(e) => setAllowDownload(e.target.checked)}
                />
                <Checkbox
                  label="Restrict to Redacted Derivatives Only (blocks original evidence download & listing)"
                  checked={redactedOnly}
                  onChange={(e) => setRedactedOnly(e.target.checked)}
                />
              </div>

              {createdShareUrl && (
                <div className="rounded-[4px] border border-[#1C5332]/30 bg-[#1C5332]/5 p-3.5 space-y-2">
                  <div className="text-xs font-semibold text-ink">
                    One-Time Share Link Generated (Copy Now — Token Not Stored in Plaintext):
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      readOnly
                      aria-label="Generated share link"
                      value={createdShareUrl}
                      className="w-full h-9 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs font-mono text-ink select-all"
                    />
                    <SecondaryButton
                      type="button"
                      size="sm"
                      onClick={async () => {
                        const ok = await copyToClipboard(createdShareUrl);
                        if (ok) {
                          setCopiedUrl(true);
                          setTimeout(() => setCopiedUrl(false), 2000);
                        } else {
                          notify({
                            variant: 'error',
                            title: 'Clipboard blocked — copy the link manually from the input field.',
                          });
                        }
                      }}
                    >
                      {copiedUrl ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                      {copiedUrl ? 'Copied' : 'Copy'}
                    </SecondaryButton>
                  </div>
                </div>
              )}

              <div className="flex justify-end gap-2.5 pt-2">
                <SecondaryButton
                  type="button"
                  size="sm"
                  onClick={() => setShowCreateModal(false)}
                >
                  Close
                </SecondaryButton>
                <PrimaryButton type="submit" size="sm" loading={creating}>
                  Generate Secure Link
                </PrimaryButton>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Revoke Confirmation Modal */}
      {shareToRevoke && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/45 p-4"
          onClick={(e) => {
            if (e.target === e.currentTarget && !revoking) setShareToRevoke(null);
          }}
        >
          <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-6 shadow-xl space-y-4">
            <h2 className="font-display text-base font-semibold text-ink">Revoke Share Link</h2>
            <p className="text-xs text-slate leading-relaxed">
              Immediately disable external access to{' '}
              <strong className="text-ink">{shareToRevoke.title}</strong>? External viewers will be
              blocked immediately on their next request.
            </p>
            <div className="flex justify-end gap-2.5">
              <SecondaryButton
                type="button"
                size="sm"
                onClick={() => setShareToRevoke(null)}
              >
                Cancel
              </SecondaryButton>
              <PrimaryButton
                type="button"
                size="sm"
                loading={revoking}
                onClick={() => void handleConfirmRevoke()}
              >
                Revoke Immediately
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}
    </SettingsLayout>
  );
};
