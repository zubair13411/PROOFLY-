import React from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  Building2,
  KeyRound,
  ScrollText,
  Share2,
  Users,
} from 'lucide-react';
import { AppShell } from '../layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';

interface SettingsTabItem {
  id: string;
  label: string;
  to: string;
  matchPaths: string[];
  icon: React.ComponentType<{ className?: string }>;
  visible: boolean;
}

interface SettingsLayoutProps {
  title: string;
  subtitle: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
}

export const SettingsLayout: React.FC<SettingsLayoutProps> = ({
  title,
  subtitle,
  actions,
  children,
}) => {
  const { pathname } = useLocation();
  const { can } = useWorkspace();

  const tabs: SettingsTabItem[] = [
    {
      id: 'workspace',
      label: 'Workspace & Profile',
      to: '/app/settings/workspace',
      matchPaths: ['/app/settings', '/app/settings/workspace'],
      icon: Building2,
      visible: true,
    },
    {
      id: 'team',
      label: 'Team Directory',
      to: '/app/settings/team',
      matchPaths: ['/app/settings/team', '/app/team'],
      icon: Users,
      visible: can('members:read'),
    },
    {
      id: 'permissions',
      label: 'Roles & Permissions',
      to: '/app/settings/permissions',
      matchPaths: ['/app/settings/permissions'],
      icon: KeyRound,
      visible: true,
    },
    {
      id: 'sharing',
      label: 'Secure Sharing',
      to: '/app/settings/sharing',
      matchPaths: ['/app/settings/sharing'],
      icon: Share2,
      visible: can('shares:read'),
    },
    {
      id: 'audit',
      label: 'Audit Log',
      to: '/app/settings/audit-log',
      matchPaths: ['/app/settings/audit-log'],
      icon: ScrollText,
      visible: can('audit:read'),
    },
  ];

  const visibleTabs = tabs.filter((t) => t.visible);

  return (
    <AppShell title={title} subtitle={subtitle} actions={actions}>
      <div className="space-y-6">
        <nav
          aria-label="Settings sections"
          className="flex flex-wrap items-center gap-1.5 border-b border-neutral-border pb-3"
        >
          {visibleTabs.map((tab) => {
            const Icon = tab.icon;
            const active = tab.matchPaths.includes(pathname);
            return (
              <Link
                key={tab.id}
                to={tab.to}
                aria-current={active ? 'page' : undefined}
                className={`inline-flex items-center gap-2 rounded-[4px] px-3.5 py-2 text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-ink text-ivory'
                    : 'bg-white border border-neutral-border text-slate hover:text-ink hover:bg-ivory-elevated'
                }`}
              >
                <Icon
                  className={`h-3.5 w-3.5 ${active ? 'text-brass' : 'text-slate'}`}
                  aria-hidden="true"
                />
                <span>{tab.label}</span>
              </Link>
            );
          })}
        </nav>

        <div>{children}</div>
      </div>
    </AppShell>
  );
};
