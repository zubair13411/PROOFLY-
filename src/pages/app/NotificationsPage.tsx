import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertOctagon,
  AlertTriangle,
  ArrowRight,
  Bell,
  Check,
  CheckCircle2,
  ClipboardList,
  FolderLock,
  Info,
  RefreshCw,
  ShieldAlert,
  Users,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { SecondaryButton } from '../../components/ui/Button';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useToast } from '../../components/ui/Toast';
import { fetchWorkspaceNotifications } from '../../services/workspace/notificationsService';
import type {
  NotificationCategory,
  NotificationSeverity,
  WorkspaceNotificationItem,
} from '../../utils/notifications';

const SEVERITY_STYLES: Record<
  NotificationSeverity,
  { badge: string; icon: React.ComponentType<{ className?: string }> }
> = {
  critical: {
    badge: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
    icon: AlertOctagon,
  },
  high: {
    badge: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
    icon: AlertTriangle,
  },
  medium: {
    badge: 'border-neutral-border bg-ivory text-ink',
    icon: ShieldAlert,
  },
  info: {
    badge: 'border-neutral-border bg-ivory-elevated text-slate',
    icon: Info,
  },
};

const CATEGORY_ICON: Record<NotificationCategory, React.ComponentType<{ className?: string }>> = {
  disputes: ShieldAlert,
  integrity: AlertOctagon,
  checklists: ClipboardList,
  evidence: FolderLock,
  team: Users,
};

const STORAGE_KEY_PREFIX = 'proofly_ack_notifications_';

function readAckIds(workspaceId: string): string[] {
  try {
    const raw = window.localStorage.getItem(`${STORAGE_KEY_PREFIX}${workspaceId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
}

export const NotificationsPage: React.FC = () => {
  const { activeWorkspace, can } = useWorkspace();
  const { notify } = useToast();

  const [items, setItems] = useState<WorkspaceNotificationItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [categoryFilter, setCategoryFilter] = useState<'all' | NotificationCategory>('all');
  const [severityFilter, setSeverityFilter] = useState<'all' | NotificationSeverity>('all');
  const [showAcknowledged, setShowAcknowledged] = useState(false);
  const [acknowledgedIds, setAcknowledgedIds] = useState<string[]>([]);

  const canInvite = can('members:invite');

  useEffect(() => {
    if (!activeWorkspace) return;
    setAcknowledgedIds(readAckIds(activeWorkspace.id));
  }, [activeWorkspace?.id]);

  const loadNotifications = useCallback(async () => {
    if (!activeWorkspace) return;
    setLoading(true);
    try {
      const res = await fetchWorkspaceNotifications({
        workspaceId: activeWorkspace.id,
        canInspectInvitations: canInvite,
      });
      setItems(res);
    } catch {
      notify({ variant: 'error', title: 'Unable to load workspace notifications.' });
    } finally {
      setLoading(false);
    }
  }, [activeWorkspace, canInvite, notify]);

  useEffect(() => {
    void loadNotifications();
  }, [loadNotifications]);

  const toggleAcknowledge = (id: string) => {
    if (!activeWorkspace) return;
    setAcknowledgedIds((prev) => {
      const next = prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id];
      try {
        window.localStorage.setItem(
          `${STORAGE_KEY_PREFIX}${activeWorkspace.id}`,
          JSON.stringify(next)
        );
      } catch {
        // Ignore storage quota errors
      }
      return next;
    });
  };

  const acknowledgeAllVisible = () => {
    if (!activeWorkspace) return;
    const allIds = Array.from(new Set([...acknowledgedIds, ...items.map((i) => i.id)]));
    setAcknowledgedIds(allIds);
    try {
      window.localStorage.setItem(
        `${STORAGE_KEY_PREFIX}${activeWorkspace.id}`,
        JSON.stringify(allIds)
      );
    } catch {
      // Ignore
    }
    notify({ variant: 'info', title: 'Marked visible alerts as acknowledged.' });
  };

  const activeItems = useMemo(
    () => items.filter((item) => !acknowledgedIds.includes(item.id)),
    [items, acknowledgedIds]
  );

  const filteredItems = useMemo(() => {
    return items.filter((item) => {
      const isAck = acknowledgedIds.includes(item.id);
      if (!showAcknowledged && isAck) return false;
      if (categoryFilter !== 'all' && item.category !== categoryFilter) return false;
      if (severityFilter !== 'all' && item.severity !== severityFilter) return false;
      return true;
    });
  }, [items, acknowledgedIds, showAcknowledged, categoryFilter, severityFilter]);

  const criticalCount = activeItems.filter((i) => i.severity === 'critical').length;
  const highCount = activeItems.filter((i) => i.severity === 'high').length;

  return (
    <AppShell
      title="Notifications & Operational Alerts"
      subtitle="Live workspace reminders derived from disputed transactions, missing checklists, hash alerts, and pending invitations"
      actions={
        <div className="flex items-center gap-2">
          <SecondaryButton onClick={() => void loadNotifications()} size="sm">
            <RefreshCw className={`h-3.5 w-3.5 mr-1 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </SecondaryButton>
          {activeItems.length > 0 && (
            <SecondaryButton onClick={acknowledgeAllVisible} size="sm">
              <Check className="h-3.5 w-3.5 mr-1" />
              Acknowledge All
            </SecondaryButton>
          )}
        </div>
      }
    >
      <div className="space-y-6">
        {/* Summary Bar */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="rounded-[6px] border border-neutral-border bg-white p-4">
            <div className="flex items-center justify-between text-xs text-slate">
              <span>Active Alerts</span>
              <Bell className="h-4 w-4 text-brass-text" aria-hidden="true" />
            </div>
            <div className="mt-1.5 font-display text-2xl font-bold text-ink">
              {activeItems.length}
            </div>
            <p className="mt-0.5 text-[11px] text-slate">
              {acknowledgedIds.length} acknowledged in this browser
            </p>
          </div>

          <div className="rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC]/60 p-4">
            <div className="flex items-center justify-between text-xs text-[#8C2323]">
              <span>Critical Escalations</span>
              <AlertOctagon className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="mt-1.5 font-display text-2xl font-bold text-[#8C2323]">
              {criticalCount}
            </div>
            <p className="mt-0.5 text-[11px] text-[#8C2323]/80">
              Disputed tx, urgent claims, or hash mismatches
            </p>
          </div>

          <div className="rounded-[6px] border border-[#EAD5A6] bg-[#FCF4E3]/60 p-4">
            <div className="flex items-center justify-between text-xs text-[#7B4E00]">
              <span>High Priority</span>
              <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            </div>
            <div className="mt-1.5 font-display text-2xl font-bold text-[#7B4E00]">
              {highCount}
            </div>
            <p className="mt-0.5 text-[11px] text-[#7B4E00]/80">
              Missing required checklist documents &amp; open complaints
            </p>
          </div>
        </div>

        {/* Filters */}
        <div className="rounded-[6px] border border-neutral-border bg-white p-4 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {(['all', 'disputes', 'integrity', 'checklists', 'evidence', 'team'] as const).map(
              (cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`rounded-[4px] px-3 py-1.5 text-xs font-medium capitalize cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-ink text-ivory'
                      : 'bg-ivory border border-neutral-border text-slate hover:text-ink'
                  }`}
                >
                  {cat}
                </button>
              )
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <select
              aria-label="Filter by severity"
              value={severityFilter}
              onChange={(e) => setSeverityFilter(e.target.value as 'all' | NotificationSeverity)}
              className="h-9 rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 text-xs text-ink"
            >
              <option value="all">All Severities</option>
              <option value="critical">Critical</option>
              <option value="high">High</option>
              <option value="medium">Medium</option>
              <option value="info">Info</option>
            </select>

            <label className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={showAcknowledged}
                onChange={(e) => setShowAcknowledged(e.target.checked)}
                className="rounded border-neutral-border text-ink focus:ring-ink"
              />
              <span>Show acknowledged</span>
            </label>
          </div>
        </div>

        {/* Notifications List */}
        <div className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          {loading ? (
            <div className="p-10 text-center text-xs text-slate">
              <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-ink" />
              Checking workspace records for active notifications...
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="p-10 text-center text-xs text-slate space-y-2">
              <CheckCircle2 className="h-9 w-9 text-[#1C5332] mx-auto" />
              <p className="font-medium text-ink">
                No active notifications match your current filters.
              </p>
              <p>
                All disputed records, checklist items, and cryptographic hash alerts are clear or
                acknowledged.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-neutral-border">
              {filteredItems.map((item) => {
                const sev = SEVERITY_STYLES[item.severity];
                const CatIcon = CATEGORY_ICON[item.category];
                const isAck = acknowledgedIds.includes(item.id);
                return (
                  <li
                    key={item.id}
                    className={`p-4 sm:px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${
                      isAck ? 'bg-ivory/50 opacity-75' : 'bg-white'
                    }`}
                  >
                    <div className="min-w-0 space-y-1.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <span
                          className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 text-[10px] font-mono uppercase font-semibold ${sev.badge}`}
                        >
                          <CatIcon className="h-3 w-3" aria-hidden="true" />
                          {item.severity} · {item.category}
                        </span>
                        <span className="font-mono text-[11px] text-slate">
                          {new Date(item.timestamp).toLocaleDateString()}
                        </span>
                      </div>
                      <h3 className="text-sm font-semibold text-ink">{item.title}</h3>
                      <p className="text-xs text-slate leading-relaxed">{item.description}</p>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => toggleAcknowledge(item.id)}
                        className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs font-medium text-slate hover:text-ink hover:bg-ivory cursor-pointer"
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        {isAck ? 'Restore' : 'Acknowledge'}
                      </button>
                      <Link
                        to={item.actionTo}
                        className="inline-flex h-8 items-center gap-1 rounded-[4px] bg-ink px-3 text-xs font-medium text-ivory hover:bg-charcoal"
                      >
                        {item.actionLabel}
                        <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                      </Link>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </AppShell>
  );
};
