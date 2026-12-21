import React, { useState, useEffect, useRef, useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { 
  Network, Search, Filter, ShieldCheck, AlertTriangle, FileText, 
  DollarSign, Truck, FileCheck, RefreshCw, Download, Layers, 
  ChevronRight, ExternalLink, ZoomIn, ZoomOut, Maximize2, X, Eye, Lock,
  HelpCircle, CheckCircle2, XCircle, ArrowUpRight, FolderLock
} from 'lucide-react';
import type { 
  GraphNode, 
  GraphEdge, 
  GraphStats, 
  GraphFilterState, 
  GraphNodeType, 
  GraphNodeStatus, 
  GraphNodeRiskLevel,
  GraphEdgeProvenance
} from '../../types/graph';
import { fetchEvidenceGraphData, resolveFocusedGraphNode } from '../../services/intelligence/evidenceGraphService';
import { useWorkspace } from '../../context/WorkspaceContext';

interface EvidenceIntelligenceGraphProps {
  workspaceId: string;
  initialData?: {
    nodes: GraphNode[];
    edges: GraphEdge[];
    stats: GraphStats;
  };
}

function computeGraphLayout(nodes: GraphNode[]): {
  positions: Record<string, { x: number; y: number }>;
  defaultScale: number;
  defaultPan: { x: number; y: number };
} {
  const positions: Record<string, { x: number; y: number }> = {};
  const total = nodes.length;
  if (total === 0) {
    return { positions, defaultScale: 1, defaultPan: { x: 0, y: 0 } };
  }

  if (total <= 18) {
    const centerX = 460;
    const centerY = 290;
    const radius = Math.min(220, Math.max(140, total * 20));
    nodes.forEach((node, index) => {
      const angle = (index / Math.max(1, total)) * 2 * Math.PI - Math.PI / 2;
      positions[node.id] = {
        x: Math.round(centerX + radius * Math.cos(angle)),
        y: Math.round(centerY + radius * Math.sin(angle)),
      };
    });
    return { positions, defaultScale: 1, defaultPan: { x: 0, y: 0 } };
  }

  const centerX = 640;
  const centerY = 440;
  const innerNodes = nodes.filter((n) => n.type === 'transaction');
  const middleNodes = nodes.filter(
    (n) =>
      n.type === 'complaint' ||
      n.type === 'payment' ||
      n.type === 'courier' ||
      n.type === 'agreement' ||
      n.type === 'refund'
  );
  const outerNodes = nodes.filter(
    (n) =>
      n.type !== 'transaction' &&
      n.type !== 'complaint' &&
      n.type !== 'payment' &&
      n.type !== 'courier' &&
      n.type !== 'agreement' &&
      n.type !== 'refund'
  );

  const placeRing = (ringNodes: GraphNode[], radius: number, angleOffset = 0) => {
    ringNodes.forEach((node, index) => {
      const angle =
        (index / Math.max(1, ringNodes.length)) * 2 * Math.PI - Math.PI / 2 + angleOffset;
      positions[node.id] = {
        x: Math.round(centerX + radius * Math.cos(angle)),
        y: Math.round(centerY + radius * Math.sin(angle)),
      };
    });
  };

  placeRing(innerNodes, 170, 0);
  placeRing(middleNodes, 350, Math.PI / Math.max(6, middleNodes.length));
  const outerRingA = outerNodes.filter((_, i) => i % 2 === 0);
  const outerRingB = outerNodes.filter((_, i) => i % 2 === 1);
  placeRing(outerRingA, 500, 0);
  placeRing(outerRingB, 620, Math.PI / Math.max(8, outerRingB.length));

  return { positions, defaultScale: 0.56, defaultPan: { x: 185, y: 45 } };
}

export const EvidenceIntelligenceGraph: React.FC<EvidenceIntelligenceGraphProps> = ({ workspaceId, initialData }) => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const focusParam = searchParams.get('focus');
  const lastAppliedFocusRef = useRef<string | null>(null);
  const { can, activeRole } = useWorkspace();

  const [nodes, setNodes] = useState<GraphNode[]>([]);
  const [edges, setEdges] = useState<GraphEdge[]>([]);
  const [stats, setStats] = useState<GraphStats>({
    totalNodes: 0,
    totalEdges: 0,
    highRiskCount: 0,
    verifiedCount: 0,
    unassessedCount: 0,
    isolatedCount: 0,
    nodeTypeBreakdown: { transaction: 0, evidence: 0, complaint: 0, payment: 0, courier: 0, agreement: 0, refund: 0 }
  });
  const [loading, setLoading] = useState<boolean>(true);
  const [selectedNode, setSelectedNode] = useState<GraphNode | null>(null);
  const [hoveredNode, setHoveredNode] = useState<GraphNode | null>(null);

  // Filter state
  const [filters, setFilters] = useState<GraphFilterState>({
    searchQuery: '',
    selectedTypes: [],
    selectedRiskLevels: [],
    selectedStatuses: []
  });

  // Layout simulation positions
  const [nodePositions, setNodePositions] = useState<Record<string, { x: number; y: number }>>({});
  const [scale, setScale] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [dragStart, setDragStart] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [draggedNodeId, setDraggedNodeId] = useState<string | null>(null);

  const containerRef = useRef<HTMLDivElement>(null);

  // Load data
  const loadData = async () => {
    setLoading(true);
    try {
      if (initialData) {
        let filteredNodes = initialData.nodes;
        let filteredEdges = initialData.edges;

        if (filters.searchQuery) {
          const q = filters.searchQuery.toLowerCase();
          filteredNodes = filteredNodes.filter(n => n.label.toLowerCase().includes(q) || n.metadata.hash?.toLowerCase().includes(q));
        }
        if (filters.selectedTypes.length > 0) {
          filteredNodes = filteredNodes.filter(n => filters.selectedTypes.includes(n.type));
        }
        if (filters.selectedRiskLevels.length > 0) {
          filteredNodes = filteredNodes.filter(n => filters.selectedRiskLevels.includes(n.riskLevel));
        }
        const nodeIds = new Set(filteredNodes.map(n => n.id));
        filteredEdges = filteredEdges.filter(e => nodeIds.has(e.source) && nodeIds.has(e.target));

        setNodes(filteredNodes);
        setEdges(filteredEdges);
        setStats({
          ...initialData.stats,
          totalNodes: filteredNodes.length,
          totalEdges: filteredEdges.length
        });

        const layout = computeGraphLayout(filteredNodes);
        setNodePositions(layout.positions);
        setScale(layout.defaultScale);
        setPan(layout.defaultPan);
        setLoading(false);
        return;
      }

      const data = await fetchEvidenceGraphData(workspaceId, filters);
      setNodes(data.nodes);
      setEdges(data.edges);
      setStats(data.stats);

      const layout = computeGraphLayout(data.nodes);
      setNodePositions(layout.positions);
      setScale(layout.defaultScale);
      setPan(layout.defaultPan);
    } catch (err) {
      console.error('Failed to load evidence graph:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [workspaceId, filters]);

  useEffect(() => {
    if (!focusParam) {
      lastAppliedFocusRef.current = null;
      return;
    }
    if (!loading && nodes.length > 0 && lastAppliedFocusRef.current !== focusParam) {
      lastAppliedFocusRef.current = focusParam;
      const focusedNode = resolveFocusedGraphNode(nodes, focusParam);
      if (focusedNode) {
        setSelectedNode(focusedNode);
      }
    }
  }, [focusParam, loading, nodes]);

  // Handle drag / pan
  const handleMouseDown = (e: React.MouseEvent) => {
    if ((e.target as HTMLElement).tagName === 'svg' || (e.target as HTMLElement).id === 'graph-canvas-bg') {
      setIsDragging(true);
      setDragStart({ x: e.clientX - pan.x, y: e.clientY - pan.y });
    }
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (isDragging) {
      setPan({ x: e.clientX - dragStart.x, y: e.clientY - dragStart.y });
    } else if (draggedNodeId) {
      const rect = containerRef.current?.getBoundingClientRect();
      if (rect) {
        const x = (e.clientX - rect.left - pan.x) / scale;
        const y = (e.clientY - rect.top - pan.y) / scale;
        setNodePositions(prev => ({
          ...prev,
          [draggedNodeId]: { x, y }
        }));
      }
    }
  };

  const handleMouseUp = () => {
    setIsDragging(false);
    setDraggedNodeId(null);
  };

  const getNodeIcon = (type: GraphNodeType) => {
    switch (type) {
      case 'transaction': return <DollarSign className="w-4 h-4 text-emerald-400" />;
      case 'evidence': return <FileText className="w-4 h-4 text-blue-400" />;
      case 'complaint': return <AlertTriangle className="w-4 h-4 text-rose-400" />;
      case 'payment': return <FileCheck className="w-4 h-4 text-indigo-400" />;
      case 'courier': return <Truck className="w-4 h-4 text-amber-400" />;
      case 'agreement': return <FileText className="w-4 h-4 text-purple-400" />;
      default: return <Layers className="w-4 h-4 text-slate-400" />;
    }
  };

  const getNodeBadgeColor = (riskLevel: GraphNodeRiskLevel) => {
    switch (riskLevel) {
      case 'high': return 'bg-rose-950 text-rose-300 border-rose-800';
      case 'medium': return 'bg-amber-950 text-amber-300 border-amber-800';
      case 'low': return 'bg-emerald-950 text-emerald-300 border-emerald-800';
      default: return 'bg-slate-800 text-slate-300 border-slate-700';
    }
  };

  const getProvenanceBadge = (provenance: GraphEdgeProvenance) => {
    switch (provenance) {
      case 'explicit':
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-950 text-emerald-300 border border-emerald-800">Explicit</span>;
      case 'derived':
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-blue-950 text-blue-300 border border-blue-800">Derived</span>;
      case 'inferred':
        return <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-950 text-amber-300 border border-amber-800">Inferred</span>;
    }
  };

  // Connected nodes to selected node
  const connectedNodeIds = useMemo(() => {
    if (!selectedNode) return new Set<string>();
    const ids = new Set<string>();
    ids.add(selectedNode.id);
    edges.forEach(e => {
      if (e.source === selectedNode.id) ids.add(e.target);
      if (e.target === selectedNode.id) ids.add(e.source);
    });
    return ids;
  }, [selectedNode, edges]);

  return (
    <div className="flex flex-col h-full bg-slate-900 text-slate-100 rounded-xl overflow-hidden shadow-2xl border border-slate-800">
      {/* Top Header & Analytics Strip */}
      <div className="bg-slate-950 p-4 border-b border-slate-800 flex flex-wrap items-center justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <Network className="w-6 h-6 text-indigo-400" />
            <h2 className="text-lg font-bold tracking-tight text-white">Visual Evidence Intelligence Graph</h2>
            <span className="text-xs px-2 py-0.5 rounded-full bg-indigo-950 text-indigo-300 border border-indigo-800 font-mono">
              Live Provenance Graph
            </span>
          </div>
          <p className="text-xs text-slate-400 mt-1">
            Grounded cryptographic relationship provenance across authorized transactions, evidence records, and dispute claims.
          </p>
        </div>

        {/* Analytics Mini-Cards */}
        <div className="flex items-center gap-3">
          <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800 text-center">
            <div className="text-xs text-slate-400">Total Nodes</div>
            <div className="text-sm font-bold text-white">{stats.totalNodes}</div>
          </div>
          <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800 text-center">
            <div className="text-xs text-slate-400">Relationships</div>
            <div className="text-sm font-bold text-indigo-400">{stats.totalEdges}</div>
          </div>
          <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800 text-center">
            <div className="text-xs text-rose-400">High Risk</div>
            <div className="text-sm font-bold text-rose-400">{stats.highRiskCount}</div>
          </div>
          <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800 text-center">
            <div className="text-xs text-slate-400">Unassessed</div>
            <div className="text-sm font-bold text-slate-300">{stats.unassessedCount}</div>
          </div>
          <div className="bg-slate-900 px-3 py-1.5 rounded-lg border border-slate-800 text-center">
            <div className="text-xs text-emerald-400">Verified</div>
            <div className="text-sm font-bold text-emerald-400">{stats.verifiedCount}</div>
          </div>
          <button 
            onClick={loadData}
            title="Refresh Graph"
            className="p-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 transition-colors"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
          </button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="bg-slate-900/90 px-4 py-3 border-b border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-1 min-w-[280px]">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-2.5 w-4 h-4 text-slate-400" />
            <input 
              type="text"
              placeholder="Search records by reference, filename, or SHA-256 hash..."
              value={filters.searchQuery}
              onChange={(e) => setFilters(prev => ({ ...prev, searchQuery: e.target.value }))}
              className="w-full bg-slate-950 border border-slate-700 rounded-lg pl-9 pr-4 py-2 text-sm text-slate-200 placeholder-slate-500 focus:outline-none focus:border-indigo-500"
            />
          </div>
          {filters.searchQuery && (
            <button 
              onClick={() => setFilters(prev => ({ ...prev, searchQuery: '' }))}
              className="text-xs text-slate-400 hover:text-white px-2 py-1"
            >
              Clear
            </button>
          )}
        </div>

        {/* Type Filter Pills */}
        <div className="flex items-center gap-1.5 flex-wrap">
          <span className="text-xs text-slate-400 mr-1 flex items-center gap-1">
            <Filter className="w-3 h-3" /> Entity:
          </span>
          {(['transaction', 'evidence', 'complaint'] as GraphNodeType[]).map((type) => {
            const active = filters.selectedTypes.includes(type);
            return (
              <button
                key={type}
                onClick={() => {
                  setFilters(prev => ({
                    ...prev,
                    selectedTypes: active 
                      ? prev.selectedTypes.filter(t => t !== type)
                      : [...prev.selectedTypes, type]
                  }));
                }}
                className={`text-xs px-2.5 py-1 rounded-full border transition-colors capitalize flex items-center gap-1 ${
                  active 
                    ? 'bg-indigo-600 border-indigo-500 text-white font-medium' 
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {type}
              </button>
            );
          })}

          <span className="text-xs text-slate-500 mx-1">|</span>

          {/* Risk Level Filters */}
          <button
            onClick={() => {
              const active = filters.selectedRiskLevels.includes('high');
              setFilters(prev => ({
                ...prev,
                selectedRiskLevels: active 
                  ? prev.selectedRiskLevels.filter(r => r !== 'high')
                  : [...prev.selectedRiskLevels, 'high']
              }));
            }}
            className={`text-xs px-2.5 py-1 rounded-full border transition-colors flex items-center gap-1 ${
              filters.selectedRiskLevels.includes('high')
                ? 'bg-rose-600 border-rose-500 text-white font-medium'
                : 'bg-slate-950 border-slate-800 text-rose-400 hover:bg-rose-950/30'
            }`}
          >
            <AlertTriangle className="w-3 h-3" /> High Risk
          </button>

          <button
            onClick={() => {
              const active = filters.selectedRiskLevels.includes('unassessed');
              setFilters(prev => ({
                ...prev,
                selectedRiskLevels: active 
                  ? prev.selectedRiskLevels.filter(r => r !== 'unassessed')
                  : [...prev.selectedRiskLevels, 'unassessed']
              }));
            }}
            className={`text-xs px-2.5 py-1 rounded-full border transition-colors flex items-center gap-1 ${
              filters.selectedRiskLevels.includes('unassessed')
                ? 'bg-slate-700 border-slate-600 text-white font-medium'
                : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-300'
            }`}
          >
            Unassessed
          </button>
        </div>
      </div>

      {/* Main Interactive Canvas & Sidebar Layout */}
      <div className="flex-1 flex relative overflow-hidden">
        {/* Loading overlay */}
        {loading && (
          <div className="absolute inset-0 bg-slate-950/80 z-20 flex flex-col items-center justify-center gap-3">
            <RefreshCw className="w-8 h-8 text-indigo-400 animate-spin" />
            <div className="text-sm font-medium text-slate-300">Retrieving authorized workspace records...</div>
          </div>
        )}

        {/* Empty state when 0 nodes */}
        {!loading && nodes.length === 0 && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center p-6 text-center bg-slate-950">
            <div className="p-4 rounded-full bg-slate-900 border border-slate-800 text-indigo-400 mb-4">
              <Network className="w-10 h-10" />
            </div>
            <h3 className="text-lg font-bold text-white">No Graph Records in Workspace</h3>
            <p className="text-sm text-slate-400 max-w-md mt-2">
              There are currently no transactions, evidence files, or dispute records found in this workspace to map. Link evidence records to transactions to visualize cryptographic provenance.
            </p>
            <div className="flex items-center gap-3 mt-6">
              <button
                onClick={() => navigate('/app/evidence')}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-500 text-white text-sm font-medium rounded-lg transition-colors flex items-center gap-2"
              >
                <FolderLock className="w-4 h-4" /> Go to Evidence Vault
              </button>
              <button
                onClick={() => navigate('/app/transactions')}
                className="px-4 py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 text-sm font-medium rounded-lg transition-colors flex items-center gap-2"
              >
                <DollarSign className="w-4 h-4" /> Go to Transactions
              </button>
            </div>
          </div>
        )}

        {/* SVG Canvas */}
        <div 
          ref={containerRef}
          id="graph-canvas-bg"
          onMouseDown={handleMouseDown}
          onMouseMove={handleMouseMove}
          onMouseUp={handleMouseUp}
          className="flex-1 relative cursor-grab active:cursor-grabbing bg-slate-950 overflow-hidden"
        >
          <svg className="w-full h-full absolute inset-0">
            <defs>
              <marker
                id="arrowhead"
                viewBox="0 0 10 10"
                refX="22"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#64748b" />
              </marker>
              <marker
                id="arrowhead-highlight"
                viewBox="0 0 10 10"
                refX="22"
                refY="5"
                markerWidth="6"
                markerHeight="6"
                orient="auto-start-reverse"
              >
                <path d="M 0 0 L 10 5 L 0 10 z" fill="#818cf8" />
              </marker>
            </defs>

            <g transform={`translate(${pan.x}, ${pan.y}) scale(${scale})`}>
              {/* Render Edges */}
              {edges.map(edge => {
                const sourcePos = nodePositions[edge.source];
                const targetPos = nodePositions[edge.target];
                if (!sourcePos || !targetPos) return null;

                const isConnected = selectedNode && (edge.source === selectedNode.id || edge.target === selectedNode.id);
                const showEdgeLabel = edges.length <= 24 || isConnected;

                return (
                  <g key={edge.id}>
                    <line
                      x1={sourcePos.x}
                      y1={sourcePos.y}
                      x2={targetPos.x}
                      y2={targetPos.y}
                      stroke={isConnected ? '#818cf8' : (edge.provenance === 'explicit' ? '#475569' : '#334155')}
                      strokeOpacity={edges.length > 35 && !isConnected ? 0.35 : 0.9}
                      strokeWidth={isConnected ? 2.5 : (edge.strength === 'strong' ? 1.6 : 1.1)}
                      strokeDasharray={edge.provenance === 'inferred' ? '4 4' : undefined}
                      markerEnd={isConnected ? 'url(#arrowhead-highlight)' : 'url(#arrowhead)'}
                    />
                    {showEdgeLabel && (
                      <text
                        x={(sourcePos.x + targetPos.x) / 2}
                        y={(sourcePos.y + targetPos.y) / 2 - 6}
                        fill={isConnected ? '#a5b4fc' : '#64748b'}
                        fontSize="10"
                        textAnchor="middle"
                        className="select-none pointer-events-none font-mono"
                      >
                        {edge.label}
                      </text>
                    )}
                  </g>
                );
              })}

              {/* Render Nodes */}
              {nodes.map(node => {
                const pos = nodePositions[node.id] || { x: 440, y: 320 };
                const isSelected = selectedNode?.id === node.id;
                const isConnected = selectedNode ? connectedNodeIds.has(node.id) : true;
                const dim = selectedNode && !isConnected;

                return (
                  <g
                    key={node.id}
                    data-testid={`graph-node-${node.id}`}
                    transform={`translate(${pos.x}, ${pos.y})`}
                    className={`cursor-pointer transition-opacity duration-200 ${dim ? 'opacity-30' : 'opacity-100'}`}
                    onMouseDown={(e) => {
                      e.stopPropagation();
                      setDraggedNodeId(node.id);
                    }}
                    onClick={(e) => {
                      e.stopPropagation();
                      setSelectedNode(node);
                    }}
                    onMouseEnter={() => setHoveredNode(node)}
                    onMouseLeave={() => setHoveredNode(null)}
                  >
                    {/* Outer Highlight for Selected or High Risk */}
                    {isSelected && (
                      <circle r="30" fill="none" stroke="#818cf8" strokeWidth="2" strokeDasharray="4 2" className="animate-spin" />
                    )}
                    {node.riskLevel === 'high' && (
                      <circle r="26" fill="none" stroke="#f43f5e" strokeWidth="1.5" className="animate-pulse" />
                    )}

                    {/* Node Base Circle */}
                    <circle
                      r="22"
                      className={`${
                        node.riskLevel === 'high' 
                          ? 'fill-rose-950 stroke-rose-500' 
                          : node.status === 'redacted' 
                            ? 'fill-amber-950 stroke-amber-500' 
                            : node.riskLevel === 'unassessed'
                              ? 'fill-slate-900 stroke-slate-600'
                              : 'fill-slate-900 stroke-indigo-500'
                      } stroke-2 shadow-lg`}
                    />

                    {/* Node Center Icon */}
                    <foreignObject x="-10" y="-10" width="20" height="20" className="overflow-visible pointer-events-none">
                      <div className="flex items-center justify-center w-full h-full">
                        {getNodeIcon(node.type)}
                      </div>
                    </foreignObject>

                    {/* Node Label Capsule */}
                    {(nodes.length <= 24 ||
                      isSelected ||
                      hoveredNode?.id === node.id ||
                      (selectedNode && isConnected) ||
                      node.type === 'transaction' ||
                      node.riskLevel === 'high') && (
                      <>
                        <rect
                          x="-65"
                          y="26"
                          width="130"
                          height="22"
                          rx="4"
                          className="fill-slate-900/90 stroke-slate-700 pointer-events-none"
                        />
                        <text
                          x="0"
                          y="40"
                          fill="#e2e8f0"
                          fontSize="11"
                          textAnchor="middle"
                          className="font-medium select-none pointer-events-none"
                        >
                          {node.label.length > 18 ? node.label.slice(0, 16) + '...' : node.label}
                        </text>
                      </>
                    )}
                  </g>
                );
              })}
            </g>
          </svg>

          {/* Canvas Controls Overlay */}
          <div className="absolute bottom-4 left-4 flex items-center gap-2 bg-slate-900/90 p-1.5 rounded-lg border border-slate-800 shadow-xl">
            <button 
              onClick={() => setScale(prev => Math.min(prev + 0.15, 2.0))}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
              title="Zoom In"
            >
              <ZoomIn className="w-4 h-4" />
            </button>
            <button 
              onClick={() => setScale(prev => Math.max(prev - 0.15, 0.3))}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300"
              title="Zoom Out"
            >
              <ZoomOut className="w-4 h-4" />
            </button>
            <button 
              onClick={() => {
                const layout = computeGraphLayout(nodes);
                setScale(layout.defaultScale);
                setPan(layout.defaultPan);
              }}
              className="p-1.5 rounded hover:bg-slate-800 text-slate-300 text-xs px-2 font-mono"
              title="Reset View"
            >
              Reset
            </button>
          </div>
        </div>

        {/* Detail Inspection Sidebar Drawer */}
        {selectedNode && (
          <div className="w-96 bg-slate-950 border-l border-slate-800 flex flex-col shadow-2xl relative z-10 overflow-y-auto">
            <div className="p-4 border-b border-slate-800 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="p-2 rounded-lg bg-indigo-950 text-indigo-400 border border-indigo-800">
                  {getNodeIcon(selectedNode.type)}
                </div>
                <div>
                  <h3 className="text-sm font-bold text-white capitalize">{selectedNode.type} Details</h3>
                  <span className="text-xs text-slate-400 font-mono">{selectedNode.id}</span>
                </div>
              </div>
              <button 
                onClick={() => setSelectedNode(null)}
                className="p-1 rounded-lg text-slate-400 hover:text-white hover:bg-slate-900"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 space-y-4 text-sm">
              <div>
                <label className="text-xs font-medium text-slate-400 uppercase tracking-wider">Entity Reference / Name</label>
                <div className="text-white font-medium mt-1 bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                  {selectedNode.label}
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                  <span className="text-xs text-slate-400 block">Status</span>
                  <span className={`inline-block mt-1 text-xs px-2 py-0.5 rounded-full font-medium uppercase ${
                    selectedNode.status === 'verified' ? 'bg-emerald-950 text-emerald-300 border border-emerald-800' :
                    selectedNode.status === 'flagged' ? 'bg-rose-950 text-rose-300 border border-rose-800' :
                    selectedNode.status === 'redacted' ? 'bg-amber-950 text-amber-300 border border-amber-800' :
                    'bg-slate-800 text-slate-300 border border-slate-700'
                  }`}>
                    {selectedNode.status}
                  </span>
                </div>
                <div className="bg-slate-900 p-2.5 rounded-lg border border-slate-800">
                  <span className="text-xs text-slate-400 block">Risk Evaluation</span>
                  <span className={`inline-block mt-1 text-xs px-2 py-0.5 rounded-full font-medium uppercase ${getNodeBadgeColor(selectedNode.riskLevel)}`}>
                    {selectedNode.riskLevel}
                  </span>
                </div>
              </div>

              {/* Explainable Risk Reason (Audit C) */}
              {selectedNode.metadata.riskReason && (
                <div className="bg-slate-900/80 p-3 rounded-lg border border-slate-800 text-xs">
                  <span className="text-slate-400 block font-medium mb-1">Assessment Origin:</span>
                  <p className="text-slate-200">{selectedNode.metadata.riskReason}</p>
                  {selectedNode.metadata.riskSource && (
                    <span className="text-[10px] text-slate-500 font-mono mt-1 block">
                      Source: {selectedNode.metadata.riskSource}
                    </span>
                  )}
                </div>
              )}

              {/* SHA-256 Hash & Integrity Status (Audit F) */}
              {selectedNode.metadata.hash && (
                <div className="space-y-1">
                  <label className="text-xs font-medium text-slate-400 uppercase tracking-wider">SHA-256 Digest</label>
                  <div className="text-xs font-mono text-indigo-300 bg-slate-900 p-2.5 rounded-lg border border-slate-800 break-all">
                    {selectedNode.metadata.hash}
                  </div>
                  <div className="flex items-center gap-1.5 text-xs mt-1 text-slate-400">
                    {selectedNode.metadata.integrityStatus === 'verified' ? (
                      <span className="text-emerald-400 flex items-center gap-1 font-medium">
                        <CheckCircle2 className="w-3.5 h-3.5" /> SHA-256 Byte Integrity Verified
                      </span>
                    ) : selectedNode.metadata.integrityStatus === 'tampered' ? (
                      <span className="text-rose-400 flex items-center gap-1 font-medium">
                        <XCircle className="w-3.5 h-3.5" /> Byte Mismatch / Tamper Detected
                      </span>
                    ) : (
                      <span className="text-amber-400 flex items-center gap-1 font-medium">
                        <HelpCircle className="w-3.5 h-3.5" /> Hash recorded; byte check pending
                      </span>
                    )}
                  </div>
                </div>
              )}

              {selectedNode.metadata.amount !== undefined && (
                <div className="bg-slate-900 p-3 rounded-lg border border-slate-800 flex items-center justify-between">
                  <span className="text-xs text-slate-400">Transaction Value</span>
                  <span className="text-base font-bold text-emerald-400 font-tabular">
                    {selectedNode.metadata.currency || 'USD'} {Number(selectedNode.metadata.amount).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                  </span>
                </div>
              )}

              {/* Connected Relationships with Provenance (Audit A & E) */}
              <div>
                <label className="text-xs font-medium text-slate-400 uppercase tracking-wider mb-2 block">
                  Connected Relationships ({edges.filter(e => e.source === selectedNode.id || e.target === selectedNode.id).length})
                </label>
                <div className="space-y-2 max-h-48 overflow-y-auto">
                  {edges.filter(e => e.source === selectedNode.id || e.target === selectedNode.id).map(edge => {
                    const isSource = edge.source === selectedNode.id;
                    const otherNodeId = isSource ? edge.target : edge.source;
                    const otherNode = nodes.find(n => n.id === otherNodeId);
                    return (
                      <div key={edge.id} className="bg-slate-900 p-2.5 rounded-lg border border-slate-800 space-y-1">
                        <div className="flex items-center justify-between text-xs">
                          <span className="text-indigo-400 font-medium capitalize">{edge.label}</span>
                          {getProvenanceBadge(edge.provenance)}
                        </div>
                        <div className="text-xs text-white font-medium truncate">
                          {otherNode?.label || otherNodeId}
                        </div>
                        <div className="text-[11px] text-slate-400">{edge.explanation}</div>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Real Navigation Action Buttons (No fake alerts) */}
              <div className="pt-2 border-t border-slate-800 space-y-2">
                {selectedNode.type === 'transaction' && (
                  <button
                    onClick={() => navigate(`/app/transactions/${selectedNode.rawId}`)}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg transition-colors flex items-center justify-center gap-2 text-xs"
                  >
                    <ArrowUpRight className="w-4 h-4" /> Open Transaction Record
                  </button>
                )}
                {selectedNode.type !== 'transaction' && selectedNode.type !== 'complaint' && (
                  <>
                    <button
                      onClick={() => navigate('/app/evidence')}
                      className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg transition-colors flex items-center justify-center gap-2 text-xs"
                    >
                      <FolderLock className="w-4 h-4" /> Inspect in Evidence Vault
                    </button>
                    <button
                      onClick={() => navigate('/app/integrity')}
                      className="w-full py-2 bg-slate-800 hover:bg-slate-700 text-slate-200 font-medium rounded-lg transition-colors flex items-center justify-center gap-2 text-xs"
                    >
                      <ShieldCheck className="w-4 h-4 text-emerald-400" /> View in Merkle Vault Tree
                    </button>
                  </>
                )}
                {selectedNode.type === 'complaint' && (
                  <button
                    onClick={() => navigate('/app/complaints')}
                    className="w-full py-2.5 bg-indigo-600 hover:bg-indigo-500 text-white font-medium rounded-lg transition-colors flex items-center justify-center gap-2 text-xs"
                  >
                    <ArrowUpRight className="w-4 h-4" /> View in Customer Complaints
                  </button>
                )}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
