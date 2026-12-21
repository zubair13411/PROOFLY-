import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, FlaskConical, Shield } from 'lucide-react';
import { EvidenceIntegrityChain } from '../../components/evidence/EvidenceIntegrityChain';
import { Container } from '../../components/common/Container';
import { createFeatureCDemoAdapter } from '../../services/integrity/featureCDemoAdapter';

export const FeatureCPreviewPage: React.FC = () => {
  const demoAdapter = useMemo(() => createFeatureCDemoAdapter(), []);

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
              DEVELOPMENT DEMO — Synthetic data only. No real workspace data, Firebase writes,
              Storage operations or production APIs are used.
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
              <Shield className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <span className="font-mono">DEMO DATA · Workspace: ws_demo_synthetic_feature_c</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-ink">
              Feature C Preview — Tamper-Evident Evidence Chain & Merkle Vault Tree
            </h1>
            <p className="text-xs text-slate max-w-3xl">
              Preloaded with 2 linked synthetic snapshots (Snapshot #1 Genesis with 6 leaves, and
              Snapshot #2 with 1 modified delivery confirmation + 1 added carrier packet). Inspect
              the Merkle tree, expand leaf hashes, verify inclusion proofs, compare snapshots, or
              test valid vs. tampered JSON packages locally.
            </p>
          </div>
        </Container>
      </header>

      {/* Main Feature C Interactive Inspector */}
      <main className="flex-1 py-6">
        <Container>
          <EvidenceIntegrityChain adapter={demoAdapter} autoInspectLatest />
        </Container>
      </main>
    </div>
  );
};
