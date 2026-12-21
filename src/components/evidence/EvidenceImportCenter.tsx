import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ExternalLink,
  FileText,
  GitCompareArrows,
  HelpCircle,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Upload,
  UploadCloud,
  X,
} from 'lucide-react';
import type {
  EvidenceCategory,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
} from '../../types/evidence';
import {
  EVIDENCE_CATEGORY_LABELS,
  formatFileSize,
  validateEvidenceFile,
} from '../../utils/evidenceValidation';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
} from '../../utils/evidenceSizePolicy';
import { computeSha256Hex } from '../../utils/evidenceHash';
import {
  allowManualRetryOnUnknownItem,
  analyzeEvidenceFileLocally,
  checkWorkspaceDuplicate,
  createImportQueueItem,
  executeSingleImportItem,
  reconcileAndResolveImportItem,
  IMPORT_SOURCE_PROFILES,
  MAX_IMPORT_FILES_PER_BATCH,
  type ImportFileItem,
  type ImportSourceProfile,
} from '../../services/evidence/evidenceImportService';
import { Modal } from '../ui/Modal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';
import { EvidenceCategoryBadge } from './EvidenceStatusBadges';
import { captureOfflineEvidence } from '../../services/offline/offlineSyncCoordinator';
import { emitOfflineQueueChanged } from '../offline/OfflineStatusBar';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { createVittoreOfflineAdapters } from '../../demo/demoAdapters';

interface EvidenceImportCenterProps {
  open: boolean;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  canSuggestMatching: boolean;
  onClose: () => void;
  onBatchComplete: (importedCount: number) => void;
}

type ImportStage = 'select' | 'analyzing' | 'review' | 'importing' | 'results';

const CATEGORY_OPTIONS = (Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map(
  (key) => ({
    value: key,
    label: EVIDENCE_CATEGORY_LABELS[key],
  })
);

export const EvidenceImportCenter: React.FC<EvidenceImportCenterProps> = ({
  open,
  workspaceId,
  actorUid,
  actorName,
  canSuggestMatching,
  onClose,
  onBatchComplete,
}) => {
  const [stage, setStage] = useState<ImportStage>('select');
  const [sourceProfile, setSourceProfile] = useState<ImportSourceProfile>('generic_business');
  const [queue, setQueue] = useState<ImportFileItem[]>([]);
  const [activeAnalysisIdx, setActiveAnalysisIdx] = useState(0);
  const [activeImportIdx, setActiveImportIdx] = useState(0);
  const [overallImportProgress, setOverallImportProgress] = useState(0);
  const [expandedItemId, setExpandedItemId] = useState<string | null>(null);
  const [reconcilingItemId, setReconcilingItemId] = useState<string | null>(null);
  const [offlineStageMessage, setOfflineStageMessage] = useState<string | null>(null);
  const [stagingOffline, setStagingOffline] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelTaskRef = useRef<(() => void) | null>(null);
  const cancelRequestedRef = useRef(false);
  const isMountedRef = useRef(true);

  useEffect(() => {
    isMountedRef.current = true;
    return () => {
      isMountedRef.current = false;
      cancelRequestedRef.current = true;
      if (cancelTaskRef.current) {
        cancelTaskRef.current();
      }
    };
  }, []);

  // Reset state when modal is opened
  useEffect(() => {
    if (open) {
      setStage('select');
      setQueue([]);
      setActiveAnalysisIdx(0);
      setActiveImportIdx(0);
      setOverallImportProgress(0);
      setExpandedItemId(null);
      setReconcilingItemId(null);
      setOfflineStageMessage(null);
      setStagingOffline(false);
      cancelRequestedRef.current = false;
      cancelTaskRef.current = null;
    }
  }, [open]);

  // Handle file additions
  const handleAddFiles = (files: FileList | File[]) => {
    const rawFiles = Array.from(files);
    if (rawFiles.length === 0) return;

    setQueue((prev) => {
      const remainingSlots = Math.max(0, MAX_IMPORT_FILES_PER_BATCH - prev.length);
      const filesToAdd = rawFiles.slice(0, remainingSlots);
      const newItems = filesToAdd.map((f) => createImportQueueItem(f, sourceProfile));
      return [...prev, ...newItems];
    });

    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  const handleRemoveItem = (id: string) => {
    setQueue((prev) => prev.filter((i) => i.id !== id));
  };

  const handleClearQueue = () => {
    setQueue([]);
  };

  // Drag and drop handlers
  const [isDragging, setIsDragging] = useState(false);
  const handleDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(true);
  };
  const handleDragLeave = () => {
    setIsDragging(false);
  };
  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    if (e.dataTransfer.files) {
      handleAddFiles(e.dataTransfer.files);
    }
  };

  // Stage 2: Execute local analysis sequentially for all queued items
  const startLocalAnalysis = useCallback(async () => {
    if (queue.length === 0) return;
    setStage('analyzing');
    setActiveAnalysisIdx(0);

    const updatedQueue = [...queue];

    for (let i = 0; i < updatedQueue.length; i++) {
      if (!isMountedRef.current) return;
      setActiveAnalysisIdx(i);

      const item = updatedQueue[i];
      if (item.validationError) {
        item.status = 'failed';
        item.errorMessage = item.validationError;
        continue;
      }

      item.status = 'analyzing';
      setQueue([...updatedQueue]);

      try {
        // 1. Compute preflight SHA-256 hash locally from bytes
        const buffer = await item.file.arrayBuffer();
        const hashRes = await computeSha256Hex(buffer);
        item.preflightSha256 = hashRes.sha256;

        // 2. Intra-batch duplicate check
        const isIntraBatchDuplicate = updatedQueue
          .slice(0, i)
          .some((prevItem) => prevItem.preflightSha256 && prevItem.preflightSha256 === hashRes.sha256);

        if (isIntraBatchDuplicate) {
          item.duplicateInfo = {
            isDuplicate: true,
            duplicateOfFileName: 'Another file in this import batch with identical bytes',
          };
          item.status = 'duplicate';
          item.approvedForImport = false;
        } else if (hashRes.sha256) {
          // 3. Workspace duplicate check in Firestore
          const dupInfo = await checkWorkspaceDuplicate(workspaceId, hashRes.sha256);
          item.duplicateInfo = dupInfo;
          if (dupInfo.isDuplicate) {
            item.status = 'duplicate';
            item.approvedForImport = false;
          }
        }

        // 4. Content analysis (CSV rows, TXT messages, or searchable PDF text)
        const analysis = await analyzeEvidenceFileLocally(item.file, item.sourceProfile);
        item.extractedTextSummary = analysis.summaryText;
        item.extractedCategory = analysis.suggestedCategory;
        item.categoryReason = analysis.categoryReason;
        item.userCategory = analysis.suggestedCategory;
        item.extractedDescription = analysis.suggestedDescription;
        item.userDescription = analysis.suggestedDescription;
        item.extractedDocumentDate = analysis.suggestedDate;
        item.userDocumentDate = analysis.suggestedDate || '';
        item.extractedIdentifiers = analysis.suggestedIdentifiers;
        item.userIdentifiers = { ...analysis.suggestedIdentifiers };
        item.ambiguousFields = analysis.ambiguousFields;
        item.partialExtractionWarning = analysis.partialWarning;
        item.isScannedPdf = analysis.isScannedPdf;

        if (item.status !== 'duplicate') {
          item.status = 'ready_for_review';
          item.approvedForImport = true;
        }
      } catch (err) {
        item.status = 'failed';
        item.errorMessage = err instanceof Error ? err.message : 'Local file inspection failed.';
      }

      setQueue([...updatedQueue]);
    }

    if (isMountedRef.current) {
      setStage('review');
      // Auto-expand the first item for easy inspection
      if (updatedQueue.length > 0) {
        setExpandedItemId(updatedQueue[0].id);
      }
    }
  }, [queue, workspaceId]);

  // Stage 3 Review helpers
  const handleUpdateItem = (
    id: string,
    patch: Partial<
      Pick<
        ImportFileItem,
        | 'userCategory'
        | 'userDescription'
        | 'userDocumentDate'
        | 'userIdentifiers'
        | 'approvedForImport'
        | 'overrideDuplicate'
      >
    >
  ) => {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.id !== id) return item;
        const updated = { ...item, ...patch };
        if (patch.overrideDuplicate !== undefined) {
          updated.approvedForImport = patch.overrideDuplicate;
        }
        return updated;
      })
    );
  };

  const handleApproveAll = (approve: boolean) => {
    setQueue((prev) =>
      prev.map((item) => {
        if (item.status === 'failed') return item;
        if (item.duplicateInfo?.isDuplicate && !item.overrideDuplicate) {
          return { ...item, approvedForImport: false };
        }
        return { ...item, approvedForImport: approve };
      })
    );
  };

  // Stage 4: Sequential import processing via established File Gateway
  const startImportExecution = async () => {
    setStage('importing');
    cancelRequestedRef.current = false;
    setActiveImportIdx(0);
    setOverallImportProgress(0);

    const approvedItems = queue.filter(
      (item) => item.approvedForImport && item.status !== 'failed' && item.status !== 'outcome_unknown'
    );
    if (approvedItems.length === 0) {
      setStage('results');
      return;
    }

    const totalApproved = approvedItems.length;
    let completedCount = 0;

    for (let i = 0; i < approvedItems.length; i++) {
      if (!isMountedRef.current) break;

      if (cancelRequestedRef.current) {
        const remainingIds = new Set(approvedItems.slice(i).map((item) => item.id));
        setQueue((prev) =>
          prev.map((it) =>
            remainingIds.has(it.id)
              ? {
                  ...it,
                  status: 'cancelled',
                  errorMessage: 'Import cancelled before upload started.',
                  retryEligible: true,
                }
              : it
          )
        );
        break;
      }

      const currentItem = approvedItems[i];
      setActiveImportIdx(i);

      // Update status to uploading
      setQueue((prev) =>
        prev.map((it) =>
          it.id === currentItem.id
            ? { ...it, status: 'uploading', uploadProgress: 10, uploadStage: 'uploading' }
            : it
        )
      );

      const finalItem = await executeSingleImportItem({
        item: currentItem,
        workspaceId,
        actorUid,
        actorName,
        canSuggestMatching,
        onProgress: (pct, uploadStage) => {
          if (!isMountedRef.current) return;
          setQueue((prev) =>
            prev.map((it) =>
              it.id === currentItem.id ? { ...it, uploadProgress: pct, uploadStage } : it
            )
          );
        },
        onTaskCreated: (cancelFn) => {
          cancelTaskRef.current = cancelFn;
        },
      });

      cancelTaskRef.current = null;

      if (isMountedRef.current) {
        setQueue((prev) => prev.map((it) => (it.id === currentItem.id ? finalItem : it)));
      }

      completedCount += 1;
      if (isMountedRef.current) {
        setOverallImportProgress(Math.round((completedCount / totalApproved) * 100));
      }
    }

    if (isMountedRef.current) {
      setStage('results');
    }
  };

  const handleCancelImport = () => {
    cancelRequestedRef.current = true;
    if (cancelTaskRef.current) {
      cancelTaskRef.current();
    }
  };

  // Reconcile an unknown-outcome item against workspace Firestore records before allowing retry
  const handleReconcileUnknownItem = async (item: ImportFileItem) => {
    if (item.status !== 'outcome_unknown') return;
    setReconcilingItemId(item.id);
    setQueue((prev) =>
      prev.map((it) => (it.id === item.id ? { ...it, reconciliationState: 'reconciling' } : it))
    );

    const resolved = await reconcileAndResolveImportItem({
      item,
      workspaceId,
      actorUid,
      actorName,
      canSuggestMatching,
    });

    if (isMountedRef.current) {
      setQueue((prev) => prev.map((it) => (it.id === item.id ? resolved : it)));
      setReconcilingItemId(null);
    }
  };

  // Explicitly allow manual retry after reconciliation failed and operator confirmed
  const handleConfirmManualRetryUnknown = (itemId: string) => {
    setQueue((prev) =>
      prev.map((it) => (it.id === itemId ? allowManualRetryOnUnknownItem(it, true) : it))
    );
    setStage('review');
  };

  const handleStageApprovedOffline = async () => {
    const approvedItems = queue.filter(
      (item) => item.approvedForImport && item.status !== 'failed' && item.status !== 'outcome_unknown'
    );
    if (approvedItems.length === 0) return;

    setStagingOffline(true);
    setOfflineStageMessage(null);
    let stagedCount = 0;

    try {
      const demoMode = isDemoWorkspace(workspaceId);
      const demoAdapters = demoMode ? createVittoreOfflineAdapters() : null;
      for (const item of approvedItems) {
        await captureOfflineEvidence(
          {
            ownerUid: actorUid,
            ownerEmail: '',
            actorName,
            workspaceId,
            workspaceName: demoMode ? 'VITTORE (Demo)' : 'Workspace',
            canUpload: true,
            file: item.file,
            captureMode: 'batch_import',
            category: item.userCategory,
            description: item.userDescription || item.file.name,
            documentDate: item.userDocumentDate,
            referenceIdentifiers: item.userIdentifiers,
          },
          demoAdapters ? { storage: demoAdapters.storageAdapter } : undefined
        );
        stagedCount += 1;
      }
      emitOfflineQueueChanged();
      setOfflineStageMessage(
        demoMode
          ? `Saved ${stagedCount} file(s) to your isolated VITTORE demo Offline Sync Queue. Visit Offline Sync to inspect or sync.`
          : `Saved ${stagedCount} file(s) to your local Offline Sync Queue in IndexedDB. Visit Offline Sync to sync when connected.`
      );
    } catch (err) {
      setOfflineStageMessage(
        err instanceof Error ? err.message : 'Unable to save selected files to offline queue.'
      );
    } finally {
      setStagingOffline(false);
    }
  };

  // Retry only definitively failed or cancelled items (never outcome_unknown)
  const handleRetryFailed = () => {
    setQueue((prev) =>
      prev.map((item) =>
        (item.status === 'failed' || item.status === 'cancelled') && item.retryEligible
          ? { ...item, status: 'ready_for_review', approvedForImport: true, errorMessage: undefined }
          : item
      )
    );
    setStage('review');
  };

  // Close and refresh vault
  const handleFinishAndClose = () => {
    const successCount = queue.filter(
      (it) => it.status === 'completed' || it.status === 'uploaded'
    ).length;
    onBatchComplete(successCount);
    onClose();
  };

  // Statistics for results stage
  const totalItemsCount = queue.length;
  const successfulCount = queue.filter(
    (it) => it.status === 'completed' || it.status === 'uploaded'
  ).length;
  const skippedDuplicatesCount = queue.filter(
    (it) => it.duplicateInfo?.isDuplicate && !it.overrideDuplicate
  ).length;
  const unknownOutcomeCount = queue.filter((it) => it.status === 'outcome_unknown').length;
  const failedCount = queue.filter(
    (it) => it.status === 'failed' || it.status === 'cancelled'
  ).length;
  const retryableFailedCount = queue.filter(
    (it) => (it.status === 'failed' || it.status === 'cancelled') && it.retryEligible
  ).length;
  const totalSuggestionsCount = queue.reduce(
    (acc, it) => acc + (it.matchingSuggestions?.length || 0),
    0
  );

  const selectedProfileMeta = IMPORT_SOURCE_PROFILES[sourceProfile];
  const approvedCount = queue.filter((i) => i.approvedForImport).length;

  return (
    <Modal
      open={open}
      onClose={() => {
        if (stage === 'importing') {
          handleCancelImport();
        }
        onClose();
      }}
      title="Evidence Import Center"
    >
      <div className="space-y-6">
        {/* Stage Progress Tracker */}
        <div className="border-b border-neutral-border pb-3">
          <nav aria-label="Import steps" className="flex items-center justify-between text-xs">
            <div className="flex items-center gap-1 sm:gap-2">
              <span
                className={`font-medium ${
                  stage === 'select' ? 'text-ink font-semibold' : 'text-slate'
                }`}
              >
                1. Select & Source
              </span>
              <ChevronRight className="h-3 w-3 text-slate" aria-hidden="true" />
              <span
                className={`font-medium ${
                  stage === 'analyzing' ? 'text-ink font-semibold' : 'text-slate'
                }`}
              >
                2. Analysis
              </span>
              <ChevronRight className="h-3 w-3 text-slate" aria-hidden="true" />
              <span
                className={`font-medium ${
                  stage === 'review' ? 'text-ink font-semibold' : 'text-slate'
                }`}
              >
                3. Review ({queue.length})
              </span>
              <ChevronRight className="h-3 w-3 text-slate" aria-hidden="true" />
              <span
                className={`font-medium ${
                  stage === 'importing' ? 'text-ink font-semibold' : 'text-slate'
                }`}
              >
                4. Import
              </span>
              <ChevronRight className="h-3 w-3 text-slate" aria-hidden="true" />
              <span
                className={`font-medium ${
                  stage === 'results' ? 'text-ink font-semibold' : 'text-slate'
                }`}
              >
                5. Results
              </span>
            </div>
            <span className="hidden sm:inline font-mono text-[11px] text-slate">
              Local-First · Zero Paid APIs
            </span>
          </nav>
        </div>

        {/* ============================================================== */}
        {/* STAGE 1: SELECT SOURCE AND FILES                               */}
        {/* ============================================================== */}
        {stage === 'select' && (
          <div className="space-y-5">
            {/* Source Profile Selector */}
            <div className="space-y-2">
              <label
                htmlFor="import-source-profile-select"
                className="block text-xs font-semibold uppercase tracking-wider text-slate"
              >
                Source Profile (Parsing Hints)
              </label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
                {(Object.keys(IMPORT_SOURCE_PROFILES) as ImportSourceProfile[]).map((profKey) => {
                  const prof = IMPORT_SOURCE_PROFILES[profKey];
                  const isSelected = sourceProfile === profKey;
                  return (
                    <button
                      key={profKey}
                      type="button"
                      onClick={() => setSourceProfile(profKey)}
                      className={`text-left p-3 rounded-[4px] border transition-colors ${
                        isSelected
                          ? 'border-ink bg-ivory shadow-xs ring-1 ring-ink'
                          : 'border-neutral-border bg-white hover:bg-ivory-elevated'
                      }`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-xs text-ink">{prof.label}</span>
                        {isSelected && <Check className="h-3.5 w-3.5 text-ink" aria-hidden="true" />}
                      </div>
                      <p className="mt-1 text-[11px] text-slate line-clamp-2 leading-relaxed">
                        {prof.description}
                      </p>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Educational Source Guidance Box */}
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3.5 flex items-start gap-3 text-xs text-slate">
              <Info className="h-4 w-4 mt-0.5 shrink-0 text-brass-text" aria-hidden="true" />
              <div className="space-y-1">
                <span className="font-semibold text-ink">
                  {selectedProfileMeta.label} Guidance:
                </span>
                <p className="leading-relaxed">{selectedProfileMeta.exportGuidance}</p>
                <p className="text-[11px] text-slate">
                  Accepted formats: {selectedProfileMeta.recommendedFormats.join(', ')} · Maximum{' '}
                  {MAX_EVIDENCE_FILE_LABEL} per file · Up to {MAX_IMPORT_FILES_PER_BATCH} files per
                  batch.
                </p>
              </div>
            </div>

            {/* Drop Zone */}
            <div
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              onClick={() => fileInputRef.current?.click()}
              className={`border-2 border-dashed rounded-[6px] p-6 text-center cursor-pointer transition-colors ${
                isDragging
                  ? 'border-ink bg-ivory'
                  : 'border-neutral-border hover:border-slate bg-white'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv"
                onChange={(e) => e.target.files && handleAddFiles(e.target.files)}
                className="hidden"
              />
              <UploadCloud className="mx-auto h-8 w-8 text-brass-text mb-2" aria-hidden="true" />
              <div className="text-xs font-semibold text-ink">
                Click or drag & drop files here to add to queue
              </div>
              <p className="mt-1 text-[11px] text-slate">
                PDF, CSV, TXT, JPG, PNG, WEBP (Max {MAX_EVIDENCE_FILE_LABEL} each)
              </p>
            </div>

            {/* Queued Files List */}
            {queue.length > 0 && (
              <div className="space-y-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-ink">
                    Selected Files ({queue.length} of {MAX_IMPORT_FILES_PER_BATCH})
                  </span>
                  <button
                    type="button"
                    onClick={handleClearQueue}
                    className="text-slate hover:text-ink text-xs underline cursor-pointer"
                  >
                    Clear queue
                  </button>
                </div>

                <ul className="divide-y divide-neutral-border border border-neutral-border rounded-[4px] max-h-56 overflow-y-auto bg-white text-xs">
                  {queue.map((item) => (
                    <li
                      key={item.id}
                      className="px-3.5 py-2 flex items-center justify-between gap-3 hover:bg-ivory-elevated"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <FileText
                          className="h-4 w-4 text-brass-text shrink-0"
                          aria-hidden="true"
                        />
                        <span className="truncate font-medium text-ink">{item.file.name}</span>
                        <span className="font-mono text-[11px] text-slate shrink-0">
                          {formatFileSize(item.file.size)}
                        </span>
                        {item.validationError && (
                          <span className="rounded bg-rose-50 border border-rose-200 px-1.5 py-0.5 text-[10px] text-rose-700">
                            {item.validationError}
                          </span>
                        )}
                      </div>
                      <button
                        type="button"
                        onClick={() => handleRemoveItem(item.id)}
                        className="text-slate hover:text-rose-600 p-1 cursor-pointer"
                        title="Remove file"
                        aria-label={`Remove ${item.file.name}`}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* Action Bar */}
            <div className="flex items-center justify-end gap-3 pt-2 border-t border-neutral-border">
              <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
              <PrimaryButton
                disabled={queue.length === 0}
                onClick={() => void startLocalAnalysis()}
              >
                Inspect Files Locally
                <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              </PrimaryButton>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STAGE 2: LOCAL ANALYSIS                                        */}
        {/* ============================================================== */}
        {stage === 'analyzing' && (
          <div className="py-10 text-center space-y-4">
            <Loader2 className="mx-auto h-8 w-8 text-brass-text animate-spin" aria-hidden="true" />
            <div className="space-y-1">
              <h3 className="font-display text-base font-semibold text-ink">
                Analyzing Files in Browser
              </h3>
              <p className="text-xs text-slate">
                Processing file {activeAnalysisIdx + 1} of {queue.length}:{' '}
                <span className="font-medium text-ink">
                  {queue[activeAnalysisIdx]?.file.name}
                </span>
              </p>
            </div>
            <p className="text-[11px] text-slate max-w-md mx-auto leading-relaxed">
              Evaluating local preflight SHA-256, extracting text layers, parsing structured
              identifiers, and screening for workspace duplicate records.
            </p>
          </div>
        )}

        {/* ============================================================== */}
        {/* STAGE 3: REVIEW AND APPROVAL                                   */}
        {/* ============================================================== */}
        {stage === 'review' && (
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 text-xs bg-ivory p-3 rounded-[4px] border border-neutral-border">
              <div>
                <span className="font-semibold text-ink">
                  Review & Approve ({approvedCount} of {queue.length} approved)
                </span>
                <p className="text-[11px] text-slate mt-0.5">
                  Verify or modify suggested categories and reference identifiers before import.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <SecondaryButton size="sm" onClick={() => handleApproveAll(true)}>
                  Approve All
                </SecondaryButton>
                <SecondaryButton size="sm" onClick={() => handleApproveAll(false)}>
                  Deselect All
                </SecondaryButton>
              </div>
            </div>

            {/* Review Items Accordion / Cards */}
            <div className="space-y-3 max-h-[500px] overflow-y-auto pr-1">
              {queue.map((item, idx) => {
                const isExpanded = expandedItemId === item.id;
                const hasDuplicate = item.duplicateInfo?.isDuplicate;
                const hasAmbiguity = Object.keys(item.ambiguousFields).length > 0;

                return (
                  <div
                    key={item.id}
                    className={`rounded-[4px] border transition-colors ${
                      item.approvedForImport
                        ? 'border-neutral-border bg-white'
                        : 'border-neutral-border bg-neutral-50 opacity-90'
                    }`}
                  >
                    {/* Header Strip */}
                    <div className="p-3.5 flex flex-wrap items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <input
                          type="checkbox"
                          checked={item.approvedForImport}
                          onChange={(e) =>
                            handleUpdateItem(item.id, { approvedForImport: e.target.checked })
                          }
                          className="rounded border-neutral-border text-ink focus:ring-ink"
                          aria-label={`Approve ${item.file.name}`}
                        />
                        <FileText
                          className="h-4 w-4 text-brass-text shrink-0"
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-medium text-xs text-ink truncate">
                              {item.file.name}
                            </span>
                            <span className="font-mono text-[11px] text-slate">
                              ({formatFileSize(item.file.size)})
                            </span>
                            <EvidenceCategoryBadge category={item.userCategory} />
                            {hasDuplicate && (
                              <span className="rounded bg-amber-50 border border-amber-200 px-1.5 py-0.5 text-[10px] text-amber-800 font-medium">
                                Duplicate Detected
                              </span>
                            )}
                            {item.isScannedPdf && (
                              <span className="rounded bg-sky-50 border border-sky-200 px-1.5 py-0.5 text-[10px] text-sky-800 font-medium">
                                Scanned PDF
                              </span>
                            )}
                          </div>
                          <div className="text-[11px] text-slate mt-0.5">
                            {item.categoryReason}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => setExpandedItemId(isExpanded ? null : item.id)}
                          className="flex items-center gap-1 text-xs text-slate hover:text-ink cursor-pointer px-2 py-1 rounded"
                        >
                          <span>{isExpanded ? 'Collapse' : 'Edit details'}</span>
                          <ChevronDown
                            className={`h-3.5 w-3.5 transition-transform ${
                              isExpanded ? 'rotate-180' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      </div>
                    </div>

                    {/* Duplicate Warning Banner */}
                    {hasDuplicate && (
                      <div className="mx-3.5 mb-3 p-2.5 rounded bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-start justify-between gap-3">
                        <div className="flex items-start gap-2">
                          <AlertTriangle className="h-4 w-4 text-amber-700 shrink-0 mt-0.5" aria-hidden="true" />
                          <div>
                            <span className="font-semibold">Matching SHA-256 already stored:</span>{' '}
                            {item.duplicateInfo?.duplicateOfFileName} (uploaded{' '}
                            {item.duplicateInfo?.duplicateOfUploadedAt?.slice(0, 10) || 'previously'}).
                            Skipping by default.
                          </div>
                        </div>
                        <label className="flex items-center gap-1.5 shrink-0 font-medium cursor-pointer text-amber-950">
                          <input
                            type="checkbox"
                            checked={item.overrideDuplicate}
                            onChange={(e) =>
                              handleUpdateItem(item.id, {
                                overrideDuplicate: e.target.checked,
                              })
                            }
                            className="rounded border-amber-300 text-amber-700"
                          />
                          Import anyway
                        </label>
                      </div>
                    )}

                    {/* Partial Warning */}
                    {item.partialExtractionWarning && (
                      <div className="mx-3.5 mb-3 p-2.5 rounded bg-sky-50 border border-sky-200 text-xs text-sky-900 flex items-center gap-2">
                        <Info className="h-4 w-4 text-sky-700 shrink-0" aria-hidden="true" />
                        <span>{item.partialExtractionWarning}</span>
                      </div>
                    )}

                    {/* Expanded Detail Editor */}
                    {isExpanded && (
                      <div className="p-3.5 border-t border-neutral-border bg-ivory space-y-4 text-xs">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                          <Select
                            label="Category"
                            value={item.userCategory}
                            onChange={(e) =>
                              handleUpdateItem(item.id, {
                                userCategory: e.target.value as EvidenceCategory,
                              })
                            }
                            options={CATEGORY_OPTIONS}
                          />
                          <TextInput
                            label="Document Date (YYYY-MM-DD)"
                            placeholder="YYYY-MM-DD"
                            value={item.userDocumentDate || ''}
                            onChange={(e) =>
                              handleUpdateItem(item.id, { userDocumentDate: e.target.value })
                            }
                          />
                        </div>

                        <TextAreaInput
                          label="Description"
                          rows={2}
                          value={item.userDescription}
                          onChange={(e) =>
                            handleUpdateItem(item.id, { userDescription: e.target.value })
                          }
                        />

                        {/* Extracted References Grid */}
                        <div className="space-y-2">
                          <span className="font-semibold text-slate uppercase tracking-wider text-[10px]">
                            Reference Identifiers
                          </span>
                          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                            <TextInput
                              label="Transaction Ref"
                              placeholder="e.g. TX-2026-001"
                              value={item.userIdentifiers.transactionReference || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    transactionReference: e.target.value.toUpperCase(),
                                  },
                                })
                              }
                            />
                            <TextInput
                              label="Order Ref"
                              placeholder="e.g. ORD-1002"
                              value={item.userIdentifiers.orderReference || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    orderReference: e.target.value,
                                  },
                                })
                              }
                            />
                            <TextInput
                              label="Invoice Number"
                              placeholder="e.g. INV-9004"
                              value={item.userIdentifiers.invoiceNumber || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    invoiceNumber: e.target.value,
                                  },
                                })
                              }
                            />
                            <TextInput
                              label="Payment Ref"
                              placeholder="e.g. PMT-5544"
                              value={item.userIdentifiers.paymentReference || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    paymentReference: e.target.value,
                                  },
                                })
                              }
                            />
                            <TextInput
                              label="Courier Tracking / AWB"
                              placeholder="e.g. AWB-998822"
                              value={item.userIdentifiers.courierTrackingNumber || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    courierTrackingNumber: e.target.value,
                                  },
                                })
                              }
                            />
                            <TextInput
                              label="Customer Name"
                              placeholder="Customer Name"
                              value={item.userIdentifiers.customerName || ''}
                              onChange={(e) =>
                                handleUpdateItem(item.id, {
                                  userIdentifiers: {
                                    ...item.userIdentifiers,
                                    customerName: e.target.value,
                                  },
                                })
                              }
                            />
                          </div>
                        </div>

                        {/* Ambiguity Suggestions */}
                        {hasAmbiguity && (
                          <div className="p-2.5 rounded bg-amber-50 border border-amber-200 text-[11px] text-amber-900 space-y-1">
                            <span className="font-semibold">Multiple candidates detected:</span>
                            {Object.entries(item.ambiguousFields).map(([fKey, vals]) => (
                              <div key={fKey} className="flex flex-wrap items-center gap-1.5">
                                <span className="font-mono text-slate">{fKey}:</span>
                                {vals.map((v) => (
                                  <button
                                    key={v}
                                    type="button"
                                    onClick={() =>
                                      handleUpdateItem(item.id, {
                                        userIdentifiers: {
                                          ...item.userIdentifiers,
                                          [fKey]: v,
                                        },
                                      })
                                    }
                                    className="px-1.5 py-0.5 rounded bg-white border border-amber-300 font-mono hover:bg-amber-100 cursor-pointer text-amber-950"
                                  >
                                    Use "{v}"
                                  </button>
                                ))}
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {offlineStageMessage && (
              <div className="p-3 rounded border border-emerald-200 bg-emerald-50 text-xs text-emerald-950">
                {offlineStageMessage}
              </div>
            )}

            {/* Review Action Bar */}
            <div className="flex flex-wrap items-center justify-between gap-2 pt-3 border-t border-neutral-border">
              <SecondaryButton onClick={() => setStage('select')}>
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Back to Selection
              </SecondaryButton>
              <div className="flex flex-wrap items-center gap-2">
                <SecondaryButton
                  disabled={approvedCount === 0 || stagingOffline}
                  onClick={() => void handleStageApprovedOffline()}
                >
                  {stagingOffline ? 'Saving Offline...' : `Queue ${approvedCount} Offline`}
                </SecondaryButton>
                <PrimaryButton
                  disabled={approvedCount === 0}
                  onClick={() => void startImportExecution()}
                >
                  Import {approvedCount} Approved File{approvedCount !== 1 ? 's' : ''}
                  <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                </PrimaryButton>
              </div>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STAGE 4: IMPORTING PROGRESS                                    */}
        {/* ============================================================== */}
        {stage === 'importing' && (
          <div className="py-8 space-y-6">
            <div className="text-center space-y-2">
              <h3 className="font-display text-base font-semibold text-ink">
                Importing Approved Evidence
              </h3>
              <p className="text-xs text-slate">
                Uploading sequentially to private workspace storage and registering SHA-256
                records.
              </p>
            </div>

            {/* Overall Progress Bar */}
            <div className="space-y-1.5 max-w-md mx-auto">
              <div className="flex justify-between text-xs text-slate">
                <span>Total Batch Progress</span>
                <span className="font-mono font-medium text-ink">
                  {overallImportProgress}% ({activeImportIdx + 1} of{' '}
                  {queue.filter((i) => i.approvedForImport).length})
                </span>
              </div>
              <div className="h-2 w-full bg-neutral-100 rounded-full overflow-hidden">
                <div
                  className="h-full bg-ink transition-all duration-300 ease-out"
                  style={{ width: `${overallImportProgress}%` }}
                />
              </div>
            </div>

            {/* Current Item Card */}
            <div className="max-w-md mx-auto rounded border border-neutral-border p-3.5 bg-ivory text-xs space-y-2">
              <div className="flex items-center justify-between">
                <span className="font-medium text-ink truncate">
                  {queue.filter((i) => i.approvedForImport)[activeImportIdx]?.file.name}
                </span>
                <span className="font-mono text-[11px] text-slate">
                  {queue.filter((i) => i.approvedForImport)[activeImportIdx]?.uploadStage}
                </span>
              </div>
              <div className="h-1.5 w-full bg-neutral-200 rounded-full overflow-hidden">
                <div
                  className="h-full bg-brass-text transition-all duration-200"
                  style={{
                    width: `${
                      queue.filter((i) => i.approvedForImport)[activeImportIdx]?.uploadProgress || 0
                    }%`,
                  }}
                />
              </div>
            </div>

            <div className="text-center pt-2">
              <SecondaryButton size="sm" onClick={handleCancelImport}>
                Cancel Remaining Imports
              </SecondaryButton>
            </div>
          </div>
        )}

        {/* ============================================================== */}
        {/* STAGE 5: RESULTS & SUMMARY                                     */}
        {/* ============================================================== */}
        {stage === 'results' && (
          <div className="space-y-5">
            {/* KPI Cards */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="p-3 rounded border border-neutral-border bg-white">
                <div className="text-[11px] text-slate">Total Queued</div>
                <div className="text-xl font-bold font-display text-ink mt-1 font-tabular">
                  {totalItemsCount}
                </div>
              </div>
              <div className="p-3 rounded border border-emerald-200 bg-emerald-50 text-emerald-950">
                <div className="text-[11px] text-emerald-800">Successfully Stored</div>
                <div className="text-xl font-bold font-display mt-1 font-tabular">
                  {successfulCount}
                </div>
              </div>
              <div className="p-3 rounded border border-amber-200 bg-amber-50 text-amber-950">
                <div className="text-[11px] text-amber-800">
                  {unknownOutcomeCount > 0 ? 'Unconfirmed Outcome' : 'Duplicates Skipped'}
                </div>
                <div className="text-xl font-bold font-display mt-1 font-tabular">
                  {unknownOutcomeCount > 0 ? unknownOutcomeCount : skippedDuplicatesCount}
                </div>
              </div>
              <div className="p-3 rounded border border-rose-200 bg-rose-50 text-rose-950">
                <div className="text-[11px] text-rose-800">Failed / Cancelled</div>
                <div className="text-xl font-bold font-display mt-1 font-tabular">{failedCount}</div>
              </div>
            </div>

            {unknownOutcomeCount > 0 && (
              <div className="p-3.5 rounded border border-amber-300 bg-amber-50 text-amber-950 text-xs space-y-1">
                <div className="font-semibold flex items-center gap-1.5">
                  <HelpCircle className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
                  Unconfirmed Server Outcomes ({unknownOutcomeCount})
                </div>
                <p>
                  One or more uploads were interrupted or timed out after dispatch. Automatic retry is
                  disabled to prevent duplicate evidence records. Verify server status before retrying.
                </p>
              </div>
            )}

            {/* Matching Candidates Found Banner */}
            {totalSuggestionsCount > 0 && (
              <div className="p-3.5 rounded border border-brass-border bg-ivory text-xs flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <GitCompareArrows className="h-4 w-4 text-brass-text shrink-0" aria-hidden="true" />
                  <span>
                    <strong className="text-ink">{totalSuggestionsCount}</strong> deterministic
                    transaction matching suggestion{totalSuggestionsCount !== 1 ? 's' : ''} were
                    generated and are ready for operator confirmation.
                  </span>
                </div>
              </div>
            )}

            {/* Results List */}
            <div className="space-y-2 max-h-64 overflow-y-auto text-xs border border-neutral-border rounded-[4px] p-2 bg-white">
              {queue.map((item) => {
                const isSuccess = item.status === 'completed' || item.status === 'uploaded';
                const isUnknown = item.status === 'outcome_unknown';
                const isSkipped =
                  !item.approvedForImport || (item.duplicateInfo?.isDuplicate && !item.overrideDuplicate);

                return (
                  <div
                    key={item.id}
                    className="p-2 flex flex-col gap-2 border-b border-neutral-border last:border-b-0"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2.5 min-w-0">
                        {isSuccess ? (
                          <CheckCircle2 className="h-4 w-4 text-emerald-600 shrink-0" aria-hidden="true" />
                        ) : isUnknown || isSkipped ? (
                          <AlertCircle className="h-4 w-4 text-amber-600 shrink-0" aria-hidden="true" />
                        ) : (
                          <AlertTriangle className="h-4 w-4 text-rose-600 shrink-0" aria-hidden="true" />
                        )}
                        <span className="font-medium text-ink truncate">{item.file.name}</span>
                        <span className="font-mono text-[10px] text-slate">
                          ({formatFileSize(item.file.size)})
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        {isSuccess && (
                          <span className="font-mono text-[11px] text-emerald-700">
                            {item.reconciliationState === 'found_on_server'
                              ? 'Verified on server · '
                              : ''}
                            {item.uploadedRecord?.sha256?.slice(0, 8)}... stored
                          </span>
                        )}
                        {isSkipped && !isSuccess && !isUnknown && (
                          <span className="text-[11px] text-amber-700">Skipped (Duplicate)</span>
                        )}
                        {isUnknown && (
                          <span className="text-[11px] font-medium text-amber-800">
                            Outcome Unknown
                          </span>
                        )}
                        {(item.status === 'failed' || item.status === 'cancelled') && (
                          <span className="text-[11px] text-rose-700 truncate max-w-[200px]">
                            {item.errorMessage || 'Failed'}
                          </span>
                        )}
                      </div>
                    </div>

                    {isUnknown && (
                      <div className="pl-6 flex flex-wrap items-center justify-between gap-2 text-[11px] text-amber-900 bg-amber-50/70 p-2 rounded border border-amber-200">
                        <span className="flex-1 min-w-[200px]">
                          {item.reconciliationError || item.errorMessage}
                        </span>
                        <div className="flex items-center gap-2">
                          <SecondaryButton
                            size="sm"
                            loading={reconcilingItemId === item.id}
                            onClick={() => void handleReconcileUnknownItem(item)}
                          >
                            <RefreshCw className="h-3 w-3" aria-hidden="true" />
                            Check Server Status
                          </SecondaryButton>
                          {item.reconciliationState === 'reconciliation_failed' && (
                            <SecondaryButton
                              size="sm"
                              onClick={() => handleConfirmManualRetryUnknown(item.id)}
                            >
                              Allow Manual Retry Anyway
                            </SecondaryButton>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>

            {/* Results Action Bar */}
            <div className="flex items-center justify-between pt-3 border-t border-neutral-border">
              {retryableFailedCount > 0 ? (
                <SecondaryButton size="sm" onClick={handleRetryFailed}>
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry Failed Items
                </SecondaryButton>
              ) : (
                <div />
              )}
              <PrimaryButton onClick={handleFinishAndClose}>
                View Evidence in Vault
              </PrimaryButton>
            </div>
          </div>
        )}
      </div>
    </Modal>
  );
};
