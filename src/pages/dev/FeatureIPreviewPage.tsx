import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Radar, Network, FlaskConical } from 'lucide-react';
import { Container } from '../../components/common/Container';
import { RiskRadarWorkspace } from '../../components/intelligence/RiskRadarWorkspace';
import { createPreviewMemoryPersistenceAdapter } from '../../utils/riskRadarPreviewFixtures';

const PREVIEW_WORKSPACE_ID = 'ws_dev_preview_feature_i';

export const FeatureIPreviewPage: React.FC = () => {
  const previewAdapter = useMemo(
    () => createPreviewMemoryPersistenceAdapter(PREVIEW_WORKSPACE_ID),
    []
  );

  return (
    <div className="min-h-screen bg-neutral-100/60 pb-16">
      {/* Permanent Explicit Preview Isolation Banner */}
      <div
        role="status"
        className="border-b border-amber-300 bg-amber-50 px-4 py-2 text-xs font-medium text-amber-950"
      >
        <Container className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-800 shrink-0" aria-hidden="true" />
            <span>
              DEVELOPMENT PREVIEW — Isolated in-memory fixture store ({PREVIEW_WORKSPACE_ID}). Zero production Firestore reads or writes.
            </span>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 font-semibold text-neutral-900 hover:underline whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to PROOFLY Home
          </Link>
        </Container>
      </div>

      {/* Dev Header Bar */}
      <div className="bg-neutral-900 text-white px-4 py-3 border-b border-neutral-800 sticky top-0 z-40">
        <Container>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
            <div className="flex items-center gap-3">
              <Link
                to="/app/risk-radar"
                className="inline-flex items-center gap-1.5 text-neutral-300 hover:text-white font-medium"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                In-App Route
              </Link>
              <span className="text-neutral-600">|</span>
              <div className="flex items-center gap-2">
                <Radar className="w-4 h-4 text-rose-400" />
                <span className="font-semibold text-white tracking-wide">
                  Feature I — Explainable Business Risk Radar
                </span>
                <span className="bg-rose-900/80 text-rose-200 px-2 py-0.5 rounded text-[10px] font-mono border border-rose-700/50">
                  Isolated Preview
                </span>
              </div>
            </div>

            <div className="flex items-center gap-3">
              <Link
                to="/__dev/feature-f-preview"
                className="inline-flex items-center gap-1.5 text-neutral-300 hover:text-white font-medium"
              >
                <Network className="w-3.5 h-3.5 text-indigo-400" />
                Feature F Graph Preview
              </Link>
              <span className="text-neutral-600">|</span>
              <span className="text-neutral-400 text-[11px]">
                Deterministic Engine • Verified Hardening Build
              </span>
            </div>
          </div>
        </Container>
      </div>

      {/* Main Content Area */}
      <main className="pt-6">
        <Container>
          <div className="bg-white rounded-xl shadow-xs border border-neutral-200/80 p-6 md:p-8">
            <RiskRadarWorkspace
              previewMode
              previewWorkspaceId={PREVIEW_WORKSPACE_ID}
              persistenceAdapter={previewAdapter}
            />
          </div>
        </Container>
      </main>
    </div>
  );
};

export default FeatureIPreviewPage;
