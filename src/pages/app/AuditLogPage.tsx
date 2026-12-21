import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ChevronDown,
  ChevronUp,
  Info,
  RefreshCw,
  ScrollText,
  Search,
  ShieldAlert,
} from 'lucide-react';
import { SettingsLayout } from '../../components/settings/SettingsLayout';
import { useWorkspace } from '../../context/WorkspaceContext';
import { SecondaryButton } from '../../components/ui/Button';
import { Select } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';
import { fetchWorkspaceAuditLogs } from '../../services/workspace/auditService';
import type { AuditCategory, AuditLogRecord, AuditOutcome } from '../../types/admin';
import { WORKSPACE_ROLE_LABELS } from '../../utils/permissions';

export const AuditLogPage: React.FC = () => {
  const { activeWorkspace, can } = useWorkspace();
  const { notify } = useToast();

  const canReadAudit = can('audit:read');

  const [logs, setLogs] = useState<AuditLogRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [serverCredsUnavailable, setServerCredsUnavailable] = useState(false);
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'all' | AuditCategory>('all');
  const [outcomeFilter, setOutcomeFilter] = useState<'all' | AuditOutcome>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!activeWorkspace || !canReadAudit) {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const res = await fetchWorkspaceAuditLogs(activeWorkspace.id, 150);
      setLogs(res.logs);
      setServerCredsUnavailable(res.serverCredentialsUnavailable);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to load workspace audit logs',
        description: err instanceof Error ? err.message : 'Please try again.',
      });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, canReadAudit, notify]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  const filteredLogs = useMemo(() => {
    const q = search.trim().toLowerCase();
    return logs.filter((entry) => {
      if (categoryFilter !== 'all' && entry.category !== categoryFilter) return false;
      if (outcomeFilter !== 'all' && entry.outcome !== outcomeFilter) return false;
      if (!q) return true;
      return (
        entry.action.toLowerCase().includes(q) ||
        entry.summary.toLowerCase().includes(q) ||
        entry.actorName.toLowerCase().includes(q) ||
        (entry.actorEmail ?? '').toLowerCase().includes(q) ||
        (entry.targetLabel ?? '').toLowerCase().includes(q) ||
        (entry.targetId ?? '').toLowerCase().includes(q)
      );
    });
  }, [logs, search, categoryFilter, outcomeFilter]);

  if (!canReadAudit) {
    return (
      <SettingsLayout
        title="Security & Governance Audit Log"
        subtitle="Server-written chronological record of workspace administration, RBAC, and sharing events."
      >
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center max-w-lg mx-auto space-y-3">
          <ShieldAlert className="h-9 w-9 text-amber-600 mx-auto" aria-hidden="true" />
          <h2 className="font-display text-base font-semibold text-ink">
            Owner or Admin Role Required
          </h2>
          <p className="text-xs text-slate leading-relaxed">
            Your current role does not permit viewing workspace audit logs (`audit:read`). Ask a
            workspace Owner or Admin if you need access to compliance records.
          </p>
        </div>
      </SettingsLayout>
    );
  }

  return (
    <SettingsLayout
      title="Security & Governance Audit Log"
      subtitle="Append-only server-written record of role changes, invitations, ownership transfers, and external share activity."
      actions={
        <SecondaryButton size="sm" onClick={() => void loadLogs()} loading={loading}>
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          Refresh
        </SecondaryButton>
      }
    >
      <div className="space-y-5">
        <div className="rounded-[6px] border border-neutral-border bg-white p-4 flex items-start gap-3">
          <Info className="h-4 w-4 text-[#1C5332] shrink-0 mt-0.5" aria-hidden="true" />
          <div className="text-xs text-slate leading-relaxed">
            Audit entries are written exclusively by server endpoints using the Firebase Admin SDK
            (`allow create, update, delete: if false` in Firestore rules). Sensitive fields such as
            plain tokens, passwords, and hashes are stripped automatically before storage.
          </div>
        </div>

        {serverCredsUnavailable && (
          <div
            role="status"
            className="rounded-[6px] border border-amber-200 bg-amber-50 p-4 flex items-start gap-3 text-xs text-amber-900"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5 text-amber-700" aria-hidden="true" />
            <div>
              <strong>Server Admin IAM Credentials Not Configured Locally:</strong> The API server
              returned `ADMIN_CREDENTIALS_REQUIRED` (`503`). New server-side audit entries are only
              persisted in environments configured with Firebase Admin service-account credentials.
              Any existing server-written audit documents in Firestore are displayed below.
            </div>
          </div>
        )}

        {/* Filter Bar */}
        <div className="rounded-[6px] border border-neutral-border bg-white p-4 grid grid-cols-1 md:grid-cols-4 gap-3 items-end">
          <div className="md:col-span-2">
            <label htmlFor="audit-search" className="block text-xs font-medium text-ink mb-1.5">
              Search events
            </label>
            <div className="relative">
              <Search
                className="h-4 w-4 text-slate absolute left-3 top-1/2 -translate-y-1/2"
                aria-hidden="true"
              />
              <input
                id="audit-search"
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search actor, action, email, or target..."
                className="w-full h-10 rounded-[4px] border border-neutral-border bg-white pl-9 pr-3 text-sm text-ink placeholder:text-slate/65 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass"
              />
            </div>
          </div>

          <Select
            label="Category"
            value={categoryFilter}
            onChange={(e) => setCategoryFilter(e.target.value as 'all' | AuditCategory)}
            options={[
              { value: 'all', label: 'All Categories' },
              { value: 'workspace', label: 'Workspace' },
              { value: 'team', label: 'Team & RBAC' },
              { value: 'sharing', label: 'External Sharing' },
              { value: 'security', label: 'Security & Denials' },
              { value: 'integrity', label: 'Integrity' },
              { value: 'redaction', label: 'Privacy Redaction' },
              { value: 'report', label: 'Reports' },
            ]}
          />

          <Select
            label="Outcome"
            value={outcomeFilter}
            onChange={(e) => setOutcomeFilter(e.target.value as 'all' | AuditOutcome)}
            options={[
              { value: 'all', label: 'All Outcomes' },
              { value: 'success', label: 'Success' },
              { value: 'denied', label: 'Denied' },
              { value: 'failed', label: 'Failed' },
            ]}
          />
        </div>

        {/* Audit Events Table */}
        <div className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="px-6 py-3.5 border-b border-neutral-border bg-ivory/50 flex items-center justify-between">
            <div className="flex items-center gap-2">
              <ScrollText className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <span className="font-display text-sm font-semibold text-ink">
                Recorded Events ({filteredLogs.length})
              </span>
            </div>
            <span className="text-[11px] font-mono text-slate">Newest first</span>
          </div>

          {loading ? (
            <div className="p-8 text-center text-xs text-slate">Loading audit log entries...</div>
          ) : filteredLogs.length === 0 ? (
            <div className="p-8 text-center text-xs text-slate">
              No matching audit log events recorded yet.
            </div>
          ) : (
            <div className="divide-y divide-neutral-border">
              {filteredLogs.map((entry) => {
                const isExpanded = expandedId === entry.id;
                const roleLabel = !entry.actorRole
                  ? 'system'
                  : entry.actorRole === 'system' || entry.actorRole === 'external'
                    ? entry.actorRole
                    : WORKSPACE_ROLE_LABELS[entry.actorRole] ?? entry.actorRole;

                return (
                  <div key={entry.id} className="p-4 sm:px-6 hover:bg-ivory/30 transition-colors">
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span
                            className={`rounded-[3px] px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                              entry.outcome === 'success'
                                ? 'bg-[#1C5332]/10 text-[#1C5332]'
                                : entry.outcome === 'denied'
                                  ? 'bg-[#FBECEC] text-[#8C2323]'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {entry.outcome}
                          </span>
                          <span className="rounded-[3px] bg-ivory border border-neutral-border px-1.5 py-0.5 text-[10px] font-mono text-slate uppercase">
                            {entry.category}
                          </span>
                          <span className="font-mono text-[11px] font-semibold text-ink">
                            {entry.action}
                          </span>
                        </div>
                        <p className="text-xs text-ink font-medium">{entry.summary}</p>
                        <div className="text-[11px] text-slate flex flex-wrap items-center gap-2">
                          <span>
                            Actor: <strong className="text-ink">{entry.actorName}</strong> ({roleLabel})
                          </span>
                          {entry.targetLabel && (
                            <span>
                              · Target: <span className="text-ink">{entry.targetLabel}</span>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-3 shrink-0">
                        <span className="text-[11px] font-mono text-slate tabular-nums">
                          {new Date(entry.createdAt).toLocaleString()}
                        </span>
                        <button
                          type="button"
                          onClick={() => setExpandedId(isExpanded ? null : entry.id)}
                          aria-expanded={isExpanded}
                          aria-label={`Toggle details for ${entry.action}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-slate hover:text-ink cursor-pointer"
                        >
                          {isExpanded ? (
                            <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isExpanded && (
                      <div className="mt-3 rounded-[4px] border border-neutral-border bg-ivory p-3 text-[11px] font-mono text-slate space-y-1.5">
                        <div>
                          Log ID: <span className="text-ink">{entry.id}</span> · Target Type:{' '}
                          <span className="text-ink">{entry.targetType}</span>
                          {entry.targetId && (
                            <>
                              {' '}
                              · Target ID: <span className="text-ink">{entry.targetId}</span>
                            </>
                          )}
                        </div>
                        {entry.actorEmail && (
                          <div>
                            Actor Email: <span className="text-ink">{entry.actorEmail}</span>
                          </div>
                        )}
                        {entry.metadata && Object.keys(entry.metadata).length > 0 && (
                          <pre className="overflow-x-auto text-[11px] text-ink bg-white p-2 rounded-[3px] border border-neutral-border">
                            {JSON.stringify(entry.metadata, null, 2)}
                          </pre>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>
    </SettingsLayout>
  );
};
