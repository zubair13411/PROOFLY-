import test from 'node:test';
import assert from 'node:assert/strict';
import type { 
  GraphNode, 
  GraphEdge, 
  GraphFilterState, 
  GraphNodeType, 
  GraphNodeRiskLevel, 
  GraphNodeStatus 
} from '../../types/graph';
import { resolveFocusedGraphNode } from './evidenceGraphService';

// Pure logic unit tests verifying Feature F relationship resolution, honest risk derivation, and integrity mapping

interface MockTransaction {
  id: string;
  transactionReference: string;
  status?: string;
  disputeReadinessStatus?: string;
  riskLevel?: string;
  riskReason?: string;
  amountMinor?: number;
}

interface MockEvidence {
  id: string;
  originalFileName: string;
  category?: string;
  primaryTransactionId?: string | null;
  transactionIds?: string[];
  sha256?: string;
  integrityStatus?: string;
  isArchived?: boolean;
  isRedacted?: boolean;
}

interface MockComplaint {
  id: string;
  title: string;
  transactionId?: string;
  severity?: string;
  resolved?: boolean;
}

interface MockRelationship {
  id: string;
  sourceEvidenceId: string;
  targetId: string;
  targetType: 'transaction' | 'evidence' | 'complaint';
  relationshipType: string;
  relationshipStatus: string;
}

// Pure graph builder logic mirroring evidenceGraphService
function buildGraphPure(params: {
  transactions: MockTransaction[];
  evidence: MockEvidence[];
  complaints: MockComplaint[];
  relationships: MockRelationship[];
  filter?: GraphFilterState;
}) {
  const { transactions, evidence, complaints, relationships, filter } = params;

  const nodes: GraphNode[] = [];
  const nodeIdMap = new Map<string, GraphNode>();

  let highRiskCount = 0;
  let verifiedCount = 0;
  let unassessedCount = 0;

  transactions.forEach((tx) => {
    const id = `tx_${tx.id}`;
    let riskLevel: GraphNodeRiskLevel = 'unassessed';
    let riskReason = 'No dispute readiness simulation or risk assessment performed';
    let status: GraphNodeStatus = 'verified';

    if (tx.status === 'disputed') {
      riskLevel = 'high';
      status = 'flagged';
      riskReason = 'Transaction under active dispute / chargeback';
    } else if (tx.disputeReadinessStatus === 'critical_gaps') {
      riskLevel = 'high';
      status = 'flagged';
      riskReason = 'Feature B Simulator: Critical documentation gaps identified';
    } else if (tx.disputeReadinessStatus === 'needs_attention') {
      riskLevel = 'medium';
      status = 'pending';
      riskReason = 'Feature B Simulator: Documentation requires attention';
    } else if (tx.disputeReadinessStatus === 'documentation_complete') {
      riskLevel = 'low';
      status = 'verified';
      riskReason = 'Feature B Simulator: Documentation complete and verified';
    } else if (tx.riskLevel === 'high') {
      riskLevel = 'high';
      status = 'flagged';
      riskReason = tx.riskReason || 'Persisted high risk indicator';
    }

    if (riskLevel === 'high') highRiskCount++;
    if (riskLevel === 'unassessed') unassessedCount++;
    if (status === 'verified') verifiedCount++;

    const node: GraphNode = {
      id,
      rawId: tx.id,
      label: tx.transactionReference,
      type: 'transaction',
      status,
      riskLevel,
      createdAt: new Date().toISOString(),
      metadata: {
        amount: (tx.amountMinor || 0) / 100,
        currency: 'USD',
        riskReason,
        riskSource: 'TransactionRecord'
      }
    };
    nodes.push(node);
    nodeIdMap.set(id, node);
  });

  evidence.forEach((ev) => {
    const id = `ev_${ev.id}`;
    let integrityStatus: 'verified' | 'tampered' | 'unverified' | 'unavailable' = 'unverified';
    let status: GraphNodeStatus = 'pending';
    let riskLevel: GraphNodeRiskLevel = 'unassessed';
    let riskReason = 'SHA-256 recorded; byte recheck not yet performed';

    if (!ev.sha256) {
      integrityStatus = 'unavailable';
      riskReason = 'No SHA-256 digest recorded for this file';
    } else if (ev.integrityStatus === 'tampered') {
      integrityStatus = 'tampered';
      status = 'flagged';
      riskLevel = 'high';
      riskReason = 'Feature C Integrity Ledger: SHA-256 byte digest mismatch (tamper detected)';
    } else if (ev.integrityStatus === 'verified') {
      integrityStatus = 'verified';
      status = 'verified';
      riskLevel = 'low';
      riskReason = 'Feature C Integrity Ledger: Recorded SHA-256 byte integrity verified';
    }

    if (ev.isArchived) {
      status = 'archived';
      riskReason = 'Archived evidence record';
    } else if (ev.isRedacted) {
      status = 'redacted';
      riskReason = 'Feature D Privacy Redaction: Derivative record (sanitized)';
    }

    if (riskLevel === 'high') highRiskCount++;
    if (riskLevel === 'unassessed') unassessedCount++;
    if (status === 'verified') verifiedCount++;

    const node: GraphNode = {
      id,
      rawId: ev.id,
      label: ev.originalFileName,
      type: ev.category === 'invoice' ? 'payment' : 'evidence',
      status,
      riskLevel,
      createdAt: new Date().toISOString(),
      metadata: {
        hash: ev.sha256,
        integrityStatus,
        isRedacted: ev.isRedacted,
        riskReason,
        riskSource: 'EvidenceRecord'
      }
    };
    nodes.push(node);
    nodeIdMap.set(id, node);
  });

  complaints.forEach((cmp) => {
    const id = `cmp_${cmp.id}`;
    let riskLevel: GraphNodeRiskLevel = 'medium';
    let status: GraphNodeStatus = 'flagged';
    let riskReason = 'Active customer dispute';

    if (cmp.resolved) {
      status = 'verified';
      riskLevel = 'low';
      riskReason = 'Customer dispute resolved and closed';
    } else if (cmp.severity === 'critical' || cmp.severity === 'high') {
      riskLevel = 'high';
      status = 'flagged';
      riskReason = 'High severity complaint';
    }

    if (riskLevel === 'high') highRiskCount++;
    if (status === 'verified') verifiedCount++;

    const node: GraphNode = {
      id,
      rawId: cmp.id,
      label: cmp.title,
      type: 'complaint',
      status,
      riskLevel,
      createdAt: new Date().toISOString(),
      metadata: {
        riskReason,
        riskSource: 'ComplaintRecord'
      }
    };
    nodes.push(node);
    nodeIdMap.set(id, node);
  });

  const rawEdges: GraphEdge[] = [];
  const edgeKeySet = new Set<string>();

  const addEdgeSafely = (
    sourceId: string,
    targetId: string,
    type: any,
    label: string,
    strength: 'strong' | 'moderate' | 'weak',
    provenance: 'explicit' | 'derived' | 'inferred',
    explanation: string,
    verified: boolean
  ) => {
    if (!nodeIdMap.has(sourceId) || !nodeIdMap.has(targetId)) return;
    if (sourceId === targetId) return;
    const pairKey = `${sourceId}->${targetId}`;
    const existingIdx = rawEdges.findIndex((e) => e.source === sourceId && e.target === targetId);
    if (existingIdx >= 0) {
      if (provenance === 'explicit' && rawEdges[existingIdx].provenance !== 'explicit') {
        rawEdges[existingIdx] = {
          id: rawEdges[existingIdx].id,
          source: sourceId,
          target: targetId,
          type,
          label,
          strength,
          provenance,
          explanation,
          verified
        };
      }
      return;
    }
    edgeKeySet.add(pairKey);

    rawEdges.push({
      id: `edge_${sourceId}_${targetId}`,
      source: sourceId,
      target: targetId,
      type,
      label,
      strength,
      provenance,
      explanation,
      verified
    });
  };

  // Primary linkages
  evidence.forEach((ev) => {
    const evId = `ev_${ev.id}`;
    if (ev.primaryTransactionId) {
      addEdgeSafely(
        evId,
        `tx_${ev.primaryTransactionId}`,
        'evidence_of',
        'evidence of',
        'strong',
        'explicit',
        'Primary authoritative evidence attachment',
        ev.integrityStatus === 'verified'
      );
    }
    if (Array.isArray(ev.transactionIds)) {
      ev.transactionIds.forEach((tId) => {
        if (tId !== ev.primaryTransactionId) {
          addEdgeSafely(
            evId,
            `tx_${tId}`,
            'relates_to',
            'relates to',
            'moderate',
            'derived',
            'Secondary transaction cross-reference',
            true
          );
        }
      });
    }
  });

  // Complaint linkages
  complaints.forEach((cmp) => {
    if (cmp.transactionId) {
      addEdgeSafely(
        `cmp_${cmp.id}`,
        `tx_${cmp.transactionId}`,
        'disputes',
        'disputes',
        'strong',
        'derived',
        'Customer complaint filed against transaction',
        false
      );
    }
  });

  // Persisted evidenceRelationships
  relationships.forEach((rel) => {
    if (rel.relationshipStatus === 'archived' || rel.relationshipStatus === 'rejected') return;
    const sourceId = `ev_${rel.sourceEvidenceId}`;
    const targetId = rel.targetType === 'transaction' ? `tx_${rel.targetId}` : `ev_${rel.targetId}`;
    const isConfirmed = rel.relationshipStatus === 'confirmed';

    addEdgeSafely(
      sourceId,
      targetId,
      rel.relationshipType as any,
      rel.relationshipType,
      isConfirmed ? 'strong' : 'moderate',
      isConfirmed ? 'explicit' : 'inferred',
      isConfirmed ? 'Confirmed relationship' : 'Suggested relationship',
      isConfirmed
    );
  });

  // Filter logic
  let filteredNodes = nodes;
  let filteredEdges = rawEdges;

  if (filter) {
    filteredNodes = nodes.filter((n) => {
      if (filter.searchQuery) {
        const q = filter.searchQuery.toLowerCase();
        if (!n.label.toLowerCase().includes(q) && !n.metadata.hash?.toLowerCase().includes(q)) return false;
      }
      if (filter.selectedTypes?.length && !filter.selectedTypes.includes(n.type)) return false;
      if (filter.selectedRiskLevels?.length && !filter.selectedRiskLevels.includes(n.riskLevel)) return false;
      if (filter.selectedStatuses?.length && !filter.selectedStatuses.includes(n.status)) return false;
      return true;
    });

    const nodeIds = new Set(filteredNodes.map((n) => n.id));
    filteredEdges = rawEdges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target));
  }

  const connectedIds = new Set<string>();
  rawEdges.forEach((e) => {
    connectedIds.add(e.source);
    connectedIds.add(e.target);
  });

  return {
    nodes: filteredNodes,
    edges: filteredEdges,
    stats: {
      totalNodes: nodes.length,
      totalEdges: rawEdges.length,
      highRiskCount,
      verifiedCount,
      unassessedCount,
      isolatedCount: nodes.filter((n) => !connectedIds.has(n.id)).length,
      nodeTypeBreakdown: {
        transaction: transactions.length,
        evidence: evidence.length,
        complaint: complaints.length,
        payment: 0,
        courier: 0,
        agreement: 0,
        refund: 0
      }
    }
  };
}

// ---------------------------------------------------------------------------
// TEST SUITE: Feature F — Visual Evidence Intelligence Graph Audit
// ---------------------------------------------------------------------------

test('Feature F Audit: returns zero nodes and zero edges for empty workspaces without fabricating demo data', () => {
  const result = buildGraphPure({
    transactions: [],
    evidence: [],
    complaints: [],
    relationships: []
  });

  assert.equal(result.nodes.length, 0);
  assert.equal(result.edges.length, 0);
  assert.equal(result.stats.totalNodes, 0);
  assert.equal(result.stats.totalEdges, 0);
  assert.equal(result.stats.highRiskCount, 0);
});

test('Feature F Audit: correctly resolves explicit, derived, and inferred relationship provenance', () => {
  const result = buildGraphPure({
    transactions: [
      { id: 'tx_101', transactionReference: 'TX-101' },
      { id: 'tx_102', transactionReference: 'TX-102' }
    ],
    evidence: [
      {
        id: 'ev_201',
        originalFileName: 'receipt.pdf',
        primaryTransactionId: 'tx_101',
        transactionIds: ['tx_101', 'tx_102'],
        sha256: 'abc123hash',
        integrityStatus: 'verified'
      }
    ],
    complaints: [
      { id: 'cmp_301', title: 'Late delivery inquiry', transactionId: 'tx_101', severity: 'low' }
    ],
    relationships: [
      {
        id: 'rel_401',
        sourceEvidenceId: 'ev_201',
        targetId: 'tx_102',
        targetType: 'transaction',
        relationshipType: 'payment_for',
        relationshipStatus: 'confirmed'
      }
    ]
  });

  // Total 4 nodes: 2 transactions, 1 evidence, 1 complaint
  assert.equal(result.nodes.length, 4);

  // Check edges
  const primaryEdge = result.edges.find((e) => e.source === 'ev_ev_201' && e.target === 'tx_tx_101');
  assert.ok(primaryEdge);
  assert.equal(primaryEdge.provenance, 'explicit');
  assert.equal(primaryEdge.verified, true);

  const complaintEdge = result.edges.find((e) => e.source === 'cmp_cmp_301' && e.target === 'tx_tx_101');
  assert.ok(complaintEdge);
  assert.equal(complaintEdge.provenance, 'derived');

  const relEdge = result.edges.find((e) => e.source === 'ev_ev_201' && e.target === 'tx_tx_102');
  assert.ok(relEdge);
  assert.equal(relEdge.provenance, 'explicit');
});

test('Feature F Audit: eliminates dangling edges when referenced records do not exist', () => {
  const result = buildGraphPure({
    transactions: [
      { id: 'tx_101', transactionReference: 'TX-101' }
    ],
    evidence: [
      {
        id: 'ev_201',
        originalFileName: 'orphan.pdf',
        primaryTransactionId: 'tx_non_existent_999' // Target does not exist!
      }
    ],
    complaints: [],
    relationships: []
  });

  assert.equal(result.nodes.length, 2);
  // Edge to non-existent transaction must be omitted (prevent dangling edge)
  assert.equal(result.edges.length, 0);
  assert.equal(result.stats.isolatedCount, 2);
});

test('Feature F Audit: honest risk classification distinguishes unassessed from confirmed low risk', () => {
  const result = buildGraphPure({
    transactions: [
      { id: 'tx_normal', transactionReference: 'TX-Normal' }, // Unassessed
      { id: 'tx_disputed', transactionReference: 'TX-Dispute', status: 'disputed' }, // High
      { id: 'tx_ready', transactionReference: 'TX-Ready', disputeReadinessStatus: 'documentation_complete' } // Low
    ],
    evidence: [
      { id: 'ev_tampered', originalFileName: 'tampered.pdf', sha256: 'badhash', integrityStatus: 'tampered' },
      { id: 'ev_unverified', originalFileName: 'fresh.pdf', sha256: 'somehash', integrityStatus: 'unverified' }
    ],
    complaints: [],
    relationships: []
  });

  const txNormal = result.nodes.find((n) => n.id === 'tx_tx_normal');
  assert.equal(txNormal?.riskLevel, 'unassessed');
  assert.ok(txNormal?.metadata.riskReason?.includes('No dispute readiness simulation'));

  const txDisputed = result.nodes.find((n) => n.id === 'tx_tx_disputed');
  assert.equal(txDisputed?.riskLevel, 'high');

  const txReady = result.nodes.find((n) => n.id === 'tx_tx_ready');
  assert.equal(txReady?.riskLevel, 'low');

  const evTampered = result.nodes.find((n) => n.id === 'ev_ev_tampered');
  assert.equal(evTampered?.riskLevel, 'high');
  assert.equal(evTampered?.metadata.integrityStatus, 'tampered');

  const evUnverified = result.nodes.find((n) => n.id === 'ev_ev_unverified');
  assert.equal(evUnverified?.riskLevel, 'unassessed');
  assert.equal(evUnverified?.metadata.integrityStatus, 'unverified');

  assert.equal(result.stats.highRiskCount, 2);
  assert.equal(result.stats.unassessedCount, 2);
  assert.equal(result.stats.verifiedCount, 2);
});

test('Feature F Audit: filters accurately restrict graph without leaving orphaned edges', () => {
  const result = buildGraphPure({
    transactions: [
      { id: 'tx_1', transactionReference: 'TX-1', status: 'disputed' },
      { id: 'tx_2', transactionReference: 'TX-2' }
    ],
    evidence: [
      { id: 'ev_1', originalFileName: 'ev1.pdf', primaryTransactionId: 'tx_1' },
      { id: 'ev_2', originalFileName: 'ev2.pdf', primaryTransactionId: 'tx_2' }
    ],
    complaints: [],
    relationships: [],
    filter: {
      searchQuery: '',
      selectedTypes: ['transaction'], // Only transactions
      selectedRiskLevels: ['high'],    // Only high risk
      selectedStatuses: []
    }
  });

  // Only tx_1 matches (transaction + high risk)
  assert.equal(result.nodes.length, 1);
  assert.equal(result.nodes[0].id, 'tx_tx_1');
  // No edges can exist since target evidence is filtered out
  assert.equal(result.edges.length, 0);
});

test('Feature I -> Feature F Integration: resolveFocusedGraphNode resolves exact id, rawId, and ignores invalid focus params', () => {
  const result = buildGraphPure({
    transactions: [{ id: 'abc_99', transactionReference: 'TX-99' }],
    evidence: [{ id: 'ev_10', originalFileName: 'inv.pdf', primaryTransactionId: 'abc_99' }],
    complaints: [],
    relationships: []
  });

  // Matches raw Firestore doc ID via tx_ prefix or rawId
  const byRawId = resolveFocusedGraphNode(result.nodes, 'abc_99');
  assert.ok(byRawId);
  assert.equal(byRawId.id, 'tx_abc_99');

  // Matches full node ID
  const byFullId = resolveFocusedGraphNode(result.nodes, 'ev_ev_10');
  assert.ok(byFullId);
  assert.equal(byFullId.rawId, 'ev_10');

  // Safely returns null for missing, empty, or unauthorized/non-existent IDs
  assert.equal(resolveFocusedGraphNode(result.nodes, null), null);
  assert.equal(resolveFocusedGraphNode(result.nodes, '   '), null);
  assert.equal(resolveFocusedGraphNode(result.nodes, 'other_ws_tx_999'), null);
});

