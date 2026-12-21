import React, { useMemo } from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft, FlaskConical, Network } from 'lucide-react';
import { Container } from '../../components/common/Container';
import { EvidenceIntelligenceGraph } from '../../components/graph/EvidenceIntelligenceGraph';
import type { GraphNode, GraphEdge, GraphStats } from '../../types/graph';

export const FeatureFPreviewPage: React.FC = () => {
  const demoData = useMemo(() => {
    const nodes: GraphNode[] = [
      {
        id: 'tx_demo_01',
        rawId: 'tx_01',
        label: 'INV-2026-901 (Enterprise Cloud)',
        type: 'transaction',
        status: 'flagged',
        riskLevel: 'high',
        createdAt: '2026-03-01T10:00:00Z',
        metadata: {
          amount: 2850.00,
          currency: 'USD',
          customerName: 'Apex Logistics LLC',
          category: 'Digital Goods',
          evidenceCount: 3,
          disputeStatus: 'chargeback_filed',
          disputeReadinessScore: 42,
          riskReason: 'Feature B Simulator: Critical documentation gaps & active chargeback filed',
          riskSource: 'DisputeReadinessSimulator'
        }
      },
      {
        id: 'tx_demo_02',
        rawId: 'tx_02',
        label: 'INV-2026-902 (Hardware Supply)',
        type: 'transaction',
        status: 'verified',
        riskLevel: 'low',
        createdAt: '2026-03-05T14:30:00Z',
        metadata: {
          amount: 1420.50,
          currency: 'USD',
          customerName: 'Nordic Retail Group',
          category: 'Physical Goods',
          evidenceCount: 2,
          disputeStatus: 'none',
          disputeReadinessScore: 94,
          riskReason: 'Feature B Simulator: Documentation complete and verified',
          riskSource: 'DisputeReadinessSimulator'
        }
      },
      {
        id: 'tx_demo_03',
        rawId: 'tx_03',
        label: 'INV-2026-903 (Consulting Services)',
        type: 'transaction',
        status: 'verified',
        riskLevel: 'unassessed',
        createdAt: '2026-03-09T09:15:00Z',
        metadata: {
          amount: 5000.00,
          currency: 'USD',
          customerName: 'Global Corp',
          category: 'Service',
          evidenceCount: 0,
          riskReason: 'No dispute readiness simulation performed',
          riskSource: 'TransactionRecord'
        }
      },
      {
        id: 'ev_demo_01',
        rawId: 'ev_01',
        label: 'carrier_signed_waybill_901.pdf',
        type: 'courier',
        status: 'flagged',
        riskLevel: 'high',
        createdAt: '2026-03-02T11:20:00Z',
        metadata: {
          fileSize: 420000,
          mimeType: 'application/pdf',
          hash: '4a5e1e4baab89f3a32518a88c31bc87f618f76673e2cc77ab2127b7afdeda33b',
          hashRecorded: true,
          integrityStatus: 'tampered',
          lastIntegrityCheckAt: '2026-03-10T12:00:00Z',
          category: 'waybill',
          primaryTransactionId: 'tx_01',
          riskReason: 'Feature C Integrity Ledger: SHA-256 byte digest mismatch (tamper detected)',
          riskSource: 'EvidenceRecord'
        }
      },
      {
        id: 'ev_demo_02',
        rawId: 'ev_02',
        label: 'tax_invoice_signed_902.pdf',
        type: 'payment',
        status: 'verified',
        riskLevel: 'low',
        createdAt: '2026-03-05T15:00:00Z',
        metadata: {
          fileSize: 184500,
          mimeType: 'application/pdf',
          hash: 'c893df1b359f9a263162ef48c8230bcf7320c1ec25148fb07d12224d0d089d81',
          hashRecorded: true,
          integrityStatus: 'verified',
          lastIntegrityCheckAt: '2026-03-10T12:00:00Z',
          category: 'invoice',
          primaryTransactionId: 'tx_02',
          riskReason: 'Feature C Integrity Ledger: Recorded SHA-256 hash verified',
          riskSource: 'EvidenceRecord'
        }
      },
      {
        id: 'ev_demo_03',
        rawId: 'ev_03',
        label: 'master_services_agreement_redacted.pdf',
        type: 'agreement',
        status: 'redacted',
        riskLevel: 'unassessed',
        createdAt: '2026-03-06T16:45:00Z',
        metadata: {
          fileSize: 310000,
          mimeType: 'application/pdf',
          hash: '7d37bc16b7ff0175b9f71b93de8e792c3a5ef52cb90bbaad52bfd850ecff7f64',
          hashRecorded: true,
          integrityStatus: 'verified',
          isRedacted: true,
          redactedFields: ['Tax ID', 'Card Number', 'Signatory Phone'],
          category: 'contract',
          primaryTransactionId: 'tx_01',
          riskReason: 'Feature D Privacy Redaction: Derivative record (sanitized)',
          riskSource: 'PrivacyRedactionWorkspace'
        }
      },
      {
        id: 'cmp_demo_01',
        rawId: 'cmp_01',
        label: 'Stripe Inquiry #DISP-9921',
        type: 'complaint',
        status: 'flagged',
        riskLevel: 'high',
        createdAt: '2026-03-04T08:30:00Z',
        metadata: {
          platform: 'Stripe',
          claimAmount: 2850.00,
          disputeReason: 'Fraudulent - Cardholder did not authorize',
          riskReason: 'High severity customer chargeback complaint',
          riskSource: 'ComplaintRecord'
        }
      }
    ];

    const edges: GraphEdge[] = [
      {
        id: 'edge_ev01_tx01',
        source: 'ev_demo_01',
        target: 'tx_demo_01',
        type: 'courier_for',
        label: 'courier for',
        strength: 'strong',
        provenance: 'explicit',
        explanation: 'Primary authoritative carrier delivery confirmation',
        verified: false
      },
      {
        id: 'edge_cmp01_tx01',
        source: 'cmp_demo_01',
        target: 'tx_demo_01',
        type: 'disputes',
        label: 'disputes',
        strength: 'strong',
        provenance: 'derived',
        explanation: 'Stripe chargeback inquiry attached to transaction',
        verified: false
      },
      {
        id: 'edge_ev02_tx02',
        source: 'ev_demo_02',
        target: 'tx_demo_02',
        type: 'payment_for',
        label: 'payment for',
        strength: 'strong',
        provenance: 'explicit',
        explanation: 'Authoritative tax invoice receipt',
        verified: true
      },
      {
        id: 'edge_ev03_tx01',
        source: 'ev_demo_03',
        target: 'tx_demo_01',
        type: 'supports',
        label: 'supports',
        strength: 'moderate',
        provenance: 'inferred',
        explanation: 'Suggested master agreement linked via counterparty matching',
        verified: true
      }
    ];

    const stats: GraphStats = {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      highRiskCount: 3,
      verifiedCount: 3,
      unassessedCount: 2,
      isolatedCount: 1, // tx_demo_03 is isolated
      nodeTypeBreakdown: {
        transaction: 3,
        evidence: 3,
        complaint: 1,
        payment: 1,
        courier: 1,
        agreement: 1,
        refund: 0
      }
    };

    return { nodes, edges, stats };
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
              DEVELOPMENT DEMO — Synthetic in-memory graph data for AI Studio Preview inspection. Zero production writes.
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
      <header className="border-b border-neutral-border bg-white py-4">
        <Container className="flex flex-wrap items-center justify-between gap-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2 text-xs text-slate">
              <Network className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <span className="font-mono">DEMO DATA · Workspace: ws_demo_synthetic_feature_f</span>
            </div>
            <h1 className="font-display text-xl sm:text-2xl font-bold text-ink">
              Feature F Preview — Visual Evidence Intelligence Graph
            </h1>
            <p className="text-xs text-slate max-w-3xl">
              Inspect interactive graph canvas, node dragging, pan/zoom, multi-faceted filtering, edge provenance, honest risk explanations, and real entity details.
            </p>
          </div>
        </Container>
      </header>

      {/* Main Interactive Graph View */}
      <main className="flex-1 p-6 max-w-7xl mx-auto w-full">
        <div className="h-[calc(100vh-14rem)] min-h-[580px]">
          <EvidenceIntelligenceGraph
            workspaceId="ws_demo_synthetic_feature_f"
            initialData={demoData}
          />
        </div>
      </main>
    </div>
  );
};

export default FeatureFPreviewPage;
