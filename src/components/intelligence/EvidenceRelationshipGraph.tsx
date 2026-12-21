import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Check,
  GitBranch,
  List,
  Network,
  Plus,
  RotateCcw,
} from 'lucide-react';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  ComplaintRecord,
  EvidenceRelationshipRecord,
  EvidenceRelationshipType,
  RelationshipTargetType,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import {
  createEvidenceRelationship,
  fetchRelationshipsForEvidence,
  fetchRelationshipsForTransaction,
  updateRelationshipStatus,
} from '../../services/intelligence/relationshipService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { RELATIONSHIP_TYPE_LABELS } from '../../utils/relationshipValidation';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextInput } from '../ui/FormControls';
import { useToast } from '../ui/Toast';

interface EvidenceRelationshipGraphProps {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  scopeType: 'transaction' | 'evidence';
  transaction?: TransactionRecord | null;
  evidence?: EvidenceRecord | null;
  availableEvidence?: EvidenceRecord[];
  availableTransactions?: TransactionRecord[];
  availableComplaints?: ComplaintRecord[];
  canManage: boolean;
  onInspectEvidence?: (ev: EvidenceRecord) => void;
  onChanged?: () => void;
}

const RELATIONSHIP_TYPE_OPTIONS = (
  Object.keys(RELATIONSHIP_TYPE_LABELS) as EvidenceRelationshipType[]
).map((key) => ({
  value: key,
  label: RELATIONSHIP_TYPE_LABELS[key],
}));

export const EvidenceRelationshipGraph: React.FC<EvidenceRelationshipGraphProps> = ({
  workspaceId,
  actorUid,
  actorName,
  scopeType,
  transaction,
  evidence,
  availableEvidence = [],
  availableTransactions = [],
  availableComplaints = [],
  canManage,
  onInspectEvidence,
  onChanged,
}) => {
  const navigate = useNavigate();
  const { notify } = useToast();

  const [relationships, setRelationships] = useState<EvidenceRelationshipRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [viewMode, setViewMode] = useState<'graph' | 'list'>('graph');
  const [showAddForm, setShowAddForm] = useState(false);

  // Add relationship state
  const [sourceEvidenceId, setSourceEvidenceId] = useState(evidence?.id ?? '');
  const [targetType, setTargetType] = useState<RelationshipTargetType>(
    scopeType === 'transaction' ? 'transaction' : 'transaction'
  );
  const [targetId, setTargetId] = useState(transaction?.id ?? '');
  const [relType, setRelType] = useState<EvidenceRelationshipType>('supports');
  const [notes, setNotes] = useState('');
  const [saving, setSaving] = useState(false);
  const [busyRelId, setBusyRelId] = useState<string | null>(null);

  useEffect(() => {
    if (evidence) setSourceEvidenceId(evidence.id);
  }, [evidence]);

  useEffect(() => {
    if (transaction) {
      setTargetType('transaction');
      setTargetId(transaction.id);
    }
  }, [transaction]);

  const loadRelationships = useCallback(async () => {
    if (!workspaceId) return;
    const focusId = scopeType === 'transaction' ? transaction?.id : evidence?.id;
    if (!focusId) return;
    setLoading(true);
    setError(null);
    try {
      const list =
        scopeType === 'transaction'
          ? await fetchRelationshipsForTransaction(workspaceId, focusId)
          : await fetchRelationshipsForEvidence(workspaceId, focusId);
      setRelationships(list.filter((r) => r.relationshipStatus !== 'archived'));
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, scopeType, transaction?.id, evidence?.id]);

  useEffect(() => {
    void loadRelationships();
  }, [loadRelationships]);

  const evidenceLookup = useMemo(() => {
    const map = new Map<string, EvidenceRecord>();
    for (const ev of availableEvidence) map.set(ev.id, ev);
    if (evidence) map.set(evidence.id, evidence);
    return map;
  }, [availableEvidence, evidence]);

  const txLookup = useMemo(() => {
    const map = new Map<string, TransactionRecord>();
    for (const tx of availableTransactions) map.set(tx.id, tx);
    if (transaction) map.set(transaction.id, transaction);
    return map;
  }, [availableTransactions, transaction]);

  const complaintLookup = useMemo(() => {
    const map = new Map<string, ComplaintRecord>();
    for (const cmp of availableComplaints) map.set(cmp.id, cmp);
    return map;
  }, [availableComplaints]);

  const resolveLabel = (type: 'transaction' | 'evidence' | 'complaint', id: string): string => {
    if (type === 'transaction') {
      return txLookup.get(id)?.transactionReference ?? id;
    }
    if (type === 'evidence') {
      return evidenceLookup.get(id)?.originalFileName ?? id;
    }
    return complaintLookup.get(id)?.title ?? id;
  };

  const handleNavigateNode = (type: 'transaction' | 'evidence' | 'complaint', id: string) => {
    if (type === 'transaction') {
      navigate(`/app/transactions/${id}`);
    } else if (type === 'complaint') {
      navigate(`/app/complaints?id=${encodeURIComponent(id)}`);
    } else if (type === 'evidence') {
      const found = evidenceLookup.get(id);
      if (found && onInspectEvidence) {
        onInspectEvidence(found);
      } else {
        navigate('/app/evidence');
      }
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    const resolvedSource = evidence?.id ?? sourceEvidenceId;
    const resolvedTargetType = scopeType === 'transaction' ? 'transaction' : targetType;
    const resolvedTargetId = scopeType === 'transaction' ? (transaction?.id ?? '') : targetId;

    if (!resolvedSource || !resolvedTargetId) {
      notify({
        variant: 'error',
        title: 'Select both source evidence and target record',
      });
      return;
    }

    setSaving(true);
    try {
      await createEvidenceRelationship({
        workspaceId,
        sourceEvidenceId: resolvedSource,
        targetType: resolvedTargetType,
        targetId: resolvedTargetId,
        relationshipType: relType,
        relationshipStatus: 'confirmed',
        notes,
        actorUid,
        actorName,
      });
      setNotes('');
      setShowAddForm(false);
      notify({ variant: 'success', title: 'Evidence relationship saved' });
      await loadRelationships();
      onChanged?.();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not save relationship',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setSaving(false);
    }
  };

  const handleStatusChange = async (
    rel: EvidenceRelationshipRecord,
    nextStatus: 'confirmed' | 'rejected' | 'archived'
  ) => {
    setBusyRelId(rel.id);
    try {
      await updateRelationshipStatus({
        workspaceId,
        relationship: rel,
        nextStatus,
        actorUid,
        actorName,
      });
      notify({ variant: 'info', title: `Relationship ${nextStatus}` });
      await loadRelationships();
      onChanged?.();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Update failed',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setBusyRelId(null);
    }
  };

  const centerLabel =
    scopeType === 'transaction'
      ? (transaction?.transactionReference ?? 'Transaction')
      : (evidence?.originalFileName ?? 'Evidence');

  const targetOptions = useMemo(() => {
    if (targetType === 'transaction') {
      return availableTransactions
        .filter((tx) => !tx.isArchived)
        .map((tx) => ({ value: tx.id, label: `${tx.transactionReference} · ${tx.customerName}` }));
    }
    if (targetType === 'evidence') {
      return availableEvidence
        .filter((ev) => !ev.isArchived && ev.id !== (evidence?.id ?? sourceEvidenceId))
        .map((ev) => ({ value: ev.id, label: ev.originalFileName }));
    }
    return availableComplaints.map((c) => ({ value: c.id, label: c.title }));
  }, [
    targetType,
    availableTransactions,
    availableEvidence,
    availableComplaints,
    evidence?.id,
    sourceEvidenceId,
  ]);

  // Precompute deterministic radial node positions for desktop SVG diagram
  const graphNodes = useMemo(() => {
    const visible = relationships.slice(0, 8);
    const total = visible.length;
    const cx = 320;
    const cy = 150;
    const rx = 215;
    const ry = 105;

    return visible.map((rel, idx) => {
      const isSourceFocus = scopeType === 'evidence' && rel.sourceEvidenceId === evidence?.id;
      const peerType: 'transaction' | 'evidence' | 'complaint' = isSourceFocus
        ? rel.targetType
        : 'evidence';
      const peerId = isSourceFocus ? rel.targetId : rel.sourceEvidenceId;
      const angle = (idx / Math.max(total, 1)) * Math.PI * 2 - Math.PI / 2;
      const x = cx + Math.cos(angle) * rx;
      const y = cy + Math.sin(angle) * ry;
      return {
        rel,
        peerType,
        peerId,
        peerLabel: resolveLabel(peerType, peerId),
        x,
        y,
      };
    });
  }, [relationships, scopeType, evidence?.id, evidenceLookup, txLookup, complaintLookup]);

  return (
    <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <GitBranch className="h-4 w-4 text-brass-text" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Connected Records &amp; Evidence Relationships ({relationships.length})
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate">
            Explicit workspace-scoped typed links connecting evidence, transactions, and complaints.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div
            className="hidden md:inline-flex items-center rounded-[4px] border border-neutral-border bg-ivory p-0.5"
            role="group"
            aria-label="Relationship view mode"
          >
            <button
              type="button"
              onClick={() => setViewMode('graph')}
              className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                viewMode === 'graph' ? 'bg-white text-ink shadow-xs' : 'text-slate hover:text-ink'
              }`}
            >
              <Network className="h-3 w-3" aria-hidden="true" />
              Graph
            </button>
            <button
              type="button"
              onClick={() => setViewMode('list')}
              className={`inline-flex items-center gap-1 rounded-[3px] px-2.5 py-1 text-[11px] font-medium cursor-pointer ${
                viewMode === 'list' ? 'bg-white text-ink shadow-xs' : 'text-slate hover:text-ink'
              }`}
            >
              <List className="h-3 w-3" aria-hidden="true" />
              List
            </button>
          </div>

          {canManage && (
            <SecondaryButton size="sm" onClick={() => setShowAddForm((o) => !o)}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Add Relationship
            </SecondaryButton>
          )}
        </div>
      </div>

      {showAddForm && canManage && (
        <form
          onSubmit={(e) => void handleCreate(e)}
          className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-4 space-y-3"
        >
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            {scopeType === 'transaction' ? (
              <Select
                label="Source Evidence File"
                required
                value={sourceEvidenceId}
                onChange={(e) => setSourceEvidenceId(e.target.value)}
                options={[
                  { value: '', label: 'Select evidence...' },
                  ...availableEvidence
                    .filter((ev) => !ev.isArchived)
                    .map((ev) => ({ value: ev.id, label: ev.originalFileName })),
                ]}
              />
            ) : (
              <Select
                label="Target Record Type"
                required
                value={targetType}
                onChange={(e) => {
                  setTargetType(e.target.value as RelationshipTargetType);
                  setTargetId('');
                }}
                options={[
                  { value: 'transaction', label: 'Transaction' },
                  { value: 'evidence', label: 'Related Evidence' },
                  { value: 'complaint', label: 'Complaint' },
                ]}
              />
            )}

            <Select
              label="Relationship Type"
              required
              value={relType}
              onChange={(e) => setRelType(e.target.value as EvidenceRelationshipType)}
              options={RELATIONSHIP_TYPE_OPTIONS}
            />

            {scopeType === 'evidence' && (
              <Select
                label={`Target ${targetType}`}
                required
                value={targetId}
                onChange={(e) => setTargetId(e.target.value)}
                options={[{ value: '', label: 'Select target...' }, ...targetOptions]}
              />
            )}
          </div>

          <TextInput
            label="Relationship Note (optional)"
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Clarify why these records are connected (e.g., partial settlement wire receipt)."
          />

          <div className="flex justify-end gap-2">
            <SecondaryButton size="sm" onClick={() => setShowAddForm(false)}>
              Cancel
            </SecondaryButton>
            <PrimaryButton type="submit" size="sm" loading={saving}>
              Save Relationship
            </PrimaryButton>
          </div>
        </form>
      )}

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <SecondaryButton size="sm" onClick={() => void loadRelationships()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </SecondaryButton>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-slate">Loading connected record relationships...</p>
      ) : relationships.length === 0 ? (
        <p className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate">
          No typed evidence relationships recorded yet. Confirm a match suggestion or add a typed
          relationship above.
        </p>
      ) : (
        <>
          {/* Interactive Desktop Visual Relationship Graph */}
          {viewMode === 'graph' && (
            <div className="hidden md:block rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 overflow-x-auto">
              <svg
                viewBox="0 0 640 300"
                className="w-full h-[280px] select-none"
                role="img"
                aria-label={`Connected record graph around ${centerLabel}`}
              >
                {graphNodes.map((node) => (
                  <g key={node.rel.id}>
                    <line
                      x1={320}
                      y1={150}
                      x2={node.x}
                      y2={node.y}
                      stroke={node.rel.relationshipStatus === 'confirmed' ? '#202A32' : '#B49A70'}
                      strokeWidth={1.5}
                      strokeDasharray={node.rel.relationshipStatus === 'suggested' ? '4 3' : undefined}
                    />
                    <text
                      x={(320 + node.x) / 2}
                      y={(150 + node.y) / 2 - 4}
                      textAnchor="middle"
                      className="fill-slate text-[10px] font-mono"
                    >
                      {node.rel.relationshipType.replace('_', ' ')}
                    </text>
                  </g>
                ))}

                {/* Center anchor node */}
                <g>
                  <rect
                    x={240}
                    y={128}
                    width={160}
                    height={44}
                    rx={4}
                    fill="#111820"
                  />
                  <text
                    x={320}
                    y={146}
                    textAnchor="middle"
                    className="fill-brass text-[9px] font-mono uppercase"
                  >
                    {scopeType}
                  </text>
                  <text
                    x={320}
                    y={162}
                    textAnchor="middle"
                    className="fill-ivory text-[11px] font-semibold"
                  >
                    {centerLabel.length > 22 ? `${centerLabel.slice(0, 20)}...` : centerLabel}
                  </text>
                </g>

                {/* Peer nodes */}
                {graphNodes.map((node) => {
                  const shortLabel =
                    node.peerLabel.length > 20
                      ? `${node.peerLabel.slice(0, 18)}...`
                      : node.peerLabel;
                  return (
                    <g
                      key={`node_${node.rel.id}`}
                      onClick={() => handleNavigateNode(node.peerType, node.peerId)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={node.x - 74}
                        y={node.y - 20}
                        width={148}
                        height={40}
                        rx={4}
                        fill="#FFFFFF"
                        stroke="#D9D8D0"
                        strokeWidth={1}
                      />
                      <text
                        x={node.x}
                        y={node.y - 4}
                        textAnchor="middle"
                        className="fill-slate text-[9px] font-mono uppercase"
                      >
                        {node.peerType} · {node.rel.relationshipStatus}
                      </text>
                      <text
                        x={node.x}
                        y={node.y + 11}
                        textAnchor="middle"
                        className="fill-ink text-[11px] font-medium"
                      >
                        {shortLabel}
                      </text>
                    </g>
                  );
                })}
              </svg>
              {relationships.length > 8 && (
                <p className="mt-1 text-center text-[11px] text-slate">
                  Graph renders the 8 most recent relationships. Switch to List view to inspect all{' '}
                  {relationships.length}.
                </p>
              )}
            </div>
          )}

          {/* Accessible Structured Relationship List (Always visible on mobile, selectable on desktop) */}
          <ul
            className={`divide-y divide-neutral-border ${viewMode === 'graph' ? 'md:hidden' : ''}`}
          >
            {relationships.map((rel) => {
              const isSourceFocus =
                scopeType === 'evidence' && rel.sourceEvidenceId === evidence?.id;
              const sourceName = resolveLabel('evidence', rel.sourceEvidenceId);
              const targetName = resolveLabel(rel.targetType, rel.targetId);
              const peerType = isSourceFocus ? rel.targetType : 'evidence';
              const peerId = isSourceFocus ? rel.targetId : rel.sourceEvidenceId;

              return (
                <li
                  key={rel.id}
                  className="py-3 flex flex-wrap items-center justify-between gap-3 text-xs"
                >
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-ink truncate max-w-[220px]">
                        {sourceName}
                      </span>
                      <span className="rounded-[3px] border border-neutral-border bg-ivory px-2 py-0.5 font-mono text-[10px] text-brass-text">
                        {RELATIONSHIP_TYPE_LABELS[rel.relationshipType]}
                      </span>
                      <button
                        type="button"
                        onClick={() => handleNavigateNode(rel.targetType, rel.targetId)}
                        className="font-mono font-semibold text-ink hover:text-brass-text hover:underline cursor-pointer"
                      >
                        {targetName}
                      </button>
                      <span className="text-[11px] text-slate capitalize">
                        ({rel.relationshipStatus})
                      </span>
                    </div>
                    {rel.notes && <p className="text-[11px] text-slate">{rel.notes}</p>}
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <SecondaryButton
                      size="sm"
                      onClick={() => handleNavigateNode(peerType, peerId)}
                    >
                      Open
                    </SecondaryButton>
                    {canManage && rel.relationshipStatus === 'suggested' && (
                      <PrimaryButton
                        size="sm"
                        loading={busyRelId === rel.id}
                        onClick={() => void handleStatusChange(rel, 'confirmed')}
                      >
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        Confirm
                      </PrimaryButton>
                    )}
                    {canManage && rel.relationshipStatus !== 'archived' && (
                      <SecondaryButton
                        size="sm"
                        loading={busyRelId === rel.id}
                        onClick={() => void handleStatusChange(rel, 'archived')}
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        Archive
                      </SecondaryButton>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        </>
      )}
    </section>
  );
};
