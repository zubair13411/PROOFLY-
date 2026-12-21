import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, Eraser, FlaskConical, RefreshCw } from 'lucide-react';
import { Container } from '../../components/common/Container';
import { PrivacyRedactionWorkspace } from '../../components/evidence/PrivacyRedactionWorkspace';
import { SecondaryButton } from '../../components/ui/Button';
import { createFeatureDDemoState } from '../../services/evidence/featureDDemoAdapter';
import type { RedactionWorkspaceAdapter } from '../../services/evidence/redactionService';
import type { EvidenceRecord } from '../../types/evidence';

export const FeatureDPreviewPage: React.FC = () => {
  const [demoState, setDemoState] = useState<{
    workspaceId: string;
    evidenceList: EvidenceRecord[];
    adapter: RedactionWorkspaceAdapter;
  } | null>(null);

  const initDemo = async () => {
    const state = await createFeatureDDemoState();
    setDemoState(state);
  };

  useEffect(() => {
    void initDemo();
  }, []);

  return (
    <div className="min-h-screen flex flex-col bg-ivory text-ink">
      {/* Permanent Explicit Synthetic Demo Banner */}
      <div
        role="status"
        className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950"
      >
        <Container className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-800 shrink-0" aria-hidden="true" />
            <span>
              DEVELOPMENT DEMO — Synthetic in-memory evidence only. Real sensitive detection, manual
              box drawing, and PDF/PNG/CSV redaction execute locally in-browser without Firebase writes.
            </span>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 font-semibold text-ink hover:underline whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to PROOFLY Home
          </Link>
        </Container>
      </div>

      {/* Preview Header */}
      <header className="border-b border-neutral-border bg-white py-5">
        <Container className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate">
              <Eraser className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <span className="font-mono">DEMO DATA · Workspace: ws_demo_synthetic_feature_d</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-ink">
              Feature D Preview — Smart Privacy Redaction Workspace
            </h1>
            <p className="text-xs text-slate max-w-3xl">
              Preloaded with 3 synthetic sample evidence artifacts (Customer Invoice PDF, Export CSV,
              and Courier Receipt PNG). Review masked findings, approve or reject detections, draw
              manual redaction boxes, and generate verified redacted derivatives.
            </p>
          </div>
          <SecondaryButton size="sm" onClick={() => void initDemo()}>
            <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
            Reset Demo Workspace
          </SecondaryButton>
        </Container>
      </header>

      <main className="flex-1 py-6">
        <Container>
          {!demoState ? (
            <div className="rounded-[6px] border border-neutral-border bg-white p-10 text-center text-xs text-slate">
              Synthesizing local sample PDF, CSV, and PNG artifacts...
            </div>
          ) : (
            <PrivacyRedactionWorkspace
              adapter={demoState.adapter}
              evidenceList={demoState.evidenceList}
              initialEvidenceId="ev_demo_invoice_pdf"
              onEvidenceCreated={(derived) =>
                setDemoState((prev) =>
                  prev
                    ? {
                        ...prev,
                        evidenceList: [
                          derived,
                          ...prev.evidenceList.filter((e) => e.id !== derived.id),
                        ],
                      }
                    : prev
                )
              }
              vaultHref="/app/evidence"
            />
          )}
        </Container>
      </main>
    </div>
  );
};
