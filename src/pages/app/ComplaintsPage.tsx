import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import type { DocumentData, QueryDocumentSnapshot } from 'firebase/firestore';
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  Edit3,
  ExternalLink,
  FlaskConical,
  Link2,
  MessageSquareWarning,
  Plus,
  RotateCcw,
  Unlink,
} from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  createComplaint,
  linkEvidenceToComplaint,
  queryComplaintsPage,
  unlinkEvidenceFromComplaint,
  updateComplaint,
  type ComplaintQueryFilters,
} from '../../services/intelligence/complaintService';
import { queryTransactionsPage } from '../../services/transactions/transactionService';
import { fetchLinkableWorkspaceEvidence } from '../../services/evidence/evidenceService';
import { getTransactionChecklist } from '../../services/checklists/checklistService';
import { fetchMatchingSuggestions } from '../../services/intelligence/matchingService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import type { ChecklistItemRecord, EvidenceRecord } from '../../types/evidence';
import type {
  ComplaintFormInput,
  ComplaintPriority,
  ComplaintRecord,
  ComplaintStatus,
  EvidenceMatchResult,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import {
  COMPLAINT_CATEGORY_LABELS,
  COMPLAINT_PRIORITY_LABELS,
  COMPLAINT_STATUS_LABELS,
  evaluateComplaintIntelligence,
} from '../../utils/complaintIntelligence';
import { ComplaintFormModal } from '../../components/complaints/ComplaintFormModal';
import { DisputeReadinessSimulator } from '../../components/intelligence/DisputeReadinessSimulator';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Select, TextInput } from '../../components/ui/FormControls';
import { useToast } from '../../components/ui/Toast';

const SEV_STYLE: Record<'critical' | 'high' | 'medium' | 'low', string> = {
  critical: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  high: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  medium: 'border-neutral-border bg-ivory text-ink',
  low: 'border-neutral-border bg-ivory-elevated text-slate',
};

export const ComplaintsPage: React.FC = () => {
  const { activeWorkspace, activeMembership, can } = useWorkspace();
  const { firebaseUser, userProfile } = useAuth();
  const { notify } = useToast();
  const [searchParams] = useSearchParams();

  const [filters, setFilters] = useState<ComplaintQueryFilters>(() => ({
    search: '',
    status: (searchParams.get('status') as ComplaintQueryFilters['status'] | null) ?? 'all',
    priority: 'all',
    linkage: 'all',
  }));
  const [searchText, setSearchText] = useState('');
  const [cursorStack, setCursorStack] = useState<(QueryDocumentSnapshot<DocumentData> | null)[]>([
    null,
  ]);
  const [pageIndex, setPageIndex] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<QueryDocumentSnapshot<DocumentData> | null>(null);

  const [complaints, setComplaints] = useState<ComplaintRecord[]>([]);
  const [selected, setSelected] = useState<ComplaintRecord | null>(null);
  const [transactions, setTransactions] = useState<TransactionRecord[]>([]);
  const [workspaceEvidence, setWorkspaceEvidence] = useState<EvidenceRecord[]>([]);
  const [selectedChecklist, setSelectedChecklist] = useState<ChecklistItemRecord[]>([]);
  const [conflictSuggestions, setConflictSuggestions] = useState<EvidenceMatchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const complaintsReqIdRef = useRef(0);

  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<'create' | 'edit'>('create');
  const [editing, setEditing] = useState<ComplaintRecord | null>(null);
  const [saving, setSaving] = useState(false);
  const [attachEvId, setAttachEvId] = useState('');
  const [linkingBusy, setLinkingBusy] = useState(false);
  const [showComplaintSimulator, setShowComplaintSimulator] = useState(false);

  const actorName = userProfile?.displayName || activeMembership?.displayName || 'Member';
  const activeCursor = cursorStack[pageIndex] ?? null;
  const requestedId = searchParams.get('id');

  const loadWorkspaceContext = useCallback(async () => {
    if (!activeWorkspace) return;
    try {
      const [txRes, evRes, conflictRes] = await Promise.all([
        queryTransactionsPage({
          workspaceId: activeWorkspace.id,
          filters: {
            search: '',
            transactionStatus: 'all',
            paymentStatus: 'all',
            deliveryStatus: 'all',
            archivedScope: 'active',
            dateFrom: '',
            dateTo: '',
            sortField: 'orderDate',
            sortDirection: 'desc',
          },
          pageSize: 50,
        }).catch(() => ({ items: [], lastDocSnapshot: null, hasMore: false })),
        fetchLinkableWorkspaceEvidence(activeWorkspace.id).catch(() => []),
        fetchMatchingSuggestions({
          workspaceId: activeWorkspace.id,
          statusFilter: 'conflict',
          maxItems: 25,
        }).catch(() => []),
      ]);
      setTransactions(txRes.items);
      setWorkspaceEvidence(evRes);
      setConflictSuggestions(conflictRes);
    } catch {
      // Handled silently; main complaint list renders any Firestore permission error
    }
  }, [activeWorkspace]);

  const loadComplaints = useCallback(async () => {
    if (!activeWorkspace) return;
    const reqId = ++complaintsReqIdRef.current;
    setLoading(true);
    setError(null);
    try {
      const pageRes = await queryComplaintsPage({
        workspaceId: activeWorkspace.id,
        filters,
        pageSize: 15,
        cursor: activeCursor,
      });

      if (reqId !== complaintsReqIdRef.current) return;
      setComplaints(pageRes.items);
      setHasMore(pageRes.hasMore);
      setNextCursor(pageRes.lastDocSnapshot);

      setSelected((prev) => {
        if (requestedId) {
          const byParam = pageRes.items.find((c) => c.id === requestedId);
          if (byParam) return byParam;
        }
        if (prev) {
          const updatedPrev = pageRes.items.find((c) => c.id === prev.id);
          if (updatedPrev) return updatedPrev;
        }
        return pageRes.items[0] ?? null;
      });
    } catch (err) {
      if (reqId !== complaintsReqIdRef.current) return;
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      if (reqId === complaintsReqIdRef.current) {
        setLoading(false);
      }
    }
  }, [activeWorkspace, filters, activeCursor, requestedId]);

  useEffect(() => {
    void loadWorkspaceContext();
  }, [loadWorkspaceContext]);

  useEffect(() => {
    void loadComplaints();
  }, [loadComplaints]);

  const filteredComplaints = useMemo(() => {
    const qText = searchText.trim().toLowerCase();
    if (!qText) return complaints;
    return complaints.filter(
      (c) =>
        c.title.toLowerCase().includes(qText) ||
        c.description.toLowerCase().includes(qText) ||
        (c.transactionReference ?? '').toLowerCase().includes(qText) ||
        (c.customerReference ?? '').toLowerCase().includes(qText)
    );
  }, [complaints, searchText]);

  useEffect(() => {
    if (!activeWorkspace || !selected?.transactionId) {
      setSelectedChecklist([]);
      return;
    }
    getTransactionChecklist(activeWorkspace.id, selected.transactionId)
      .then(setSelectedChecklist)
      .catch(() => setSelectedChecklist([]));
  }, [activeWorkspace, selected?.transactionId]);

  const linkedTxForSelected = useMemo(
    () =>
      selected?.transactionId
        ? (transactions.find((t) => t.id === selected.transactionId) ?? null)
        : null,
    [selected, transactions]
  );

  const selectedIndicators = useMemo(() => {
    if (!selected) return [];
    const cmpEvidence = workspaceEvidence.filter((e) => selected.linkedEvidenceIds.includes(e.id));
    const txEvidence = selected.transactionId
      ? workspaceEvidence.filter((e) => e.transactionIds.includes(selected.transactionId!))
      : [];
    return evaluateComplaintIntelligence({
      complaint: selected,
      linkedTransaction: linkedTxForSelected,
      complaintEvidence: cmpEvidence,
      transactionEvidence: txEvidence,
      transactionChecklist: selectedChecklist,
      conflictSuggestions,
    });
  }, [selected, workspaceEvidence, linkedTxForSelected, selectedChecklist, conflictSuggestions]);

  const handleSubmit = async (input: ComplaintFormInput, assigneeName: string | null) => {
    if (!activeWorkspace || !firebaseUser) return;
    setSaving(true);
    try {
      if (modalMode === 'create') {
        const created = await createComplaint({
          workspaceId: activeWorkspace.id,
          actorUid: firebaseUser.uid,
          actorName,
          canAssign: can('complaints:assign'),
          assigneeName,
          input,
        });
        setSelected(created);
        notify({ variant: 'success', title: 'Complaint recorded' });
      } else if (editing) {
        const updated = await updateComplaint({
          workspaceId: activeWorkspace.id,
          existing: editing,
          actorUid: firebaseUser.uid,
          actorName,
          canAssign: can('complaints:assign'),
          assigneeName,
          input,
        });
        setSelected(updated);
        notify({ variant: 'success', title: 'Complaint updated' });
      }
      await loadComplaints();
    } finally {
      setSaving(false);
    }
  };

  const handleAttachEvidence = async () => {
    if (!activeWorkspace || !firebaseUser || !selected || !attachEvId) return;
    setLinkingBusy(true);
    try {
      const updated = await linkEvidenceToComplaint({
        workspaceId: activeWorkspace.id,
        complaint: selected,
        evidenceId: attachEvId,
        actorUid: firebaseUser.uid,
        actorName,
      });
      setSelected(updated);
      setAttachEvId('');
      notify({ variant: 'success', title: 'Evidence attached to complaint' });
      await loadComplaints();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not attach evidence',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setLinkingBusy(false);
    }
  };

  const handleDetachEvidence = async (evId: string) => {
    if (!activeWorkspace || !firebaseUser || !selected) return;
    setLinkingBusy(true);
    try {
      const updated = await unlinkEvidenceFromComplaint({
        workspaceId: activeWorkspace.id,
        complaint: selected,
        evidenceId: evId,
        actorUid: firebaseUser.uid,
        actorName,
      });
      setSelected(updated);
      notify({ variant: 'info', title: 'Evidence detached' });
      await loadComplaints();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not detach evidence',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setLinkingBusy(false);
    }
  };

  return (
    <AppShell
      title="Complaint Intelligence"
      subtitle={
        activeWorkspace
          ? `${activeWorkspace.name} · Linked & Unlinked Customer Claims · Deterministic Readiness`
          : undefined
      }
      actions={
        can('complaints:create') ? (
          <PrimaryButton
            size="sm"
            onClick={() => {
              setModalMode('create');
              setEditing(null);
              setModalOpen(true);
            }}
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            Log Complaint
          </PrimaryButton>
        ) : undefined
      }
    >
      <div className="space-y-5">
        {/* Filter Controls */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
          <TextInput
            label="Search complaints"
            value={searchText}
            onChange={(e) => setSearchText(e.target.value)}
            placeholder="Title, description, transaction or ticket ref..."
          />
          <Select
            label="Status"
            value={filters.status}
            onChange={(e) => {
              setCursorStack([null]);
              setPageIndex(0);
              setFilters((f) => ({
                ...f,
                status: e.target.value as ComplaintQueryFilters['status'],
              }));
            }}
            options={[
              { value: 'all', label: 'All statuses' },
              { value: 'unresolved', label: 'Unresolved (active queue)' },
              ...(Object.keys(COMPLAINT_STATUS_LABELS) as ComplaintStatus[]).map((s) => ({
                value: s,
                label: COMPLAINT_STATUS_LABELS[s],
              })),
            ]}
          />
          <Select
            label="Priority"
            value={filters.priority}
            onChange={(e) => {
              setCursorStack([null]);
              setPageIndex(0);
              setFilters((f) => ({ ...f, priority: e.target.value as ComplaintPriority | 'all' }));
            }}
            options={[
              { value: 'all', label: 'All priorities' },
              ...(Object.keys(COMPLAINT_PRIORITY_LABELS) as ComplaintPriority[]).map((p) => ({
                value: p,
                label: COMPLAINT_PRIORITY_LABELS[p],
              })),
            ]}
          />
          <Select
            label="Transaction Linkage"
            value={filters.linkage}
            onChange={(e) => {
              setCursorStack([null]);
              setPageIndex(0);
              setFilters((f) => ({
                ...f,
                linkage: e.target.value as ComplaintQueryFilters['linkage'],
              }));
            }}
            options={[
              { value: 'all', label: 'Linked + Unlinked' },
              { value: 'linked', label: 'Linked to transaction' },
              { value: 'unlinked', label: 'Unlinked only' },
            ]}
          />
        </section>

        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-3 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
          >
            <span className="flex items-center gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </span>
            <SecondaryButton size="sm" onClick={() => void loadComplaints()}>
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              Retry
            </SecondaryButton>
          </div>
        )}

        {loading ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
            Loading workspace complaints...
          </div>
        ) : filteredComplaints.length === 0 ? (
          <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center max-w-lg mx-auto space-y-3">
            <MessageSquareWarning className="mx-auto h-7 w-7 text-brass-text" aria-hidden="true" />
            <h2 className="font-display text-base font-semibold text-ink">
              No matching complaints recorded
            </h2>
            <p className="text-xs text-slate leading-relaxed">
              Record buyer issues linked to a transaction or log them unlinked while investigating.
              PROOFLY tracks evidence attachment and documentation readiness deterministically.
            </p>
            {can('complaints:create') && (
              <PrimaryButton
                size="sm"
                onClick={() => {
                  setModalMode('create');
                  setEditing(null);
                  setModalOpen(true);
                }}
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Log First Complaint
              </PrimaryButton>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
            {/* Complaint List */}
            <section className="lg:col-span-5 rounded-[6px] border border-neutral-border bg-white overflow-hidden">
              <ul className="divide-y divide-neutral-border">
                {filteredComplaints.map((cmp) => {
                  const active = selected?.id === cmp.id;
                  return (
                    <li key={cmp.id}>
                      <button
                        type="button"
                        onClick={() => setSelected(cmp)}
                        className={`w-full text-left px-4 py-3.5 transition-colors cursor-pointer ${
                          active ? 'bg-ivory-elevated' : 'hover:bg-ivory/60'
                        }`}
                      >
                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate">
                          <span className="font-mono font-semibold text-ink uppercase">
                            {COMPLAINT_STATUS_LABELS[cmp.status]}
                          </span>
                          <span className="font-mono">{cmp.reportedAt}</span>
                        </div>
                        <div className="mt-1 text-xs font-semibold text-ink">{cmp.title}</div>
                        <div className="mt-1 text-[11px] text-slate">
                          {cmp.transactionReference
                            ? `Transaction ${cmp.transactionReference}`
                            : 'Unlinked complaint'}{' '}
                          · Priority: {COMPLAINT_PRIORITY_LABELS[cmp.priority]} ·{' '}
                          {cmp.linkedEvidenceIds.length} evidence file(s)
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="border-t border-neutral-border bg-ivory-elevated px-4 py-3 flex items-center justify-between text-xs">
                <span className="font-mono text-slate">Page {pageIndex + 1}</span>
                <div className="flex items-center gap-2">
                  <SecondaryButton
                    size="sm"
                    disabled={pageIndex === 0}
                    onClick={() => setPageIndex((i) => Math.max(0, i - 1))}
                  >
                    <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                    Prev
                  </SecondaryButton>
                  <SecondaryButton
                    size="sm"
                    disabled={!hasMore}
                    onClick={() => {
                      if (!hasMore || !nextCursor) return;
                      const nextIdx = pageIndex + 1;
                      setCursorStack((prev) => {
                        const copy = prev.slice(0, nextIdx);
                        copy.push(nextCursor);
                        return copy;
                      });
                      setPageIndex(nextIdx);
                    }}
                  >
                    Next
                    <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                  </SecondaryButton>
                </div>
              </div>
            </section>

            {/* Selected Complaint Detail & Deterministic Readiness Indicators */}
            <section className="lg:col-span-7">
              {selected && (
                <div className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-5">
                  <div className="flex flex-wrap items-start justify-between gap-3 border-b border-neutral-border pb-4">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate">
                        <span className="font-mono font-semibold uppercase text-ink">
                          {COMPLAINT_STATUS_LABELS[selected.status]}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{COMPLAINT_PRIORITY_LABELS[selected.priority]} Priority</span>
                        <span aria-hidden="true">·</span>
                        <span>{COMPLAINT_CATEGORY_LABELS[selected.category]}</span>
                      </div>
                      <h2 className="font-display text-lg font-semibold text-ink">
                        {selected.title}
                      </h2>
                      <p className="text-xs text-slate">
                        Reported: <span className="font-mono">{selected.reportedAt}</span> ·
                        Recorded:{' '}
                        <span className="font-mono">
                          {selected.recordedAt.slice(0, 16).replace('T', ' ')} UTC
                        </span>
                        {selected.assignedToName && ` · Assigned to ${selected.assignedToName}`}
                      </p>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {can('intelligence:read') && (
                        <SecondaryButton
                          size="sm"
                          onClick={() => setShowComplaintSimulator((v) => !v)}
                        >
                          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                          {showComplaintSimulator ? 'Hide Simulator' : 'Simulate Readiness'}
                        </SecondaryButton>
                      )}
                      {can('intelligence:read') && (
                        <SecondaryButton
                          size="sm"
                          to={`/app/intelligence?tab=simulator&complaintId=${encodeURIComponent(
                            selected.id
                          )}${
                            selected.transactionId
                              ? `&transactionId=${encodeURIComponent(selected.transactionId)}`
                              : ''
                          }`}
                        >
                          <FlaskConical className="h-3.5 w-3.5" aria-hidden="true" />
                          Full Simulator
                        </SecondaryButton>
                      )}
                      {can('complaints:update') && (
                        <SecondaryButton
                          size="sm"
                          onClick={() => {
                            setModalMode('edit');
                            setEditing(selected);
                            setModalOpen(true);
                          }}
                        >
                          <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                          Update
                        </SecondaryButton>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <p className="text-ink leading-relaxed whitespace-pre-wrap">
                      {selected.description}
                    </p>
                    <div className="flex flex-wrap gap-4 pt-1 text-slate">
                      <div>
                        Transaction:{' '}
                        {selected.transactionId ? (
                          <Link
                            to={`/app/transactions/${selected.transactionId}`}
                            className="inline-flex items-center gap-1 font-mono font-semibold text-ink hover:underline"
                          >
                            {selected.transactionReference ?? selected.transactionId}
                            <ExternalLink className="h-3 w-3" aria-hidden="true" />
                          </Link>
                        ) : (
                          <span className="font-medium text-[#7B4E00]">
                            Unlinked complaint (no transaction bound)
                          </span>
                        )}
                      </div>
                      {selected.customerReference && (
                        <div>
                          Customer Ref:{' '}
                          <span className="font-mono text-ink">{selected.customerReference}</span>
                        </div>
                      )}
                    </div>
                    {selected.resolutionSummary && (
                      <div className="rounded-[4px] border border-neutral-border bg-ivory p-3">
                        <div className="font-semibold text-ink">Resolution Summary</div>
                        <p className="mt-1 text-slate">{selected.resolutionSummary}</p>
                      </div>
                    )}
                  </div>

                  {/* 6 Deterministic Workflow Indicators */}
                  <div className="space-y-2">
                    <div>
                      <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                        Deterministic Workflow Readiness Indicators ({selectedIndicators.length})
                      </h3>
                      <p className="text-[11px] text-slate">
                        Checks documentation linkage and integrity only—never legal fault,
                        admissibility, or liability conclusions.
                      </p>
                    </div>
                    {selectedIndicators.length === 0 ? (
                      <p className="rounded-[4px] border border-[#B8D4BE] bg-[#EDF5EF] px-3 py-2 text-xs text-[#1F542D]">
                        Documentation readiness checks passed: transaction linked, supporting
                        evidence attached, and no integrity conflicts detected.
                      </p>
                    ) : (
                      <div className="space-y-2">
                        {selectedIndicators.map((ind) => (
                          <div
                            key={ind.code}
                            className={`rounded-[4px] border p-3 text-xs space-y-0.5 ${SEV_STYLE[ind.severity]}`}
                          >
                            <div className="font-semibold">{ind.title}</div>
                            <p>{ind.explanation}</p>
                            <p className="text-[11px] opacity-90">
                              Recommended next step: {ind.recommendedNextStep}
                            </p>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  {/* Supporting Evidence Attachment */}
                  <div className="border-t border-neutral-border pt-4 space-y-3 text-xs">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                      Attached Supporting Evidence ({selected.linkedEvidenceIds.length})
                    </h3>
                    {selected.linkedEvidenceIds.length === 0 ? (
                      <p className="text-slate">No Evidence Vault files attached yet.</p>
                    ) : (
                      <ul className="divide-y divide-neutral-border">
                        {selected.linkedEvidenceIds.map((evId) => {
                          const ev = workspaceEvidence.find((e) => e.id === evId);
                          return (
                            <li
                              key={evId}
                              className="py-2 flex items-center justify-between gap-2"
                            >
                              <span className="font-medium text-ink">
                                {ev ? ev.originalFileName : evId}
                              </span>
                              {can('complaints:update') && (
                                <SecondaryButton
                                  size="sm"
                                  loading={linkingBusy}
                                  onClick={() => void handleDetachEvidence(evId)}
                                >
                                  <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                                  Detach
                                </SecondaryButton>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    )}

                    {can('complaints:update') && workspaceEvidence.length > 0 && (
                      <div className="flex flex-wrap items-end gap-2 pt-1">
                        <div className="flex-1 min-w-[220px]">
                          <Select
                            label="Attach Evidence Vault file"
                            value={attachEvId}
                            onChange={(e) => setAttachEvId(e.target.value)}
                            options={[
                              { value: '', label: 'Select active vault file...' },
                              ...workspaceEvidence
                                .filter(
                                  (e) =>
                                    !e.isArchived && !selected.linkedEvidenceIds.includes(e.id)
                                )
                                .map((e) => ({ value: e.id, label: e.originalFileName })),
                            ]}
                          />
                        </div>
                        <SecondaryButton
                          size="sm"
                          loading={linkingBusy}
                          disabled={!attachEvId}
                          onClick={() => void handleAttachEvidence()}
                        >
                          <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                          Attach File
                        </SecondaryButton>
                      </div>
                    )}
                  </div>

                  {showComplaintSimulator && can('intelligence:read') && (
                    <div className="border-t border-neutral-border pt-4">
                      <DisputeReadinessSimulator
                        lockedTargetMode="complaint"
                        initialComplaintId={selected.id}
                        initialTransactionId={selected.transactionId}
                        preloadedTransaction={linkedTxForSelected}
                        preloadedChecklistItems={selectedChecklist}
                        preloadedComplaints={[selected]}
                        preloadedConflictSuggestions={conflictSuggestions}
                      />
                    </div>
                  )}
                </div>
              )}
            </section>
          </div>
        )}
      </div>

      {activeWorkspace && (
        <ComplaintFormModal
          open={modalOpen}
          mode={modalMode}
          workspaceId={activeWorkspace.id}
          initialComplaint={editing}
          availableTransactions={transactions}
          canAssign={can('complaints:assign')}
          saving={saving}
          onClose={() => setModalOpen(false)}
          onSubmit={handleSubmit}
        />
      )}
    </AppShell>
  );
};
