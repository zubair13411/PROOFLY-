import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  Activity,
  BarChart3,
  Bell,
  CheckSquare,
  ChevronDown,
  CloudUpload,
  Eraser,
  FileText,
  FolderLock,
  LayoutDashboard,
  LogOut,
  Menu,
  MessageSquareWarning,
  Network,
  Plus,
  Radar,
  ReceiptText,
  RotateCcw,
  Settings,
  ShieldCheck,
  Sparkles,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import { Logo } from '../common/Logo';
import { OfflineStatusBar } from '../offline/OfflineStatusBar';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { DEMO_PREVIEW_ROLES, useDemoMode } from '../../demo/DemoModeContext';
import type { WorkspaceRole } from '../../types/auth';
import { WORKSPACE_ROLE_LABELS } from '../../utils/permissions';
import { prefetchCoreWorkspaceRoutesOnIdle, prefetchRoute } from '../../utils/routePrefetch';
import { useToast } from '../ui/Toast';

interface NavEntry {
  label: string;
  to: string;
  icon: React.ComponentType<{ className?: string }>;
  upcomingTag?: string;
}

const CORE_NAV: NavEntry[] = [
  { label: 'Dashboard', to: '/app/dashboard', icon: LayoutDashboard },
  { label: 'Transactions', to: '/app/transactions', icon: ReceiptText },
  { label: 'Evidence Vault', to: '/app/evidence', icon: FolderLock },
  { label: 'Evidence Graph', to: '/app/graph', icon: Network },
  { label: 'Risk Radar', to: '/app/risk-radar', icon: Radar },
  { label: 'Offline Sync', to: '/app/offline', icon: CloudUpload },
  { label: 'Privacy Redaction', to: '/app/redaction', icon: Eraser },
  { label: 'File Integrity', to: '/app/integrity', icon: ShieldCheck },
  { label: 'Reports & Export', to: '/app/reports', icon: FileText },
  { label: 'Analytics', to: '/app/analytics', icon: BarChart3 },
  { label: 'Checklists', to: '/app/checklists', icon: CheckSquare },
  { label: 'Intelligence', to: '/app/intelligence', icon: Sparkles },
  { label: 'Timeline', to: '/app/timeline', icon: Activity },
  { label: 'Complaints', to: '/app/complaints', icon: MessageSquareWarning },
];

const WORKSPACE_NAV: NavEntry[] = [
  { label: 'Notifications', to: '/app/notifications', icon: Bell },
  { label: 'Team & Roles', to: '/app/team', icon: Users },
  { label: 'Settings', to: '/app/settings', icon: Settings },
];

interface AppShellProps {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const AppShell: React.FC<AppShellProps> = ({
  title,
  subtitle,
  actions,
  children,
}) => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { firebaseUser, userProfile, logout } = useAuth();
  const {
    memberships,
    activeWorkspace,
    activeRole,
    selectWorkspace,
    can,
  } = useWorkspace();
  const {
    isDemoMode,
    activeRole: demoRole,
    switchDemoRole,
    resetDemo,
    exitDemo,
  } = useDemoMode();
  const { notify } = useToast();

  const [mobileOpen, setMobileOpen] = useState(false);
  const [switcherOpen, setSwitcherOpen] = useState(false);

  useEffect(() => {
    prefetchCoreWorkspaceRoutesOnIdle();
  }, []);

  const isNavActive = (to: string) =>
    pathname === to ||
    (to === '/app/dashboard' && pathname === '/app') ||
    (to === '/app/transactions' && pathname.startsWith('/app/transactions/')) ||
    (to === '/app/team' && pathname === '/app/settings/team') ||
    (to === '/app/settings' &&
      pathname.startsWith('/app/settings/') &&
      pathname !== '/app/settings/team');

  const handleExitDemo = (target: '/' | '/signup') => {
    exitDemo();
    window.location.assign(target);
  };

  const handleWorkspaceSwitch = async (workspaceId: string) => {
    setSwitcherOpen(false);
    setMobileOpen(false);
    if (workspaceId !== activeWorkspace?.id) {
      await selectWorkspace(workspaceId);
    }
  };

  const renderNavSection = (heading: string, items: NavEntry[]) => (
    <div className="space-y-1">
      <div className="px-3 text-[10px] font-mono uppercase tracking-[0.14em] text-ivory/45">
        {heading}
      </div>
      <ul className="space-y-0.5">
        {items.map((item) => {
          const Icon = item.icon;
          const active = isNavActive(item.to);
          return (
            <li key={item.to}>
              <Link
                to={item.to}
                onMouseEnter={() => prefetchRoute(item.to)}
                onFocus={() => prefetchRoute(item.to)}
                onPointerDown={() => prefetchRoute(item.to)}
                onClick={() => setMobileOpen(false)}
                className={`flex items-center justify-between gap-2 rounded-[4px] px-3 py-2 text-xs font-medium transition-colors ${
                  active
                    ? 'bg-charcoal text-ivory border border-white/10'
                    : 'text-ivory/75 hover:bg-charcoal/60 hover:text-ivory'
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? 'text-brass' : 'text-ivory/55'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.upcomingTag && (
                  <span className="rounded-[2px] border border-white/15 px-1.5 py-0.5 font-mono text-[9px] text-ivory/50">
                    {item.upcomingTag}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </div>
  );

  const sidebarBody = (
    <div className="flex h-full flex-col bg-ink text-ivory">
      <div className="flex h-16 items-center justify-between border-b border-white/10 px-4">
        <Logo to="/app/dashboard" inverted />
        <button
          type="button"
          onClick={() => setMobileOpen(false)}
          aria-label="Close workspace sidebar"
          className="lg:hidden inline-flex h-9 w-9 items-center justify-center rounded-[4px] text-ivory/70 hover:bg-charcoal hover:text-ivory cursor-pointer"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      {/* Workspace Switcher */}
      <div className="border-b border-white/10 p-3 relative">
        <button
          type="button"
          onClick={() => setSwitcherOpen((o) => !o)}
          aria-expanded={switcherOpen}
          className="flex w-full items-center justify-between gap-2 rounded-[4px] border border-white/15 bg-charcoal px-3 py-2 text-left transition-colors hover:border-brass/60 cursor-pointer"
        >
          <div className="min-w-0">
            <div className="truncate text-xs font-semibold text-ivory">
              {activeWorkspace?.name || 'Select Workspace'}
            </div>
            <div className="mt-0.5 flex items-center gap-1.5 text-[11px] font-mono text-ivory/65">
              <span>{activeWorkspace?.currency ?? 'USD'}</span>
              <span>·</span>
              <span>{activeRole ? WORKSPACE_ROLE_LABELS[activeRole] : 'Guest'}</span>
            </div>
          </div>
          <ChevronDown className="h-4 w-4 shrink-0 text-ivory/60" aria-hidden="true" />
        </button>

        {switcherOpen && (
          <div className="mt-1.5 rounded-[4px] border border-white/15 bg-charcoal p-1.5 shadow-lg space-y-1">
            {memberships.map((m) => (
              <button
                key={m.workspaceId}
                type="button"
                onClick={() => void handleWorkspaceSwitch(m.workspaceId)}
                className={`flex w-full items-center justify-between rounded-[3px] px-2.5 py-2 text-left text-xs transition-colors cursor-pointer ${
                  m.workspaceId === activeWorkspace?.id
                    ? 'bg-ink text-brass font-medium'
                    : 'text-ivory/80 hover:bg-ink/60 hover:text-ivory'
                }`}
              >
                <span className="truncate">{m.workspaceName}</span>
                <span className="font-mono text-[10px] text-ivory/55 uppercase">
                  {m.role}
                </span>
              </button>
            ))}
            {isDemoMode ? (
              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen(false);
                  handleExitDemo('/signup');
                }}
                className="flex w-full items-center gap-1.5 border-t border-white/10 px-2.5 pt-2 pb-1.5 text-xs text-brass hover:underline cursor-pointer"
              >
                <UserPlus className="h-3.5 w-3.5" aria-hidden="true" />
                Create your own workspace
              </button>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setSwitcherOpen(false);
                  navigate('/onboarding');
                }}
                className="flex w-full items-center gap-1.5 border-t border-white/10 px-2.5 pt-2 pb-1.5 text-xs text-brass hover:underline cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                New business workspace
              </button>
            )}
          </div>
        )}
      </div>

      {/* Navigation Links */}
      <nav aria-label="Workspace navigation" className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
        {renderNavSection('Operations', CORE_NAV)}
        {renderNavSection('Workspace', WORKSPACE_NAV)}
      </nav>

      {/* Account Footer */}
      <div className="border-t border-white/10 p-3">
        <div className="flex items-center justify-between gap-2 rounded-[4px] bg-charcoal/60 px-3 py-2.5">
          <div className="min-w-0">
            <div className="truncate text-xs font-medium text-ivory">
              {userProfile?.displayName || firebaseUser?.displayName || 'User'}
            </div>
            <div className="truncate text-[11px] text-ivory/55">
              {firebaseUser?.email}
            </div>
          </div>
          <button
            type="button"
            onClick={() => {
              if (isDemoMode) {
                handleExitDemo('/');
              } else {
                void logout();
              }
            }}
            title={isDemoMode ? 'Exit Demo' : 'Sign out'}
            aria-label={isDemoMode ? 'Exit Demo' : 'Sign out'}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] text-ivory/70 hover:bg-ink hover:text-ivory cursor-pointer"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-ivory text-ink flex">
      {/* Desktop Fixed Rail */}
      <aside className="hidden lg:block w-64 shrink-0 border-r border-neutral-border bg-ink sticky top-0 h-screen">
        {sidebarBody}
      </aside>

      {/* Mobile Drawer */}
      {mobileOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-ink/55"
            onClick={() => setMobileOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 w-72 max-w-[85vw] h-full shadow-2xl">
            {sidebarBody}
          </aside>
        </div>
      )}

      {/* Main Content Area */}
      <div className="flex-1 min-w-0 flex flex-col">
        {isDemoMode && (
          <div
            role="region"
            aria-label="VITTORE demonstration workspace controls"
            data-testid="vittore-demo-banner"
            className="border-b border-[#B9852B]/35 bg-[#1B1711] px-4 sm:px-6 lg:px-8 py-2.5 text-ivory"
          >
            <div className="flex flex-wrap items-center justify-between gap-2.5 max-w-[1360px] mx-auto">
              <div className="flex flex-wrap items-center gap-2 min-w-0">
                <span className="inline-flex items-center rounded-[3px] border border-[#D4A14A]/50 bg-[#D4A14A]/15 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.12em] text-[#F1C571]">
                  VITTORE DEMO
                </span>
                <span className="text-xs font-medium text-ivory/90">
                  Founder: Zubair
                </span>
                <span className="hidden md:inline text-xs text-ivory/40" aria-hidden="true">
                  |
                </span>
                <span className="text-[11px] font-mono uppercase tracking-[0.06em] text-ivory/70">
                  DEMONSTRATION DATA — NOT REAL COMMERCIAL TRANSACTIONS
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <label className="inline-flex items-center gap-1.5 text-[11px] text-ivory/75">
                  <span className="font-mono uppercase tracking-wider text-ivory/55">
                    Role
                  </span>
                  <select
                    aria-label="Demo Role Preview"
                    value={demoRole}
                    onChange={(e) => {
                      const nextRole = e.target.value as WorkspaceRole;
                      switchDemoRole(nextRole);
                      notify({
                        title: `Previewing as ${WORKSPACE_ROLE_LABELS[nextRole]}`,
                        description: 'Permissions updated for this demo session.',
                        variant: 'info',
                      });
                    }}
                    className="h-7 rounded-[3px] border border-white/20 bg-charcoal px-2 text-xs text-ivory focus:border-brass focus:outline-none cursor-pointer"
                  >
                    {DEMO_PREVIEW_ROLES.map((opt) => (
                      <option key={opt.role} value={opt.role}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                </label>

                <button
                  type="button"
                  onClick={() => {
                    resetDemo();
                    notify({
                      title: 'VITTORE demo reset',
                      description: 'All demonstration records restored to their clean seed state.',
                      variant: 'success',
                    });
                  }}
                  className="inline-flex h-7 items-center gap-1 rounded-[3px] border border-white/20 bg-charcoal px-2.5 text-[11px] font-medium text-ivory hover:border-white/40 cursor-pointer"
                >
                  <RotateCcw className="h-3 w-3" aria-hidden="true" />
                  <span>Reset Demo</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleExitDemo('/')}
                  className="inline-flex h-7 items-center rounded-[3px] border border-white/20 bg-transparent px-2.5 text-[11px] font-medium text-ivory/85 hover:bg-charcoal cursor-pointer"
                >
                  Exit Demo
                </button>

                <button
                  type="button"
                  onClick={() => handleExitDemo('/signup')}
                  className="inline-flex h-7 items-center gap-1 rounded-[3px] bg-brass px-2.5 text-[11px] font-semibold text-ink hover:opacity-90 cursor-pointer"
                >
                  <UserPlus className="h-3 w-3" aria-hidden="true" />
                  <span>Create Your Own Account</span>
                </button>
              </div>
            </div>
          </div>
        )}
        <header className="lg:sticky lg:top-0 z-30 border-b border-neutral-border bg-ivory px-4 sm:px-6 lg:px-8 min-h-16 py-2.5 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <div className="flex items-center gap-3 min-w-0 max-w-full">
            <button
              type="button"
              onClick={() => setMobileOpen(true)}
              aria-label="Open workspace navigation"
              className="lg:hidden inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-ink cursor-pointer"
            >
              <Menu className="h-4 w-4" aria-hidden="true" />
            </button>
            <div className="min-w-0">
              <h1 className="font-display text-base sm:text-lg font-semibold text-ink sm:whitespace-nowrap truncate">
                {title}
              </h1>
              {subtitle && (
                <p className="hidden sm:block text-xs text-slate truncate">{subtitle}</p>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 max-w-full">
            <OfflineStatusBar />
            {actions}
            {!actions && can('transactions:create') && (
              <Link
                to="/app/transactions?create=1"
                onMouseEnter={() => prefetchRoute('/app/transactions')}
                onFocus={() => prefetchRoute('/app/transactions')}
                className="inline-flex h-9 items-center gap-1.5 rounded-[4px] bg-ink px-3.5 text-xs font-medium text-ivory hover:bg-charcoal transition-colors whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>New Transaction</span>
              </Link>
            )}
          </div>
        </header>

        <main className="flex-1 px-4 sm:px-6 lg:px-8 py-6 max-w-[1360px] w-full mx-auto">
          {children}
        </main>
      </div>
    </div>
  );
};
