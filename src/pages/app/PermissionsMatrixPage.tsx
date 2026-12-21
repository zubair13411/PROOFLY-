import React from 'react';
import { Check, Minus, ShieldCheck } from 'lucide-react';
import { SettingsLayout } from '../../components/settings/SettingsLayout';
import { useWorkspace } from '../../context/WorkspaceContext';
import type { WorkspaceRole } from '../../types/auth';
import {
  PERMISSION_MATRIX_GROUPS,
  WORKSPACE_ROLE_DESCRIPTIONS,
  WORKSPACE_ROLE_LABELS,
  hasPermission,
} from '../../utils/permissions';

const MATRIX_ROLES: WorkspaceRole[] = [
  'owner',
  'admin',
  'manager',
  'analyst',
  'contributor',
  'member',
  'viewer',
];

export const PermissionsMatrixPage: React.FC = () => {
  const { activeRole } = useWorkspace();

  return (
    <SettingsLayout
      title="Roles & Permissions Matrix"
      subtitle="Least-privilege RBAC capabilities enforced on both Firestore rules and server API endpoints."
    >
      <div className="space-y-6">
        {/* Role Overview Cards */}
        <section className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
          {MATRIX_ROLES.filter((r) => r !== 'member' || activeRole === 'member').map((role) => {
            const isCurrent = activeRole === role;
            return (
              <div
                key={role}
                className={`rounded-[6px] border p-4 bg-white ${
                  isCurrent ? 'border-[#1C5332] ring-1 ring-[#1C5332]/20' : 'border-neutral-border'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <h2 className="font-display text-sm font-semibold text-ink">
                    {WORKSPACE_ROLE_LABELS[role]}
                  </h2>
                  {isCurrent && (
                    <span className="rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-0.5 text-[10px] font-semibold">
                      Your Role
                    </span>
                  )}
                </div>
                <p className="mt-1.5 text-xs text-slate leading-relaxed">
                  {WORKSPACE_ROLE_DESCRIPTIONS[role]}
                </p>
              </div>
            );
          })}
        </section>

        {/* Full Capability Matrix */}
        <section className="rounded-[6px] border border-neutral-border bg-white overflow-hidden">
          <div className="px-6 py-4 border-b border-neutral-border bg-ivory/60 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <ShieldCheck className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <h2 className="font-display text-sm font-semibold text-ink">
                Server-Enforced Permission Matrix
              </h2>
            </div>
            <span className="text-[11px] font-mono text-slate">
              Legacy &ldquo;member&rdquo; role preserved for backward compatibility
            </span>
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs border-collapse">
              <thead className="bg-ivory border-b border-neutral-border text-slate font-semibold">
                <tr>
                  <th className="px-5 py-3 min-w-[240px]">Capability</th>
                  {MATRIX_ROLES.map((role) => (
                    <th key={role} className="px-3 py-3 text-center whitespace-nowrap">
                      <div className="text-ink">{WORKSPACE_ROLE_LABELS[role]}</div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-border">
                {PERMISSION_MATRIX_GROUPS.map((group) => (
                  <React.Fragment key={group.category}>
                    <tr className="bg-ivory/40">
                      <td
                        colSpan={MATRIX_ROLES.length + 1}
                        className="px-5 py-2 text-[11px] font-mono uppercase tracking-[0.08em] text-slate font-semibold"
                      >
                        {group.category}
                      </td>
                    </tr>
                    {group.permissions.map((row) => (
                      <tr key={row.key} className="hover:bg-ivory/30">
                        <td className="px-5 py-2.5 text-ink font-medium">
                          <div>{row.label}</div>
                          <div className="text-[10px] font-mono text-slate/80">{row.key}</div>
                        </td>
                        {MATRIX_ROLES.map((role) => {
                          const allowed = hasPermission(role, row.key);
                          return (
                            <td key={role} className="px-3 py-2.5 text-center">
                              {allowed ? (
                                <span
                                  className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-[#1C5332]/10 text-[#1C5332]"
                                  aria-label="Allowed"
                                >
                                  <Check className="h-3.5 w-3.5" />
                                </span>
                              ) : (
                                <span
                                  className="inline-flex h-5 w-5 items-center justify-center text-slate/40"
                                  aria-label="Not permitted"
                                >
                                  <Minus className="h-3.5 w-3.5" />
                                </span>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </React.Fragment>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </SettingsLayout>
  );
};
