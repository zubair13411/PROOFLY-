import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerSrc from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  AlertTriangle,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileSearch,
  FileWarning,
  History,
  Lock,
  Plus,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  SquareDashedMousePointer,
  Trash2,
  XCircle,
} from 'lucide-react';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  CustomRedactionRule,
  DetectionReviewStatus,
  NormalizedBBox,
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  SensitiveCategory,
} from '../../types/redaction';
import { formatFileSize } from '../../utils/evidenceValidation';
import { validateCustomRulePattern } from '../../utils/redactionDetector';
import {
  generateRedactionClientRequestId,
  type RedactionWorkspaceAdapter,
} from '../../services/evidence/redactionService';
import {
  EvidenceArtifactOriginBadge,
  RedactionVerificationBadge,
} from './EvidenceStatusBadges';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { useToast } from '../ui/Toast';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerSrc;

interface PrivacyRedactionWorkspaceProps {
  adapter: RedactionWorkspaceAdapter;
  evidenceList: EvidenceRecord[];
  initialEvidenceId?: string;
  onEvidenceCreated?: (derived: EvidenceRecord) => void;
  vaultHref?: string;
}

const CATEGORY_LABELS: Record<SensitiveCategory, string> = {
  personal: 'Personal (PII)',
  financial: 'Financial & Payment',
  business: 'Business-Sensitive',
  custom: 'Custom & Manual',
};

const METHOD_LABELS: Record<string, string> = {
  pattern: 'Pattern',
  checksum_luhn: 'Luhn Checksum',
  context_pattern: 'Context Match',
  custom_literal: 'Custom Literal',
  custom_regex: 'Custom Regex',
  manual_box: 'Manual Box',
  manual_text: 'Manual Text',
};

const REVIEW_BADGE: Record<DetectionReviewStatus, { label: string; cls: string }> = {
  pending_review: {
    label: 'Pending Review',
    cls: 'border-amber-300 bg-amber-50 text-amber-900',
  },
  approved: {
    label: 'Approved',
    cls: 'border-red-300 bg-red-50 text-red-900',
  },
  rejected: {
    label: 'Rejected (Keep)',
    cls: 'border-neutral-border bg-ivory text-slate',
  },
  manually_added: {
    label: 'Manual Region',
    cls: 'border-purple-300 bg-purple-50 text-purple-900',
  },
};

export const PrivacyRedactionWorkspace: React.FC<PrivacyRedactionWorkspaceProps> = ({
  adapter,
  evidenceList,
  initialEvidenceId,
  onEvidenceCreated,
  vaultHref = '/app/evidence',
}) => {
  const { notify } = useToast();

  const selectableOriginals = useMemo(
    () => evidenceList.filter((e) => !e.isArchived),
    [evidenceList]
  );

  const [selectedEvidenceId, setSelectedEvidenceId] = useState<string>(() => {
    if (initialEvidenceId && evidenceList.some((e) => e.id === initialEvidenceId)) {
      return initialEvidenceId;
    }
    return (
      evidenceList.find((e) => !e.isArchived && !e.isRedactedDerivative)?.id ??
      evidenceList[0]?.id ??
      ''
    );
  });

  const lastAppliedInitialIdRef = useRef<string | undefined>(initialEvidenceId);

  useEffect(() => {
    if (
      initialEvidenceId &&
      initialEvidenceId !== lastAppliedInitialIdRef.current &&
      evidenceList.some((e) => e.id === initialEvidenceId)
    ) {
      lastAppliedInitialIdRef.current = initialEvidenceId;
      setSelectedEvidenceId(initialEvidenceId);
    } else if (!selectedEvidenceId && evidenceList.length > 0) {
      setSelectedEvidenceId(
        evidenceList.find((e) => !e.isArchived && !e.isRedactedDerivative)?.id ??
          evidenceList[0].id
      );
    }
  }, [initialEvidenceId, evidenceList, selectedEvidenceId]);

  const selectedEvidence = useMemo(
    () => evidenceList.find((e) => e.id === selectedEvidenceId) ?? null,
    [evidenceList, selectedEvidenceId]
  );

  // Scan options
  const [enabledCategories, setEnabledCategories] = useState<SensitiveCategory[]>([
    'personal',
    'financial',
    'business',
    'custom',
  ]);
  const [customRules, setCustomRules] = useState<CustomRedactionRule[]>([
    {
      id: 'rule_secret_ref',
      label: 'Internal Reference Marker',
      mode: 'literal',
      pattern: 'SECRET-REF-7721',
      category: 'custom',
      enabled: true,
    },
  ]);
  const [newRuleLabel, setNewRuleLabel] = useState('');
  const [newRuleMode, setNewRuleMode] = useState<'literal' | 'regex'>('literal');
  const [newRulePattern, setNewRulePattern] = useState('');
  const [ruleError, setRuleError] = useState<string | null>(null);

  // Active job state
  const [jobsForEvidence, setJobsForEvidence] = useState<RedactionJobRecord[]>([]);
  const [activeJob, setActiveJob] = useState<RedactionJobRecord | null>(null);
  const [detections, setDetections] = useState<RedactionDetectionRecord[]>([]);
  const [planSummary, setPlanSummary] = useState<RedactionPlanSummary | null>(null);
  const [auditLogs, setAuditLogs] = useState<RedactionAuditRecord[]>([]);
  const [derivedEvidence, setDerivedEvidence] = useState<EvidenceRecord | null>(null);

  // Loading & errors
  const [isLoadingJobs, setIsLoadingJobs] = useState(false);
  const [isScanning, setIsScanning] = useState(false);
  const [isReviewing, setIsReviewing] = useState(false);
  const [isGenerating, setIsGenerating] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Viewer state
  const [currentPage, setCurrentPage] = useState(1);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [previewTextLines, setPreviewTextLines] = useState<string[] | null>(null);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [pdfRenderFailed, setPdfRenderFailed] = useState(false);
  const [isDrawingManualBox, setIsDrawingManualBox] = useState(false);
  const [manualBoxLabel, setManualBoxLabel] = useState('Manual Sensitive Region');
  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    endX: number;
    endY: number;
  } | null>(null);

  // Manual text & table filter
  const [manualTextTarget, setManualTextTarget] = useState('');
  const [manualTextLabel, setManualTextLabel] = useState('Manual Text Target');
  const [categoryFilter, setCategoryFilter] = useState<'all' | SensitiveCategory>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | DetectionReviewStatus>('all');
  const [selectedDetectionId, setSelectedDetectionId] = useState<string | null>(null);

  // Final confirmation
  const [confirmedPlan, setConfirmedPlan] = useState(false);
  const [derivativeDescription, setDerivativeDescription] = useState('');
  const [linkSameTransactions, setLinkSameTransactions] = useState(true);
  const [clientReqId, setClientReqId] = useState(() => generateRedactionClientRequestId());

  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const overlaySurfaceRef = useRef<HTMLDivElement | null>(null);

  // Load jobs whenever selected evidence changes
  useEffect(() => {
    let cancelled = false;
    setActiveJob(null);
    setDetections([]);
    setPlanSummary(null);
    setDerivedEvidence(null);
    setConfirmedPlan(false);
    setCurrentPage(1);
    setActionError(null);
    setClientReqId(generateRedactionClientRequestId());

    if (!selectedEvidenceId) return;

    (async () => {
      setIsLoadingJobs(true);
      try {
        const res = await adapter.listJobs(selectedEvidenceId);
        if (cancelled) return;
        setJobsForEvidence(res.jobs);
        setAuditLogs(res.auditLogs);
        if (res.jobs.length > 0) {
          const detail = await adapter.getJobDetail(res.jobs[0].id);
          if (cancelled) return;
          setActiveJob(detail.job);
          setDetections(detail.detections);
          setPlanSummary(detail.planSummary);
          setAuditLogs(detail.auditLogs);
          if (detail.job.derivedEvidenceId) {
            const matchDerived = evidenceList.find(
              (ev) => ev.id === detail.job.derivedEvidenceId
            );
            if (matchDerived) setDerivedEvidence(matchDerived);
          }
        }
      } catch (err) {
        if (!cancelled) {
          setActionError(err instanceof Error ? err.message : 'Unable to load redaction jobs.');
        }
      } finally {
        if (!cancelled) setIsLoadingJobs(false);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [selectedEvidenceId, adapter]);

  // Load document preview blob for selected evidence
  useEffect(() => {
    let cancelled = false;
    let createdObjectUrl: string | null = null;
    setPreviewBlob(null);
    setPreviewUrl(null);
    setPreviewTextLines(null);
    setPreviewError(null);
    setPdfRenderFailed(false);

    if (!selectedEvidence) return;

    (async () => {
      try {
        const blob = await adapter.loadPreviewBlob(selectedEvidence);
        if (cancelled) return;
        setPreviewBlob(blob);

        const ext = selectedEvidence.fileExtension.toLowerCase();
        if (ext === 'txt' || ext === 'csv') {
          const text = await blob.text();
          if (!cancelled) {
            setPreviewTextLines(text.replace(/\r\n/g, '\n').split('\n'));
          }
        } else if (ext !== 'pdf') {
          createdObjectUrl = URL.createObjectURL(blob);
          setPreviewUrl(createdObjectUrl);
        }
      } catch (err) {
        if (!cancelled) {
          setPreviewError(
            err instanceof Error ? err.message : 'Unable to load original file preview.'
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      const toRevoke = createdObjectUrl;
      if (toRevoke) {
        setTimeout(() => {
          URL.revokeObjectURL(toRevoke);
        }, 400);
      }
    };
  }, [selectedEvidence?.id, adapter]);

  // Render PDF page via pdfjs-dist when selected evidence is PDF
  useEffect(() => {
    let cancelled = false;
    if (
      !previewBlob ||
      !selectedEvidence ||
      selectedEvidence.fileExtension.toLowerCase() !== 'pdf' ||
      !pdfCanvasRef.current
    ) {
      return;
    }

    (async () => {
      try {
        setPdfRenderFailed(false);
        const ab = await previewBlob.arrayBuffer();
        const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(ab) });
        const pdf = await loadingTask.promise;
        if (cancelled) return;
        const safePage = Math.max(1, Math.min(currentPage, pdf.numPages));
        const page = await pdf.getPage(safePage);
        if (cancelled || !pdfCanvasRef.current) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const targetWidth = 680;
        const scale = targetWidth / Math.max(1, baseViewport.width);
        const viewport = page.getViewport({ scale });

        const canvas = pdfCanvasRef.current;
        canvas.width = Math.round(viewport.width);
        canvas.height = Math.round(viewport.height);
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          setPdfRenderFailed(true);
          return;
        }
        await page.render({ canvasContext: ctx, viewport, canvas }).promise;
      } catch {
        if (!cancelled) {
          setPdfRenderFailed(true);
        }
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [previewBlob, selectedEvidence?.id, currentPage]);

  const toggleCategory = (cat: SensitiveCategory) => {
    setEnabledCategories((prev) =>
      prev.includes(cat)
        ? prev.length > 1
          ? prev.filter((c) => c !== cat)
          : prev
        : [...prev, cat]
    );
  };

  const handleAddCustomRule = () => {
    setRuleError(null);
    const label = newRuleLabel.trim() || 'Custom Pattern';
    const check = validateCustomRulePattern({ mode: newRuleMode, pattern: newRulePattern });
    if (!check.valid) {
      setRuleError(check.reason ?? 'Invalid custom pattern.');
      return;
    }
    const nextRule: CustomRedactionRule = {
      id: `custom_${Date.now().toString(36)}`,
      label: label.slice(0, 80),
      mode: newRuleMode,
      pattern: newRulePattern.trim(),
      category: 'custom',
      enabled: true,
    };
    setCustomRules((prev) => [...prev, nextRule]);
    setNewRuleLabel('');
    setNewRulePattern('');
  };

  const handleRunScan = async () => {
    if (!selectedEvidence || isScanning) return;
    setActionError(null);
    setIsScanning(true);
    setConfirmedPlan(false);
    setDerivedEvidence(null);
    setClientReqId(generateRedactionClientRequestId());

    try {
      const res = await adapter.scanEvidence({
        evidenceId: selectedEvidence.id,
        enabledCategories,
        customRules,
      });
      setActiveJob(res.job);
      setDetections(res.detections);
      setPlanSummary(res.planSummary);
      setAuditLogs(res.auditLogs);
      setJobsForEvidence((prev) => [res.job, ...prev.filter((j) => j.id !== res.job.id)]);
      setCurrentPage(1);
      notify({
        variant: 'success',
        title: `Privacy scan complete (${res.detections.length} finding${res.detections.length === 1 ? '' : 's'})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Privacy scan failed.';
      setActionError(msg);
      notify({ variant: 'error', title: msg });
    } finally {
      setIsScanning(false);
    }
  };

  const handleSelectJob = async (jobId: string) => {
    setActionError(null);
    setConfirmedPlan(false);
    try {
      const detail = await adapter.getJobDetail(jobId);
      setActiveJob(detail.job);
      setDetections(detail.detections);
      setPlanSummary(detail.planSummary);
      setAuditLogs(detail.auditLogs);
      setCurrentPage(1);
      setDerivedEvidence(
        detail.job.derivedEvidenceId
          ? evidenceList.find((e) => e.id === detail.job.derivedEvidenceId) ?? null
          : null
      );
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Failed to load job details.');
    }
  };

  const runReviewAction = async (
    payload: Parameters<RedactionWorkspaceAdapter['reviewJob']>[0],
    toastMsg?: string
  ) => {
    if (!activeJob || isReviewing) return;
    setActionError(null);
    setIsReviewing(true);
    try {
      const res = await adapter.reviewJob(payload);
      setActiveJob(res.job);
      setDetections(res.detections);
      setPlanSummary(res.planSummary);
      setAuditLogs((prev) => [res.auditEntry, ...prev]);
      setJobsForEvidence((prev) => prev.map((j) => (j.id === res.job.id ? res.job : j)));
      if (toastMsg) {
        notify({ variant: 'info', title: toastMsg });
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to update redaction selection.';
      setActionError(msg);
      notify({ variant: 'error', title: msg });
    } finally {
      setIsReviewing(false);
    }
  };

  const handleAddManualText = async () => {
    if (!activeJob || !manualTextTarget.trim()) return;
    await runReviewAction(
      {
        jobId: activeJob.id,
        operation: 'add_manual_text',
        manualText: {
          targetText: manualTextTarget.trim(),
          label: manualTextLabel.trim() || 'Manual Text Redaction',
          category: 'custom',
        },
      },
      'Added manual text redaction target'
    );
    setManualTextTarget('');
  };

  const computeNormalizedPointer = (clientX: number, clientY: number) => {
    const surface = overlaySurfaceRef.current;
    if (!surface) return { x: 0, y: 0 };
    const rect = surface.getBoundingClientRect();
    const x = Math.max(0, Math.min(1, (clientX - rect.left) / Math.max(1, rect.width)));
    const y = Math.max(0, Math.min(1, (clientY - rect.top) / Math.max(1, rect.height)));
    return { x, y };
  };

  const handleSurfacePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingManualBox || !activeJob || activeJob.status === 'completed') return;
    e.preventDefault();
    const pt = computeNormalizedPointer(e.clientX, e.clientY);
    setDragBox({ startX: pt.x, startY: pt.y, endX: pt.x, endY: pt.y });
  };

  const handleSurfacePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!dragBox) return;
    const pt = computeNormalizedPointer(e.clientX, e.clientY);
    setDragBox((prev) => (prev ? { ...prev, endX: pt.x, endY: pt.y } : null));
  };

  const handleSurfacePointerUp = async () => {
    if (!dragBox || !activeJob) return;
    const x = Math.min(dragBox.startX, dragBox.endX);
    const y = Math.min(dragBox.startY, dragBox.endY);
    const width = Math.abs(dragBox.endX - dragBox.startX);
    const height = Math.abs(dragBox.endY - dragBox.startY);
    setDragBox(null);

    if (width < 0.015 || height < 0.015) {
      return;
    }
    const bbox: NormalizedBBox = {
      x: Number(x.toFixed(4)),
      y: Number(y.toFixed(4)),
      width: Number(Math.max(0.015, Math.min(1 - x, width)).toFixed(4)),
      height: Number(Math.max(0.015, Math.min(1 - y, height)).toFixed(4)),
    };
    setIsDrawingManualBox(false);
    await runReviewAction(
      {
        jobId: activeJob.id,
        operation: 'add_manual_box',
        manualBox: {
          pageNumber: currentPage,
          bbox,
          label: manualBoxLabel.trim() || 'Manual Redaction Box',
          category: 'custom',
        },
      },
      `Added manual redaction box on page ${currentPage}`
    );
  };

  const handleGenerateDerivative = async () => {
    if (!activeJob || !confirmedPlan || isGenerating) return;
    setActionError(null);
    setIsGenerating(true);
    try {
      const res = await adapter.generateDerivative({
        jobId: activeJob.id,
        confirmed: true,
        clientRequestId: clientReqId,
        description: derivativeDescription.trim() || undefined,
        linkSameTransactions,
      });
      setActiveJob(res.job);
      setDerivedEvidence(res.derivedEvidence);
      if (res.auditEntry) {
        setAuditLogs((prev) => [res.auditEntry!, ...prev]);
      }
      setJobsForEvidence((prev) => prev.map((j) => (j.id === res.job.id ? res.job : j)));
      onEvidenceCreated?.(res.derivedEvidence);
      notify({
        variant: 'success',
        title: `Verified redacted derivative created (${res.derivedEvidence.originalFileName})`,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Redacted derivative generation failed.';
      setActionError(msg);
      notify({ variant: 'error', title: msg });
    } finally {
      setIsGenerating(false);
    }
  };

  const handleDownloadEvidence = async (ev: EvidenceRecord) => {
    try {
      const blob = await adapter.downloadEvidenceBlob(ev);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = ev.safeFileName || ev.originalFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } catch (err) {
      notify({
        variant: 'error',
        title: err instanceof Error ? err.message : 'Download failed.',
      });
    }
  };

  const visibleDetections = useMemo(() => {
    return detections.filter((d) => {
      if (categoryFilter !== 'all' && d.category !== categoryFilter) return false;
      if (statusFilter !== 'all' && d.reviewStatus !== statusFilter) return false;
      return true;
    });
  }, [detections, categoryFilter, statusFilter]);

  const currentPageBoxes = useMemo(
    () => detections.filter((d) => d.pageNumber === currentPage && d.bbox),
    [detections, currentPage]
  );

  const isJobSealed = activeJob?.status === 'completed' && Boolean(activeJob?.derivedEvidenceId);
  const willRedactCount = planSummary?.willRedactCount ?? 0;
  const canGenerateNow =
    Boolean(activeJob) &&
    !isJobSealed &&
    adapter.canApprove &&
    willRedactCount > 0 &&
    confirmedPlan &&
    !isGenerating;

  const isVisualDoc =
    selectedEvidence &&
    ['pdf', 'png', 'jpg', 'jpeg', 'webp'].includes(
      selectedEvidence.fileExtension.toLowerCase()
    );

  return (
    <div className="space-y-6">
      {/* Top Privacy Guarantee & Scope Banner */}
      <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-3">
            <Lock className="h-5 w-5 text-brass-text shrink-0 mt-0.5" aria-hidden="true" />
            <div className="space-y-1 text-xs text-slate max-w-3xl">
              <div className="font-semibold text-ink">
                Irreversible Derivative Privacy Redaction — Local & Server-Enforced
              </div>
              <p className="leading-relaxed">
                All document text extraction, OCR, and sensitive-data detection execute directly inside
                PROOFLY with zero third-party AI or external APIs. Original evidence bytes and
                historical Merkle snapshots stay strictly untouched while approved items are permanently
                removed into a separate <span className="font-mono font-semibold text-ink">REDACTED DERIVATIVE</span>.
              </p>
            </div>
          </div>
          {!adapter.canApprove && (
            <div className="rounded-[4px] border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-medium text-amber-950">
              Read/Scan role: only Analyst, Manager, Admin, or Owner may finalize derivatives.
            </div>
          )}
        </div>
      </div>

      {/* Step 1: Evidence Selection & Scan Configuration */}
      <section className="rounded-[6px] border border-neutral-border bg-white p-5 shadow-xs space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-border/70 pb-3">
          <div>
            <h2 className="font-display text-base font-semibold text-ink">
              1. Select Evidence & Detection Scope
            </h2>
            <p className="text-xs text-slate">
              Choose an evidence artifact to inspect for personal, financial, business-sensitive, or custom targets.
            </p>
          </div>
          {selectedEvidence && (
            <div className="flex flex-wrap items-center gap-2">
              <EvidenceArtifactOriginBadge
                isRedactedDerivative={selectedEvidence.isRedactedDerivative}
                redactionVersion={selectedEvidence.redactionVersion ?? undefined}
              />
              <RedactionVerificationBadge
                status={selectedEvidence.redactionVerificationStatus}
              />
            </div>
          )}
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
          <div className="lg:col-span-6 space-y-3">
            <div>
              <label
                htmlFor="redaction-evidence-select"
                className="block text-[11px] font-semibold uppercase tracking-wide text-slate mb-1"
              >
                Target Evidence File
              </label>
              <select
                id="redaction-evidence-select"
                data-testid="redaction-evidence-select"
                value={selectedEvidenceId}
                onChange={(e) => setSelectedEvidenceId(e.target.value)}
                className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-3 py-2 text-xs text-ink focus:border-ink focus:bg-white focus:outline-none"
              >
                {selectableOriginals.length === 0 ? (
                  <option value="">No active evidence files in workspace</option>
                ) : (
                  selectableOriginals.map((ev) => (
                    <option key={ev.id} value={ev.id}>
                      {ev.originalFileName} ({ev.fileExtension.toUpperCase()} · {formatFileSize(ev.fileSizeBytes)})
                      {ev.isRedactedDerivative ? ' [Redacted Derivative]' : ' [Original]'}
                    </option>
                  ))
                )}
              </select>
            </div>

            {selectedEvidence && (
              <div className="rounded-[4px] border border-neutral-border bg-ivory/60 p-3 text-xs space-y-1.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink break-all">
                    {selectedEvidence.originalFileName}
                  </span>
                  <span className="font-mono text-[10px] text-slate">
                    {formatFileSize(selectedEvidence.fileSizeBytes)} · {selectedEvidence.fileExtension.toUpperCase()}
                  </span>
                </div>
                <div className="font-mono text-[10px] text-slate break-all">
                  SHA-256: {selectedEvidence.sha256 || 'Not recorded'}
                </div>
                {selectedEvidence.isRedactedDerivative && (
                  <div className="mt-1 rounded-[3px] border border-blue-200 bg-blue-50 px-2.5 py-1.5 text-[11px] text-blue-950">
                    This item is a redacted derivative of original evidence{' '}
                    <span className="font-mono font-semibold">
                      {selectedEvidence.originalEvidenceId}
                    </span>
                    . You can still run an additional verification scan on it if needed.
                  </div>
                )}
              </div>
            )}

            {/* Category checkboxes */}
            <div>
              <div className="text-[11px] font-semibold uppercase tracking-wide text-slate mb-1.5">
                Sensitive Categories to Detect
              </div>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(CATEGORY_LABELS) as SensitiveCategory[]).map((cat) => {
                  const checked = enabledCategories.includes(cat);
                  return (
                    <label
                      key={cat}
                      className={`flex items-center gap-2 rounded-[4px] border px-2.5 py-1.5 text-xs cursor-pointer transition-colors ${
                        checked
                          ? 'border-ink bg-ink/5 text-ink font-medium'
                          : 'border-neutral-border bg-white text-slate'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleCategory(cat)}
                        className="accent-ink"
                      />
                      <span>{CATEGORY_LABELS[cat]}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Custom Rule Builder & Trigger */}
          <div className="lg:col-span-6 space-y-3">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-slate">
              Custom Rules (Literal or ReDoS-Safe Regex)
            </div>
            <div className="rounded-[4px] border border-neutral-border bg-ivory/60 p-3 space-y-2.5">
              <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                <input
                  type="text"
                  value={newRuleLabel}
                  onChange={(e) => setNewRuleLabel(e.target.value)}
                  placeholder="Rule label (e.g., Partner API Key)"
                  aria-label="Custom rule label"
                  className="sm:col-span-4 rounded-[4px] border border-neutral-border bg-white px-2.5 py-1.5 text-xs text-ink"
                />
                <select
                  value={newRuleMode}
                  onChange={(e) => setNewRuleMode(e.target.value as 'literal' | 'regex')}
                  aria-label="Custom rule mode"
                  className="sm:col-span-3 rounded-[4px] border border-neutral-border bg-white px-2 py-1.5 text-xs text-ink"
                >
                  <option value="literal">Exact Literal</option>
                  <option value="regex">Regex</option>
                </select>
                <input
                  type="text"
                  value={newRulePattern}
                  onChange={(e) => setNewRulePattern(e.target.value)}
                  placeholder="Pattern (min 2 chars)"
                  aria-label="Custom rule pattern"
                  className="sm:col-span-4 rounded-[4px] border border-neutral-border bg-white px-2.5 py-1.5 font-mono text-xs text-ink"
                />
                <button
                  type="button"
                  onClick={handleAddCustomRule}
                  aria-label="Add custom rule"
                  className="sm:col-span-1 inline-flex items-center justify-center rounded-[4px] border border-ink bg-ink px-2 py-1.5 text-xs font-medium text-ivory hover:bg-charcoal cursor-pointer"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
              {ruleError && (
                <div className="text-[11px] text-red-700 font-medium">{ruleError}</div>
              )}

              {customRules.length > 0 && (
                <ul className="space-y-1 max-h-28 overflow-y-auto">
                  {customRules.map((rule) => (
                    <li
                      key={rule.id}
                      className="flex items-center justify-between gap-2 rounded-[3px] border border-neutral-border bg-white px-2.5 py-1 text-[11px]"
                    >
                      <label className="flex items-center gap-2 min-w-0 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={rule.enabled}
                          onChange={() =>
                            setCustomRules((prev) =>
                              prev.map((r) =>
                                r.id === rule.id ? { ...r, enabled: !r.enabled } : r
                              )
                            )
                          }
                          className="accent-ink"
                        />
                        <span className="font-medium text-ink truncate">{rule.label}</span>
                        <span className="font-mono text-[10px] text-slate uppercase">
                          [{rule.mode}]
                        </span>
                      </label>
                      <button
                        type="button"
                        onClick={() =>
                          setCustomRules((prev) => prev.filter((r) => r.id !== rule.id))
                        }
                        aria-label={`Remove custom rule ${rule.label}`}
                        className="text-slate hover:text-red-700 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <div className="text-[11px] text-slate">
                {jobsForEvidence.length > 0 ? (
                  <span>
                    {jobsForEvidence.length} scan job{jobsForEvidence.length === 1 ? '' : 's'} on
                    file
                  </span>
                ) : (
                  <span>No privacy scan run on this artifact yet.</span>
                )}
              </div>
              <PrimaryButton
                type="button"
                data-testid="run-privacy-scan-btn"
                onClick={handleRunScan}
                disabled={!selectedEvidence || !adapter.canScan || isScanning}
              >
                <FileSearch className={`h-4 w-4 mr-1.5 ${isScanning ? 'animate-pulse' : ''}`} />
                {isScanning ? 'Scanning Locally...' : activeJob ? 'Run New Scan' : 'Run Privacy Scan'}
              </PrimaryButton>
            </div>
          </div>
        </div>

        {/* Job History Switcher */}
        {jobsForEvidence.length > 1 && (
          <div className="pt-2 border-t border-neutral-border/70 flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate">Previous Scans:</span>
            {jobsForEvidence.map((j) => (
              <button
                key={j.id}
                type="button"
                onClick={() => void handleSelectJob(j.id)}
                className={`rounded-[3px] border px-2.5 py-1 font-mono text-[11px] cursor-pointer ${
                  activeJob?.id === j.id
                    ? 'border-ink bg-ink text-ivory'
                    : 'border-neutral-border bg-ivory text-ink hover:bg-white'
                }`}
              >
                {j.id.slice(0, 14)} · {j.status}
              </button>
            ))}
          </div>
        )}
      </section>

      {actionError && (
        <div
          role="alert"
          className="rounded-[6px] border border-red-300 bg-red-50 p-4 text-xs text-red-900 flex items-start gap-2.5"
        >
          <ShieldAlert className="h-4 w-4 text-red-700 shrink-0 mt-0.5" />
          <div>{actionError}</div>
        </div>
      )}

      {isLoadingJobs && (
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
          <RefreshCw className="h-5 w-5 animate-spin mx-auto mb-2 text-ink" />
          Loading privacy scan records...
        </div>
      )}

      {/* Active Job Dashboard */}
      {activeJob && (
        <>
          {/* Warnings / Limitations Banner */}
          {(activeJob.warnings.length > 0 || activeJob.scanCompleteness === 'partial') && (
            <div className="rounded-[6px] border border-amber-300 bg-amber-50 p-4 text-xs text-amber-950 space-y-1.5">
              <div className="flex items-center gap-2 font-semibold">
                <FileWarning className="h-4 w-4 text-amber-800 shrink-0" />
                <span>
                  Scan Coverage & OCR Notice ({activeJob.scanCompleteness.toUpperCase()} · OCR:{' '}
                  {activeJob.ocrStatus})
                </span>
              </div>
              <ul className="list-disc pl-5 space-y-0.5">
                {activeJob.warnings.map((w, idx) => (
                  <li key={idx}>{w}</li>
                ))}
              </ul>
            </div>
          )}

          {/* Category & Review Summary Cards */}
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-slate">Total Findings</div>
              <div
                data-testid="metric-total-detections"
                className="mt-1 font-display text-xl font-bold text-ink"
              >
                {activeJob.categoryCounts.total}
              </div>
            </div>
            <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-slate">Personal</div>
              <div className="mt-1 font-display text-xl font-bold text-ink">
                {activeJob.categoryCounts.personal}
              </div>
            </div>
            <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-slate">Financial</div>
              <div className="mt-1 font-display text-xl font-bold text-ink">
                {activeJob.categoryCounts.financial}
              </div>
            </div>
            <div className="rounded-[6px] border border-neutral-border bg-white p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-slate">Business / Custom</div>
              <div className="mt-1 font-display text-xl font-bold text-ink">
                {activeJob.categoryCounts.business + activeJob.categoryCounts.custom}
              </div>
            </div>
            <div className="rounded-[6px] border border-red-200 bg-red-50/50 p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-red-900">Will Redact</div>
              <div
                data-testid="metric-will-redact"
                className="mt-1 font-display text-xl font-bold text-red-950"
              >
                {willRedactCount}
              </div>
            </div>
            <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-3.5 shadow-xs">
              <div className="text-[11px] font-medium text-slate">Rejected (Keep)</div>
              <div
                data-testid="metric-rejected-count"
                className="mt-1 font-display text-xl font-bold text-slate"
              >
                {activeJob.reviewCounts.rejected}
              </div>
            </div>
          </div>

          {/* Sealed Derivative Result Card */}
          {isJobSealed && (
            <section
              data-testid="sealed-derivative-card"
              className="rounded-[6px] border-2 border-[#7EB698] bg-[#EFF8F3] p-5 shadow-xs space-y-4"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <ShieldCheck className="h-5 w-5 text-[#134E2E]" />
                    <h3 className="font-display text-base font-bold text-[#0F3D24]">
                      Verified Redacted Derivative Created
                    </h3>
                    <EvidenceArtifactOriginBadge
                      isRedactedDerivative
                      redactionVersion={activeJob.redactionVersion ?? 1}
                    />
                    <RedactionVerificationBadge status={activeJob.verificationStatus} />
                  </div>
                  <p className="text-xs text-[#1B4D32]">
                    {activeJob.verificationSummary ||
                      'Post-write verification confirmed approved sensitive items are absent from the derived artifact.'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {derivedEvidence && (
                    <PrimaryButton
                      type="button"
                      size="sm"
                      data-testid="download-redacted-btn"
                      onClick={() => void handleDownloadEvidence(derivedEvidence)}
                    >
                      <Download className="h-3.5 w-3.5 mr-1.5" />
                      Download Redacted Derivative
                    </PrimaryButton>
                  )}
                  <Link
                    to={vaultHref}
                    className="inline-flex h-8 items-center rounded-[4px] border border-[#134E2E]/30 bg-white px-3 text-xs font-medium text-[#134E2E] hover:bg-ivory"
                  >
                    Open Evidence Vault
                  </Link>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[11px]">
                <div className="rounded-[4px] border border-[#9EC5B2] bg-white p-3 space-y-1">
                  <div className="font-semibold text-ink uppercase font-mono text-[10px]">
                    Original Evidence (Unchanged & Preserved)
                  </div>
                  <div className="text-slate truncate">{activeJob.originalFileName}</div>
                  <div className="font-mono text-[10px] text-ink break-all">
                    SHA-256: {activeJob.originalSha256}
                  </div>
                </div>
                <div className="rounded-[4px] border border-[#9EC5B2] bg-white p-3 space-y-1">
                  <div className="font-semibold text-[#134E2E] uppercase font-mono text-[10px]">
                    Redacted Derivative (ID: {activeJob.derivedEvidenceId})
                  </div>
                  <div className="text-slate truncate">{activeJob.derivedFileName}</div>
                  <div className="font-mono text-[10px] text-ink break-all">
                    SHA-256: {activeJob.derivedSha256}
                  </div>
                </div>
              </div>

              {activeJob.strippedMetadataFields.length > 0 && (
                <div className="text-[11px] text-[#1B4D32]">
                  <span className="font-semibold">Stripped Metadata & Embedded Containers: </span>
                  <span className="font-mono">
                    {activeJob.strippedMetadataFields.join(', ')}
                  </span>
                </div>
              )}
            </section>
          )}

          {/* Page-Aware Document Viewer + Manual Box / Text Tools */}
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* Left: Document Preview & Overlay Canvas */}
            <section className="xl:col-span-6 rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border/70 pb-2.5">
                <div className="flex items-center gap-2">
                  <Eye className="h-4 w-4 text-brass-text" />
                  <h3 className="font-display text-sm font-semibold text-ink">
                    2. Page Inspection & Redaction Overlay
                  </h3>
                </div>

                {activeJob.pageCount > 1 && (
                  <div className="flex items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                      disabled={currentPage <= 1}
                      aria-label="Previous page"
                      className="rounded-[3px] border border-neutral-border p-1 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronLeft className="h-3.5 w-3.5" />
                    </button>
                    <span className="font-mono text-[11px] px-1">
                      Page {currentPage} / {activeJob.pageCount}
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setCurrentPage((p) => Math.min(activeJob.pageCount, p + 1))
                      }
                      disabled={currentPage >= activeJob.pageCount}
                      aria-label="Next page"
                      className="rounded-[3px] border border-neutral-border p-1 disabled:opacity-40 cursor-pointer"
                    >
                      <ChevronRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                )}
              </div>

              {/* Manual Box Draw Toolbar */}
              {!isJobSealed && adapter.canScan && isVisualDoc && (
                <div className="flex flex-wrap items-center gap-2 rounded-[4px] border border-neutral-border bg-ivory/70 p-2.5 text-xs">
                  <input
                    type="text"
                    value={manualBoxLabel}
                    onChange={(e) => setManualBoxLabel(e.target.value)}
                    placeholder="Manual box label"
                    aria-label="Manual redaction box label"
                    className="flex-1 min-w-[140px] rounded-[4px] border border-neutral-border bg-white px-2.5 py-1 text-xs text-ink"
                  />
                  <button
                    type="button"
                    data-testid="toggle-draw-box-btn"
                    onClick={() => setIsDrawingManualBox((v) => !v)}
                    className={`inline-flex items-center gap-1.5 rounded-[4px] border px-2.5 py-1 text-xs font-medium cursor-pointer ${
                      isDrawingManualBox
                        ? 'border-purple-700 bg-purple-700 text-white'
                        : 'border-neutral-border bg-white text-ink hover:bg-ivory'
                    }`}
                  >
                    <SquareDashedMousePointer className="h-3.5 w-3.5" />
                    {isDrawingManualBox ? 'Drag on Document to Place Box' : 'Draw Manual Box'}
                  </button>
                </div>
              )}

              {/* Preview Surface */}
              {previewError ? (
                <div className="rounded-[4px] border border-dashed border-neutral-border bg-ivory p-6 text-center text-xs text-slate">
                  <AlertTriangle className="h-5 w-5 text-amber-700 mx-auto mb-1.5" />
                  {previewError}
                </div>
              ) : selectedEvidence &&
                ['txt', 'csv'].includes(selectedEvidence.fileExtension.toLowerCase()) ? (
                <div className="rounded-[4px] border border-neutral-border bg-[#171A1F] text-[#E6E2D8] font-mono text-[11px] max-h-[460px] overflow-auto">
                  {previewTextLines ? (
                    <div className="divide-y divide-white/5">
                      {previewTextLines.map((line, idx) => {
                        const lineNum = idx + 1;
                        const lineDets = detections.filter((d) => d.lineNumber === lineNum);
                        const hasApproved = lineDets.some(
                          (d) =>
                            d.reviewStatus === 'approved' ||
                            d.reviewStatus === 'manually_added'
                        );
                        return (
                          <div
                            key={lineNum}
                            className={`flex items-start gap-2 px-3 py-1.5 ${
                              hasApproved
                                ? 'bg-red-950/40'
                                : lineDets.length > 0
                                  ? 'bg-amber-950/30'
                                  : ''
                            }`}
                          >
                            <span className="w-7 shrink-0 text-right text-white/40 select-none">
                              {lineNum}
                            </span>
                            <span className="flex-1 whitespace-pre-wrap break-all">{line || ' '}</span>
                            {lineDets.length > 0 && (
                              <span className="shrink-0 rounded-[2px] border border-white/20 px-1.5 py-0.5 text-[9px] text-amber-200">
                                {lineDets.length} match{lineDets.length > 1 ? 'es' : ''}
                              </span>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-6 text-center text-white/60">Loading text lines...</div>
                  )}
                </div>
              ) : (
                <div
                  ref={overlaySurfaceRef}
                  data-testid="document-preview-surface"
                  onPointerDown={handleSurfacePointerDown}
                  onPointerMove={handleSurfacePointerMove}
                  onPointerUp={() => void handleSurfacePointerUp()}
                  className={`relative rounded-[4px] border border-neutral-border bg-ivory overflow-hidden select-none ${
                    isDrawingManualBox ? 'cursor-crosshair ring-2 ring-purple-500' : ''
                  }`}
                >
                  {selectedEvidence?.fileExtension.toLowerCase() === 'pdf' ? (
                    pdfRenderFailed ? (
                      <div className="aspect-[612/792] w-full bg-white p-6 text-xs text-slate flex flex-col justify-between">
                        <div>
                          <div className="font-mono text-[10px] uppercase text-slate">
                            PDF Coordinate Plane (Page {currentPage})
                          </div>
                          <p className="mt-1">
                            Canvas rasterizer unavailable in this environment; normalized redaction
                            bounding boxes remain accurately positioned below.
                          </p>
                        </div>
                      </div>
                    ) : (
                      <canvas
                        ref={pdfCanvasRef}
                        className="block w-full h-auto bg-white"
                      />
                    )
                  ) : previewUrl ? (
                    <img
                      src={previewUrl}
                      alt={`Original preview for ${selectedEvidence?.originalFileName}`}
                      className="block w-full h-auto object-contain bg-white"
                      draggable={false}
                    />
                  ) : (
                    <div className="p-12 text-center text-xs text-slate">
                      Loading visual document preview...
                    </div>
                  )}

                  {/* Normalized Detection Bounding Boxes */}
                  <div className="pointer-events-none absolute inset-0">
                    {currentPageBoxes.map((det) => {
                      if (!det.bbox) return null;
                      const isSelected = selectedDetectionId === det.id;
                      const boxCls =
                        det.reviewStatus === 'approved'
                          ? 'border-2 border-red-700 bg-red-600/30'
                          : det.reviewStatus === 'manually_added'
                            ? 'border-2 border-purple-700 bg-purple-600/35'
                            : det.reviewStatus === 'rejected'
                              ? 'border border-dashed border-slate/50 bg-transparent opacity-45'
                              : 'border-2 border-amber-500 bg-amber-400/20';

                      return (
                        <button
                          key={det.id}
                          type="button"
                          onClick={(ev) => {
                            ev.stopPropagation();
                            setSelectedDetectionId(det.id);
                          }}
                          title={`${det.ruleLabel}: ${det.maskedPreview} (${det.reviewStatus})`}
                          style={{
                            left: `${det.bbox.x * 100}%`,
                            top: `${det.bbox.y * 100}%`,
                            width: `${det.bbox.width * 100}%`,
                            height: `${det.bbox.height * 100}%`,
                          }}
                          className={`pointer-events-auto absolute rounded-[2px] transition-all cursor-pointer ${boxCls} ${
                            isSelected ? 'ring-2 ring-ink ring-offset-1' : ''
                          }`}
                        >
                          <span className="sr-only">
                            {det.ruleLabel} {det.maskedPreview}
                          </span>
                        </button>
                      );
                    })}

                    {/* Live Manual Drag Box Preview */}
                    {dragBox && (
                      <div
                        style={{
                          left: `${Math.min(dragBox.startX, dragBox.endX) * 100}%`,
                          top: `${Math.min(dragBox.startY, dragBox.endY) * 100}%`,
                          width: `${Math.abs(dragBox.endX - dragBox.startX) * 100}%`,
                          height: `${Math.abs(dragBox.endY - dragBox.startY) * 100}%`,
                        }}
                        className="absolute border-2 border-dashed border-purple-700 bg-purple-500/25"
                      />
                    )}
                  </div>
                </div>
              )}

              {/* Add Manual Text Target Bar */}
              {!isJobSealed && adapter.canScan && (
                <div className="rounded-[4px] border border-neutral-border bg-ivory/70 p-3 space-y-2">
                  <div className="text-[11px] font-semibold text-ink">
                    Add Manual Text Redaction Target
                  </div>
                  <div className="flex flex-wrap gap-2">
                    <input
                      type="text"
                      value={manualTextTarget}
                      onChange={(e) => setManualTextTarget(e.target.value)}
                      placeholder="Exact text to redact (e.g., ORD-884210)"
                      aria-label="Manual text to redact"
                      className="flex-1 min-w-[160px] rounded-[4px] border border-neutral-border bg-white px-2.5 py-1.5 text-xs text-ink"
                    />
                    <input
                      type="text"
                      value={manualTextLabel}
                      onChange={(e) => setManualTextLabel(e.target.value)}
                      placeholder="Label"
                      aria-label="Manual text target label"
                      className="w-36 rounded-[4px] border border-neutral-border bg-white px-2.5 py-1.5 text-xs text-ink"
                    />
                    <SecondaryButton
                      type="button"
                      size="sm"
                      onClick={() => void handleAddManualText()}
                      disabled={!manualTextTarget.trim() || isReviewing}
                    >
                      <Plus className="h-3.5 w-3.5 mr-1" />
                      Add Target
                    </SecondaryButton>
                  </div>
                </div>
              )}
            </section>

            {/* Right: Detections Review Table + Final Plan */}
            <section className="xl:col-span-6 space-y-4">
              <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border/70 pb-2.5">
                  <div>
                    <h3 className="font-display text-sm font-semibold text-ink">
                      3. Human Review & Approval ({detections.length})
                    </h3>
                    <p className="text-[11px] text-slate">
                      Values are masked automatically. Only approved and manual items are redacted.
                    </p>
                  </div>

                  {!isJobSealed && detections.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      {adapter.canApprove && (
                        <SecondaryButton
                          type="button"
                          size="sm"
                          data-testid="bulk-approve-btn"
                          disabled={isReviewing}
                          onClick={() =>
                            void runReviewAction(
                              {
                                jobId: activeJob.id,
                                operation: 'bulk_approve',
                                ...(categoryFilter !== 'all'
                                  ? { categoryFilter }
                                  : {}),
                              },
                              'Approved matching findings'
                            )
                          }
                        >
                          <CheckCircle2 className="h-3.5 w-3.5 mr-1 text-red-700" />
                          Approve All
                        </SecondaryButton>
                      )}
                      {adapter.canScan && (
                        <SecondaryButton
                          type="button"
                          size="sm"
                          data-testid="bulk-reject-btn"
                          disabled={isReviewing}
                          onClick={() =>
                            void runReviewAction(
                              {
                                jobId: activeJob.id,
                                operation: 'bulk_reject',
                                ...(categoryFilter !== 'all'
                                  ? { categoryFilter }
                                  : {}),
                              },
                              'Rejected matching findings'
                            )
                          }
                        >
                          <XCircle className="h-3.5 w-3.5 mr-1" />
                          Reject All
                        </SecondaryButton>
                      )}
                    </div>
                  )}
                </div>

                {/* Filters */}
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    value={categoryFilter}
                    onChange={(e) =>
                      setCategoryFilter(e.target.value as 'all' | SensitiveCategory)
                    }
                    aria-label="Filter detections by category"
                    className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="all">All Categories</option>
                    <option value="personal">Personal</option>
                    <option value="financial">Financial</option>
                    <option value="business">Business</option>
                    <option value="custom">Custom / Manual</option>
                  </select>
                  <select
                    value={statusFilter}
                    onChange={(e) =>
                      setStatusFilter(e.target.value as 'all' | DetectionReviewStatus)
                    }
                    aria-label="Filter detections by review status"
                    className="rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink"
                  >
                    <option value="all">All Review States</option>
                    <option value="pending_review">Pending Review</option>
                    <option value="approved">Approved</option>
                    <option value="manually_added">Manual Region</option>
                    <option value="rejected">Rejected</option>
                  </select>
                </div>

                {/* Detections List */}
                {visibleDetections.length === 0 ? (
                  <div className="rounded-[4px] border border-dashed border-neutral-border bg-ivory/60 p-6 text-center text-xs text-slate">
                    No sensitive detections match your active filters. You may add a manual redaction
                    box or text target on the left.
                  </div>
                ) : (
                  <div className="max-h-[400px] overflow-y-auto divide-y divide-neutral-border/70 rounded-[4px] border border-neutral-border">
                    {visibleDetections.map((det) => {
                      const badge = REVIEW_BADGE[det.reviewStatus];
                      const isSel = selectedDetectionId === det.id;
                      return (
                        <div
                          key={det.id}
                          data-testid={`detection-row-${det.id}`}
                          onClick={() => {
                            setSelectedDetectionId(det.id);
                            if (det.pageNumber !== currentPage) setCurrentPage(det.pageNumber);
                          }}
                          className={`p-3 text-xs space-y-1.5 transition-colors cursor-pointer ${
                            isSel ? 'bg-ivory' : 'bg-white hover:bg-ivory/40'
                          }`}
                        >
                          <div className="flex flex-wrap items-start justify-between gap-2">
                            <div className="min-w-0 space-y-0.5">
                              <div className="flex flex-wrap items-center gap-1.5">
                                <span className="font-semibold text-ink">{det.ruleLabel}</span>
                                <span className="font-mono text-[10px] uppercase text-brass-text">
                                  {det.category}
                                </span>
                                <span className="rounded-[2px] border border-neutral-border bg-ivory px-1.5 py-0.5 font-mono text-[9px] text-slate">
                                  {METHOD_LABELS[det.detectionMethod] ?? det.detectionMethod}
                                </span>
                                {det.validationStatus === 'luhn_valid' && (
                                  <span className="rounded-[2px] border border-emerald-300 bg-emerald-50 px-1.5 py-0.5 font-mono text-[9px] font-semibold text-emerald-900">
                                    Luhn Valid
                                  </span>
                                )}
                              </div>
                              <div className="font-mono text-[11px] font-medium text-ink">
                                Preview: {det.maskedPreview}
                              </div>
                            </div>

                            <span
                              className={`rounded-[3px] border px-2 py-0.5 font-mono text-[10px] font-semibold shrink-0 ${badge.cls}`}
                            >
                              {badge.label}
                            </span>
                          </div>

                          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate">
                            <span>
                              Page {det.pageNumber}
                              {det.lineNumber ? ` · Line ${det.lineNumber}` : ''} · Confidence{' '}
                              {Math.round(det.confidence * 100)}%
                            </span>

                            {!isJobSealed && (
                              <div
                                className="flex items-center gap-1.5"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {det.reviewStatus === 'manually_added' ? (
                                  adapter.canScan && (
                                    <button
                                      type="button"
                                      disabled={isReviewing}
                                      onClick={() =>
                                        void runReviewAction(
                                          {
                                            jobId: activeJob.id,
                                            operation: 'remove_manual',
                                            detectionIds: [det.id],
                                          },
                                          'Removed manual redaction region'
                                        )
                                      }
                                      className="inline-flex items-center gap-1 rounded-[3px] border border-red-300 bg-white px-2 py-0.5 text-[11px] text-red-800 hover:bg-red-50 cursor-pointer"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                      Remove
                                    </button>
                                  )
                                ) : (
                                  <>
                                    {adapter.canApprove && det.reviewStatus !== 'approved' && (
                                      <button
                                        type="button"
                                        data-testid={`approve-det-${det.id}`}
                                        disabled={isReviewing}
                                        onClick={() =>
                                          void runReviewAction({
                                            jobId: activeJob.id,
                                            operation: 'approve_detection',
                                            detectionIds: [det.id],
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-[3px] border border-red-300 bg-red-50 px-2 py-0.5 text-[11px] font-medium text-red-900 hover:bg-red-100 cursor-pointer"
                                      >
                                        Approve Redact
                                      </button>
                                    )}
                                    {adapter.canScan && det.reviewStatus !== 'rejected' && (
                                      <button
                                        type="button"
                                        data-testid={`reject-det-${det.id}`}
                                        disabled={isReviewing}
                                        onClick={() =>
                                          void runReviewAction({
                                            jobId: activeJob.id,
                                            operation: 'reject_detection',
                                            detectionIds: [det.id],
                                          })
                                        }
                                        className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2 py-0.5 text-[11px] font-medium text-slate hover:text-ink hover:bg-ivory cursor-pointer"
                                      >
                                        Reject
                                      </button>
                                    )}
                                    {adapter.canApprove && det.reviewStatus !== 'pending_review' && (
                                      <button
                                        type="button"
                                        disabled={isReviewing}
                                        onClick={() =>
                                          void runReviewAction({
                                            jobId: activeJob.id,
                                            operation: 'reset_detection',
                                            detectionIds: [det.id],
                                          })
                                        }
                                        aria-label="Reset decision"
                                        className="rounded-[3px] border border-neutral-border p-1 text-slate hover:text-ink cursor-pointer"
                                      >
                                        <RotateCcw className="h-3 w-3" />
                                      </button>
                                    )}
                                  </>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Final Redaction Plan & Explicit Confirmation */}
              {!isJobSealed && planSummary && (
                <div className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs space-y-3">
                  <div className="border-b border-neutral-border/70 pb-2">
                    <h3 className="font-display text-sm font-semibold text-ink">
                      4. Final Redaction Plan & Derivative Confirmation
                    </h3>
                  </div>

                  <div className="grid grid-cols-3 gap-2 text-center text-xs">
                    <div className="rounded-[4px] border border-red-200 bg-red-50/50 p-2">
                      <div className="font-mono text-[10px] text-red-900">Approved + Manual</div>
                      <div className="text-base font-bold text-red-950">{planSummary.willRedactCount}</div>
                    </div>
                    <div className="rounded-[4px] border border-neutral-border bg-ivory p-2">
                      <div className="font-mono text-[10px] text-slate">Rejected (Untouched)</div>
                      <div className="text-base font-bold text-ink">{planSummary.rejectedCount}</div>
                    </div>
                    <div className="rounded-[4px] border border-amber-200 bg-amber-50/50 p-2">
                      <div className="font-mono text-[10px] text-amber-900">Pending (Ignored)</div>
                      <div className="text-base font-bold text-amber-950">{planSummary.pendingCount}</div>
                    </div>
                  </div>

                  <div className="space-y-2 text-xs">
                    <input
                      type="text"
                      value={derivativeDescription}
                      onChange={(e) => setDerivativeDescription(e.target.value)}
                      placeholder="Optional description for derived redacted evidence record..."
                      aria-label="Derivative description"
                      className="w-full rounded-[4px] border border-neutral-border bg-ivory-elevated px-2.5 py-1.5 text-xs text-ink"
                    />
                    <label className="flex items-center gap-2 text-xs text-slate cursor-pointer">
                      <input
                        type="checkbox"
                        checked={linkSameTransactions}
                        onChange={(e) => setLinkSameTransactions(e.target.checked)}
                        className="accent-ink"
                      />
                      <span>Link generated redacted derivative to the same transactions as original</span>
                    </label>
                    <label className="flex items-start gap-2 rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        data-testid="confirm-redaction-checkbox"
                        checked={confirmedPlan}
                        onChange={(e) => setConfirmedPlan(e.target.checked)}
                        className="mt-0.5 accent-ink"
                      />
                      <span>
                        I confirm that the <strong>{willRedactCount}</strong> selected detection(s) and
                        manual region(s) should be permanently removed to generate an irreversible{' '}
                        <span className="font-mono font-semibold">REDACTED DERIVATIVE</span>. The
                        original evidence file and its SHA-256 hash remain unmodified.
                      </span>
                    </label>
                  </div>

                  <div className="flex items-center justify-end">
                    <PrimaryButton
                      type="button"
                      data-testid="generate-derivative-btn"
                      onClick={() => void handleGenerateDerivative()}
                      disabled={!canGenerateNow}
                    >
                      <Lock className="h-3.5 w-3.5 mr-1.5" />
                      {isGenerating
                        ? 'Redacting & Verifying Bytes...'
                        : 'Generate & Verify Redacted Derivative'}
                    </PrimaryButton>
                  </div>
                </div>
              )}
            </section>
          </div>

          {/* Immutable Redaction Audit Trail */}
          <section className="rounded-[6px] border border-neutral-border bg-white p-4 shadow-xs space-y-3">
            <div className="flex items-center gap-2 border-b border-neutral-border/70 pb-2">
              <History className="h-4 w-4 text-brass-text" />
              <h3 className="font-display text-sm font-semibold text-ink">
                Immutable Redaction Audit Trail (Zero Plaintext PII Stored)
              </h3>
            </div>
            {auditLogs.length === 0 ? (
              <p className="text-xs text-slate">No audit events recorded for this job yet.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="bg-ivory border-b border-neutral-border text-slate">
                    <tr>
                      <th className="py-2 px-3">Action</th>
                      <th className="py-2 px-3">Operator</th>
                      <th className="py-2 px-3">Summary</th>
                      <th className="py-2 px-3">Timestamp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border/60">
                    {auditLogs.map((log) => (
                      <tr key={log.id}>
                        <td className="py-2 px-3 font-mono text-[11px] font-semibold text-ink">
                          {log.action}
                        </td>
                        <td className="py-2 px-3 text-slate">
                          {log.actorName} ({log.actorRole})
                        </td>
                        <td className="py-2 px-3 text-ink">{log.summary}</td>
                        <td className="py-2 px-3 font-mono text-[10px] text-slate whitespace-nowrap">
                          {new Date(log.createdAt).toLocaleString('en-US', {
                            month: 'short',
                            day: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          })}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}
    </div>
  );
};
