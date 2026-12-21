import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Camera,
  CheckCircle2,
  CloudUpload,
  Database,
  Edit3,
  FilePlus2,
  FolderOpen,
  HardDrive,
  Lock,
  RefreshCw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import type {
  EvidenceCategory,
  EvidenceReferenceIdentifiers,
} from '../../types/evidence';
import type {
  OfflineConflictResolutionChoice,
  OfflineEvidenceDraft,
  OfflineStorageQuotaInfo,
  OfflineSyncStatus,
  OfflineTransactionSnapshot,
} from '../../types/offline';
import {
  EVIDENCE_CATEGORY_LABELS,
  formatFileSize,
} from '../../utils/evidenceValidation';
import {
  OFFLINE_MAX_FILE_LABEL,
  isOfflineStatusEditable,
} from '../../utils/offlineEvidenceValidation';
import {
  captureOfflineEvidence,
  deleteOfflineDraft,
  listCrossAccountPendingDrafts,
  listWorkspaceOfflineDrafts,
  listWorkspaceTransactionSnapshots,
  purgeSyncedOfflineDrafts,
  queueOfflineDraftForSync,
  resolveOfflineConflict,
  syncSingleOfflineDraft,
  syncWorkspaceQueue,
  updateOfflineDraftMetadata,
  verifyOfflineDraftLocalBlob,
  type OfflineCoordinatorDeps,
  type OfflineSyncGateway,
} from '../../services/offline/offlineSyncCoordinator';
import {
  estimateOfflineStorageQuota,
  type OfflineStorageAdapter,
} from '../../services/offline/offlineDb';
import { summarizeOfflineQueue } from '../../services/offline/offlineQueueStateMachine';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';
import { emitOfflineQueueChanged } from './OfflineStatusBar';

export interface OfflineEvidenceWorkspaceProps {
  ownerUid: string;
  ownerEmail: string;
  actorName: string;
  workspaceId: string;
  workspaceName: string;
  canUpload: boolean;
  isOnline: boolean;
  isOfflineWorkspaceFallback?: boolean;
  storageAdapter?: OfflineStorageAdapter;
  gateway?: OfflineSyncGateway;
  onRefreshTransactions?: () => Promise<OfflineTransactionSnapshot[]>;
  onSyncCompleted?: () => void;
  vaultHref?: string;
  integrityHref?: string;
  redactionHref?: string;
}

type CaptureTab = 'file' | 'camera' | 'batch';
type QueueFilter = 'all' | 'pending' | 'conflicts' | 'synced';

const CATEGORY_OPTIONS = (Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map(
  (value) => ({
    value,
    label: EVIDENCE_CATEGORY_LABELS[value],
  })
);

function statusBadgeStyle(status: OfflineSyncStatus): {
  label: string;
  classes: string;
} {
  switch (status) {
    case 'local_draft':
      return { label: 'Local Draft', classes: 'border-neutral-border bg-ivory text-ink' };
    case 'queued':
      return { label: 'Queued for Sync', classes: 'border-amber-300 bg-amber-50 text-amber-950' };
    case 'uploading':
    case 'uploaded':
    case 'server_processing':
      return { label: 'Uploading', classes: 'border-sky-300 bg-sky-50 text-sky-900' };
    case 'retry_pending':
      return { label: 'Retry Scheduled', classes: 'border-amber-300 bg-amber-50 text-amber-900' };
    case 'conflict':
      return { label: 'Conflict Needs Review', classes: 'border-rose-300 bg-rose-50 text-rose-900' };
    case 'requires_reauthentication':
      return { label: 'Sign-In Required', classes: 'border-rose-300 bg-rose-50 text-rose-900' };
    case 'failed':
      return { label: 'Failed', classes: 'border-rose-300 bg-rose-50 text-rose-900' };
    case 'synced':
      return { label: 'Synced & Verified', classes: 'border-emerald-300 bg-emerald-50 text-emerald-900' };
  }
}

export const OfflineEvidenceWorkspace: React.FC<OfflineEvidenceWorkspaceProps> = ({
  ownerUid,
  ownerEmail,
  actorName,
  workspaceId,
  workspaceName,
  canUpload,
  isOnline,
  isOfflineWorkspaceFallback = false,
  storageAdapter,
  gateway,
  onRefreshTransactions,
  onSyncCompleted,
  vaultHref = '/app/evidence',
  integrityHref = '/app/integrity',
  redactionHref = '/app/redaction',
}) => {
  const coordinatorDeps = useMemo<OfflineCoordinatorDeps>(
    () => ({
      ...(storageAdapter ? { storage: storageAdapter } : {}),
      ...(gateway ? { gateway } : {}),
    }),
    [storageAdapter, gateway]
  );

  const [drafts, setDrafts] = useState<OfflineEvidenceDraft[]>([]);
  const [crossAccountNotice, setCrossAccountNotice] = useState<
    Array<{
      ownerUid: string;
      ownerEmail: string;
      accountHint?: string;
      workspaceId: string;
      count: number;
    }>
  >([]);
  const [txSnapshots, setTxSnapshots] = useState<OfflineTransactionSnapshot[]>([]);
  const [quota, setQuota] = useState<OfflineStorageQuotaInfo | null>(null);
  const [loading, setLoading] = useState(true);
  const [syncingAll, setSyncingAll] = useState(false);
  const [syncingId, setSyncingId] = useState<string | null>(null);
  const [refreshingTx, setRefreshingTx] = useState(false);
  const [autoSyncOnReconnect, setAutoSyncOnReconnect] = useState(true);
  const [queueFilter, setQueueFilter] = useState<QueueFilter>('all');
  const [feedback, setFeedback] = useState<{
    variant: 'success' | 'error' | 'info';
    text: string;
  } | null>(null);

  // Capture Tab State
  const [captureTab, setCaptureTab] = useState<CaptureTab>('file');
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [cameraFile, setCameraFile] = useState<File | null>(null);
  const [cameraPreviewUrl, setCameraPreviewUrl] = useState<string | null>(null);
  const [batchFiles, setBatchFiles] = useState<File[]>([]);
  const [category, setCategory] = useState<EvidenceCategory>('receipt');
  const [description, setDescription] = useState('');
  const [documentDate, setDocumentDate] = useState(() => new Date().toISOString().slice(0, 10));
  const [linkedTxId, setLinkedTxId] = useState('');
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [trackingNumber, setTrackingNumber] = useState('');
  const [savingLocal, setSavingLocal] = useState(false);

  // Inline Edit Modal/Panel State
  const [editingDraft, setEditingDraft] = useState<OfflineEvidenceDraft | null>(null);
  const [editCategory, setEditCategory] = useState<EvidenceCategory>('receipt');
  const [editDescription, setEditDescription] = useState('');
  const [editDate, setEditDate] = useState('');
  const [editTxId, setEditTxId] = useState('');
  const [savingEdit, setSavingEdit] = useState(false);

  // Local Blob Check Feedback
  const [blobCheckMap, setBlobCheckMap] = useState<Record<string, { ok: boolean; msg: string }>>({});

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const batchInputRef = useRef<HTMLInputElement>(null);
  const prevOnlineRef = useRef<boolean>(isOnline);

  const loadWorkspaceOfflineState = useCallback(async () => {
    setLoading(true);
    try {
      const [list, foreign, snaps, est] = await Promise.all([
        listWorkspaceOfflineDrafts(ownerUid, workspaceId, coordinatorDeps),
        listCrossAccountPendingDrafts(ownerUid, coordinatorDeps),
        listWorkspaceTransactionSnapshots(workspaceId, coordinatorDeps),
        estimateOfflineStorageQuota(),
      ]);
      setDrafts(list);
      setCrossAccountNotice(foreign);
      setTxSnapshots(snaps);
      setQuota(est);
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to read IndexedDB offline queue.',
      });
    } finally {
      setLoading(false);
    }
  }, [ownerUid, workspaceId, coordinatorDeps]);

  useEffect(() => {
    void loadWorkspaceOfflineState();
    const handleTxUpdated = () => {
      void listWorkspaceTransactionSnapshots(workspaceId, coordinatorDeps)
        .then((snaps) => setTxSnapshots(snaps))
        .catch(() => {});
    };
    window.addEventListener('proofly:offline-tx-updated', handleTxUpdated);
    return () => {
      window.removeEventListener('proofly:offline-tx-updated', handleTxUpdated);
    };
  }, [loadWorkspaceOfflineState, workspaceId, coordinatorDeps]);

  useEffect(() => {
    if (!cameraFile) {
      setCameraPreviewUrl(null);
      return;
    }
    const url = URL.createObjectURL(cameraFile);
    setCameraPreviewUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [cameraFile]);

  const summary = useMemo(() => summarizeOfflineQueue(drafts), [drafts]);

  const filteredDrafts = useMemo(() => {
    if (queueFilter === 'pending') {
      return drafts.filter((d) => d.status !== 'synced' && d.status !== 'conflict');
    }
    if (queueFilter === 'conflicts') {
      return drafts.filter(
        (d) => d.status === 'conflict' || d.status === 'requires_reauthentication' || d.status === 'failed'
      );
    }
    if (queueFilter === 'synced') {
      return drafts.filter((d) => d.status === 'synced');
    }
    return drafts;
  }, [drafts, queueFilter]);

  const handleSyncAll = useCallback(
    async (ignoreBackoff = false) => {
      if (!canUpload) {
        setFeedback({
          variant: 'error',
          text: 'Your role does not have evidence upload permission (evidence:upload).',
        });
        return;
      }
      if (!isOnline) {
        setFeedback({
          variant: 'info',
          text: 'Device is offline. Queued items remain protected in IndexedDB until connectivity returns.',
        });
        return;
      }

      setSyncingAll(true);
      setFeedback(null);
      try {
        const res = await syncWorkspaceQueue(
          {
            ownerUid,
            workspaceId,
            canUpload,
            ignoreBackoff,
            onItemUpdated: (updated) => {
              setDrafts((prev) => prev.map((d) => (d.localId === updated.localId ? updated : d)));
            },
          },
          coordinatorDeps
        );
        await loadWorkspaceOfflineState();
        emitOfflineQueueChanged();
        if (res.synced > 0) {
          onSyncCompleted?.();
        }
        setFeedback({
          variant: res.conflicts > 0 || res.failed > 0 || res.requiresReauth > 0 ? 'info' : 'success',
          text: `Sync run finished: ${res.synced} synced, ${res.conflicts} conflict(s), ${res.retryPending} retry scheduled, ${res.failed} failed.`,
        });
      } catch (err) {
        setFeedback({
          variant: 'error',
          text: err instanceof Error ? err.message : 'Workspace offline sync failed.',
        });
      } finally {
        setSyncingAll(false);
      }
    },
    [
      canUpload,
      isOnline,
      ownerUid,
      workspaceId,
      coordinatorDeps,
      loadWorkspaceOfflineState,
      onSyncCompleted,
    ]
  );

  // Automatic queued sync when connectivity transitions offline -> online
  useEffect(() => {
    const wasOnline = prevOnlineRef.current;
    prevOnlineRef.current = isOnline;
    if (!wasOnline && isOnline && autoSyncOnReconnect && canUpload && summary.queuedCount + summary.retryPendingCount > 0) {
      void handleSyncAll(false);
    }
  }, [isOnline, autoSyncOnReconnect, canUpload, summary.queuedCount, summary.retryPendingCount, handleSyncAll]);

  const buildCaptureRefs = (): EvidenceReferenceIdentifiers | undefined => {
    const refs: EvidenceReferenceIdentifiers = {};
    if (invoiceNumber.trim()) refs.invoiceNumber = invoiceNumber.trim();
    if (paymentReference.trim()) refs.paymentReference = paymentReference.trim();
    if (trackingNumber.trim()) refs.courierTrackingNumber = trackingNumber.trim();
    return Object.keys(refs).length > 0 ? refs : undefined;
  };

  const resolveLinkedTx = (txId: string) => {
    if (!txId) return { ids: [], refs: [] };
    const snap = txSnapshots.find((t) => t.id === txId);
    return {
      ids: [txId],
      refs: [snap?.transactionReference ?? txId],
    };
  };

  const resetCaptureForm = () => {
    setSelectedFile(null);
    setCameraFile(null);
    setBatchFiles([]);
    setDescription('');
    setInvoiceNumber('');
    setPaymentReference('');
    setTrackingNumber('');
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (cameraInputRef.current) cameraInputRef.current.value = '';
    if (batchInputRef.current) batchInputRef.current.value = '';
  };

  const handleCaptureSubmit = async (saveAsDraftOnly: boolean) => {
    if (!canUpload) {
      setFeedback({
        variant: 'error',
        text: 'Read-only role: evidence capture requires evidence:upload permission.',
      });
      return;
    }

    const tx = resolveLinkedTx(linkedTxId);
    const refs = buildCaptureRefs();
    setSavingLocal(true);
    setFeedback(null);

    try {
      if (captureTab === 'batch') {
        if (batchFiles.length === 0) {
          throw new Error('Select at least one file for offline batch capture.');
        }
        let queued = 0;
        for (const f of batchFiles) {
          await captureOfflineEvidence(
            {
              ownerUid,
              ownerEmail,
              actorName,
              workspaceId,
              workspaceName,
              canUpload,
              file: f,
              captureMode: 'batch_import',
              category,
              description: description.trim() || `Offline batch capture: ${f.name}`,
              documentDate,
              transactionIds: tx.ids,
              transactionReferences: tx.refs,
              referenceIdentifiers: refs,
              saveAsDraftOnly,
            },
            coordinatorDeps
          );
          queued += 1;
        }
        resetCaptureForm();
        await loadWorkspaceOfflineState();
        emitOfflineQueueChanged();
        setFeedback({
          variant: 'success',
          text: `${queued} file(s) hashed and saved locally to IndexedDB (${saveAsDraftOnly ? 'local draft' : 'queued for sync'}).`,
        });
        return;
      }

      const targetFile = captureTab === 'camera' ? cameraFile : selectedFile;
      if (!targetFile) {
        throw new Error(
          captureTab === 'camera'
            ? 'Capture or attach a photo first.'
            : 'Choose a receipt, invoice, waybill, PDF, or CSV file first.'
        );
      }

      const draft = await captureOfflineEvidence(
        {
          ownerUid,
          ownerEmail,
          actorName,
          workspaceId,
          workspaceName,
          canUpload,
          file: targetFile,
          captureMode: captureTab === 'camera' ? 'camera_capture' : 'file_upload',
          category,
          description: description.trim() || `Captured ${targetFile.name}`,
          documentDate,
          transactionIds: tx.ids,
          transactionReferences: tx.refs,
          referenceIdentifiers: refs,
          saveAsDraftOnly,
        },
        coordinatorDeps
      );

      resetCaptureForm();
      await loadWorkspaceOfflineState();
      emitOfflineQueueChanged();
      setFeedback({
        variant: 'success',
        text: `Saved "${draft.fileName}" locally in IndexedDB (SHA-256 ${draft.localSha256.slice(0, 12)}...).`,
      });
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to save evidence locally.',
      });
    } finally {
      setSavingLocal(false);
    }
  };

  const handleSyncSingle = async (draft: OfflineEvidenceDraft) => {
    setSyncingId(draft.localId);
    setFeedback(null);
    try {
      const updated = await syncSingleOfflineDraft(
        {
          ownerUid,
          workspaceId,
          localId: draft.localId,
          canUpload,
        },
        coordinatorDeps
      );
      await loadWorkspaceOfflineState();
      emitOfflineQueueChanged();
      if (updated.status === 'synced') {
        onSyncCompleted?.();
        setFeedback({
          variant: 'success',
          text: `"${updated.fileName}" synced and verified by server (${updated.syncedEvidenceId}).`,
        });
      } else if (updated.status === 'conflict') {
        setFeedback({
          variant: 'info',
          text: `Conflict detected for "${updated.fileName}". Choose a resolution action below.`,
        });
      } else if (updated.lastError) {
        setFeedback({ variant: 'error', text: updated.lastError });
      }
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to sync item.',
      });
    } finally {
      setSyncingId(null);
    }
  };

  const handleResolveConflict = async (
    draft: OfflineEvidenceDraft,
    choice: OfflineConflictResolutionChoice
  ) => {
    setSyncingId(draft.localId);
    setFeedback(null);
    try {
      const resolved = await resolveOfflineConflict(
        {
          ownerUid,
          workspaceId,
          localId: draft.localId,
          choice,
        },
        coordinatorDeps
      );
      await loadWorkspaceOfflineState();
      emitOfflineQueueChanged();
      if (choice === 'keep_remote') {
        setFeedback({
          variant: 'success',
          text: `Kept existing server record and cleared duplicate local draft for "${resolved.fileName}".`,
        });
      } else if (isOnline && canUpload) {
        const synced = await syncSingleOfflineDraft(
          {
            ownerUid,
            workspaceId,
            localId: resolved.localId,
            canUpload,
          },
          coordinatorDeps
        );
        await loadWorkspaceOfflineState();
        emitOfflineQueueChanged();
        if (synced.status === 'synced') {
          onSyncCompleted?.();
          setFeedback({
            variant: 'success',
            text: `Resolved conflict and synced "${synced.fileName}" (${synced.syncedEvidenceId}).`,
          });
        }
      } else {
        setFeedback({
          variant: 'info',
          text: `Updated "${resolved.fileName}" and re-queued for sync.`,
        });
      }
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to resolve conflict.',
      });
    } finally {
      setSyncingId(null);
    }
  };

  const handleRefreshTransactions = async () => {
    if (!onRefreshTransactions || !isOnline) return;
    setRefreshingTx(true);
    try {
      const snaps = await onRefreshTransactions();
      setTxSnapshots(snaps);
      setFeedback({
        variant: 'success',
        text: `Cached ${snaps.length} active workspace transaction(s) for offline linking.`,
      });
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to refresh cached transaction snapshots.',
      });
    } finally {
      setRefreshingTx(false);
    }
  };

  const startEditDraft = (draft: OfflineEvidenceDraft) => {
    setEditingDraft(draft);
    setEditCategory(draft.category);
    setEditDescription(draft.description);
    setEditDate(draft.documentDate ?? '');
    setEditTxId(draft.transactionIds[0] ?? '');
  };

  const handleSaveEdit = async (queueForSync: boolean) => {
    if (!editingDraft) return;
    setSavingEdit(true);
    try {
      const tx = resolveLinkedTx(editTxId);
      await updateOfflineDraftMetadata(
        {
          ownerUid,
          workspaceId,
          localId: editingDraft.localId,
          category: editCategory,
          description: editDescription,
          documentDate: editDate || undefined,
          transactionIds: tx.ids,
          transactionReferences: tx.refs,
          referenceIdentifiers: editingDraft.referenceIdentifiers,
          queueForSync,
        },
        coordinatorDeps
      );
      setEditingDraft(null);
      await loadWorkspaceOfflineState();
      emitOfflineQueueChanged();
    } catch (err) {
      setFeedback({
        variant: 'error',
        text: err instanceof Error ? err.message : 'Unable to update draft metadata.',
      });
    } finally {
      setSavingEdit(false);
    }
  };

  const handleCheckLocalBlob = async (draft: OfflineEvidenceDraft) => {
    const check = await verifyOfflineDraftLocalBlob(
      { ownerUid, workspaceId, localId: draft.localId },
      coordinatorDeps
    );
    setBlobCheckMap((prev) => ({
      ...prev,
      [draft.localId]: {
        ok: check.valid,
        msg: check.valid
          ? `IndexedDB blob intact (${draft.localSha256.slice(0, 12)}...).`
          : check.reason ?? 'Local binary missing or corrupted.',
      },
    }));
  };

  return (
    <div className="space-y-6">
      {/* Truthful Local Storage Provenance Notice */}
      <div className="rounded-[6px] border border-neutral-border bg-white p-4 flex flex-col sm:flex-row sm:items-start gap-3">
        <div className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] bg-ivory border border-neutral-border text-ink">
          <HardDrive className="h-4 w-4 text-brass-text" aria-hidden="true" />
        </div>
        <div className="space-y-1 text-xs text-slate">
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-semibold text-ink">
              Offline Local Capture & Idempotent Sync Engine
            </span>
            <span
              className={`inline-flex items-center gap-1 rounded-[3px] border px-2 py-0.5 font-mono text-[10px] ${
                isOnline
                  ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                  : 'border-amber-300 bg-amber-50 text-amber-950'
              }`}
            >
              {isOnline ? <Wifi className="h-3 w-3" /> : <WifiOff className="h-3 w-3" />}
              {isOnline ? 'CONNECTED' : 'OFFLINE'}
            </span>
          </div>
          <p>
            Files captured offline are stored in browser IndexedDB for workspace{' '}
            <strong className="text-ink">{workspaceName}</strong> and hashed locally before upload.
            Local drafts remain unverified until uploaded to the server gateway, SHA-256 confirmed,
            and committed to Firebase Storage and Firestore.
          </p>
        </div>
      </div>

      {/* Cached Offline Workspace Fallback Notice */}
      {isOfflineWorkspaceFallback && (
        <div className="rounded-[6px] border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
          <AlertTriangle className="h-4 w-4 text-amber-800 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Offline Cached Workspace Active:</strong> You reloaded while disconnected.
            Showing your last verified non-secret workspace metadata. Server membership and RBAC
            permissions will be re-validated automatically when syncing online.
          </div>
        </div>
      )}

      {/* Cross-Account Isolation Notice */}
      {crossAccountNotice.length > 0 && (
        <div className="rounded-[6px] border border-amber-300 bg-amber-50 p-3.5 text-xs text-amber-950 flex items-start gap-2.5">
          <Lock className="h-4 w-4 text-amber-800 shrink-0 mt-0.5" aria-hidden="true" />
          <div>
            <strong>Account Isolation Active:</strong> This browser holds pending offline drafts
            captured under another PROOFLY account (
            {crossAccountNotice
              .map((x) => `${x.accountHint || `account-${x.ownerUid.slice(0, 6)}…`} (${x.count})`)
              .join(', ')}
            ). Those drafts are hidden and will never sync under {ownerEmail || ownerUid}.
          </div>
        </div>
      )}

      {/* Feedback Banner */}
      {feedback && (
        <div
          role="status"
          className={`rounded-[6px] border px-4 py-3 text-xs flex items-center justify-between gap-3 ${
            feedback.variant === 'error'
              ? 'border-rose-300 bg-rose-50 text-rose-900'
              : feedback.variant === 'success'
                ? 'border-emerald-300 bg-emerald-50 text-emerald-900'
                : 'border-amber-300 bg-amber-50 text-amber-950'
          }`}
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss message"
            className="p-1 hover:opacity-75 cursor-pointer"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Telemetry & Sync Control Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <div className="rounded-[6px] border border-neutral-border bg-white p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate">
            Pending Queue
          </div>
          <div className="mt-1 flex items-baseline gap-2">
            <span className="font-display text-2xl font-bold text-ink">{summary.pendingCount}</span>
            <span className="text-xs text-slate font-mono">{formatFileSize(summary.pendingBytes)}</span>
          </div>
          <div className="mt-1 text-[11px] text-slate">
            {summary.queuedCount} queued · {summary.draftCount} draft · {summary.conflictCount} conflict
          </div>
        </div>

        <div className="rounded-[6px] border border-neutral-border bg-white p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate">
            Synced Records
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-emerald-800">
            {summary.syncedCount}
          </div>
          <div className="mt-1 text-[11px] text-slate">
            Server SHA-256 verified
          </div>
        </div>

        <div className="rounded-[6px] border border-neutral-border bg-white p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate">
            Cached Transactions
          </div>
          <div className="mt-1 flex items-center justify-between gap-2">
            <span className="font-display text-2xl font-bold text-ink">{txSnapshots.length}</span>
            {onRefreshTransactions && (
              <button
                type="button"
                disabled={!isOnline || refreshingTx}
                onClick={() => void handleRefreshTransactions()}
                className="inline-flex items-center gap-1 rounded-[4px] border border-neutral-border px-2 py-1 text-[11px] font-medium text-ink hover:bg-ivory disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw className={`h-3 w-3 ${refreshingTx ? 'animate-spin' : ''}`} />
                Refresh
              </button>
            )}
          </div>
          <div className="mt-1 text-[11px] text-slate">
            Available for offline linking
          </div>
        </div>

        <div className="rounded-[6px] border border-neutral-border bg-white p-4">
          <div className="text-[11px] font-mono uppercase tracking-wider text-slate">
            Browser Storage
          </div>
          <div className="mt-1 font-display text-2xl font-bold text-ink">
            {quota?.percentUsed !== null && quota?.percentUsed !== undefined
              ? `${quota.percentUsed}%`
              : 'Ready'}
          </div>
          <div className="mt-1 text-[11px] text-slate truncate">
            {quota?.usageBytes !== null && quota?.availableBytes !== null && quota
              ? `${formatFileSize(quota.usageBytes)} used · ${formatFileSize(quota.availableBytes)} free`
              : 'IndexedDB active'}
          </div>
        </div>
      </div>

      {/* Main 2-Column Workspace */}
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
        {/* Left: Capture & Batch Staging Panel */}
        <section
          aria-label="Offline evidence capture"
          className="xl:col-span-5 rounded-[6px] border border-neutral-border bg-white overflow-hidden"
        >
          <div className="border-b border-neutral-border bg-ivory/70 px-5 py-4 flex items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-ink">
                Capture Evidence Locally
              </h2>
              <p className="text-[11px] text-slate mt-0.5">
                PDF, JPG, PNG, WEBP, TXT, CSV up to {OFFLINE_MAX_FILE_LABEL} per file
              </p>
            </div>
            <Database className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
          </div>

          {!canUpload ? (
            <div className="p-6 text-xs text-slate space-y-2">
              <p className="font-semibold text-ink">Read-Only Access</p>
              <p>
                Your workspace role cannot upload or stage offline evidence. Contact a workspace
                owner or admin if you require Contributor or Member permissions.
              </p>
            </div>
          ) : (
            <div className="p-5 space-y-4">
              {/* Capture Mode Tabs */}
              <div className="grid grid-cols-3 gap-1.5 rounded-[4px] bg-ivory p-1 border border-neutral-border">
                <button
                  type="button"
                  onClick={() => setCaptureTab('file')}
                  className={`flex items-center justify-center gap-1.5 rounded-[3px] py-2 text-xs font-medium cursor-pointer transition-colors ${
                    captureTab === 'file'
                      ? 'bg-ink text-ivory'
                      : 'text-slate hover:text-ink'
                  }`}
                >
                  <FilePlus2 className="h-3.5 w-3.5" />
                  File
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureTab('camera')}
                  className={`flex items-center justify-center gap-1.5 rounded-[3px] py-2 text-xs font-medium cursor-pointer transition-colors ${
                    captureTab === 'camera'
                      ? 'bg-ink text-ivory'
                      : 'text-slate hover:text-ink'
                  }`}
                >
                  <Camera className="h-3.5 w-3.5" />
                  Camera
                </button>
                <button
                  type="button"
                  onClick={() => setCaptureTab('batch')}
                  className={`flex items-center justify-center gap-1.5 rounded-[3px] py-2 text-xs font-medium cursor-pointer transition-colors ${
                    captureTab === 'batch'
                      ? 'bg-ink text-ivory'
                      : 'text-slate hover:text-ink'
                  }`}
                >
                  <FolderOpen className="h-3.5 w-3.5" />
                  Batch
                </button>
              </div>

              {/* File / Camera / Batch Input Zone */}
              {captureTab === 'file' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-ink">
                    Select Evidence Document or Receipt
                  </label>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv"
                    onChange={(e) => setSelectedFile(e.target.files?.[0] ?? null)}
                    className="block w-full text-xs text-slate file:mr-3 file:rounded-[4px] file:border file:border-neutral-border file:bg-ivory file:px-3 file:py-2 file:text-xs file:font-medium file:text-ink hover:file:bg-white cursor-pointer"
                  />
                  {selectedFile && (
                    <div className="rounded-[4px] border border-neutral-border bg-ivory/60 px-3 py-2 text-xs flex items-center justify-between">
                      <span className="truncate font-medium text-ink">{selectedFile.name}</span>
                      <span className="font-mono text-[11px] text-slate ml-2 shrink-0">
                        {formatFileSize(selectedFile.size)}
                      </span>
                    </div>
                  )}
                </div>
              )}

              {captureTab === 'camera' && (
                <div className="space-y-3">
                  <label className="block text-xs font-medium text-ink">
                    Capture Photo Proof (Receipts, Waybills, Packaging)
                  </label>
                  <input
                    ref={cameraInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={(e) => setCameraFile(e.target.files?.[0] ?? null)}
                    className="block w-full text-xs text-slate file:mr-3 file:rounded-[4px] file:border file:border-neutral-border file:bg-ink file:px-3.5 file:py-2.5 file:text-xs file:font-medium file:text-ivory cursor-pointer"
                  />
                  {cameraPreviewUrl && cameraFile && (
                    <div className="rounded-[4px] border border-neutral-border bg-ivory p-2 space-y-2">
                      <img
                        src={cameraPreviewUrl}
                        alt="Captured evidence preview"
                        className="max-h-48 w-full object-contain rounded-[3px] bg-white"
                      />
                      <div className="flex items-center justify-between text-[11px] text-slate px-1">
                        <span className="truncate">{cameraFile.name}</span>
                        <span className="font-mono">{formatFileSize(cameraFile.size)}</span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {captureTab === 'batch' && (
                <div className="space-y-2">
                  <label className="block text-xs font-medium text-ink">
                    Select Multiple Files for Offline Queue (up to 20)
                  </label>
                  <input
                    ref={batchInputRef}
                    type="file"
                    multiple
                    accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv"
                    onChange={(e) =>
                      setBatchFiles(Array.from(e.target.files ?? []).slice(0, 20))
                    }
                    className="block w-full text-xs text-slate file:mr-3 file:rounded-[4px] file:border file:border-neutral-border file:bg-ivory file:px-3 file:py-2 file:text-xs file:font-medium file:text-ink cursor-pointer"
                  />
                  {batchFiles.length > 0 && (
                    <ul className="max-h-32 overflow-y-auto rounded-[4px] border border-neutral-border divide-y divide-neutral-border text-xs">
                      {batchFiles.map((f, idx) => (
                        <li
                          key={`${f.name}-${idx}`}
                          className="px-3 py-1.5 flex items-center justify-between gap-2"
                        >
                          <span className="truncate text-ink">{f.name}</span>
                          <span className="font-mono text-[11px] text-slate shrink-0">
                            {formatFileSize(f.size)}
                          </span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Evidence Category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as EvidenceCategory)}
                  options={CATEGORY_OPTIONS}
                />
                <TextInput
                  label="Document Date"
                  type="date"
                  value={documentDate}
                  onChange={(e) => setDocumentDate(e.target.value)}
                />
              </div>

              <TextAreaInput
                label="Evidence Description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="e.g. Courier dispatch waybill signed at customer warehouse"
                rows={2}
              />

              <Select
                label="Link to Cached Transaction (Optional)"
                value={linkedTxId}
                onChange={(e) => setLinkedTxId(e.target.value)}
                options={[
                  { value: '', label: 'Leave unlinked for now' },
                  ...txSnapshots.map((tx) => ({
                    value: tx.id,
                    label: `${tx.transactionReference} · ${tx.customerName} (${tx.currency})`,
                  })),
                ]}
              />

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <TextInput
                  label="Invoice #"
                  value={invoiceNumber}
                  onChange={(e) => setInvoiceNumber(e.target.value)}
                  placeholder="INV-2041"
                />
                <TextInput
                  label="Payment Ref"
                  value={paymentReference}
                  onChange={(e) => setPaymentReference(e.target.value)}
                  placeholder="PAY-9012"
                />
                <TextInput
                  label="Tracking #"
                  value={trackingNumber}
                  onChange={(e) => setTrackingNumber(e.target.value)}
                  placeholder="TRK-5501"
                />
              </div>

              <div className="pt-2 flex flex-col sm:flex-row gap-2">
                <PrimaryButton
                  type="button"
                  disabled={savingLocal}
                  onClick={() => void handleCaptureSubmit(false)}
                  className="flex-1 min-h-[42px]"
                >
                  <Upload className="h-3.5 w-3.5 mr-1.5" />
                  {savingLocal ? 'Saving to IndexedDB...' : 'Queue Offline for Sync'}
                </PrimaryButton>
                <SecondaryButton
                  type="button"
                  disabled={savingLocal}
                  onClick={() => void handleCaptureSubmit(true)}
                  className="min-h-[42px]"
                >
                  Save Draft Only
                </SecondaryButton>
              </div>
            </div>
          )}
        </section>

        {/* Right: Sync Queue & Conflict Resolution */}
        <section
          aria-label="Offline sync queue"
          className="xl:col-span-7 rounded-[6px] border border-neutral-border bg-white overflow-hidden"
        >
          <div className="border-b border-neutral-border bg-ivory/70 px-5 py-4 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-base font-semibold text-ink">
                Workspace Sync Queue
              </h2>
              <p className="text-[11px] text-slate mt-0.5">
                Idempotent upload tracking with deterministic conflict detection
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-[11px] text-slate cursor-pointer select-none mr-1">
                <input
                  type="checkbox"
                  checked={autoSyncOnReconnect}
                  onChange={(e) => setAutoSyncOnReconnect(e.target.checked)}
                  className="rounded border-neutral-border"
                />
                Auto-sync online
              </label>

              {summary.syncedCount > 0 && (
                <SecondaryButton
                  size="sm"
                  onClick={async () => {
                    const count = await purgeSyncedOfflineDrafts(
                      { ownerUid, workspaceId },
                      coordinatorDeps
                    );
                    await loadWorkspaceOfflineState();
                    emitOfflineQueueChanged();
                    setFeedback({
                      variant: 'info',
                      text: `Cleared ${count} synced item(s) from local browser queue.`,
                    });
                  }}
                >
                  Clear Synced ({summary.syncedCount})
                </SecondaryButton>
              )}

              <PrimaryButton
                size="sm"
                disabled={!canUpload || !isOnline || syncingAll || summary.pendingCount === 0}
                onClick={() => void handleSyncAll(true)}
              >
                <CloudUpload className="h-3.5 w-3.5 mr-1.5" />
                {syncingAll ? 'Syncing Queue...' : 'Sync All Pending'}
              </PrimaryButton>
            </div>
          </div>

          {/* Filter Tabs */}
          <div className="border-b border-neutral-border px-5 py-2.5 flex flex-wrap items-center gap-2 bg-white">
            {(
              [
                { id: 'all', label: `All (${drafts.length})` },
                {
                  id: 'pending',
                  label: `Pending (${summary.draftCount + summary.queuedCount + summary.retryPendingCount + summary.uploadingCount})`,
                },
                {
                  id: 'conflicts',
                  label: `Attention (${summary.conflictCount + summary.failedCount + summary.requiresReauthCount})`,
                },
                { id: 'synced', label: `Synced (${summary.syncedCount})` },
              ] as Array<{ id: QueueFilter; label: string }>
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setQueueFilter(tab.id)}
                className={`rounded-[4px] px-2.5 py-1 text-xs font-medium cursor-pointer transition-colors ${
                  queueFilter === tab.id
                    ? 'bg-ink text-ivory'
                    : 'bg-ivory text-slate hover:text-ink'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <div className="divide-y divide-neutral-border">
            {loading ? (
              <div className="p-8 text-center text-xs text-slate">
                Reading local IndexedDB evidence queue...
              </div>
            ) : filteredDrafts.length === 0 ? (
              <div className="p-10 text-center space-y-2">
                <p className="text-sm font-medium text-ink">
                  No items in this queue view
                </p>
                <p className="text-xs text-slate max-w-md mx-auto">
                  Capture receipts, photos, invoices, or CSV files on the left. Items stay safely
                  saved on this device even across browser reloads while offline.
                </p>
              </div>
            ) : (
              filteredDrafts.map((draft) => {
                const badge = statusBadgeStyle(draft.status);
                const editable = isOfflineStatusEditable(draft.status);
                const blobCheck = blobCheckMap[draft.localId];

                return (
                  <article key={draft.localId} className="p-4 sm:p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <h3 className="text-sm font-semibold text-ink truncate max-w-[280px] sm:max-w-[380px]">
                            {draft.fileName}
                          </h3>
                          <span
                            className={`inline-flex items-center rounded-[3px] border px-2 py-0.5 text-[11px] font-medium ${badge.classes}`}
                          >
                            {badge.label}
                          </span>
                        </div>
                        <p className="text-xs text-slate">{draft.description}</p>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono text-slate">
                          <span>{EVIDENCE_CATEGORY_LABELS[draft.category]}</span>
                          <span>{formatFileSize(draft.fileSizeBytes)}</span>
                          <span title={draft.localSha256}>
                            SHA-256: {draft.localSha256.slice(0, 12)}...
                          </span>
                          <span>Req: {draft.clientRequestId.slice(0, 14)}</span>
                        </div>
                        {draft.transactionReferences.length > 0 && (
                          <div className="text-[11px] text-ink">
                            Linked Tx:{' '}
                            <span className="font-mono">
                              {draft.transactionReferences.join(', ')}
                            </span>
                          </div>
                        )}
                      </div>

                      {/* Item Controls */}
                      <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                        {draft.status === 'local_draft' && (
                          <SecondaryButton
                            size="sm"
                            onClick={async () => {
                              await queueOfflineDraftForSync(
                                { ownerUid, workspaceId, localId: draft.localId },
                                coordinatorDeps
                              );
                              await loadWorkspaceOfflineState();
                              emitOfflineQueueChanged();
                            }}
                          >
                            Mark Ready
                          </SecondaryButton>
                        )}

                        {editable && draft.status !== 'conflict' && (
                          <SecondaryButton
                            size="sm"
                            onClick={() => startEditDraft(draft)}
                          >
                            <Edit3 className="h-3 w-3 mr-1" />
                            Edit
                          </SecondaryButton>
                        )}

                        {draft.status !== 'synced' && draft.status !== 'uploading' && (
                          <SecondaryButton
                            size="sm"
                            onClick={() => void handleCheckLocalBlob(draft)}
                          >
                            <ShieldCheck className="h-3 w-3 mr-1" />
                            Verify Blob
                          </SecondaryButton>
                        )}

                        {draft.status !== 'synced' &&
                          draft.status !== 'conflict' &&
                          draft.status !== 'uploading' && (
                            <PrimaryButton
                              size="sm"
                              disabled={!canUpload || !isOnline || syncingId === draft.localId}
                              onClick={() => void handleSyncSingle(draft)}
                            >
                              {syncingId === draft.localId ? 'Syncing...' : 'Sync Now'}
                            </PrimaryButton>
                          )}

                        {draft.status !== 'uploading' && (
                          <button
                            type="button"
                            onClick={async () => {
                              await deleteOfflineDraft(
                                { ownerUid, workspaceId, localId: draft.localId },
                                coordinatorDeps
                              );
                              await loadWorkspaceOfflineState();
                              emitOfflineQueueChanged();
                            }}
                            aria-label={`Delete ${draft.fileName}`}
                            className="inline-flex h-8 w-8 items-center justify-center rounded-[4px] border border-neutral-border text-slate hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        )}
                      </div>
                    </div>

                    {blobCheck && (
                      <div
                        className={`rounded-[4px] border px-3 py-2 text-[11px] ${
                          blobCheck.ok
                            ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                            : 'border-rose-300 bg-rose-50 text-rose-900'
                        }`}
                      >
                        {blobCheck.msg}
                      </div>
                    )}

                    {/* Retry / Error Diagnostics */}
                    {(draft.lastError || draft.nextRetryAt) && draft.status !== 'conflict' && (
                      <div className="rounded-[4px] border border-amber-200 bg-amber-50/70 px-3 py-2 text-xs text-amber-950 space-y-0.5">
                        {draft.lastError && <p>{draft.lastError}</p>}
                        {draft.nextRetryAt && (
                          <p className="font-mono text-[11px]">
                            Attempts: {draft.attemptCount}/{draft.maxAttempts} · Next scheduled
                            retry: {new Date(draft.nextRetryAt).toLocaleTimeString()}
                          </p>
                        )}
                      </div>
                    )}

                    {/* Conflict Resolution Card */}
                    {draft.status === 'conflict' && draft.conflict && (
                      <div className="rounded-[4px] border border-rose-300 bg-rose-50 p-3.5 space-y-2.5">
                        <div className="flex items-start gap-2 text-xs text-rose-950">
                          <ShieldAlert className="h-4 w-4 text-rose-700 shrink-0 mt-0.5" />
                          <div className="space-y-1">
                            <p className="font-semibold">
                              Sync Conflict ({draft.conflict.reason.replace(/_/g, ' ')})
                            </p>
                            <p>{draft.conflict.message}</p>
                            {draft.conflict.remoteEvidence && (
                              <p className="font-mono text-[11px]">
                                Server Evidence: {draft.conflict.remoteEvidence.id} ·{' '}
                                {draft.conflict.remoteEvidence.originalFileName}
                              </p>
                            )}
                          </div>
                        </div>
                        <div className="flex flex-wrap gap-2">
                          {(draft.conflict.reason === 'linked_transaction_archived' ||
                            draft.conflict.reason === 'linked_transaction_missing') && (
                            <PrimaryButton
                              size="sm"
                              disabled={syncingId === draft.localId}
                              onClick={() =>
                                void handleResolveConflict(
                                  draft,
                                  'unlink_invalid_transactions_and_retry'
                                )
                              }
                            >
                              Unlink Invalid Transaction & Retry
                            </PrimaryButton>
                          )}

                          {draft.conflict.reason !== 'permission_revoked' &&
                            draft.conflict.reason !== 'workspace_membership_changed' && (
                              <SecondaryButton
                                size="sm"
                                disabled={syncingId === draft.localId}
                                onClick={() =>
                                  void handleResolveConflict(draft, 'upload_new_copy')
                                }
                              >
                                Upload as Separate Copy
                              </SecondaryButton>
                            )}

                          <SecondaryButton
                            size="sm"
                            disabled={syncingId === draft.localId}
                            onClick={() => void handleResolveConflict(draft, 'keep_remote')}
                          >
                            Keep Server Version & Clear Local
                          </SecondaryButton>
                        </div>
                      </div>
                    )}

                    {/* Synced Confirmation & Downstream Feature Links */}
                    {draft.status === 'synced' && draft.syncedEvidenceId && (
                      <div className="rounded-[4px] border border-emerald-200 bg-emerald-50/70 px-3 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs text-emerald-950">
                        <div className="flex items-center gap-2">
                          <CheckCircle2 className="h-4 w-4 text-emerald-700 shrink-0" />
                          <span>
                            Committed Record:{' '}
                            <strong className="font-mono">{draft.syncedEvidenceId}</strong>
                            {draft.idempotentReplay ? ' (Idempotent replay matched)' : ''}
                          </span>
                        </div>
                        <div className="flex flex-wrap items-center gap-3 text-[11px] font-medium">
                          <Link to={vaultHref} className="text-ink hover:underline">
                            Evidence Vault
                          </Link>
                          <Link
                            to={`${redactionHref}?evidenceId=${encodeURIComponent(
                              draft.syncedEvidenceId
                            )}`}
                            className="text-ink hover:underline"
                          >
                            Privacy Redaction
                          </Link>
                          <Link to={integrityHref} className="text-ink hover:underline">
                            Integrity Chain
                          </Link>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Offline Metadata Editor Modal */}
      {editingDraft && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Edit offline evidence metadata"
          className="fixed inset-0 z-50 flex items-center justify-center bg-ink/55 p-4"
        >
          <div className="w-full max-w-lg rounded-[6px] border border-neutral-border bg-white shadow-xl overflow-hidden">
            <div className="border-b border-neutral-border px-5 py-4 flex items-center justify-between">
              <h3 className="font-display text-base font-semibold text-ink">
                Edit Local Draft Metadata
              </h3>
              <button
                type="button"
                onClick={() => setEditingDraft(null)}
                aria-label="Close editor"
                className="p-1 text-slate hover:text-ink cursor-pointer"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-5 space-y-4">
              <div className="text-xs font-mono text-slate truncate">
                File: {editingDraft.fileName} ({formatFileSize(editingDraft.fileSizeBytes)})
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <Select
                  label="Category"
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value as EvidenceCategory)}
                  options={CATEGORY_OPTIONS}
                />
                <TextInput
                  label="Document Date"
                  type="date"
                  value={editDate}
                  onChange={(e) => setEditDate(e.target.value)}
                />
              </div>
              <TextAreaInput
                label="Description"
                value={editDescription}
                onChange={(e) => setEditDescription(e.target.value)}
                rows={3}
              />
              <Select
                label="Linked Transaction"
                value={editTxId}
                onChange={(e) => setEditTxId(e.target.value)}
                options={[
                  { value: '', label: 'Unlinked' },
                  ...txSnapshots.map((tx) => ({
                    value: tx.id,
                    label: `${tx.transactionReference} · ${tx.customerName}`,
                  })),
                ]}
              />
            </div>
            <div className="border-t border-neutral-border bg-ivory/60 px-5 py-3 flex flex-wrap justify-end gap-2">
              <SecondaryButton onClick={() => setEditingDraft(null)} size="sm">
                Cancel
              </SecondaryButton>
              <SecondaryButton
                disabled={savingEdit}
                onClick={() => void handleSaveEdit(false)}
                size="sm"
              >
                Save Changes
              </SecondaryButton>
              <PrimaryButton
                disabled={savingEdit}
                onClick={() => void handleSaveEdit(true)}
                size="sm"
              >
                Save & Queue for Sync
              </PrimaryButton>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
