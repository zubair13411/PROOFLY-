import type {
  GraphEdge,
  GraphEdgeType,
  GraphNode,
  GraphNodeRiskLevel,
  GraphNodeStatus,
} from '../../types/graph';
import type { ComplaintRecord, EvidenceMatchResult, EvidenceRelationshipRecord } from '../../types/intelligence';
import type { EvidenceRecord } from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import { VITTORE_SETTLEMENT_META } from './transactions';

export function buildVittoreEvidenceGraph(params: {
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  complaints: ComplaintRecord[];
  relationships: EvidenceRelationshipRecord[];
  matches: EvidenceMatchResult[];
}): { nodes: GraphNode[]; edges: GraphEdge[] } {
  const { transactions, evidence, complaints, relationships, matches } = params;
  const nodes: GraphNode[] = [];
  const edges: GraphEdge[] = [];
  const nodeIds = new Set<string>();
  const edgeIds = new Set<string>();

  const pushNode = (node: GraphNode) => {
    if (nodeIds.has(node.id)) return;
    nodeIds.add(node.id);
    nodes.push(node);
  };

  const pushEdge = (edge: GraphEdge) => {
    if (!nodeIds.has(edge.source) || !nodeIds.has(edge.target)) return;
    if (edgeIds.has(edge.id)) return;
    edgeIds.add(edge.id);
    edges.push(edge);
  };

  // 1. Transaction Nodes (12) + Derived Payment / Courier / Agreement / Refund Nodes
  for (const tx of transactions) {
    const meta = VITTORE_SETTLEMENT_META[tx.id];
    const txNodeId = `tx:${tx.id}`;
    const hasMismatch = evidence.some(
      (e) => e.transactionIds.includes(tx.id) && e.integrityStatus === 'hash_mismatch'
    );
    const txRisk: GraphNodeRiskLevel =
      hasMismatch || tx.transactionStatus === 'disputed'
        ? 'high'
        : tx.paymentStatus === 'partially_paid' || tx.paymentStatus === 'failed'
        ? 'medium'
        : 'low';
    const txStatus: GraphNodeStatus =
      tx.transactionStatus === 'disputed' || hasMismatch
        ? 'flagged'
        : tx.transactionStatus === 'completed'
        ? 'verified'
        : 'pending';

    pushNode({
      id: txNodeId,
      rawId: tx.id,
      label: `${tx.transactionReference} · ${tx.customerName}`,
      type: 'transaction',
      status: txStatus,
      riskLevel: txRisk,
      createdAt: tx.createdAt,
      metadata: {
        amount: tx.totalAmountMinor / 100,
        currency: tx.currency,
        customerName: tx.customerName,
        disputeStatus: tx.transactionStatus,
        receivedBdt: meta ? meta.receivedAmountMinor / 100 : tx.totalAmountMinor / 100,
        department: meta?.department,
      },
    });

    // Payment node for every transaction (+12 nodes -> 24)
    if (tx.paymentReference || tx.paymentMethod) {
      const payNodeId = `pay:${tx.id}`;
      pushNode({
        id: payNodeId,
        rawId: tx.paymentReference || `PAY-${tx.id}`,
        label: `${tx.paymentReference || 'PAY'} (${tx.paymentMethod || tx.paymentStatus})`,
        type: 'payment',
        status:
          tx.paymentStatus === 'paid'
            ? 'verified'
            : tx.paymentStatus === 'failed'
            ? 'flagged'
            : 'pending',
        riskLevel:
          tx.paymentStatus === 'failed' || tx.paymentStatus === 'partially_paid'
            ? 'medium'
            : 'low',
        createdAt: tx.createdAt,
        metadata: {
          amount: (meta?.receivedAmountMinor ?? tx.totalAmountMinor) / 100,
          currency: tx.currency,
          paymentStatus: tx.paymentStatus,
        },
      });
      pushEdge({
        id: `edge:pay:${tx.id}`,
        source: payNodeId,
        target: txNodeId,
        label: `Payment (${tx.paymentStatus})`,
        type: 'payment_for',
        strength: tx.paymentStatus === 'paid' ? 'strong' : 'moderate',
        provenance: 'derived',
        explanation: `${tx.paymentMethod || 'Gateway'} settlement linkage for ${tx.transactionReference}.`,
        verified: tx.paymentStatus === 'paid',
      });
    }

    // Courier node when courier tracking exists (+7 nodes -> 31)
    if (tx.courierTrackingNumber) {
      const courierNodeId = `courier:${tx.id}`;
      pushNode({
        id: courierNodeId,
        rawId: tx.courierTrackingNumber,
        label: `Courier ${tx.courierTrackingNumber}`,
        type: 'courier',
        status:
          tx.deliveryStatus === 'delivered'
            ? 'verified'
            : tx.deliveryStatus === 'returned'
            ? 'flagged'
            : 'pending',
        riskLevel: tx.deliveryStatus === 'returned' ? 'high' : 'low',
        createdAt: tx.createdAt,
        metadata: {
          deliveryStatus: tx.deliveryStatus,
          courierTrackingNumber: tx.courierTrackingNumber,
        },
      });
      pushEdge({
        id: `edge:courier:${tx.id}`,
        source: courierNodeId,
        target: txNodeId,
        label: `Delivery (${tx.deliveryStatus})`,
        type: 'courier_for',
        strength: 'strong',
        provenance: 'derived',
        explanation: `Carrier tracking ${tx.courierTrackingNumber} assigned to ${tx.transactionReference}.`,
        verified: tx.deliveryStatus === 'delivered',
      });
    }

    // Refund node when refunded (+1 node -> 32)
    if (tx.paymentStatus === 'refunded') {
      const refNodeId = `refund:${tx.id}`;
      pushNode({
        id: refNodeId,
        rawId: `REF-${tx.id}`,
        label: `Refund Settlement ${tx.transactionReference}`,
        type: 'refund',
        status: 'verified',
        riskLevel: 'low',
        createdAt: tx.updatedAt,
        metadata: { amount: tx.totalAmountMinor / 100, currency: tx.currency },
      });
      pushEdge({
        id: `edge:refund:${tx.id}`,
        source: refNodeId,
        target: txNodeId,
        label: 'Full Refund Issued',
        type: 'refund_for',
        strength: 'strong',
        provenance: 'explicit',
        explanation: `bKash full reversal executed for ${tx.transactionReference}.`,
        verified: true,
      });
    }
  }

  // 2. Evidence Nodes (46: 38 PDFs + 4 photos + 4 redacted derivatives)
  for (const ev of evidence) {
    const evNodeId = `ev:${ev.id}`;
    const mappedIntegrity =
      ev.integrityStatus === 'hash_matches'
        ? 'verified'
        : ev.integrityStatus === 'hash_mismatch'
        ? 'tampered'
        : ev.integrityStatus === 'unavailable'
        ? 'unavailable'
        : 'unverified';
    const evRisk: GraphNodeRiskLevel =
      ev.integrityStatus === 'hash_mismatch'
        ? 'high'
        : ev.integrityStatus === 'unavailable' || ev.reviewStatus === 'pending_review'
        ? 'medium'
        : 'low';
    const evStatus: GraphNodeStatus = ev.isRedactedDerivative
      ? 'redacted'
      : ev.integrityStatus === 'hash_mismatch'
      ? 'flagged'
      : ev.reviewStatus === 'verified'
      ? 'verified'
      : 'pending';

    pushNode({
      id: evNodeId,
      rawId: ev.id,
      label: ev.isRedactedDerivative ? `[REDACTED] ${ev.id}` : `${ev.id} · ${ev.category}`,
      type: ev.category === 'contract' ? 'agreement' : 'evidence',
      status: evStatus,
      riskLevel: evRisk,
      createdAt: ev.uploadedAt,
      metadata: {
        hash: ev.sha256,
        hashRecorded: Boolean(ev.sha256),
        integrityStatus: mappedIntegrity,
        lastIntegrityCheckAt: ev.lastIntegrityCheckAt || undefined,
        fileSize: ev.fileSizeBytes,
        mimeType: ev.contentType,
        category: ev.category,
        isRedacted: Boolean(ev.isRedactedDerivative),
        primaryTransactionId: ev.primaryTransactionId,
        riskReason:
          ev.integrityStatus === 'hash_mismatch'
            ? 'SHA-256 verification detected tampered copy.'
            : ev.integrityStatus === 'unavailable'
            ? 'Cold-storage bytes unavailable.'
            : undefined,
      },
    });

    for (const txId of ev.transactionIds) {
      const edgeType: GraphEdgeType =
        ev.category === 'invoice'
          ? 'invoice_for'
          : ev.category === 'payment_proof'
          ? 'payment_for'
          : ev.category === 'waybill' || ev.category === 'delivery_confirmation'
          ? 'delivery_for'
          : 'evidence_of';
      pushEdge({
        id: `edge:ev:${ev.id}->tx:${txId}`,
        source: evNodeId,
        target: `tx:${txId}`,
        label: ev.isRedactedDerivative ? 'Redacted Copy Of' : ev.category.replace(/_/g, ' '),
        type: edgeType,
        strength: ev.reviewStatus === 'verified' ? 'strong' : 'moderate',
        provenance: 'explicit',
        explanation: `${ev.originalFileName} linked to ${txId}.`,
        verified: ev.reviewStatus === 'verified',
      });
    }

    if (ev.isRedactedDerivative && ev.originalEvidenceId) {
      pushEdge({
        id: `edge:red:${ev.id}->orig:${ev.originalEvidenceId}`,
        source: evNodeId,
        target: `ev:${ev.originalEvidenceId}`,
        label: 'Redacted Derivative',
        type: 'references',
        strength: 'strong',
        provenance: 'explicit',
        explanation: `Sanitized derivative v${ev.redactionVersion ?? 1} of ${ev.originalEvidenceId}.`,
        verified: true,
      });
    }

    // Cross-link payment / delivery / refund evidence directly to derived payment/courier/refund nodes for rich graph topology
    if (ev.primaryTransactionId) {
      if (ev.category === 'payment_proof' || ev.category === 'receipt') {
        pushEdge({
          id: `edge:ev:${ev.id}->pay:${ev.primaryTransactionId}`,
          source: evNodeId,
          target: `pay:${ev.primaryTransactionId}`,
          label: 'Substantiates Payment',
          type: 'supports',
          strength: 'strong',
          provenance: 'derived',
          explanation: `${ev.id} verifies payment settlement state.`,
          verified: ev.reviewStatus === 'verified',
        });
      }
      if (ev.category === 'waybill' || ev.category === 'delivery_confirmation') {
        pushEdge({
          id: `edge:ev:${ev.id}->courier:${ev.primaryTransactionId}`,
          source: evNodeId,
          target: `courier:${ev.primaryTransactionId}`,
          label: 'Carrier Record',
          type: 'supports',
          strength: 'strong',
          provenance: 'derived',
          explanation: `${ev.id} documents courier dispatch/POD.`,
          verified: ev.reviewStatus === 'verified',
        });
      }
    }
  }

  // 3. Complaint Nodes (12 -> 86 total nodes!)
  for (const c of complaints) {
    const cmpNodeId = `cmp:${c.id}`;
    const isResolved = c.status === 'resolved' || c.status === 'closed';
    pushNode({
      id: cmpNodeId,
      rawId: c.id,
      label: `${c.complaintId} · ${c.title.slice(0, 34)}`,
      type: 'complaint',
      status: isResolved ? 'verified' : 'flagged',
      riskLevel:
        c.priority === 'critical'
          ? 'high'
          : c.priority === 'high'
          ? 'high'
          : isResolved
          ? 'low'
          : 'medium',
      createdAt: c.createdAt,
      metadata: {
        disputeStatus: c.status,
        disputeReason: c.category,
        priority: c.priority,
      },
    });

    if (c.transactionId) {
      pushEdge({
        id: `edge:cmp:${c.id}->tx:${c.transactionId}`,
        source: cmpNodeId,
        target: `tx:${c.transactionId}`,
        label: `Complaint (${c.status})`,
        type: 'complaint_on',
        strength: c.priority === 'critical' ? 'strong' : 'moderate',
        provenance: 'explicit',
        explanation: `${c.complaintId}: ${c.title}`,
        verified: isResolved,
      });
    }

    for (const evId of c.linkedEvidenceIds) {
      pushEdge({
        id: `edge:ev:${evId}->cmp:${c.id}`,
        source: `ev:${evId}`,
        target: cmpNodeId,
        label: isResolved ? 'Resolves Claim' : 'Referenced In Claim',
        type: isResolved ? 'resolves' : 'supports',
        strength: 'moderate',
        provenance: 'explicit',
        explanation: `${evId} linked directly to complaint ${c.complaintId}.`,
        verified: isResolved,
      });
    }
  }

  // 4. Explicit Relationship & Deterministic Intelligence Inferred Edges
  for (const rel of relationships) {
    const targetPrefix =
      rel.targetType === 'transaction'
        ? 'tx'
        : rel.targetType === 'complaint'
        ? 'cmp'
        : 'ev';
    pushEdge({
      id: `edge:rel:${rel.id}`,
      source: `ev:${rel.sourceEvidenceId}`,
      target: `${targetPrefix}:${rel.targetId}`,
      label: rel.relationshipType.replace(/_/g, ' '),
      type: rel.relationshipType as GraphEdgeType,
      strength: rel.relationshipStatus === 'confirmed' ? 'strong' : 'weak',
      provenance: rel.relationshipStatus === 'confirmed' ? 'explicit' : 'inferred',
      explanation: rel.notes || `Workspace relationship ${rel.relationshipId}`,
      verified: rel.relationshipStatus === 'confirmed',
    });
  }

  for (const match of matches) {
    pushEdge({
      id: `edge:match:${match.id}`,
      source: `ev:${match.evidenceId}`,
      target: `tx:${match.candidateTransactionId}`,
      label: `Match (${match.deterministicScore}%)`,
      type: 'references',
      strength: match.deterministicScore >= 90 ? 'strong' : 'moderate',
      provenance: match.matchingStatus === 'confirmed' ? 'derived' : 'inferred',
      explanation: match.explanation,
      verified: match.matchingStatus === 'confirmed',
    });
  }

  return { nodes, edges };
}
