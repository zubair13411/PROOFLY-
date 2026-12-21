import React from 'react';
import { AppShell } from '../../components/layout/AppShell';
import { SecondaryButton } from '../../components/ui/Button';
import { useWorkspace } from '../../context/WorkspaceContext';
import { WORKSPACE_ROLE_LABELS } from '../../utils/permissions';

interface ModuleShellProps {
  title: string;
  phaseLabel: string;
  description: string;
  readinessSummary: string;
}

const ModuleShellView: React.FC<ModuleShellProps> = ({
  title,
  phaseLabel,
  description,
  readinessSummary,
}) => {
  const { activeWorkspace, activeRole } = useWorkspace();

  return (
    <AppShell
      title={title}
      subtitle={`${phaseLabel} · Scheduled integration module`}
    >
      <div className="rounded-[6px] border border-dashed border-neutral-border bg-white p-6 sm:p-8 max-w-2xl">
        <span className="inline-block rounded-[3px] border border-neutral-border bg-ivory px-2.5 py-1 font-mono text-[11px] text-brass-text">
          {phaseLabel}
        </span>
        <h2 className="mt-3 font-display text-xl font-semibold text-ink">{title}</h2>
        <p className="mt-2 text-sm text-slate leading-relaxed">{description}</p>
        <div className="mt-5 rounded-[4px] border border-neutral-border bg-ivory-elevated p-4 text-xs text-slate space-y-1.5">
          <div>
            Active workspace:{' '}
            <span className="font-semibold text-ink">{activeWorkspace?.name}</span>
          </div>
          <div>
            Authorized role:{' '}
            <span className="font-semibold text-ink">
              {activeRole ? WORKSPACE_ROLE_LABELS[activeRole] : 'Unknown'}
            </span>
          </div>
          <p className="pt-1 leading-relaxed">{readinessSummary}</p>
        </div>
        <div className="mt-6 flex flex-wrap gap-2.5">
          <SecondaryButton to="/app/dashboard" size="sm">
            Return to Dashboard
          </SecondaryButton>
          <SecondaryButton to="/app/transactions" size="sm">
            Open Transactions Ledger
          </SecondaryButton>
        </div>
      </div>
    </AppShell>
  );
};

export const EvidenceVaultShellPage: React.FC = () => (
  <ModuleShellView
    title="Evidence Vault"
    phaseLabel="Scheduled for Prompt 05"
    description="Private workspace document vault for invoices, payment receipts, courier waybills, and delivery confirmations with immutable SHA-256 verification digests."
    readinessSummary="Transaction records and workspace isolation are live. Upload workflows and SHA-256 integrity manifests will connect directly to existing transaction records in Prompt 05."
  />
);

export const ChecklistsShellPage: React.FC = () => (
  <ModuleShellView
    title="Evidence Checklists & Missing Proof"
    phaseLabel="Scheduled for Prompt 05"
    description="Deterministic checklist rules per transaction category highlighting missing evidence items before processor deadlines close."
    readinessSummary="No checklist completeness percentages are simulated here; deterministic coverage metrics activate alongside the Evidence Vault in Prompt 05."
  />
);

export const TimelineShellPage: React.FC = () => (
  <ModuleShellView
    title="Unified Transaction Timeline"
    phaseLabel="Scheduled for Prompt 06"
    description="Chronological audit timeline combining transaction creation, status transitions, document uploads, complaint events, and dossier exports."
    readinessSummary="Real transaction activity events are already being recorded on every create, edit, archive, and restore action in Firestore for Prompt 06 ingestion."
  />
);

export const IntelligenceShellPage: React.FC = () => (
  <ModuleShellView
    title="Document & Complaint Intelligence"
    phaseLabel="Scheduled for Prompt 07"
    description="Opt-in, human-reviewed Gemini intelligence proposing invoice extractions, candidate matches, and complaint claim summaries."
    readinessSummary="Workspace AI opt-in governance is already configured in Settings (aiHumanReviewRequired is locked true)."
  />
);

export const ComplaintsShellPage: React.FC = () => (
  <ModuleShellView
    title="Complaint & Dispute Tracking"
    phaseLabel="Scheduled for Prompt 07"
    description="Structured buyer complaint logs linked directly to affected transactions and missing evidence checklists."
    readinessSummary="Transactions already reserve unresolvedComplaintCount for clean cross-module binding in Prompt 07."
  />
);

export const ReportsShellPage: React.FC = () => (
  <ModuleShellView
    title="Dispute Preparation Studio"
    phaseLabel="Scheduled for Prompt 08"
    description="Assemble structured evidence dossiers, review narratives, and share time-limited revocable read-only links."
    readinessSummary="Transaction references, minor-unit financials, and audit events are ready to feed Prompt 08 dossier assembly."
  />
);

export const AnalyticsShellPage: React.FC = () => (
  <ModuleShellView
    title="Workspace Analytics"
    phaseLabel="Scheduled for Prompt 09"
    description="Deterministic operational analytics on transaction resolution rates, dispute exposure, and evidence readiness."
    readinessSummary="Dashboard server-count aggregations are live now; historical series and advanced breakdowns arrive in Prompt 09."
  />
);

export const TeamShellPage: React.FC = () => (
  <ModuleShellView
    title="Team & Workspace Members"
    phaseLabel="Scheduled for Prompt 10"
    description="Invite team members, assign least-privilege RBAC roles (Owner, Admin, Manager, Member, Viewer), and revoke access synchronously."
    readinessSummary="Authoritative workspace member documents and Firestore RBAC rules are already enforced per member role."
  />
);

export const NotificationsShellPage: React.FC = () => (
  <ModuleShellView
    title="Notifications & Reminders"
    phaseLabel="Scheduled for Prompt 10"
    description="Workspace alerts for missing evidence deadlines, dispute escalations, and team invitation activity."
    readinessSummary="All notifications remain strictly scoped to your authorized workspace membership."
  />
);
