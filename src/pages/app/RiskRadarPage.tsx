import React, { useMemo } from 'react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { RiskRadarWorkspace } from '../../components/intelligence/RiskRadarWorkspace';
import { LoadingIndicator } from '../../components/common/CommonPrimitives';
import { createVittoreRiskRadarAdapter } from '../../demo/demoAdapters';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';

export const RiskRadarPage: React.FC = () => {
  const { activeWorkspace, workspaceState } = useWorkspace();
  const isDemo = isDemoWorkspace(activeWorkspace?.id);
  const demoAdapter = useMemo(
    () => (isDemo ? createVittoreRiskRadarAdapter() : undefined),
    [isDemo, activeWorkspace?.id]
  );

  if (workspaceState === 'workspace_loading') {
    return (
      <AppShell
        title="Explainable Business Risk Radar"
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
        title="Explainable Business Risk Radar"
        subtitle="Workspace Required"
      >
        <div className="p-8 text-center bg-ivory rounded-xl border border-neutral-border max-w-lg mx-auto mt-12">
          <h2 className="text-lg font-bold text-ink">No Active Workspace Selected</h2>
          <p className="text-sm text-slate mt-2">
            Please create or select an authorized workspace to inspect its operational risk radar findings.
          </p>
        </div>
      </AppShell>
    );
  }

  return (
    <AppShell
      title="Explainable Business Risk Radar"
      subtitle={`${activeWorkspace.name} · Deterministic Anomaly Detection & Cross-Record Auditing`}
    >
      <div className="pb-12">
        <RiskRadarWorkspace persistenceAdapter={demoAdapter} />
      </div>
    </AppShell>
  );
};

export default RiskRadarPage;
