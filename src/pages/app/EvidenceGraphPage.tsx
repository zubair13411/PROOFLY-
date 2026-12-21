import React from 'react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { EvidenceIntelligenceGraph } from '../../components/graph/EvidenceIntelligenceGraph';
import { LoadingIndicator } from '../../components/common/CommonPrimitives';

export const EvidenceGraphPage: React.FC = () => {
  const { activeWorkspace, workspaceState } = useWorkspace();

  if (workspaceState === 'workspace_loading') {
    return (
      <AppShell
        title="Visual Evidence Intelligence Graph"
        subtitle="Loading workspace..."
      >
        <div className="flex items-center justify-center min-h-[400px]">
          <LoadingIndicator label="Loading workspace context..." />
        </div>
      </AppShell>
    );
  }

  if (!activeWorkspace) {
    return (
      <AppShell
        title="Visual Evidence Intelligence Graph"
        subtitle="Workspace Required"
      >
        <div className="p-8 text-center bg-ivory rounded-xl border border-neutral-border max-w-lg mx-auto mt-12">
          <h2 className="text-lg font-bold text-ink">No Active Workspace Selected</h2>
          <p className="text-sm text-slate mt-2">
            Please create or select an authorized workspace to view its visual evidence graph.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Visual Evidence Intelligence Graph"
      subtitle={`${activeWorkspace.name} · Cryptographic Provenance, Transaction Linkage & Dispute Risk`}
    >
      <div className="h-[calc(100vh-14rem)] min-h-[580px] flex flex-col">
        <EvidenceIntelligenceGraph workspaceId={activeWorkspace.id} />
      </div>
    </AppShell>
  );
};

export default EvidenceGraphPage;
