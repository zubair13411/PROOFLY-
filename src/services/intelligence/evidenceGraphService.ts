import { collection, getDocs, limit, query, where } from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { OperationType, handleFirestoreError } from '../firebase/firestore';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';
import type {
  GraphNode,
  GraphEdge,
  GraphStats,
  GraphFilterState,
  GraphNodeType,
  GraphNodeStatus,
  GraphNodeRiskLevel,
  GraphEdgeType,
  GraphEdgeProvenance
} from '../../types/graph';

const QUERY_LIMIT_PER_COLLECTION = 100;

export async function fetchEvidenceGraphData(
  workspaceId: string,
  filter?: GraphFilterState
): Promise<{ nodes: GraphNode[]; edges: GraphEdge[]; stats: GraphStats }> {
  if (!workspaceId || workspaceId === 'default-workspace' || typeof workspaceId !== 'string') {
    return {
      nodes: [],
      edges: [],
      stats: {
        totalNodes: 0,
        totalEdges: 0,
        highRiskCount: 0,
        verifiedCount: 0,
        unassessedCount: 0,
        isolatedCount: 0,
        nodeTypeBreakdown: {
          transaction: 0,
          evidence: 0,
          complaint: 0,
          payment: 0,
          courier: 0,
          agreement: 0,
          refund: 0
        }
      }
    };
  }

  if (isDemoWorkspace(workspaceId)) {
    const demoGraph = demoRepository.getEvidenceGraphData();
    let filteredNodes = demoGraph.nodes;
    let filteredEdges = demoGraph.edges;
    if (filter) {
      filteredNodes = demoGraph.nodes.filter((node) => {
        if (filter.searchQuery && filter.searchQuery.trim() !== '') {
          const q = filter.searchQuery.toLowerCase();
          const matchLabel = node.label.toLowerCase().includes(q);
          const matchId = node.id.toLowerCase().includes(q) || node.rawId.toLowerCase().includes(q);
          const matchHash = node.metadata.hash?.toLowerCase().includes(q) || false;
          const matchReason = node.metadata.riskReason?.toLowerCase().includes(q) || false;
          if (!matchLabel && !matchId && !matchHash && !matchReason) return false;
        }
        if (filter.selectedTypes && filter.selectedTypes.length > 0) {
          if (!filter.selectedTypes.includes(node.type)) return false;
        }
        if (filter.selectedRiskLevels && filter.selectedRiskLevels.length > 0) {
          if (!filter.selectedRiskLevels.includes(node.riskLevel)) return false;
        }
        if (filter.selectedStatuses && filter.selectedStatuses.length > 0) {
          if (!filter.selectedStatuses.includes(node.status)) return false;
        }
        return true;
      });
      const filteredNodeIds = new Set(filteredNodes.map((n) => n.id));
      filteredEdges = demoGraph.edges.filter(
        (e) => filteredNodeIds.has(e.source) && filteredNodeIds.has(e.target)
      );
    }
    return {
      nodes: filteredNodes,
      edges: filteredEdges,
      stats: demoGraph.stats,
    };
  }

  try {
    // Fetch bounded collections in parallel
    const txCol = collection(db, 'workspaces', workspaceId, 'transactions');
    const evCol = collection(db, 'workspaces', workspaceId, 'evidence');
    const cmpCol = collection(db, 'workspaces', workspaceId, 'complaints');
    const relCol = collection(db, 'workspaces', workspaceId, 'evidenceRelationships');

    const [txSnap, evSnap, cmpSnap, relSnap] = await Promise.all([
      getDocs(query(txCol, limit(QUERY_LIMIT_PER_COLLECTION))).catch(() => ({ docs: [] })),
      getDocs(query(evCol, limit(QUERY_LIMIT_PER_COLLECTION))).catch(() => ({ docs: [] })),
      getDocs(query(cmpCol, limit(QUERY_LIMIT_PER_COLLECTION))).catch(() => ({ docs: [] })),
      getDocs(query(relCol, limit(QUERY_LIMIT_PER_COLLECTION))).catch(() => ({ docs: [] }))
    ]);

    const nodes: GraphNode[] = [];
    const nodeIdMap = new Map<string, GraphNode>();
    
    const nodeTypeBreakdown: Record<GraphNodeType, number> = {
      transaction: 0,
      evidence: 0,
      complaint: 0,
      payment: 0,
      courier: 0,
      agreement: 0,
      refund: 0
    };

    let highRiskCount = 0;
    let verifiedCount = 0;
    let unassessedCount = 0;

    // 1. Process Real Transactions
    txSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      const rawId = docSnap.id;
      const id = `tx_${rawId}`;
      const amount = Number(data.amountMinor ? data.amountMinor / 100 : data.amount || 0);
      const currency = String(data.currency || 'USD');

      // Audit C: Risk assessment derived strictly from authoritative sources
      let riskLevel: GraphNodeRiskLevel = 'unassessed';
      let riskReason = 'No dispute readiness simulation or risk assessment performed';
      let status: GraphNodeStatus = 'verified';

      if (data.status === 'disputed') {
        riskLevel = 'high';
        status = 'flagged';
        riskReason = 'Transaction under active dispute / chargeback';
      } else if (data.disputeReadinessStatus === 'critical_gaps') {
        riskLevel = 'high';
        status = 'flagged';
        riskReason = 'Feature B Simulator: Critical documentation gaps identified';
      } else if (data.disputeReadinessStatus === 'needs_attention') {
        riskLevel = 'medium';
        status = 'pending';
        riskReason = 'Feature B Simulator: Documentation requires attention';
      } else if (data.disputeReadinessStatus === 'documentation_complete') {
        riskLevel = 'low';
        status = 'verified';
        riskReason = 'Feature B Simulator: Documentation complete and verified';
      } else if (data.riskLevel === 'high') {
        riskLevel = 'high';
        status = 'flagged';
        riskReason = String(data.riskReason || 'Persisted high risk indicator');
      } else if (data.riskLevel === 'medium') {
        riskLevel = 'medium';
        status = 'pending';
        riskReason = String(data.riskReason || 'Persisted medium risk indicator');
      } else if (data.riskLevel === 'low') {
        riskLevel = 'low';
        status = 'verified';
        riskReason = String(data.riskReason || 'Persisted low risk assessment');
      }

      if (riskLevel === 'high') highRiskCount++;
      if (riskLevel === 'unassessed') unassessedCount++;
      if (status === 'verified') verifiedCount++;
      nodeTypeBreakdown.transaction++;

      const txNode: GraphNode = {
        id,
        rawId,
        label: String(data.transactionReference || `Transaction #${rawId.slice(0, 6)}`),
        type: 'transaction',
        status,
        riskLevel,
        createdAt: String(data.createdAt || new Date().toISOString()),
        metadata: {
          amount,
          currency,
          customerName: String(data.customerName || data.counterpartyName || ''),
          category: String(data.category || 'General'),
          evidenceCount: Number(data.evidenceCount || 0),
          disputeStatus: data.disputeStatus ? String(data.disputeStatus) : undefined,
          disputeReadinessScore: typeof data.disputeReadinessScore === 'number' ? data.disputeReadinessScore : undefined,
          riskReason,
          riskSource: 'TransactionRecord'
        }
      };

      nodes.push(txNode);
      nodeIdMap.set(id, txNode);
    });

    // 2. Process Real Evidence
    evSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      const rawId = docSnap.id;
      const id = `ev_${rawId}`;
      const category = String(data.category || 'general').toLowerCase();
      const isArchived = Boolean(data.isArchived);
      const isRedacted = data.reviewStatus === 'redacted' || Boolean(data.isRedacted);
      const rawIntegrity = data.integrityStatus ? String(data.integrityStatus) : 'unverified';

      // Audit F: Explicitly distinguish SHA-256 byte check statuses
      let integrityStatus: 'verified' | 'tampered' | 'unverified' | 'unavailable' = 'unverified';
      let status: GraphNodeStatus = 'pending';
      let riskLevel: GraphNodeRiskLevel = 'unassessed';
      let riskReason = 'SHA-256 recorded; byte recheck not yet performed';

      if (!data.sha256) {
        integrityStatus = 'unavailable';
        riskReason = 'No SHA-256 digest recorded for this file';
      } else if (rawIntegrity === 'tampered') {
        integrityStatus = 'tampered';
        status = 'flagged';
        riskLevel = 'high';
        riskReason = 'Feature C Integrity Ledger: SHA-256 byte digest mismatch (tamper detected)';
      } else if (rawIntegrity === 'verified') {
        integrityStatus = 'verified';
        status = 'verified';
        riskLevel = 'low';
        riskReason = 'Feature C Integrity Ledger: Recorded SHA-256 byte integrity verified';
      }

      if (isArchived) {
        status = 'archived';
        riskReason = 'Archived evidence record';
      } else if (isRedacted) {
        status = 'redacted';
        riskReason = 'Feature D Privacy Redaction: Derivative record (sanitized)';
      }

      if (riskLevel === 'high') highRiskCount++;
      if (riskLevel === 'unassessed') unassessedCount++;
      if (status === 'verified') verifiedCount++;
      nodeTypeBreakdown.evidence++;

      let nodeType: GraphNodeType = 'evidence';
      if (category.includes('invoice') || category.includes('receipt') || category === 'payment_proof') {
        nodeType = 'payment';
      } else if (category.includes('waybill') || category.includes('delivery')) {
        nodeType = 'courier';
      } else if (category.includes('agreement') || category.includes('contract')) {
        nodeType = 'agreement';
      } else if (category.includes('refund')) {
        nodeType = 'refund';
      }

      const evNode: GraphNode = {
        id,
        rawId,
        label: String(data.originalFileName || data.safeFileName || `Evidence #${rawId.slice(0, 6)}`),
        type: nodeType,
        status,
        riskLevel,
        createdAt: String(data.uploadedAt || data.createdAt || new Date().toISOString()),
        metadata: {
          fileSize: Number(data.fileSizeBytes || 0),
          mimeType: String(data.contentType || 'application/octet-stream'),
          hash: data.sha256 ? String(data.sha256) : undefined,
          hashRecorded: Boolean(data.sha256),
          integrityStatus,
          lastIntegrityCheckAt: data.lastIntegrityCheckAt ? String(data.lastIntegrityCheckAt) : undefined,
          category,
          isRedacted,
          redactedFields: Array.isArray(data.redactedFields) ? data.redactedFields : undefined,
          primaryTransactionId: data.primaryTransactionId ? String(data.primaryTransactionId) : null,
          riskReason,
          riskSource: 'EvidenceRecord'
        }
      };

      nodes.push(evNode);
      nodeIdMap.set(id, evNode);
    });

    // 3. Process Real Complaints
    cmpSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      const rawId = docSnap.id;
      const id = `cmp_${rawId}`;
      const severity = String(data.severity || 'medium');
      const resolved = Boolean(data.resolved || data.status === 'resolved');

      let riskLevel: GraphNodeRiskLevel = 'medium';
      let status: GraphNodeStatus = 'flagged';
      let riskReason = 'Active customer dispute';

      if (resolved) {
        status = 'verified';
        riskLevel = 'low';
        riskReason = 'Customer dispute resolved and closed';
      } else if (severity === 'high' || severity === 'critical') {
        riskLevel = 'high';
        status = 'flagged';
        riskReason = `High severity complaint: ${String(data.disputeReason || 'Unresolved dispute')}`;
      }

      if (riskLevel === 'high') highRiskCount++;
      if (status === 'verified') verifiedCount++;
      nodeTypeBreakdown.complaint++;

      const cmpNode: GraphNode = {
        id,
        rawId,
        label: String(data.title || data.complaintReference || `Complaint #${rawId.slice(0, 6)}`),
        type: 'complaint',
        status,
        riskLevel,
        createdAt: String(data.createdAt || new Date().toISOString()),
        metadata: {
          platform: String(data.platform || 'General'),
          claimAmount: Number(data.claimAmount || 0),
          disputeReason: String(data.disputeReason || 'Unspecified'),
          riskReason,
          riskSource: 'ComplaintRecord'
        }
      };

      nodes.push(cmpNode);
      nodeIdMap.set(id, cmpNode);
    });

    // 4. Build Real Edges with Full Provenance (Explicit vs Derived vs Inferred)
    const rawEdges: GraphEdge[] = [];
    const edgeKeySet = new Set<string>();

    const addEdgeSafely = (
      sourceId: string,
      targetId: string,
      type: GraphEdgeType,
      label: string,
      strength: 'strong' | 'moderate' | 'weak',
      provenance: GraphEdgeProvenance,
      explanation: string,
      verified: boolean
    ) => {
      // Must connect two existing authorized nodes (prevent dangling edges)
      if (!nodeIdMap.has(sourceId) || !nodeIdMap.has(targetId)) return;
      if (sourceId === targetId) return; // Prevent self-referential cycles

      const pairKey = `${sourceId}->${targetId}`;
      const existingIdx = rawEdges.findIndex((e) => e.source === sourceId && e.target === targetId);
      if (existingIdx >= 0) {
        // If new edge is explicit, upgrade any lower-priority derived or inferred edge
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

    // A. Explicit primary transaction linkages from EvidenceRecord
    evSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      const evId = `ev_${docSnap.id}`;
      const primaryTxId = data.primaryTransactionId ? String(data.primaryTransactionId) : null;

      if (primaryTxId) {
        const txNodeId = `tx_${primaryTxId}`;
        const isPayment = String(data.category || '').toLowerCase().includes('invoice') || String(data.category || '').toLowerCase().includes('receipt');
        addEdgeSafely(
          evId,
          txNodeId,
          isPayment ? 'payment_for' : 'evidence_of',
          isPayment ? 'payment for' : 'evidence of',
          'strong',
          'explicit',
          'Primary authoritative evidence attachment',
          data.integrityStatus === 'verified'
        );
      }

      // B. Derived secondary linkages from transactionIds array
      if (Array.isArray(data.transactionIds)) {
        data.transactionIds.forEach((tId: unknown) => {
          const stringTId = String(tId);
          if (stringTId && stringTId !== primaryTxId) {
            addEdgeSafely(
              evId,
              `tx_${stringTId}`,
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

    // C. Derived Complaint-Transaction linkages
    cmpSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      const cmpId = `cmp_${docSnap.id}`;
      if (data.transactionId) {
        addEdgeSafely(
          cmpId,
          `tx_${String(data.transactionId)}`,
          'disputes',
          'disputes',
          'strong',
          'derived',
          'Customer complaint filed against transaction',
          false
        );
      }
    });

    // D. Explicit & Inferred Relationships from EvidenceRelationships collection
    relSnap.docs.forEach((docSnap) => {
      const data = docSnap.data();
      if (data.relationshipStatus === 'archived' || data.relationshipStatus === 'rejected') {
        return; // Skip archived or rejected relationships
      }

      const sourceId = `ev_${String(data.sourceEvidenceId)}`;
      const targetPrefix = data.targetType === 'transaction' ? 'tx_' : (data.targetType === 'complaint' ? 'cmp_' : 'ev_');
      const targetId = `${targetPrefix}${String(data.targetId)}`;
      const relType = (data.relationshipType as GraphEdgeType) || 'supports';
      const isConfirmed = data.relationshipStatus === 'confirmed';

      addEdgeSafely(
        sourceId,
        targetId,
        relType,
        relType.replace(/_/g, ' '),
        isConfirmed ? 'strong' : 'moderate',
        isConfirmed ? 'explicit' : 'inferred',
        isConfirmed
          ? `Confirmed evidence relationship (${relType.replace(/_/g, ' ')})`
          : `Suggested candidate relationship awaiting review`,
        isConfirmed
      );
    });

    // Calculate isolated nodes
    const connectedNodeIds = new Set<string>();
    rawEdges.forEach((e) => {
      connectedNodeIds.add(e.source);
      connectedNodeIds.add(e.target);
    });
    const isolatedCount = nodes.filter((n) => !connectedNodeIds.has(n.id)).length;

    // Apply Filters safely
    let filteredNodes = nodes;
    let filteredEdges = rawEdges;

    if (filter) {
      filteredNodes = nodes.filter((node) => {
        if (filter.searchQuery && filter.searchQuery.trim() !== '') {
          const q = filter.searchQuery.toLowerCase();
          const matchLabel = node.label.toLowerCase().includes(q);
          const matchId = node.id.toLowerCase().includes(q) || node.rawId.toLowerCase().includes(q);
          const matchHash = node.metadata.hash?.toLowerCase().includes(q) || false;
          const matchReason = node.metadata.riskReason?.toLowerCase().includes(q) || false;
          if (!matchLabel && !matchId && !matchHash && !matchReason) return false;
        }
        if (filter.selectedTypes && filter.selectedTypes.length > 0) {
          if (!filter.selectedTypes.includes(node.type)) return false;
        }
        if (filter.selectedRiskLevels && filter.selectedRiskLevels.length > 0) {
          if (!filter.selectedRiskLevels.includes(node.riskLevel)) return false;
        }
        if (filter.selectedStatuses && filter.selectedStatuses.length > 0) {
          if (!filter.selectedStatuses.includes(node.status)) return false;
        }
        return true;
      });

      const filteredNodeIds = new Set(filteredNodes.map((n) => n.id));
      filteredEdges = rawEdges.filter((e) => filteredNodeIds.has(e.source) && filteredNodeIds.has(e.target));
    }

    const stats: GraphStats = {
      totalNodes: nodes.length,
      totalEdges: rawEdges.length,
      highRiskCount,
      verifiedCount,
      unassessedCount,
      isolatedCount,
      nodeTypeBreakdown
    };

    return {
      nodes: filteredNodes,
      edges: filteredEdges,
      stats
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/graph`
    );
    return {
      nodes: [],
      edges: [],
      stats: {
        totalNodes: 0,
        totalEdges: 0,
        highRiskCount: 0,
        verifiedCount: 0,
        unassessedCount: 0,
        isolatedCount: 0,
        nodeTypeBreakdown: {
          transaction: 0,
          evidence: 0,
          complaint: 0,
          payment: 0,
          courier: 0,
          agreement: 0,
          refund: 0
        }
      }
    };
  }
}

/**
 * Resolves a ?focus=<id> query parameter strictly against already-loaded authorized workspace nodes.
 * Safely returns null for missing, empty, or unknown/unauthorized IDs without throwing.
 */
export function resolveFocusedGraphNode(nodes: GraphNode[], focusParam: string | null | undefined): GraphNode | null {
  if (!focusParam || typeof focusParam !== 'string') return null;
  const trimmed = focusParam.trim();
  if (!trimmed || nodes.length === 0) return null;

  return (
    nodes.find(
      (n) =>
        n.id === trimmed ||
        n.rawId === trimmed ||
        n.id === `tx_${trimmed}` ||
        n.id === `ev_${trimmed}` ||
        n.id === `cmp_${trimmed}`
    ) || null
  );
}

