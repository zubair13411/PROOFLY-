import React, { useEffect, useRef, useState } from 'react';
import { AlertTriangle, FileUp, ShieldCheck, X } from 'lucide-react';
import type { EvidenceCategory, EvidenceRecord } from '../../types/evidence';
import type { TransactionRecord } from '../../types/transaction';
import {
  EVIDENCE_CATEGORY_LABELS,
  formatFileSize,
  validateEvidenceFile,
} from '../../utils/evidenceValidation';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
} from '../../utils/evidenceSizePolicy';
import { uploadEvidenceFile } from '../../services/evidence/evidenceService';
import { Modal } from '../ui/Modal';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { Select, TextAreaInput, TextInput } from '../ui/FormControls';

interface EvidenceUploadModalProps {
  open: boolean;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  availableTransactions: TransactionRecord[];
  defaultTransactionId?: string;
  onClose: () => void;
  onUploaded: (record: EvidenceRecord) => void;
}

const CATEGORY_OPTIONS = (Object.keys(EVIDENCE_CATEGORY_LABELS) as EvidenceCategory[]).map(
  (key) => ({
    value: key,
    label: EVIDENCE_CATEGORY_LABELS[key],
  })
);

export const EvidenceUploadModal: React.FC<EvidenceUploadModalProps> = ({
  open,
  workspaceId,
  actorUid,
  actorName,
  availableTransactions,
  defaultTransactionId = '',
  onClose,
  onUploaded,
}) => {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cancelTaskRef = useRef<(() => void) | null>(null);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [category, setCategory] = useState<EvidenceCategory>('invoice');
  const [description, setDescription] = useState('');
  const [documentDate, setDocumentDate] = useState('');
  const [selectedTxId, setSelectedTxId] = useState(defaultTransactionId);
  const [showRefs, setShowRefs] = useState(false);
  const [refTxReference, setRefTxReference] = useState('');
  const [refInvoiceNumber, setRefInvoiceNumber] = useState('');
  const [refOrderReference, setRefOrderReference] = useState('');
  const [refPaymentReference, setRefPaymentReference] = useState('');
  const [refCourierTracking, setRefCourierTracking] = useState('');

  const [uploading, setUploading] = useState(false);
  const [progressPct, setProgressPct] = useState(0);
  const [stage, setStage] = useState<'idle' | 'hashing' | 'uploading' | 'saving'>('idle');
  const [error, setError] = useState<string | null>(null);

  const maxSizeBytes = MAX_EVIDENCE_FILE_BYTES;

  useEffect(() => {
    if (open) {
      setSelectedTxId(defaultTransactionId);
      setError(null);
      setProgressPct(0);
      setStage('idle');
      setShowRefs(false);
      setRefTxReference('');
      setRefInvoiceNumber('');
      setRefOrderReference('');
      setRefPaymentReference('');
      setRefCourierTracking('');
    }
  }, [open, defaultTransactionId]);

  const handleFilePicked = (file: File | null) => {
    setError(null);
    if (!file) {
      setSelectedFile(null);
      return;
    }
    // Enforce exact byte ceiling before any ArrayBuffer read or Base64 encoding
    if (file.size > MAX_EVIDENCE_FILE_BYTES) {
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setError(
        `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL}. Selected file is ${formatFileSize(
          file.size
        )} (${file.size.toLocaleString('en-US')} bytes).`
      );
      return;
    }
    const validation = validateEvidenceFile({
      name: file.name,
      size: file.size,
      type: file.type,
      maxBytes: maxSizeBytes,
    });
    if (!validation.valid) {
      setSelectedFile(null);
      if (fileInputRef.current) fileInputRef.current.value = '';
      setError(validation.error ?? 'Unsupported file selected.');
      return;
    }
    setSelectedFile(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedFile) {
      setError('Select a valid file before uploading.');
      return;
    }
    setUploading(true);
    setError(null);
    setProgressPct(2);
    setStage('hashing');
    cancelTaskRef.current = null;

    try {
      const record = await uploadEvidenceFile({
        workspaceId,
        actorUid,
        actorName,
        input: {
          file: selectedFile,
          category,
          description,
          documentDate: documentDate || undefined,
          transactionIds: selectedTxId ? [selectedTxId] : [],
          referenceIdentifiers: {
            ...(refTxReference.trim() ? { transactionReference: refTxReference.trim() } : {}),
            ...(refInvoiceNumber.trim() ? { invoiceNumber: refInvoiceNumber.trim() } : {}),
            ...(refOrderReference.trim() ? { orderReference: refOrderReference.trim() } : {}),
            ...(refPaymentReference.trim() ? { paymentReference: refPaymentReference.trim() } : {}),
            ...(refCourierTracking.trim()
              ? { courierTrackingNumber: refCourierTracking.trim() }
              : {}),
          },
        },
        onProgress: (pct, nextStage) => {
          setProgressPct(pct);
          setStage(nextStage);
        },
        onTaskCreated: (cancelFn) => {
          cancelTaskRef.current = cancelFn;
        },
      });
      setSelectedFile(null);
      setDescription('');
      setDocumentDate('');
      onUploaded(record);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to upload file.');
    } finally {
      cancelTaskRef.current = null;
      setUploading(false);
      setStage('idle');
    }
  };

  const handleCancelUpload = () => {
    if (uploading && cancelTaskRef.current) {
      cancelTaskRef.current();
    } else if (!uploading) {
      onClose();
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!uploading) onClose();
      }}
      title="Upload to Evidence Vault"
      description={`Accepted: PDF, JPG, JPEG, PNG, WEBP, TXT, CSV · Maximum file size: ${MAX_EVIDENCE_FILE_LABEL} (${MAX_EVIDENCE_FILE_BYTES.toLocaleString('en-US')} bytes).`}
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        {error && (
          <div
            role="alert"
            className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
          >
            <div className="flex items-start gap-2">
              <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
              <span>{error}</span>
            </div>
            {selectedFile && !uploading && (
              <SecondaryButton
                type="submit"
                size="sm"
              >
                Retry Upload
              </SecondaryButton>
            )}
          </div>
        )}

        <div>
          <label className="block text-xs font-medium text-ink mb-1.5">
            Evidence File <span className="text-[#8C2323]">*</span>
          </label>
          <div
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              if (!uploading) {
                handleFilePicked(e.dataTransfer.files?.[0] ?? null);
              }
            }}
            className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-center"
          >
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.webp,.txt,.csv"
              disabled={uploading}
              onChange={(e) => handleFilePicked(e.target.files?.[0] ?? null)}
              className="sr-only"
              id="evidence-upload-file-input"
            />
            {selectedFile ? (
              <div className="flex items-center justify-between gap-3 text-left">
                <div className="min-w-0">
                  <div className="truncate text-xs font-semibold text-ink">
                    {selectedFile.name}
                  </div>
                  <div className="mt-0.5 font-mono text-[11px] text-slate">
                    Selected file size: {formatFileSize(selectedFile.size)} (
                    {selectedFile.size.toLocaleString('en-US')} bytes) ·{' '}
                    {selectedFile.type || 'typed by extension'}
                  </div>
                </div>
                {!uploading && (
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedFile(null);
                      if (fileInputRef.current) fileInputRef.current.value = '';
                    }}
                    aria-label="Remove selected file"
                    className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-[4px] border border-neutral-border bg-white text-slate hover:text-ink cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                <FileUp className="mx-auto h-6 w-6 text-brass-text" aria-hidden="true" />
                <p className="text-xs text-slate">
                  Drag a document here or choose a file from your device.
                </p>
                <p className="text-[11px] font-mono text-slate">
                  Maximum file size: {MAX_EVIDENCE_FILE_LABEL}
                </p>
                <SecondaryButton
                  size="sm"
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                >
                  Select File
                </SecondaryButton>
              </div>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <Select
            label="Evidence Category"
            required
            disabled={uploading}
            value={category}
            onChange={(e) => setCategory(e.target.value as EvidenceCategory)}
            options={CATEGORY_OPTIONS}
          />
          <TextInput
            label="Document Date (optional)"
            type="date"
            disabled={uploading}
            value={documentDate}
            onChange={(e) => setDocumentDate(e.target.value)}
          />
        </div>

        <Select
          label="Link to Transaction (optional)"
          disabled={uploading}
          value={selectedTxId}
          onChange={(e) => setSelectedTxId(e.target.value)}
          options={[
            { value: '', label: 'Leave unlinked for now' },
            ...availableTransactions.map((tx) => ({
              value: tx.id,
              label: `${tx.transactionReference} — ${tx.customerName}`,
            })),
          ]}
        />

        <TextAreaInput
          label="Description / Context"
          disabled={uploading}
          placeholder="Describe what this proof covers (e.g., DHL waybill #9921 showing signed delivery)."
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          className="min-h-[84px]"
        />

        <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 space-y-2.5">
          <button
            type="button"
            aria-expanded={showRefs}
            onClick={() => setShowRefs((v) => !v)}
            className="flex w-full items-center justify-between text-xs font-medium text-ink cursor-pointer"
          >
            <span>Reference Identifiers (optional — for deterministic matching)</span>
            <span className="font-mono text-[11px] text-brass-text">
              {showRefs ? 'Hide' : 'Show'}
            </span>
          </button>
          {showRefs && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
              <TextInput
                label="Transaction reference"
                disabled={uploading}
                value={refTxReference}
                onChange={(e) => setRefTxReference(e.target.value)}
                placeholder="TX-2026-001"
              />
              <TextInput
                label="Invoice number"
                disabled={uploading}
                value={refInvoiceNumber}
                onChange={(e) => setRefInvoiceNumber(e.target.value)}
                placeholder="INV-2026-550"
              />
              <TextInput
                label="Order reference"
                disabled={uploading}
                value={refOrderReference}
                onChange={(e) => setRefOrderReference(e.target.value)}
                placeholder="ORD-2026-104"
              />
              <TextInput
                label="Payment reference"
                disabled={uploading}
                value={refPaymentReference}
                onChange={(e) => setRefPaymentReference(e.target.value)}
                placeholder="PAY-993812"
              />
              <TextInput
                label="Courier tracking #"
                disabled={uploading}
                value={refCourierTracking}
                onChange={(e) => setRefCourierTracking(e.target.value)}
                placeholder="DHL-77482910"
              />
            </div>
          )}
        </div>

        <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 flex items-start gap-2 text-[11px] text-slate leading-relaxed">
          <ShieldCheck className="h-4 w-4 shrink-0 text-brass-text mt-0.5" aria-hidden="true" />
          <span>
            PROOFLY validates membership, computes a server-verified SHA-256 digest, and isolates
            files inside your workspace via the server File Gateway.
          </span>
        </div>

        {uploading && (
          <div className="space-y-1.5" aria-live="polite">
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium text-ink">
                {stage === 'hashing'
                  ? 'Preparing authenticated transfer...'
                  : stage === 'uploading'
                    ? 'Uploading via server-authorized evidence gateway...'
                    : 'Computing SHA-256 & saving Firestore metadata...'}
              </span>
              <span className="font-mono text-slate">{progressPct}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-[2px] bg-ivory border border-neutral-border">
              <div
                className="h-full bg-ink transition-all duration-150"
                style={{ width: `${progressPct}%` }}
              />
            </div>
          </div>
        )}

        <div className="flex items-center justify-end gap-2.5 border-t border-neutral-border pt-4">
          <SecondaryButton type="button" size="sm" onClick={handleCancelUpload}>
            {uploading ? 'Cancel Upload' : 'Close'}
          </SecondaryButton>
          <PrimaryButton type="submit" size="sm" loading={uploading} disabled={!selectedFile}>
            Upload Evidence
          </PrimaryButton>
        </div>
      </form>
    </Modal>
  );
};
