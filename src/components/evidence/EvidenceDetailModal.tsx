import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Archive,
  Download,
  Eraser,
  ExternalLink,
  Eye,
  Link2,
  Maximize2,
  RotateCcw,
  ShieldCheck,
  Unlink,
  X,
} from 'lucide-react';
import type {
  EvidenceCategory,
  EvidenceRecord,
  EvidenceReviewStatus,
} from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import {
  EVIDENCE_CATEGORY_LABELS,
  formatFileSize,
  parseCsvPreviewRows,
} from '../../utils/evidenceValidation';
import { describeIntegrityStatus } from '../../utils/evidenceHash';
import {
  IntegrityRecheckRequestError,
  archiveEvidence,
  fetchEvidenceBlob,
  isLocalEvidenceRecord,
  linkEvidenceToTransaction,
  recheckEvidenceIntegrity,
  restoreEvidence,
  unlinkEvidenceFromTransaction,
  updateEvidenceMetadata,
} from '../../services/evidence/evidenceService';
import {
  EvidenceArtifactOriginBadge,
  EvidenceCategoryBadge,
  EvidenceIntegrityBadge,
  EvidenceReviewBadge,
  RedactionVerificationBadge,
} from './EvidenceStatusBadges';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { CopyFeedback } from '../ui/CopyFeedback';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';
import { useToast } from '../ui/Toast';
import { useWorkspace } from '../../context/WorkspaceContext';
import { EvidenceMatchingPanel } from '../intelligence/EvidenceMatchingPanel';
import { EvidenceRelationshipGraph } from '../intelligence/EvidenceRelationshipGraph';
import { PdfCanvasPreview } from './PdfCanvasPreview';
import { ImageZoomLightbox } from './ImageZoomLightbox';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';

interface EvidenceDetailModalProps {
  open: boolean;
  evidence: EvidenceRecord | null;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  transactions: TransactionRecord[];
  canUpdate: boolean;
  canLink: boolean;
  canRecheck: boolean;
  canArchive: boolean;
  canRestore: boolean;
  onClose: () => void;
  onUpdated: (updated: EvidenceRecord) => void;
}

const CATEGORY_OPTIONS = (Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map(
  (key) => ({
    value: key,
    label: EVIDENCE_CATEGORY_LABELS[key],
  })
);

export const EvidenceDetailModal: React.FC<EvidenceDetailModalProps> = ({
  open,
  evidence,
  workspaceId,
  actorUid,
  actorName,
  transactions,
  canUpdate,
  canLink,
  canRecheck,
  canArchive,
  canRestore,
  onClose,
  onUpdated,
}) => {
  const { notify } = useToast();
  const { can } = useWorkspace();

  const [category, setCategory] = useState<EvidenceCategory>('invoice');
  const [description, setDescription] = useState('');
  const [documentDate, setDocumentDate] = useState('');
  const [reviewStatus, setReviewStatus] = useState<Exclude<EvidenceReviewStatus, 'archived'>>(
    'pending_review'
  );
  const [refTxReference, setRefTxReference] = useState('');
  const [refInvoiceNumber, setRefInvoiceNumber] = useState('');
  const [refOrderReference, setRefOrderReference] = useState('');
  const [refPaymentReference, setRefPaymentReference] = useState('');
  const [refCourierTracking, setRefCourierTracking] = useState('');
  const [linkTxId, setLinkTxId] = useState('');

  const [savingMeta, setSavingMeta] = useState(false);
  const [linking, setLinking] = useState(false);
  const [rechecking, setRechecking] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [downloading, setDownloading] = useState(false);

  const [previewLoading, setPreviewLoading] = useState(false);
  const [previewError, setPreviewError] = useState<string | null>(null);
  const [previewBlob, setPreviewBlob] = useState<Blob | null>(null);
  const [previewBlobUrl, setPreviewBlobUrl] = useState<string | null>(null);
  const [previewText, setPreviewText] = useState<string | null>(null);
  const [previewCsv, setPreviewCsv] = useState<ReturnType<typeof parseCsvPreviewRows> | null>(
    null
  );
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const previewReqIdRef = React.useRef(0);

  useEffect(() => {
    if (!evidence) return;
    setCategory(evidence.category);
    setDescription(evidence.description);
    setDocumentDate(evidence.documentDate ?? '');
    setReviewStatus(evidence.reviewStatus === 'archived' ? 'pending_review' : evidence.reviewStatus);
    setRefTxReference(evidence.referenceIdentifiers?.transactionReference ?? '');
    setRefInvoiceNumber(evidence.referenceIdentifiers?.invoiceNumber ?? '');
    setRefOrderReference(evidence.referenceIdentifiers?.orderReference ?? '');
    setRefPaymentReference(evidence.referenceIdentifiers?.paymentReference ?? '');
    setRefCourierTracking(evidence.referenceIdentifiers?.courierTrackingNumber ?? '');
    setLinkTxId('');
    setPreviewError(null);
    setPreviewBlob(null);
    setPreviewText(null);
    setPreviewCsv(null);
    setLightboxOpen(false);
    previewReqIdRef.current += 1;
    setPreviewBlobUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [evidence]);

  useEffect(() => {
    return () => {
      if (previewBlobUrl) {
        URL.revokeObjectURL(previewBlobUrl);
      }
    };
  }, [previewBlobUrl]);

  const onCloseRef = React.useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onCloseRef.current();
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open]);

  const handleLoadPreview = React.useCallback(async (targetArg?: EvidenceRecord) => {
    const target = targetArg ?? evidence;
    if (!target) return;
    const reqId = ++previewReqIdRef.current;
    setPreviewLoading(true);
    setPreviewError(null);
    try {
      const blob = await fetchEvidenceBlob(target, 'inline');
      if (reqId !== previewReqIdRef.current) return;
      if (target.contentType === 'text/plain' || target.fileExtension === 'txt') {
        const sliced = blob.slice(0, 262_144);
        const text = await sliced.text();
        if (reqId !== previewReqIdRef.current) return;
        setPreviewText(text);
        setPreviewCsv(null);
        setPreviewBlob(null);
      } else if (target.contentType === 'text/csv' || target.fileExtension === 'csv') {
        const sliced = blob.slice(0, 262_144);
        const text = await sliced.text();
        if (reqId !== previewReqIdRef.current) return;
        setPreviewCsv(parseCsvPreviewRows(text));
        setPreviewText(null);
        setPreviewBlob(null);
      } else if (target.contentType === 'application/pdf' || target.fileExtension === 'pdf') {
        setPreviewBlob(blob);
        setPreviewText(null);
        setPreviewCsv(null);
        setPreviewBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return null;
        });
      } else {
        const url = URL.createObjectURL(blob);
        setPreviewBlob(blob);
        setPreviewBlobUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return url;
        });
      }
    } catch (err) {
      if (reqId !== previewReqIdRef.current) return;
      setPreviewError(err instanceof Error ? err.message : 'Unable to preview file.');
    } finally {
      if (reqId === previewReqIdRef.current) {
        setPreviewLoading(false);
      }
    }
  }, [evidence]);

  useEffect(() => {
    if (!open || !evidence) return;
    if (isDemoWorkspace(evidence.workspaceId)) {
      void handleLoadPreview(evidence);
    }
  }, [open, evidence?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!open || !evidence) return null;

  const integrityInfo = describeIntegrityStatus(evidence.integrityStatus);
  const linkedTxRecords = evidence.transactionIds.map(
    (id) =>
      transactions.find((t) => t.id === id) ?? {
        id,
        transactionReference: id,
        customerName: 'Workspace Transaction',
        evidenceCount: 1,
      }
  );
  const unlinkableOptions = transactions.filter(
    (tx) => !tx.isArchived && !evidence.transactionIds.includes(tx.id)
  );

  const handleControlledDownload = async () => {
    setDownloading(true);
    try {
      const blob = await fetchEvidenceBlob(evidence, 'attachment');
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = evidence.safeFileName || evidence.originalFileName;
      document.body.appendChild(link);
      link.click();
      link.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Download failed',
        description: err instanceof Error ? err.message : 'Could not fetch file bytes.',
      });
    } finally {
      setDownloading(false);
    }
  };

  const handleSaveMetadata = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMeta(true);
    try {
      const updated = await updateEvidenceMetadata({
        workspaceId,
        actorUid,
        actorName,
        existing: evidence,
        category,
        description,
        documentDate,
        reviewStatus,
        referenceIdentifiers: {
          ...(refTxReference.trim() ? { transactionReference: refTxReference.trim() } : {}),
          ...(refInvoiceNumber.trim() ? { invoiceNumber: refInvoiceNumber.trim() } : {}),
          ...(refOrderReference.trim() ? { orderReference: refOrderReference.trim() } : {}),
          ...(refPaymentReference.trim() ? { paymentReference: refPaymentReference.trim() } : {}),
          ...(refCourierTracking.trim()
            ? { courierTrackingNumber: refCourierTracking.trim() }
            : {}),
        },
      });
      onUpdated(updated);
      notify({ variant: 'success', title: 'Evidence metadata saved' });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Save failed',
        description: err instanceof Error ? err.message : 'Unable to update metadata.',
      });
    } finally {
      setSavingMeta(false);
    }
  };

  const handleLinkTransaction = async () => {
    const tx = transactions.find((t) => t.id === linkTxId);
    if (!tx) return;
    setLinking(true);
    try {
      const updated = await linkEvidenceToTransaction({
        workspaceId,
        actorUid,
        actorName,
        evidence,
        transaction: tx,
      });
      setLinkTxId('');
      onUpdated(updated);
      notify({
        variant: 'success',
        title: `Linked to ${tx.transactionReference}`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Link failed',
        description: err instanceof Error ? err.message : 'Could not link transaction.',
      });
    } finally {
      setLinking(false);
    }
  };

  const handleUnlinkTransaction = async (tx: {
    id: string;
    transactionReference: string;
    evidenceCount: number;
  }) => {
    setLinking(true);
    try {
      const updated = await unlinkEvidenceFromTransaction({
        workspaceId,
        actorUid,
        actorName,
        evidence,
        transaction: tx,
      });
      onUpdated(updated);
      notify({
        variant: 'info',
        title: `Unlinked from ${tx.transactionReference}`,
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unlink failed',
        description: err instanceof Error ? err.message : 'Could not unlink transaction.',
      });
    } finally {
      setLinking(false);
    }
  };

  const handleRecheckIntegrity = async () => {
    setRechecking(true);
    try {
      const updated = await recheckEvidenceIntegrity({
        workspaceId,
        actorUid,
        actorName,
        evidence,
      });
      onUpdated(updated);
      notify({
        variant: updated.integrityStatus === 'hash_matches' ? 'success' : 'error',
        title:
          updated.integrityStatus === 'hash_matches'
            ? 'SHA-256 digest matches stored bytes'
            : 'SHA-256 mismatch detected',
      });
    } catch (err) {
      if (err instanceof IntegrityRecheckRequestError && err.evidence) {
        onUpdated(err.evidence);
      }
      notify({
        variant: 'error',
        title: 'Integrity re-check failed',
        description: err instanceof Error ? err.message : 'Unable to verify stored bytes.',
      });
    } finally {
      setRechecking(false);
    }
  };

  const handleArchiveToggle = async () => {
    setArchiving(true);
    try {
      const updated = evidence.isArchived
        ? await restoreEvidence({ workspaceId, actorUid, actorName, evidence })
        : await archiveEvidence({ workspaceId, actorUid, actorName, evidence });
      onUpdated(updated);
      notify({
        variant: 'success',
        title: evidence.isArchived ? 'Evidence restored' : 'Evidence soft-archived',
      });
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Action failed',
        description: err instanceof Error ? err.message : 'Unable to update archive status.',
      });
    } finally {
      setArchiving(false);
    }
  };

  const isImage = evidence.contentType.startsWith('image/');
  const isPdf = evidence.contentType === 'application/pdf';

  return (
    <div
      className="fixed inset-0 z-60 flex items-center justify-center p-3 sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-labelledby="evidence-detail-title"
    >
      <div
        className="fixed inset-0 bg-ink/60"
        onClick={onClose}
        aria-hidden="true"
      />
      <div className="relative z-10 w-full max-w-4xl max-h-[92vh] overflow-y-auto rounded-[6px] border border-neutral-border bg-white shadow-2xl">
        {/* Header */}
        <div className="sticky top-0 z-20 flex flex-wrap items-start justify-between gap-3 border-b border-neutral-border bg-white px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <EvidenceArtifactOriginBadge
                isRedactedDerivative={evidence.isRedactedDerivative}
                redactionVersion={evidence.redactionVersion ?? undefined}
              />
              {evidence.isRedactedDerivative && evidence.redactionVerificationStatus && (
                <RedactionVerificationBadge status={evidence.redactionVerificationStatus} />
              )}
              <EvidenceCategoryBadge category={evidence.category} />
              <EvidenceReviewBadge status={evidence.reviewStatus} />
              <EvidenceIntegrityBadge status={evidence.integrityStatus} />
            </div>
            <h2
              id="evidence-detail-title"
              className="mt-2 font-display text-lg font-semibold text-ink break-all"
            >
              {evidence.originalFileName}
            </h2>
            <p className="mt-0.5 font-mono text-[11px] text-slate">
              {formatFileSize(evidence.fileSizeBytes)} · {evidence.contentType} · Uploaded{' '}
              {evidence.uploadedAt.slice(0, 16).replace('T', ' ')} UTC by {evidence.uploadedByName}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {can('redaction:scan') && !evidence.isArchived && (
              <SecondaryButton
                size="sm"
                to={`/app/redaction?evidenceId=${encodeURIComponent(evidence.id)}`}
                onClick={onClose}
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                Redact Privacy Data
              </SecondaryButton>
            )}
            <SecondaryButton
              size="sm"
              loading={downloading}
              onClick={() => void handleControlledDownload()}
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              Download
            </SecondaryButton>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close evidence inspector"
              className="inline-flex h-9 w-9 items-center justify-center rounded-[4px] border border-neutral-border text-slate hover:bg-ivory hover:text-ink cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="p-6 space-y-6">
          {/* Safe File Preview */}
          <section className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Safe Document Preview
                </h3>
                <p className="text-[11px] text-slate">
                  {isDemoWorkspace(evidence.workspaceId)
                    ? 'Verified local VITTORE demonstration asset (strictly isolated from live storage).'
                    : isLocalEvidenceRecord(evidence)
                    ? 'Stored in this browser for your account (not synced to cloud storage or other devices).'
                    : 'Fetched on demand via server-authorized workspace gateway (direct Storage access is disabled).'}
                </p>
              </div>
              {!previewBlobUrl && !previewBlob && !previewText && !previewCsv && (
                <PrimaryButton
                  size="sm"
                  loading={previewLoading}
                  onClick={() => void handleLoadPreview()}
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Load Safe Preview
                </PrimaryButton>
              )}
            </div>

            {previewError && (
              <div
                role="alert"
                className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
              >
                <div className="flex items-start gap-2">
                  <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
                  <span>{previewError}</span>
                </div>
                <SecondaryButton
                  size="sm"
                  loading={previewLoading}
                  onClick={() => void handleLoadPreview()}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Retry
                </SecondaryButton>
              </div>
            )}

            {previewBlobUrl && isImage && (
              <div className="rounded-[4px] border border-neutral-border bg-white p-3 space-y-2.5">
                <div className="flex items-center justify-between gap-2 text-[11px] text-slate">
                  <span>Click image or use Full Screen to inspect at higher zoom.</span>
                  <button
                    type="button"
                    onClick={() => setLightboxOpen(true)}
                    aria-label={`Open full-screen zoom preview for ${evidence.originalFileName}`}
                    className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-ivory px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-ivory-elevated cursor-pointer"
                  >
                    <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Full Screen
                  </button>
                </div>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(true)}
                  aria-label={`Zoom image preview for ${evidence.originalFileName}`}
                  className="block w-full rounded-[4px] bg-[#F3F1EC] p-2 cursor-zoom-in focus-visible:outline-2 focus-visible:outline-brass"
                >
                  <img
                    src={previewBlobUrl}
                    alt={evidence.originalFileName}
                    onError={() => {
                      setPreviewBlobUrl((prev) => {
                        if (prev) URL.revokeObjectURL(prev);
                        return null;
                      });
                      setPreviewError(
                        `Browser could not decode image preview for ${evidence.originalFileName}. Verify file format and retry.`
                      );
                    }}
                    className="mx-auto max-h-[420px] w-auto object-contain rounded-[2px]"
                  />
                </button>
              </div>
            )}

            {previewBlob && isPdf && (
              <PdfCanvasPreview
                blob={previewBlob}
                fileName={evidence.originalFileName}
                onRetry={() => void handleLoadPreview()}
              />
            )}

            {previewText !== null && (
              <pre className="max-h-[360px] overflow-auto rounded-[4px] border border-neutral-border bg-white p-4 font-mono text-xs text-ink whitespace-pre-wrap break-words">
                {previewText}
              </pre>
            )}

            {previewCsv !== null && (
              <div className="max-h-[360px] overflow-auto rounded-[4px] border border-neutral-border bg-white">
                <table className="w-full border-collapse text-left text-xs">
                  <thead className="bg-ivory border-b border-neutral-border">
                    <tr>
                      {previewCsv.headers.map((head, idx) => (
                        <th key={idx} className="px-3 py-2 font-semibold text-ink border-r border-neutral-border last:border-r-0">
                          {head}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-neutral-border">
                    {previewCsv.rows.map((row, rIdx) => (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td key={cIdx} className="px-3 py-1.5 text-slate border-r border-neutral-border last:border-r-0">
                            {cell}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
                {previewCsv.truncated && (
                  <p className="border-t border-neutral-border bg-ivory px-3 py-2 text-[11px] text-slate">
                    Preview truncated for safety. Download the full CSV to inspect remaining rows.
                  </p>
                )}
              </div>
            )}
          </section>

          {/* Integrity & Provenance */}
          <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="h-4 w-4 text-brass-text mt-0.5 shrink-0" aria-hidden="true" />
                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                    SHA-256 Byte Integrity Record — {integrityInfo.label}
                  </h3>
                  <p className="mt-1 text-xs text-slate leading-relaxed">
                    {integrityInfo.explanation}
                  </p>
                </div>
              </div>
              {canRecheck && evidence.sha256 && (
                <SecondaryButton
                  size="sm"
                  loading={rechecking}
                  onClick={() => void handleRecheckIntegrity()}
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Re-check Stored Bytes
                </SecondaryButton>
              )}
            </div>

            <div className="rounded-[4px] border border-neutral-border bg-ivory px-3 py-2.5 flex flex-wrap items-center justify-between gap-2">
              <code className="font-mono text-[11px] text-ink break-all">
                {evidence.sha256 || 'No SHA-256 digest recorded'}
              </code>
              {evidence.sha256 && <CopyFeedback value={evidence.sha256} label="Copy SHA-256" />}
            </div>

            <dl className="grid grid-cols-1 sm:grid-cols-2 gap-x-6 gap-y-1.5 text-[11px] text-slate pt-1">
              <div className="flex justify-between gap-2">
                <dt>Storage Path</dt>
                <dd className="font-mono text-ink truncate max-w-[260px]" title={evidence.storagePath}>
                  {evidence.storagePath}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt>Last Integrity Check</dt>
                <dd className="font-mono text-ink">
                  {evidence.lastIntegrityCheckAt
                    ? `${evidence.lastIntegrityCheckAt.slice(0, 16).replace('T', ' ')} UTC`
                    : 'Not re-checked since upload'}
                </dd>
              </div>
              {evidence.isRedactedDerivative && (
                <>
                  <div className="flex justify-between gap-2">
                    <dt>Parent Original Evidence</dt>
                    <dd className="font-mono text-ink">
                      {evidence.originalEvidenceId || 'Unknown'}
                    </dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt>Redaction Provenance</dt>
                    <dd className="font-mono text-ink">
                      v{evidence.redactionVersion ?? 1} · {evidence.approvedDetectionCount ?? 0} masked
                      {evidence.redactedAt
                        ? ` · ${evidence.redactedAt.slice(0, 16).replace('T', ' ')} UTC`
                        : ''}
                    </dd>
                  </div>
                </>
              )}
            </dl>
          </section>

          {/* Two-column Metadata Editor + Transaction Links */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            {/* Linked Transactions */}
            <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
              <div className="flex items-center gap-2">
                <Link2 className="h-4 w-4 text-brass-text" aria-hidden="true" />
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Linked Transactions ({evidence.transactionIds.length})
                </h3>
              </div>

              {linkedTxRecords.length === 0 ? (
                <p className="text-xs text-slate">
                  This evidence record is currently unlinked. Associate it with one or more workspace
                  transactions below.
                </p>
              ) : (
                <ul className="divide-y divide-neutral-border">
                  {linkedTxRecords.map((tx) => (
                    <li key={tx.id} className="py-2.5 flex items-center justify-between gap-2 text-xs">
                      <div className="min-w-0">
                        <Link
                          to={`/app/transactions/${tx.id}`}
                          className="inline-flex items-center gap-1 font-mono font-semibold text-ink hover:text-brass-text"
                        >
                          {tx.transactionReference}
                          <ExternalLink className="h-3 w-3" aria-hidden="true" />
                        </Link>
                        <div className="text-[11px] text-slate truncate">{tx.customerName}</div>
                      </div>
                      {canLink && !evidence.isArchived && (
                        <SecondaryButton
                          size="sm"
                          disabled={linking}
                          onClick={() => void handleUnlinkTransaction(tx)}
                        >
                          <Unlink className="h-3.5 w-3.5" aria-hidden="true" />
                          Unlink
                        </SecondaryButton>
                      )}
                    </li>
                  ))}
                </ul>
              )}

              {canLink && !evidence.isArchived && unlinkableOptions.length > 0 && (
                <div className="border-t border-neutral-border pt-3 flex items-end gap-2">
                  <div className="flex-1 min-w-0">
                    <Select
                      label="Attach to Transaction"
                      value={linkTxId}
                      onChange={(e) => setLinkTxId(e.target.value)}
                      options={[
                        { value: '', label: 'Choose transaction...' },
                        ...unlinkableOptions.map((tx) => ({
                          value: tx.id,
                          label: `${tx.transactionReference} · ${tx.customerName}`,
                        })),
                      ]}
                    />
                  </div>
                  <PrimaryButton
                    size="sm"
                    loading={linking}
                    disabled={!linkTxId}
                    onClick={() => void handleLinkTransaction()}
                  >
                    Link
                  </PrimaryButton>
                </div>
              )}
            </section>

            {/* Metadata & Review Form */}
            <section className="rounded-[6px] border border-neutral-border bg-white p-5">
              <form onSubmit={(e) => void handleSaveMetadata(e)} className="space-y-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
                  Classification & Human Review
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <Select
                    label="Category"
                    disabled={!canUpdate || evidence.isArchived}
                    value={category}
                    onChange={(e) => setCategory(e.target.value as EvidenceCategory)}
                    options={CATEGORY_OPTIONS}
                  />
                  <Select
                    label="Review Status"
                    disabled={!canUpdate || evidence.isArchived}
                    value={reviewStatus}
                    onChange={(e) =>
                      setReviewStatus(e.target.value as Exclude<EvidenceReviewStatus, 'archived'>)
                    }
                    options={[
                      { value: 'pending_review', label: 'Pending Review' },
                      { value: 'verified', label: 'Verified' },
                      { value: 'rejected', label: 'Rejected' },
                    ]}
                  />
                </div>
                <TextInput
                  label="Document Date"
                  type="date"
                  disabled={!canUpdate || evidence.isArchived}
                  value={documentDate}
                  onChange={(e) => setDocumentDate(e.target.value)}
                />
                <TextAreaInput
                  label="Notes / Description"
                  disabled={!canUpdate || evidence.isArchived}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="min-h-[72px]"
                />

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <TextInput
                    label="Transaction Ref"
                    disabled={!canUpdate || evidence.isArchived}
                    value={refTxReference}
                    onChange={(e) => setRefTxReference(e.target.value)}
                    placeholder="TX-2026-001"
                  />
                  <TextInput
                    label="Invoice Number"
                    disabled={!canUpdate || evidence.isArchived}
                    value={refInvoiceNumber}
                    onChange={(e) => setRefInvoiceNumber(e.target.value)}
                    placeholder="INV-2026-550"
                  />
                  <TextInput
                    label="Order Ref"
                    disabled={!canUpdate || evidence.isArchived}
                    value={refOrderReference}
                    onChange={(e) => setRefOrderReference(e.target.value)}
                    placeholder="ORD-2026-104"
                  />
                  <TextInput
                    label="Payment Ref"
                    disabled={!canUpdate || evidence.isArchived}
                    value={refPaymentReference}
                    onChange={(e) => setRefPaymentReference(e.target.value)}
                    placeholder="PAY-993812"
                  />
                  <TextInput
                    label="Courier Tracking Ref"
                    disabled={!canUpdate || evidence.isArchived}
                    value={refCourierTracking}
                    onChange={(e) => setRefCourierTracking(e.target.value)}
                    placeholder="TRK-882019"
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-neutral-border">
                  <div>
                    {!evidence.isArchived && canArchive && (
                      <SecondaryButton
                        type="button"
                        size="sm"
                        loading={archiving}
                        onClick={() => void handleArchiveToggle()}
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        Soft Archive
                      </SecondaryButton>
                    )}
                    {evidence.isArchived && canRestore && (
                      <PrimaryButton
                        type="button"
                        size="sm"
                        loading={archiving}
                        onClick={() => void handleArchiveToggle()}
                      >
                        <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                        Restore File
                      </PrimaryButton>
                    )}
                  </div>
                  {canUpdate && !evidence.isArchived && (
                    <PrimaryButton type="submit" size="sm" loading={savingMeta}>
                      Save Details
                    </PrimaryButton>
                  )}
                </div>
              </form>
            </section>
          </div>

          {/* Prompt 06 Deterministic Evidence Matching */}
          <EvidenceMatchingPanel
            workspaceId={workspaceId}
            actorUid={actorUid}
            actorName={actorName}
            evidence={evidence}
            transactionsById={Object.fromEntries(transactions.map((t) => [t.id, t]))}
            canSuggest={can('intelligence:suggest')}
            canConfirm={can('relationships:confirm')}
            canReject={can('suggestions:reject')}
            onChanged={() => onUpdated(evidence)}
          />

          {/* Prompt 06 Typed Evidence Relationships */}
          <EvidenceRelationshipGraph
            workspaceId={workspaceId}
            actorUid={actorUid}
            actorName={actorName}
            scopeType="evidence"
            evidence={evidence}
            availableTransactions={transactions}
            canManage={can('relationships:confirm')}
            onChanged={() => onUpdated(evidence)}
          />
        </div>
      </div>

      {previewBlobUrl && isImage && (
        <ImageZoomLightbox
          open={lightboxOpen}
          src={previewBlobUrl}
          alt={evidence.originalFileName}
          onClose={() => setLightboxOpen(false)}
        />
      )}
    </div>
  );
};
