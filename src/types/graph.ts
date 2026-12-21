export type GraphNodeType = 
  | 'transaction' 
  | 'evidence' 
  | 'complaint' 
  | 'payment' 
  | 'courier' 
  | 'agreement' 
  | 'refund';

export type GraphNodeStatus = 'verified' | 'pending' | 'flagged' | 'redacted' | 'archived';

export type GraphNodeRiskLevel = 'high' | 'medium' | 'low' | 'unassessed';

export interface GraphNodeMetadata {
  amount?: number;
  currency?: string;
  hash?: string;
  hashRecorded?: boolean;
  integrityStatus?: 'verified' | 'tampered' | 'unverified' | 'unavailable';
  lastIntegrityCheckAt?: string;
  fileSize?: number;
  mimeType?: string;
  category?: string;
  disputeStatus?: string;
  disputeReadinessScore?: number;
  riskReason?: string;
  riskSource?: string;
  isRedacted?: boolean;
  redactedFields?: string[];
  customerName?: string;
  counterpartyName?: string;
  platform?: string;
  claimAmount?: number;
  disputeReason?: string;
  primaryTransactionId?: string | null;
  [key: string]: any;
}

export interface GraphNode {
  id: string;
  rawId: string;
  label: string;
  type: GraphNodeType;
  status: GraphNodeStatus;
  riskLevel: GraphNodeRiskLevel;
  createdAt: string;
  metadata: GraphNodeMetadata;
  x?: number;
  y?: number;
  vx?: number;
  vy?: number;
  fx?: number | null;
  fy?: number | null;
}

export type GraphEdgeType = 
  | 'payment_for' 
  | 'evidence_of' 
  | 'complaint_on' 
  | 'courier_for' 
  | 'relates_to'
  | 'refund_for'
  | 'supports'
  | 'disputes'
  | 'resolves'
  | 'references'
  | 'invoice_for'
  | 'delivery_for';

export type GraphEdgeProvenance = 'explicit' | 'derived' | 'inferred';

export interface GraphEdge {
  id: string;
  source: string; // source node id
  target: string; // target node id
  label: string;
  type: GraphEdgeType;
  strength: 'strong' | 'moderate' | 'weak';
  provenance: GraphEdgeProvenance;
  explanation: string;
  verified: boolean;
}

export interface GraphStats {
  totalNodes: number;
  totalEdges: number;
  highRiskCount: number;
  verifiedCount: number;
  unassessedCount: number;
  isolatedCount: number;
  nodeTypeBreakdown: Record<GraphNodeType, number>;
}

export interface GraphFilterState {
  searchQuery: string;
  selectedTypes: GraphNodeType[];
  selectedRiskLevels: GraphNodeRiskLevel[];
  selectedStatuses: GraphNodeStatus[];
  minConfidence?: number;
}
