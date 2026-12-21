import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  CustomRedactionRule,
  DetectionReviewStatus,
  NormalizedBBox,
  PageExtractionInfo,
  RedactionAuditAction,
  RedactionAuditRecord,
  RedactionCategoryCounts,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  RedactionReviewCounts,
  RedactionScanCompleteness,
  RedactionVerificationStatus,
  ReviewRedactionInput,
  SensitiveCategory,
} from '../../types/redaction';
import { MAX_EVIDENCE_FILE_BYTES, MAX_EVIDENCE_FILE_LABEL } from '../../utils/evidenceSizePolicy';
import { EXTENSION_TO_CANONICAL_MIME, sanitizeFileName } from '../../utils/evidenceValidation';
import {
  computeSensitiveMatchSha256,
  detectSensitiveSpansInText,
  validateCustomRulePattern,
  type DetectedTextSpan,
} from '../../utils/redactionDetector';
import { computeArrayBufferSha256Hex } from '../offline/offlineDb';
import { saveLocalEvidenceUpload } from './localEvidenceVault';

export const LOCAL_REDACTION_DB_NAME = 'proofly_local_redaction_v1';
export const LOCAL_REDACTION_DB_VERSION = 1;
const STORE_JOBS = 'jobs';
const STORE_AUDITS = 'audits';
const MAX_PDF_PAGES_FOR_REDACTION = 40;

export interface StoredLocalRedactionJob {
  id: string;
  workspaceId: string;
  ownerUid: string;
  job: RedactionJobRecord;
  detections: RedactionDetectionRecord[];
  /** Private secret slices stored locally per user/workspace solely to scrub & post-verify text/PDF spans without exposing them in detections or audit logs. */
  secretsByDetId: Record<string, string>;
  clientRequestId?: string;
}

export interface StoredLocalRedactionAudit {
  id: string;
  workspaceId: string;
  ownerUid: string;
  audit: RedactionAuditRecord;
}

export interface LocalRedactionStoreAdapter {
  putJob(row: StoredLocalRedactionJob): Promise<void>;
  getJob(
    workspaceId: string,
    ownerUid: string,
    jobId: string
  ): Promise<StoredLocalRedactionJob | null>;
  listJobs(
    workspaceId: string,
    ownerUid: string,
    evidenceId?: string
  ): Promise<StoredLocalRedactionJob[]>;
  appendAudit(row: StoredLocalRedactionAudit): Promise<void>;
  listAudits(
    workspaceId: string,
    ownerUid: string,
    filter?: { jobId?: string; evidenceId?: string }
  ): Promise<StoredLocalRedactionAudit[]>;
}

export interface LocalRedactionContext {
  workspaceId: string;
  ownerUid: string;
  actorName: string;
  actorRole: string;
  canScan: boolean;
  canApprove: boolean;
  getEvidence: (evidenceId: string) => Promise<EvidenceRecord | null>;
  listWorkspaceEvidence?: () => Promise<EvidenceRecord[]>;
  loadEvidenceBytes: (evidence: EvidenceRecord) => Promise<Uint8Array>;
}

export interface PdfTextLayoutItem {
  str: string;
  startOffset: number;
  endOffset: number;
  bbox: NormalizedBBox;
  pdfX: number;
  pdfY: number;
  fontSize: number;
  isBold: boolean;
}

export interface PdfPageLayout {
  pageNumber: number;
  width: number;
  height: number;
  fullText: string;
  hasRasterImages: boolean;
  isScannedImageOnly: boolean;
  hasAnnotations: boolean;
  items: PdfTextLayoutItem[];
}

export interface LocalRedactionProcessors {
  inspectImageDimensions: (
    bytes: Uint8Array,
    ext: string,
    contentType: string
  ) => Promise<{ width: number; height: number }>;
  redactImageBytes: (params: {
    bytes: Uint8Array;
    ext: string;
    contentType: string;
    boxes: NormalizedBBox[];
  }) => Promise<{
    outputBytes: Uint8Array;
    contentType: string;
    fileExtension: string;
    strippedMetadataFields: string[];
  }>;
  extractPdfLayouts: (bytes: Uint8Array) => Promise<{
    pageCount: number;
    pages: PdfPageLayout[];
    metadataKeys: string[];
  }>;
  renderScannedPdfPageRedactedPng?: (params: {
    bytes: Uint8Array;
    pageNumber: number;
    boxes: NormalizedBBox[];
  }) => Promise<Uint8Array>;
}

function storageKey(workspaceId: string, id: string): string {
  return `${workspaceId}::${id}`;
}

function generateLocalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}

function openLocalRedactionDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new Error('Browser local storage (IndexedDB) is unavailable in this environment.')
    );
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_REDACTION_DB_NAME, LOCAL_REDACTION_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_JOBS)) {
        db.createObjectStore(STORE_JOBS, { keyPath: 'storageKey' });
      }
      if (!db.objectStoreNames.contains(STORE_AUDITS)) {
        db.createObjectStore(STORE_AUDITS, { keyPath: 'storageKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Unable to open browser local redaction store.'));
  });
}

function createIndexedDbRedactionAdapter(): LocalRedactionStoreAdapter {
  return {
    async putJob(row) {
      const db = await openLocalRedactionDb();
      const key = storageKey(row.workspaceId, row.id);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_JOBS], 'readwrite');
        tx.objectStore(STORE_JOBS).put({ storageKey: key, ...row });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to store local redaction job.'));
        };
      });
    },

    async getJob(workspaceId, ownerUid, jobId) {
      const db = await openLocalRedactionDb();
      const key = storageKey(workspaceId, jobId);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_JOBS], 'readonly');
        const req = tx.objectStore(STORE_JOBS).get(key);
        req.onsuccess = () => {
          const row = req.result as (StoredLocalRedactionJob & { storageKey?: string }) | undefined;
          db.close();
          if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
            resolve(null);
            return;
          }
          resolve({
            id: row.id,
            workspaceId: row.workspaceId,
            ownerUid: row.ownerUid,
            job: row.job,
            detections: row.detections,
            secretsByDetId: row.secretsByDetId ?? {},
            clientRequestId: row.clientRequestId,
          });
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to read local redaction job.'));
        };
      });
    },

    async listJobs(workspaceId, ownerUid, evidenceId) {
      const db = await openLocalRedactionDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_JOBS], 'readonly');
        const req = tx.objectStore(STORE_JOBS).getAll();
        req.onsuccess = () => {
          const rows = (req.result as StoredLocalRedactionJob[] | undefined) ?? [];
          db.close();
          resolve(
            rows
              .filter(
                (r) =>
                  r.workspaceId === workspaceId &&
                  r.ownerUid === ownerUid &&
                  (!evidenceId || r.job.evidenceId === evidenceId)
              )
              .sort((a, b) => (a.job.createdAt < b.job.createdAt ? 1 : -1))
          );
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to list local redaction jobs.'));
        };
      });
    },

    async appendAudit(row) {
      const db = await openLocalRedactionDb();
      const key = storageKey(row.workspaceId, row.id);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_AUDITS], 'readwrite');
        tx.objectStore(STORE_AUDITS).put({ storageKey: key, ...row });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to store local redaction audit event.'));
        };
      });
    },

    async listAudits(workspaceId, ownerUid, filter) {
      const db = await openLocalRedactionDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_AUDITS], 'readonly');
        const req = tx.objectStore(STORE_AUDITS).getAll();
        req.onsuccess = () => {
          const rows = (req.result as StoredLocalRedactionAudit[] | undefined) ?? [];
          db.close();
          resolve(
            rows
              .filter(
                (r) =>
                  r.workspaceId === workspaceId &&
                  r.ownerUid === ownerUid &&
                  (!filter?.jobId || r.audit.jobId === filter.jobId) &&
                  (!filter?.evidenceId || r.audit.evidenceId === filter.evidenceId)
              )
              .sort((a, b) => (a.audit.createdAt < b.audit.createdAt ? 1 : -1))
          );
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to list local redaction audit logs.'));
        };
      });
    },
  };
}

export function createInMemoryLocalRedactionAdapter(): LocalRedactionStoreAdapter {
  const jobs = new Map<string, StoredLocalRedactionJob>();
  const audits = new Map<string, StoredLocalRedactionAudit>();

  return {
    async putJob(row) {
      jobs.set(storageKey(row.workspaceId, row.id), structuredClone(row));
    },
    async getJob(workspaceId, ownerUid, jobId) {
      const row = jobs.get(storageKey(workspaceId, jobId));
      if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
        return null;
      }
      return structuredClone(row);
    },
    async listJobs(workspaceId, ownerUid, evidenceId) {
      return Array.from(jobs.values())
        .filter(
          (r) =>
            r.workspaceId === workspaceId &&
            r.ownerUid === ownerUid &&
            (!evidenceId || r.job.evidenceId === evidenceId)
        )
        .sort((a, b) => (a.job.createdAt < b.job.createdAt ? 1 : -1))
        .map((r) => structuredClone(r));
    },
    async appendAudit(row) {
      audits.set(storageKey(row.workspaceId, row.id), structuredClone(row));
    },
    async listAudits(workspaceId, ownerUid, filter) {
      return Array.from(audits.values())
        .filter(
          (r) =>
            r.workspaceId === workspaceId &&
            r.ownerUid === ownerUid &&
            (!filter?.jobId || r.audit.jobId === filter.jobId) &&
            (!filter?.evidenceId || r.audit.evidenceId === filter.evidenceId)
        )
        .sort((a, b) => (a.audit.createdAt < b.audit.createdAt ? 1 : -1))
        .map((r) => structuredClone(r));
    },
  };
}

let activeStoreAdapter: LocalRedactionStoreAdapter = createIndexedDbRedactionAdapter();

export function setLocalRedactionAdapterForTests(
  adapter: LocalRedactionStoreAdapter | null
): void {
  activeStoreAdapter = adapter ?? createIndexedDbRedactionAdapter();
}

function parseImageDimensionsFromHeader(
  bytes: Uint8Array,
  ext: string
): { width: number; height: number } {
  if (bytes.length < 16) {
    throw new Error('Image file buffer is empty or truncated.');
  }

  // PNG: signature (8 bytes) + IHDR length (4) + "IHDR" (4) + width (4 BE) + height (4 BE)
  if (
    ext === 'png' &&
    bytes.length >= 24 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47
  ) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const width = view.getUint32(16, false);
    const height = view.getUint32(20, false);
    if (width > 0 && height > 0) return { width, height };
  }

  // JPEG: walk markers until SOF0..SOF3
  if ((ext === 'jpg' || ext === 'jpeg') && bytes[0] === 0xff && bytes[1] === 0xd8) {
    let offset = 2;
    while (offset + 9 < bytes.length) {
      if (bytes[offset] !== 0xff) {
        offset += 1;
        continue;
      }
      const marker = bytes[offset + 1];
      if (marker === 0xd9 || marker === 0xda) break;
      if (marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) {
        offset += 2;
        continue;
      }
      const segLen = (bytes[offset + 2] << 8) | bytes[offset + 3];
      if (
        segLen >= 7 &&
        ((marker >= 0xc0 && marker <= 0xc3) ||
          (marker >= 0xc5 && marker <= 0xc7) ||
          (marker >= 0xc9 && marker <= 0xcb))
      ) {
        const height = (bytes[offset + 5] << 8) | bytes[offset + 6];
        const width = (bytes[offset + 7] << 8) | bytes[offset + 8];
        if (width > 0 && height > 0) return { width, height };
      }
      if (segLen < 2) break;
      offset += 2 + segLen;
    }
  }

  return { width: 800, height: 600 };
}

async function defaultInspectImageDimensions(
  bytes: Uint8Array,
  ext: string,
  contentType: string
): Promise<{ width: number; height: number }> {
  if (bytes.length === 0) {
    throw new Error('Image file buffer is empty.');
  }
  if (typeof createImageBitmap === 'function' && typeof Blob !== 'undefined') {
    try {
      const copy = new Uint8Array(bytes.byteLength);
      copy.set(bytes);
      const bitmap = await createImageBitmap(new Blob([copy.buffer], { type: contentType }));
      const dims = { width: bitmap.width, height: bitmap.height };
      bitmap.close();
      if (dims.width > 0 && dims.height > 0) return dims;
    } catch {
      // Fallback to header parser or validate malformed file
      if (ext === 'png' && (bytes[0] !== 0x89 || bytes[1] !== 0x50)) {
        throw new Error('Unable to decode PNG image file.');
      }
    }
  }
  return parseImageDimensionsFromHeader(bytes, ext);
}

async function canvasToBlob(
  canvas: HTMLCanvasElement,
  mimeType: string,
  quality: number
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          reject(new Error(`Browser failed to encode canvas output as ${mimeType}.`));
          return;
        }
        resolve(blob);
      },
      mimeType,
      quality
    );
  });
}

async function defaultRedactImageBytes(params: {
  bytes: Uint8Array;
  ext: string;
  contentType: string;
  boxes: NormalizedBBox[];
}): Promise<{
  outputBytes: Uint8Array;
  contentType: string;
  fileExtension: string;
  strippedMetadataFields: string[];
}> {
  if (
    typeof document === 'undefined' ||
    typeof createImageBitmap !== 'function' ||
    typeof Blob === 'undefined'
  ) {
    throw new Error(
      'Browser canvas encoder is required to redact raster image pixels locally.'
    );
  }

  const copy = new Uint8Array(params.bytes.byteLength);
  copy.set(params.bytes);
  const srcBlob = new Blob([copy.buffer], { type: params.contentType });
  const bitmap = await createImageBitmap(srcBlob);

  try {
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for pixel redaction.');
    }

    ctx.drawImage(bitmap, 0, 0);

    const pixelRects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    for (const box of params.boxes) {
      const rx = Math.max(0, Math.floor(box.x * canvas.width) - 2);
      const ry = Math.max(0, Math.floor(box.y * canvas.height) - 2);
      const rx1 = Math.min(canvas.width, Math.ceil((box.x + box.width) * canvas.width) + 2);
      const ry1 = Math.min(canvas.height, Math.ceil((box.y + box.height) * canvas.height) + 2);
      const rw = Math.max(4, rx1 - rx);
      const rh = Math.max(4, ry1 - ry);
      pixelRects.push({ x0: rx, y0: ry, x1: rx + rw, y1: ry + rh });

      ctx.fillStyle = '#0f172a';
      ctx.fillRect(rx, ry, rw, rh);

      if (rw >= 64 && rh >= 16) {
        const fontSize = Math.max(9, Math.min(14, Math.floor(rh * 0.45)));
        ctx.fillStyle = '#f8fafc';
        ctx.font = `bold ${fontSize}px monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillText('[REDACTED]', rx + 4, ry + Math.floor(rh / 2), Math.max(20, rw - 8));
      }
    }

    const desiredExt = params.ext.toLowerCase();
    const desiredMime = EXTENSION_TO_CANONICAL_MIME[desiredExt] || 'image/png';
    let encodedBlob = await canvasToBlob(canvas, desiredMime, 0.92);
    let actualMime = encodedBlob.type || desiredMime;
    let actualExt = desiredExt;

    if (actualMime !== desiredMime) {
      encodedBlob = await canvasToBlob(canvas, 'image/png', 1);
      actualMime = 'image/png';
      actualExt = 'png';
    }

    // Post-write verification on encoded blob: re-decode into fresh canvas and verify box interiors are dark opaque #0f172a
    const verifyBitmap = await createImageBitmap(encodedBlob);
    try {
      const verifyCanvas = document.createElement('canvas');
      verifyCanvas.width = verifyBitmap.width;
      verifyCanvas.height = verifyBitmap.height;
      const vctx = verifyCanvas.getContext('2d');
      if (vctx) {
        vctx.drawImage(verifyBitmap, 0, 0);
        const isLossless = actualExt === 'png' || actualExt === 'webp';
        const maxDelta = isLossless ? 8 : 42;
        for (const rect of pixelRects) {
          const cx = Math.min(verifyCanvas.width - 1, Math.floor((rect.x0 + rect.x1) / 2));
          const cy = Math.min(verifyCanvas.height - 1, Math.floor((rect.y0 + rect.y1) / 2));
          const sample = vctx.getImageData(cx, cy, 1, 1).data;
          // Either dark background #0f172a or crisp white label #f8fafc near center is acceptable; original color is rejected
          const drDark = Math.abs(sample[0] - 15) + Math.abs(sample[1] - 23) + Math.abs(sample[2] - 42);
          const drLight =
            Math.abs(sample[0] - 248) + Math.abs(sample[1] - 250) + Math.abs(sample[2] - 252);
          if (Math.min(drDark, drLight) > maxDelta * 3) {
            throw new Error(
              'Post-redaction pixel verification detected unmasked pixels inside a redacted region.'
            );
          }
        }
      }
    } finally {
      verifyBitmap.close();
    }

    const outAb = await encodedBlob.arrayBuffer();
    return {
      outputBytes: new Uint8Array(outAb),
      contentType: actualMime,
      fileExtension: actualExt,
      strippedMetadataFields: [
        'EXIF/APP1',
        'XMP/IPTC/ICC',
        'PNG tEXt/zTXt/iTXt',
        'Canvas Re-Encoded',
      ],
    };
  } finally {
    bitmap.close();
  }
}

async function loadPdfJsRuntime() {
  if (typeof window === 'undefined') {
    const mod = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as {
      getDocument: (src: Record<string, unknown>) => { promise: Promise<unknown> };
      OPS?: Record<string, number>;
    };
    return mod;
  }
  const mod = (await import('pdfjs-dist')) as {
    getDocument: (src: Record<string, unknown>) => { promise: Promise<unknown> };
    OPS?: Record<string, number>;
  };
  return mod;
}

async function openPdfJsDocument(bytes: Uint8Array) {
  const pdfjs = await loadPdfJsRuntime();
  const baseOptions: Record<string, unknown> = {
    data: new Uint8Array(bytes),
    verbosity: 0,
  };
  if (typeof window === 'undefined') {
    baseOptions.disableWorker = true;
  }
  try {
    return {
      pdfjs,
      doc: await pdfjs.getDocument(baseOptions).promise,
    };
  } catch {
    return {
      pdfjs,
      doc: await pdfjs.getDocument({
        data: new Uint8Array(bytes),
        disableWorker: true,
        verbosity: 0,
      }).promise,
    };
  }
}

async function defaultExtractPdfLayouts(bytes: Uint8Array): Promise<{
  pageCount: number;
  pages: PdfPageLayout[];
  metadataKeys: string[];
}> {
  if (!bytes || bytes.length < 8) {
    throw new Error('PDF file is empty or truncated.');
  }

  let pdfDocMeta: PDFDocument;
  try {
    pdfDocMeta = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypt|password/i.test(msg)) {
      throw new Error(
        'Password-protected or encrypted PDF documents cannot be inspected or cleanly redacted automatically.'
      );
    }
    throw new Error(`Unable to parse PDF structure: ${msg || 'corrupted PDF file.'}`);
  }

  if (pdfDocMeta.isEncrypted) {
    throw new Error(
      'Encrypted PDFs are rejected because hidden encrypted objects cannot be reliably scrubbed.'
    );
  }

  const metadataKeys: string[] = [];
  if (pdfDocMeta.getTitle()) metadataKeys.push('Title');
  if (pdfDocMeta.getAuthor()) metadataKeys.push('Author');
  if (pdfDocMeta.getSubject()) metadataKeys.push('Subject');
  if (pdfDocMeta.getCreator()) metadataKeys.push('Creator');
  if (pdfDocMeta.getProducer()) metadataKeys.push('Producer');
  if (pdfDocMeta.getKeywords()) metadataKeys.push('Keywords');

  const { pdfjs, doc } = await openPdfJsDocument(bytes);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDoc = doc as any;

  try {
    const totalPages = Number(pdfDoc.numPages || 1);
    const pagesToRead = Math.min(totalPages, MAX_PDF_PAGES_FOR_REDACTION);
    const pages: PdfPageLayout[] = [];
    const OPS = pdfjs.OPS ?? {};

    for (let pageNumber = 1; pageNumber <= pagesToRead; pageNumber += 1) {
      const page = await pdfDoc.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const styles = (textContent.styles ?? {}) as Record<string, { fontFamily?: string }>;

      let hasRasterImages = false;
      try {
        const opList = await page.getOperatorList();
        const fnArray = (opList?.fnArray ?? []) as number[];
        const imgOps = new Set(
          [OPS.paintImageXObject, OPS.paintInlineImageXObject, OPS.paintImageMaskXObject].filter(
            (n): n is number => typeof n === 'number'
          )
        );
        hasRasterImages = fnArray.some((op) => imgOps.has(op));
      } catch {
        hasRasterImages = false;
      }

      let hasAnnotations = false;
      try {
        const annots = (await page.getAnnotations()) as unknown[];
        hasAnnotations = Array.isArray(annots) && annots.length > 0;
      } catch {
        hasAnnotations = false;
      }

      let fullText = '';
      let prevY: number | null = null;
      const items: PdfTextLayoutItem[] = [];

      const rawItems = (textContent.items ?? []) as Array<{
        str?: string;
        transform?: number[];
        width?: number;
        height?: number;
        fontName?: string;
      }>;

      for (const raw of rawItems) {
        const str = raw.str ?? '';
        if (!str) continue;
        const transform = Array.isArray(raw.transform) ? raw.transform : [11, 0, 0, 11, 48, 700];
        const pdfX = Number(transform[4] ?? 48);
        const pdfY = Number(transform[5] ?? 700);
        const fontSize = Math.max(
          7,
          Math.abs(Number(transform[3] ?? 11)) || Math.abs(Number(transform[0] ?? 11)) || 11
        );
        const itemHeight = Math.max(fontSize * 1.15, Number(raw.height ?? fontSize * 1.15));
        const itemWidth = Math.max(
          4,
          Number(raw.width ?? Math.max(8, str.length * fontSize * 0.5))
        );

        if (prevY !== null && Math.abs(pdfY - prevY) > fontSize * 0.6) {
          fullText += '\n';
        } else if (fullText.length > 0 && !fullText.endsWith('\n') && !fullText.endsWith(' ')) {
          fullText += ' ';
        }

        const startOffset = fullText.length;
        fullText += str;
        const endOffset = fullText.length;

        const topPx = viewport.height - pdfY - itemHeight * 0.85;
        const bbox: NormalizedBBox = {
          x: Number(clamp01(pdfX / Math.max(1, viewport.width)).toFixed(4)),
          y: Number(clamp01(topPx / Math.max(1, viewport.height)).toFixed(4)),
          width: Number(clamp01(itemWidth / Math.max(1, viewport.width)).toFixed(4)),
          height: Number(clamp01((itemHeight * 1.1) / Math.max(1, viewport.height)).toFixed(4)),
        };

        const fontFamily = styles[raw.fontName ?? '']?.fontFamily ?? '';
        const isBold = /bold|black|heavy|700/i.test(`${raw.fontName ?? ''} ${fontFamily}`);

        items.push({
          str,
          startOffset,
          endOffset,
          bbox,
          pdfX,
          pdfY,
          fontSize,
          isBold,
        });

        prevY = pdfY;
      }

      const trimmedLen = fullText.replace(/\s+/g, '').length;
      const isScannedImageOnly = hasRasterImages && trimmedLen < 24;

      pages.push({
        pageNumber,
        width: viewport.width,
        height: viewport.height,
        fullText,
        hasRasterImages,
        isScannedImageOnly,
        hasAnnotations,
        items,
      });
    }

    return {
      pageCount: totalPages,
      pages,
      metadataKeys,
    };
  } finally {
    await pdfDoc.destroy?.().catch(() => {});
  }
}

async function defaultRenderScannedPdfPageRedactedPng(params: {
  bytes: Uint8Array;
  pageNumber: number;
  boxes: NormalizedBBox[];
}): Promise<Uint8Array> {
  if (typeof document === 'undefined') {
    throw new Error(
      `Page ${params.pageNumber} is a scanned image PDF without selectable text. Open in a browser to raster-redact it.`
    );
  }
  const { doc } = await openPdfJsDocument(params.bytes);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const pdfDoc = doc as any;
  try {
    const page = await pdfDoc.getPage(params.pageNumber);
    const viewport = page.getViewport({ scale: 2 });
    const canvas = document.createElement('canvas');
    canvas.width = Math.round(viewport.width);
    canvas.height = Math.round(viewport.height);
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context is unavailable for scanned PDF page redaction.');
    }
    await page.render({ canvasContext: ctx, viewport, canvas }).promise;

    for (const box of params.boxes) {
      const rx = Math.max(0, Math.floor(box.x * canvas.width) - 2);
      const ry = Math.max(0, Math.floor(box.y * canvas.height) - 2);
      const rw = Math.max(8, Math.ceil(box.width * canvas.width) + 4);
      const rh = Math.max(8, Math.ceil(box.height * canvas.height) + 4);
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(rx, ry, rw, rh);
      if (rw >= 64 && rh >= 16) {
        ctx.fillStyle = '#f8fafc';
        ctx.font = `bold ${Math.max(10, Math.min(16, Math.floor(rh * 0.45)))}px monospace`;
        ctx.textBaseline = 'middle';
        ctx.fillText('[REDACTED]', rx + 4, ry + Math.floor(rh / 2), Math.max(20, rw - 8));
      }
    }

    const blob = await canvasToBlob(canvas, 'image/png', 1);
    return new Uint8Array(await blob.arrayBuffer());
  } finally {
    await pdfDoc.destroy?.().catch(() => {});
  }
}

const defaultProcessors: LocalRedactionProcessors = {
  inspectImageDimensions: defaultInspectImageDimensions,
  redactImageBytes: defaultRedactImageBytes,
  extractPdfLayouts: defaultExtractPdfLayouts,
  renderScannedPdfPageRedactedPng: defaultRenderScannedPdfPageRedactedPng,
};

let activeProcessors: LocalRedactionProcessors = defaultProcessors;

export function setLocalRedactionProcessorsForTests(
  overrides: Partial<LocalRedactionProcessors> | null
): void {
  activeProcessors = overrides ? { ...defaultProcessors, ...overrides } : defaultProcessors;
}

function mergeBBoxes(boxes: NormalizedBBox[], pad = 0.004): NormalizedBBox | null {
  if (boxes.length === 0) return null;
  let minX = 1;
  let minY = 1;
  let maxX = 0;
  let maxY = 0;
  for (const b of boxes) {
    minX = Math.min(minX, b.x);
    minY = Math.min(minY, b.y);
    maxX = Math.max(maxX, b.x + b.width);
    maxY = Math.max(maxY, b.y + b.height);
  }
  const x = clamp01(minX - pad);
  const y = clamp01(minY - pad);
  const right = clamp01(maxX + pad);
  const bottom = clamp01(maxY + pad);
  return {
    x: Number(x.toFixed(4)),
    y: Number(y.toFixed(4)),
    width: Number(Math.max(0.01, right - x).toFixed(4)),
    height: Number(Math.max(0.01, bottom - y).toFixed(4)),
  };
}

function boxesOverlap(a: NormalizedBBox, b: NormalizedBBox, margin = 0.002): boolean {
  const ax0 = a.x - margin;
  const ay0 = a.y - margin;
  const ax1 = a.x + a.width + margin;
  const ay1 = a.y + a.height + margin;

  const bx0 = b.x;
  const by0 = b.y;
  const bx1 = b.x + b.width;
  const by1 = b.y + b.height;

  const ix = Math.max(0, Math.min(ax1, bx1) - Math.max(ax0, bx0));
  const iy = Math.max(0, Math.min(ay1, by1) - Math.max(ay0, by0));
  return ix > 0 && iy > 0;
}

export function computeLocalDetectionCounts(detections: RedactionDetectionRecord[]): {
  categoryCounts: RedactionCategoryCounts;
  reviewCounts: RedactionReviewCounts;
} {
  const categoryCounts: RedactionCategoryCounts = {
    personal: 0,
    financial: 0,
    business: 0,
    custom: 0,
    total: detections.length,
  };
  const reviewCounts: RedactionReviewCounts = {
    pending: 0,
    approved: 0,
    rejected: 0,
    manual: 0,
  };

  for (const d of detections) {
    categoryCounts[d.category] += 1;
    if (d.reviewStatus === 'pending_review') reviewCounts.pending += 1;
    else if (d.reviewStatus === 'approved') reviewCounts.approved += 1;
    else if (d.reviewStatus === 'rejected') reviewCounts.rejected += 1;
    else if (d.reviewStatus === 'manually_added') reviewCounts.manual += 1;
  }

  return { categoryCounts, reviewCounts };
}

export function buildLocalRedactionPlanSummary(
  job: RedactionJobRecord,
  detections: RedactionDetectionRecord[]
): RedactionPlanSummary {
  const { categoryCounts, reviewCounts } = computeLocalDetectionCounts(detections);
  return {
    jobId: job.id,
    evidenceId: job.evidenceId,
    totalDetections: detections.length,
    willRedactCount: reviewCounts.approved + reviewCounts.manual,
    rejectedCount: reviewCounts.rejected,
    pendingCount: reviewCounts.pending,
    manualCount: reviewCounts.manual,
    categoryBreakdown: categoryCounts,
    hasPartialCoverageWarning: job.scanCompleteness === 'partial' || job.warnings.length > 0,
    warnings: [...job.warnings, ...job.limitations],
  };
}

function deriveRedactedFileName(originalName: string, version: number): {
  originalFileName: string;
  safeFileName: string;
} {
  const safeBase = sanitizeFileName(originalName);
  const dotIdx = safeBase.lastIndexOf('.');
  const stem = dotIdx > 0 ? safeBase.slice(0, dotIdx) : safeBase;
  const ext = dotIdx > 0 ? safeBase.slice(dotIdx) : '';
  const cleanStem = stem.replace(/_redacted_v\d+$/i, '').slice(0, 84);
  const derivedOrig = `${cleanStem}_redacted_v${version}${ext}`;
  return {
    originalFileName: derivedOrig.slice(0, 160),
    safeFileName: sanitizeFileName(derivedOrig),
  };
}

function buildAuditEntry(params: {
  workspaceId: string;
  jobId: string;
  evidenceId: string;
  derivedEvidenceId?: string | null;
  action: RedactionAuditAction;
  actorUid: string;
  actorName: string;
  actorRole: string;
  summary: string;
  reviewCounts?: RedactionReviewCounts;
  totalDetections?: number;
  verificationStatus?: RedactionJobRecord['verificationStatus'] | null;
  originalSha256?: string | null;
  derivedSha256?: string | null;
  nowIso: string;
}): RedactionAuditRecord {
  return {
    id: generateLocalId('raud_loc'),
    workspaceId: params.workspaceId,
    jobId: params.jobId,
    evidenceId: params.evidenceId,
    derivedEvidenceId: params.derivedEvidenceId ?? null,
    action: params.action,
    actorUid: params.actorUid,
    actorName: params.actorName.slice(0, 80) || 'Operator',
    actorRole: params.actorRole || 'member',
    summary: params.summary.slice(0, 320),
    ...(params.reviewCounts
      ? {
          counts: {
            totalDetections: params.totalDetections ?? 0,
            approvedCount: params.reviewCounts.approved,
            rejectedCount: params.reviewCounts.rejected,
            manualCount: params.reviewCounts.manual,
          },
        }
      : {}),
    verificationStatus: params.verificationStatus ?? null,
    originalSha256: params.originalSha256 ?? null,
    derivedSha256: params.derivedSha256 ?? null,
    createdAt: params.nowIso,
  };
}

function decodeUtf8TextStrict(bytes: Uint8Array): string {
  for (let i = 0; i < bytes.length; i += 1) {
    if (bytes[i] === 0) {
      throw new Error('Cannot redact binary content disguised as plain text/CSV.');
    }
  }
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

async function runExtraction(params: {
  bytes: Uint8Array;
  fileExtension: string;
  contentType: string;
  enabledCategories: SensitiveCategory[];
  customRules: CustomRedactionRule[];
  manualTextTargets?: Array<{
    targetText: string;
    label?: string;
    category?: SensitiveCategory;
  }>;
}): Promise<{
  scanCompleteness: RedactionScanCompleteness;
  ocrStatus: 'not_needed' | 'completed' | 'partial' | 'unavailable' | 'failed';
  pageCount: number;
  pages: PageExtractionInfo[];
  warnings: string[];
  limitations: string[];
  detections: Array<{
    pageNumber: number;
    bbox: NormalizedBBox | null;
    span: DetectedTextSpan;
    secretText: string;
  }>;
}> {
  const ext = params.fileExtension.toLowerCase();
  const warnings: string[] = [];
  const limitations: string[] = [
    'Browser-local redaction mode active: processed and stored locally in this browser session until server Admin IAM credentials are configured.',
  ];

  // 1. Plain text & CSV
  if (ext === 'txt' || ext === 'csv') {
    const text = decodeUtf8TextStrict(params.bytes);
    const spans = detectSensitiveSpansInText(text, {
      enabledCategories: params.enabledCategories,
      customRules: params.customRules,
      manualTextTargets: params.manualTextTargets,
    });
    return {
      scanCompleteness: 'complete',
      ocrStatus: 'not_needed',
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width: 800,
          height: 600,
          extractionMethod: 'native_text',
          textCharCount: text.length,
          hasRasterImages: false,
          isScannedImageOnly: false,
          warning: null,
        },
      ],
      warnings,
      limitations,
      detections: spans.map((span) => ({
        pageNumber: 1,
        bbox: null,
        span,
        secretText: text.slice(span.startOffset, span.endOffset),
      })),
    };
  }

  // 2. Raster Images (PNG / JPG / JPEG / WEBP)
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
    const dims = await activeProcessors.inspectImageDimensions(
      params.bytes,
      ext,
      params.contentType
    );
    warnings.push(
      'Automatic image OCR is unavailable in browser-only mode. Click "Draw Manual Box" above the image preview to mark sensitive text, faces, numbers, or regions to redact.'
    );
    return {
      scanCompleteness: 'partial',
      ocrStatus: 'unavailable',
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width: dims.width,
          height: dims.height,
          extractionMethod: 'unreadable',
          textCharCount: 0,
          hasRasterImages: true,
          isScannedImageOnly: false,
          ocrConfidence: null,
          warning:
            'Automatic OCR is skipped in browser-local mode; add manual redaction boxes on the image canvas.',
        },
      ],
      warnings,
      limitations,
      detections: [],
    };
  }

  // 3. PDF Documents
  if (ext === 'pdf') {
    const pdf = await activeProcessors.extractPdfLayouts(params.bytes);
    if (pdf.pageCount > MAX_PDF_PAGES_FOR_REDACTION) {
      warnings.push(
        `PDF has ${pdf.pageCount} pages; inspection capped at first ${MAX_PDF_PAGES_FOR_REDACTION} pages.`
      );
    }
    if (pdf.metadataKeys.length > 0) {
      warnings.push(
        `Embedded PDF metadata (${pdf.metadataKeys.join(', ')}) will be stripped when generating the redacted derivative.`
      );
    }

    let anyPartial = false;
    const pageInfos: PageExtractionInfo[] = [];
    const detections: Array<{
      pageNumber: number;
      bbox: NormalizedBBox | null;
      span: DetectedTextSpan;
      secretText: string;
    }> = [];

    for (const p of pdf.pages) {
      let pageWarning: string | null = null;
      if (p.isScannedImageOnly) {
        anyPartial = true;
        pageWarning =
          'Page appears to be a scanned image PDF without selectable text. Use "Draw Manual Box" to paint permanent pixel redactions over sensitive areas.';
        warnings.push(`Page ${p.pageNumber}: ${pageWarning}`);
      } else if (p.hasRasterImages) {
        warnings.push(
          `Page ${p.pageNumber} includes embedded graphics/images; clean text reconstruction omits source graphics to eliminate hidden data leaks.`
        );
      }
      if (p.hasAnnotations) {
        warnings.push(
          `Page ${p.pageNumber} contains PDF annotations/form widgets that will be stripped in the redacted PDF.`
        );
      }

      pageInfos.push({
        pageNumber: p.pageNumber,
        width: Math.round(p.width),
        height: Math.round(p.height),
        extractionMethod: p.isScannedImageOnly ? 'unreadable' : 'pdf_text_layer',
        textCharCount: p.fullText.length,
        hasRasterImages: p.hasRasterImages,
        isScannedImageOnly: p.isScannedImageOnly,
        warning: pageWarning,
      });

      const pageSpans = detectSensitiveSpansInText(p.fullText, {
        enabledCategories: params.enabledCategories,
        customRules: params.customRules,
        manualTextTargets: params.manualTextTargets,
      });

      for (const span of pageSpans) {
        const overlappingItems = p.items.filter(
          (item) => item.startOffset < span.endOffset && item.endOffset > span.startOffset
        );
        const itemBoxes = overlappingItems.map((item) => {
          const itemLen = Math.max(1, item.endOffset - item.startOffset);
          const subStart = Math.max(0, span.startOffset - item.startOffset);
          const subEnd = Math.min(itemLen, span.endOffset - item.startOffset);
          const fracStart = subStart / itemLen;
          const fracWidth = Math.max(0.08, (subEnd - subStart) / itemLen);
          return {
            x: clamp01(item.bbox.x + item.bbox.width * fracStart),
            y: item.bbox.y,
            width: clamp01(item.bbox.width * fracWidth),
            height: item.bbox.height,
          };
        });

        detections.push({
          pageNumber: p.pageNumber,
          bbox: mergeBBoxes(itemBoxes, 0.003),
          span,
          secretText: p.fullText.slice(span.startOffset, span.endOffset),
        });
      }
    }

    return {
      scanCompleteness: anyPartial ? 'partial' : 'complete',
      ocrStatus: 'not_needed',
      pageCount: pdf.pages.length,
      pages: pageInfos,
      warnings,
      limitations,
      detections,
    };
  }

  throw new Error(
    `Unsupported document extension ".${ext}". Supported formats: txt, csv, png, jpg, jpeg, webp, pdf.`
  );
}

function collectForbiddenTextTokens(
  rawText: string,
  approved: RedactionDetectionRecord[],
  secretsByDetId: Record<string, string>
): Array<{ start: number; end: number; secretText: string }> {
  const spans: Array<{ start: number; end: number; secretText: string }> = [];

  for (const det of approved) {
    if (
      typeof det.startOffset === 'number' &&
      typeof det.endOffset === 'number' &&
      det.startOffset >= 0 &&
      det.endOffset > det.startOffset &&
      det.endOffset <= rawText.length
    ) {
      const sub = rawText.slice(det.startOffset, det.endOffset);
      if (!det.matchSha256 || computeSensitiveMatchSha256(sub) === det.matchSha256) {
        spans.push({ start: det.startOffset, end: det.endOffset, secretText: sub });
        continue;
      }
    }

    const storedSecret = secretsByDetId[det.id];
    if (storedSecret && storedSecret.length >= 2) {
      let idx = rawText.indexOf(storedSecret);
      while (idx !== -1) {
        spans.push({
          start: idx,
          end: idx + storedSecret.length,
          secretText: storedSecret,
        });
        idx = rawText.indexOf(storedSecret, idx + storedSecret.length);
      }
    } else if (det.matchSha256 && det.matchSha256 !== computeSensitiveMatchSha256('manual_box')) {
      const rescanned = detectSensitiveSpansInText(rawText, {
        enabledCategories: ['personal', 'financial', 'business'],
      });
      for (const s of rescanned) {
        if (s.matchSha256 === det.matchSha256) {
          spans.push({
            start: s.startOffset,
            end: s.endOffset,
            secretText: rawText.slice(s.startOffset, s.endOffset),
          });
        }
      }
    }
  }

  spans.sort((a, b) => a.start - b.start);
  const merged: typeof spans = [];
  for (const s of spans) {
    const last = merged[merged.length - 1];
    if (last && s.start <= last.end) {
      if (s.end > last.end) {
        last.end = s.end;
        last.secretText = rawText.slice(last.start, last.end);
      }
    } else {
      merged.push({ ...s });
    }
  }
  return merged;
}

export async function scanLocalRedactionEvidence(
  ctx: LocalRedactionContext,
  input: {
    evidenceId: string;
    enabledCategories?: SensitiveCategory[];
    customRules?: CustomRedactionRule[];
  }
) {
  if (!ctx.canScan) {
    throw new Error('Your workspace role lacks permission to scan evidence for privacy redaction.');
  }
  if (!ctx.ownerUid) {
    throw new Error('Sign in with a verified account to run privacy redaction workflows.');
  }

  const evidence = await ctx.getEvidence(input.evidenceId);
  if (!evidence || evidence.workspaceId !== ctx.workspaceId) {
    throw new Error('Evidence record not found in this workspace.');
  }
  if (evidence.isArchived) {
    throw new Error('Archived evidence cannot be scanned for redaction until restored.');
  }

  const enabledCategories: SensitiveCategory[] =
    input.enabledCategories && input.enabledCategories.length > 0
      ? input.enabledCategories
      : ['personal', 'financial', 'business', 'custom'];
  const customRules = input.customRules ?? [];
  for (const rule of customRules) {
    if (!rule.enabled) continue;
    const validation = validateCustomRulePattern(rule);
    if (!validation.valid) {
      throw new Error(validation.reason ?? 'Invalid custom redaction rule.');
    }
  }

  const rawBytes = await ctx.loadEvidenceBytes(evidence);
  if (rawBytes.byteLength > MAX_EVIDENCE_FILE_BYTES) {
    throw new Error(`Evidence exceeds ${MAX_EVIDENCE_FILE_LABEL} processing limit.`);
  }

  const extraction = await runExtraction({
    bytes: rawBytes,
    fileExtension: evidence.fileExtension,
    contentType: evidence.contentType,
    enabledCategories,
    customRules,
  });

  const nowIso = new Date().toISOString();
  const jobId = generateLocalId('redjob_loc');
  const secretsByDetId: Record<string, string> = {};

  const detections: RedactionDetectionRecord[] = extraction.detections.map((item) => {
    const detId = generateLocalId('det_loc');
    if (item.secretText) {
      secretsByDetId[detId] = item.secretText;
    }
    return {
      id: detId,
      jobId,
      workspaceId: ctx.workspaceId,
      evidenceId: evidence.id,
      category: item.span.category,
      subType: item.span.subType,
      ruleId: item.span.ruleId,
      ruleLabel: item.span.ruleLabel,
      detectionMethod: item.span.detectionMethod,
      maskedPreview: item.span.maskedPreview,
      matchSha256: item.span.matchSha256,
      pageNumber: item.pageNumber,
      bbox: item.bbox,
      startOffset: item.span.startOffset,
      endOffset: item.span.endOffset,
      lineNumber: item.span.lineNumber,
      confidence: item.span.confidence,
      validationStatus: item.span.validationStatus,
      suggestedAction: item.span.suggestedAction,
      explanation: item.span.explanation,
      reviewStatus: 'pending_review',
      reviewedBy: null,
      reviewedAt: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  });

  const { categoryCounts, reviewCounts } = computeLocalDetectionCounts(detections);
  const originalAb = new ArrayBuffer(rawBytes.byteLength);
  new Uint8Array(originalAb).set(rawBytes);
  const originalSha256 =
    evidence.sha256 || (await computeArrayBufferSha256Hex(originalAb));

  const job: RedactionJobRecord = {
    id: jobId,
    workspaceId: ctx.workspaceId,
    evidenceId: evidence.id,
    originalFileName: evidence.originalFileName,
    originalContentType: evidence.contentType,
    originalFileExtension: evidence.fileExtension,
    originalFileSizeBytes: rawBytes.byteLength,
    originalSha256,
    status: 'scanned',
    scanCompleteness: extraction.scanCompleteness,
    ocrStatus: extraction.ocrStatus,
    pageCount: extraction.pageCount,
    pages: extraction.pages,
    warnings: extraction.warnings,
    limitations: extraction.limitations,
    categoryCounts,
    reviewCounts,
    enabledCategories,
    customRulesCount: customRules.filter((r) => r.enabled).length,
    confirmedBy: null,
    confirmedByName: null,
    confirmedAt: null,
    derivedEvidenceId: null,
    derivedStoragePath: null,
    derivedFileName: null,
    derivedFileSizeBytes: null,
    derivedSha256: null,
    redactionVersion: null,
    verificationStatus: 'pending',
    verificationSummary: null,
    strippedMetadataFields: [],
    failureReason: null,
    createdBy: ctx.ownerUid,
    createdByName: ctx.actorName || 'Operator',
    createdAt: nowIso,
    updatedAt: nowIso,
  };

  const auditEntry = buildAuditEntry({
    workspaceId: ctx.workspaceId,
    jobId,
    evidenceId: evidence.id,
    action: 'scan_completed',
    actorUid: ctx.ownerUid,
    actorName: ctx.actorName,
    actorRole: ctx.actorRole,
    summary: `Scanned "${evidence.originalFileName}": ${detections.length} candidate sensitive item(s) detected (${extraction.scanCompleteness}).`,
    reviewCounts,
    totalDetections: detections.length,
    originalSha256,
    nowIso,
  });

  await activeStoreAdapter.putJob({
    id: jobId,
    workspaceId: ctx.workspaceId,
    ownerUid: ctx.ownerUid,
    job,
    detections,
    secretsByDetId,
  });
  await activeStoreAdapter.appendAudit({
    id: auditEntry.id,
    workspaceId: ctx.workspaceId,
    ownerUid: ctx.ownerUid,
    audit: auditEntry,
  });

  return {
    job,
    detections,
    planSummary: buildLocalRedactionPlanSummary(job, detections),
    auditLogs: [auditEntry],
  };
}

export async function listLocalRedactionJobs(
  ctx: Pick<LocalRedactionContext, 'workspaceId' | 'ownerUid'>,
  evidenceId?: string
): Promise<{ jobs: RedactionJobRecord[]; auditLogs: RedactionAuditRecord[] }> {
  if (!ctx.ownerUid) return { jobs: [], auditLogs: [] };
  const [jobRows, auditRows] = await Promise.all([
    activeStoreAdapter.listJobs(ctx.workspaceId, ctx.ownerUid, evidenceId),
    activeStoreAdapter.listAudits(ctx.workspaceId, ctx.ownerUid, { evidenceId }),
  ]);
  return {
    jobs: jobRows.map((r) => r.job),
    auditLogs: auditRows.slice(0, 30).map((r) => r.audit),
  };
}

export async function getLocalRedactionJobDetail(
  ctx: Pick<LocalRedactionContext, 'workspaceId' | 'ownerUid'>,
  jobId: string
): Promise<{
  job: RedactionJobRecord;
  detections: RedactionDetectionRecord[];
  planSummary: RedactionPlanSummary;
  auditLogs: RedactionAuditRecord[];
}> {
  if (!ctx.ownerUid) {
    throw new Error('Sign in with a verified account to inspect redaction jobs.');
  }
  const stored = await activeStoreAdapter.getJob(ctx.workspaceId, ctx.ownerUid, jobId);
  if (!stored) {
    throw new Error('Redaction job not found in this workspace.');
  }
  const auditRows = await activeStoreAdapter.listAudits(ctx.workspaceId, ctx.ownerUid, { jobId });
  return {
    job: stored.job,
    detections: stored.detections,
    planSummary: buildLocalRedactionPlanSummary(stored.job, stored.detections),
    auditLogs: auditRows.map((r) => r.audit),
  };
}

export async function reviewLocalRedactionJob(
  ctx: LocalRedactionContext,
  input: Omit<ReviewRedactionInput, 'workspaceId'>
): Promise<{
  job: RedactionJobRecord;
  detections: RedactionDetectionRecord[];
  planSummary: RedactionPlanSummary;
  auditEntry: RedactionAuditRecord;
}> {
  const requiresApprovePerm =
    input.operation === 'approve_detection' ||
    input.operation === 'bulk_approve' ||
    input.operation === 'reset_detection';

  if (requiresApprovePerm && !ctx.canApprove) {
    throw new Error('Your workspace role lacks approval permission for redaction decisions.');
  }
  if (!requiresApprovePerm && !ctx.canScan) {
    throw new Error('Your workspace role lacks permission to update redaction selections.');
  }
  if (!ctx.ownerUid) {
    throw new Error('Sign in with a verified account to review redactions.');
  }

  const stored = await activeStoreAdapter.getJob(ctx.workspaceId, ctx.ownerUid, input.jobId);
  if (!stored) {
    throw new Error('Redaction job not found in this workspace.');
  }
  const { job } = stored;
  if (job.status === 'completed' && job.derivedEvidenceId) {
    throw new Error(
      'This redaction job has already generated a sealed derivative. Start a new scan if another version is required.'
    );
  }

  const nextList = stored.detections.map((d) => ({ ...d }));
  const nextSecrets: Record<string, string> = { ...stored.secretsByDetId };
  const nowIso = new Date().toISOString();
  let auditAction: RedactionAuditAction = 'detections_bulk_updated';
  let summary = '';

  if (
    input.operation === 'approve_detection' ||
    input.operation === 'reject_detection' ||
    input.operation === 'reset_detection'
  ) {
    const idSet = new Set(input.detectionIds ?? []);
    if (idSet.size === 0) {
      throw new Error('detectionIds required for individual review.');
    }
    const nextStatus =
      input.operation === 'approve_detection'
        ? 'approved'
        : input.operation === 'reject_detection'
          ? 'rejected'
          : 'pending_review';
    let changed = 0;
    for (const det of nextList) {
      if (!idSet.has(det.id)) continue;
      if (det.reviewStatus === 'manually_added' && nextStatus !== 'rejected') continue;
      det.reviewStatus = nextStatus;
      det.reviewedBy = ctx.ownerUid;
      det.reviewedAt = nowIso;
      det.updatedAt = nowIso;
      changed += 1;
    }
    auditAction =
      input.operation === 'approve_detection'
        ? 'detection_approved'
        : input.operation === 'reject_detection'
          ? 'detection_rejected'
          : 'detections_bulk_updated';
    summary = `${
      input.operation === 'approve_detection'
        ? 'Approved'
        : input.operation === 'reject_detection'
          ? 'Rejected'
          : 'Reset'
    } ${changed} detection(s) in job ${job.id}.`;
  } else if (input.operation === 'bulk_approve' || input.operation === 'bulk_reject') {
    const targetStatus = input.operation === 'bulk_approve' ? 'approved' : 'rejected';
    let changed = 0;
    for (const det of nextList) {
      if (det.reviewStatus === 'manually_added') continue;
      if (input.categoryFilter && det.category !== input.categoryFilter) continue;
      det.reviewStatus = targetStatus;
      det.reviewedBy = ctx.ownerUid;
      det.reviewedAt = nowIso;
      det.updatedAt = nowIso;
      changed += 1;
    }
    auditAction = 'detections_bulk_updated';
    summary = `${input.operation === 'bulk_approve' ? 'Bulk approved' : 'Bulk rejected'} ${changed} detection(s)${
      input.categoryFilter ? ` in category ${input.categoryFilter}` : ''
    }.`;
  } else if (input.operation === 'add_manual_box') {
    if (!input.manualBox) {
      throw new Error('Manual redaction box coordinates are required.');
    }
    if (input.manualBox.pageNumber < 1 || input.manualBox.pageNumber > job.pageCount) {
      throw new Error(
        `Page number ${input.manualBox.pageNumber} exceeds document page count (${job.pageCount}).`
      );
    }

    const det: RedactionDetectionRecord = {
      id: generateLocalId('det_loc'),
      jobId: job.id,
      workspaceId: job.workspaceId,
      evidenceId: job.evidenceId,
      category: input.manualBox.category ?? 'custom',
      subType: 'manual_region',
      ruleId: 'manual_box',
      ruleLabel: input.manualBox.label?.trim() || 'Manual Redaction Box',
      detectionMethod: 'manual_box',
      maskedPreview: '[MANUAL BOX]',
      matchSha256: computeSensitiveMatchSha256('manual_box'),
      pageNumber: input.manualBox.pageNumber,
      bbox: {
        x: Number(input.manualBox.bbox.x.toFixed(4)),
        y: Number(input.manualBox.bbox.y.toFixed(4)),
        width: Number(
          Math.min(1 - input.manualBox.bbox.x, input.manualBox.bbox.width).toFixed(4)
        ),
        height: Number(
          Math.min(1 - input.manualBox.bbox.y, input.manualBox.bbox.height).toFixed(4)
        ),
      },
      startOffset: null,
      endOffset: null,
      lineNumber: null,
      confidence: 1,
      validationStatus: 'manual',
      suggestedAction: 'manual_redact',
      explanation: 'Manually drawn redaction bounding box by workspace reviewer.',
      reviewStatus: 'manually_added',
      reviewedBy: ctx.ownerUid,
      reviewedAt: nowIso,
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    nextList.push(det);
    auditAction = 'manual_box_added';
    summary = `Added manual redaction box on page ${det.pageNumber}.`;
  } else if (input.operation === 'add_manual_text') {
    const targetText = input.manualText?.targetText?.trim() ?? '';
    if (targetText.length < 2) {
      throw new Error('Manual target text must be at least 2 characters.');
    }
    const evidence = await ctx.getEvidence(job.evidenceId);
    if (!evidence) {
      throw new Error('Source evidence record not found.');
    }
    const rawBytes = await ctx.loadEvidenceBytes(evidence);
    const manualExtract = await runExtraction({
      bytes: rawBytes,
      fileExtension: evidence.fileExtension,
      contentType: evidence.contentType,
      enabledCategories: ['custom'],
      customRules: [],
      manualTextTargets: [
        {
          targetText,
          label: input.manualText?.label,
          category: input.manualText?.category ?? 'custom',
        },
      ],
    });
    const manualHits = manualExtract.detections.filter(
      (d) => d.span.detectionMethod === 'manual_text'
    );
    if (manualHits.length === 0) {
      throw new Error(
        'The specified manual text string was not found in the extractable text of this document.'
      );
    }

    for (const hit of manualHits) {
      const detId = generateLocalId('det_loc');
      if (hit.secretText) {
        nextSecrets[detId] = hit.secretText;
      }
      nextList.push({
        id: detId,
        jobId: job.id,
        workspaceId: job.workspaceId,
        evidenceId: job.evidenceId,
        category: input.manualText?.category ?? 'custom',
        subType: 'custom_pattern',
        ruleId: hit.span.ruleId,
        ruleLabel: input.manualText?.label?.trim() || 'Manual Text Redaction',
        detectionMethod: 'manual_text',
        maskedPreview: hit.span.maskedPreview,
        matchSha256: hit.span.matchSha256,
        pageNumber: hit.pageNumber,
        bbox: hit.bbox,
        startOffset: hit.span.startOffset,
        endOffset: hit.span.endOffset,
        lineNumber: hit.span.lineNumber,
        confidence: 1,
        validationStatus: 'manual',
        suggestedAction: 'manual_redact',
        explanation: 'Manually added text redaction target matched cleanly in document text.',
        reviewStatus: 'manually_added',
        reviewedBy: ctx.ownerUid,
        reviewedAt: nowIso,
        createdAt: nowIso,
        updatedAt: nowIso,
      });
    }
    auditAction = 'manual_text_added';
    summary = `Added ${manualHits.length} manual text redaction match(es).`;
  } else if (input.operation === 'remove_manual') {
    const idSet = new Set(input.detectionIds ?? []);
    let removed = 0;
    for (let i = nextList.length - 1; i >= 0; i -= 1) {
      if (idSet.has(nextList[i].id) && nextList[i].reviewStatus === 'manually_added') {
        delete nextSecrets[nextList[i].id];
        nextList.splice(i, 1);
        removed += 1;
      }
    }
    if (removed === 0) {
      throw new Error(
        'Only manually added detections can be removed; use reject for automated detections.'
      );
    }
    auditAction = 'manual_detection_removed';
    summary = `Removed ${removed} manual redaction item(s).`;
  }

  const { categoryCounts, reviewCounts } = computeLocalDetectionCounts(nextList);
  const updatedJob: RedactionJobRecord = {
    ...job,
    status: 'in_review',
    categoryCounts,
    reviewCounts,
    updatedAt: nowIso,
  };

  const auditEntry = buildAuditEntry({
    workspaceId: ctx.workspaceId,
    jobId: job.id,
    evidenceId: job.evidenceId,
    action: auditAction,
    actorUid: ctx.ownerUid,
    actorName: ctx.actorName,
    actorRole: ctx.actorRole,
    summary,
    reviewCounts,
    totalDetections: nextList.length,
    originalSha256: job.originalSha256,
    nowIso,
  });

  await activeStoreAdapter.putJob({
    ...stored,
    job: updatedJob,
    detections: nextList,
    secretsByDetId: nextSecrets,
  });
  await activeStoreAdapter.appendAudit({
    id: auditEntry.id,
    workspaceId: ctx.workspaceId,
    ownerUid: ctx.ownerUid,
    audit: auditEntry,
  });

  return {
    job: updatedJob,
    detections: nextList,
    planSummary: buildLocalRedactionPlanSummary(updatedJob, nextList),
    auditEntry,
  };
}

export async function generateLocalRedactedDerivative(
  ctx: LocalRedactionContext,
  input: {
    jobId: string;
    confirmed: boolean;
    clientRequestId?: string;
    description?: string;
    linkSameTransactions?: boolean;
  }
): Promise<{
  job: RedactionJobRecord;
  derivedEvidence: EvidenceRecord;
  originalEvidence?: EvidenceRecord;
  auditEntry?: RedactionAuditRecord;
  idempotentReplay: boolean;
}> {
  if (!ctx.canApprove) {
    throw new Error('Your workspace role lacks approval permission to finalize derivatives.');
  }
  if (!ctx.ownerUid) {
    throw new Error('Sign in with a verified account to generate redacted derivatives.');
  }
  if (!input.confirmed) {
    throw new Error(
      'Explicit human confirmation is required before generating a redacted derivative.'
    );
  }

  const stored = await activeStoreAdapter.getJob(ctx.workspaceId, ctx.ownerUid, input.jobId);
  if (!stored) {
    throw new Error('Redaction job not found in this workspace.');
  }

  const { job, detections, secretsByDetId } = stored;

  // Idempotent replay
  if (job.status === 'completed' && job.derivedEvidenceId) {
    const existingDerived = await ctx.getEvidence(job.derivedEvidenceId);
    if (existingDerived) {
      return {
        job,
        derivedEvidence: existingDerived,
        idempotentReplay: true,
      };
    }
  }

  const activeStatuses = new Set<DetectionReviewStatus>(['approved', 'manually_added']);
  const approved = detections.filter((d) => activeStatuses.has(d.reviewStatus));
  if (approved.length === 0) {
    throw new Error(
      'Approve at least one sensitive detection or add a manual redaction box before generating a derivative.'
    );
  }

  const originalEvidence = await ctx.getEvidence(job.evidenceId);
  if (!originalEvidence || originalEvidence.workspaceId !== ctx.workspaceId) {
    throw new Error('Original evidence record not found in this workspace.');
  }

  const originalBytes = await ctx.loadEvidenceBytes(originalEvidence);
  const origAb = new ArrayBuffer(originalBytes.byteLength);
  new Uint8Array(origAb).set(originalBytes);
  const currentOriginalSha256 = await computeArrayBufferSha256Hex(origAb);
  if (originalEvidence.sha256 && originalEvidence.sha256 !== currentOriginalSha256) {
    throw new Error(
      'Original evidence SHA-256 mismatch detected; refusing to derive from altered source bytes.'
    );
  }

  const ext = originalEvidence.fileExtension.toLowerCase();
  let outputBytes: Uint8Array;
  let outputExt = ext;
  let outputMime = EXTENSION_TO_CANONICAL_MIME[ext] || originalEvidence.contentType;
  let verificationStatus: Exclude<RedactionVerificationStatus, 'pending'> = 'verified_redacted';
  let verificationSummary = '';
  let strippedMetadataFields: string[] = [];
  const extraLimitations: string[] = [];

  if (ext === 'txt' || ext === 'csv') {
    const rawText = decodeUtf8TextStrict(originalBytes);
    const spans = collectForbiddenTextTokens(rawText, approved, secretsByDetId);
    if (spans.length === 0) {
      throw new Error(
        'Could not resolve approved detection offsets against the original text file.'
      );
    }

    const forbiddenSecrets = Array.from(
      new Set([
        ...spans.map((s) => s.secretText.trim()).filter((s) => s.length >= 3),
        ...approved
          .map((d) => (secretsByDetId[d.id] ?? '').trim())
          .filter((s) => s.length >= 3),
      ])
    );

    let outText = rawText;
    for (let i = spans.length - 1; i >= 0; i -= 1) {
      const s = spans[i];
      outText = `${outText.slice(0, s.start)}[REDACTED]${outText.slice(s.end)}`;
    }
    for (const secret of forbiddenSecrets) {
      if (secret.length >= 4 && outText.includes(secret)) {
        outText = outText.split(secret).join('[REDACTED]');
      }
    }
    for (const secret of forbiddenSecrets) {
      if (outText.includes(secret)) {
        throw new Error(
          'Post-redaction verification found a target string still present in the generated text/CSV.'
        );
      }
    }

    outputBytes = new TextEncoder().encode(outText);
    verificationSummary = `Replaced ${spans.length} sensitive text span(s) cleanly with [REDACTED] and verified zero approved tokens remain in the output bytes.`;
    strippedMetadataFields = ext === 'csv' ? ['CSV:CellSanitized'] : ['TXT:LineSanitized'];
  } else if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
    const boxes = approved
      .map((d) => d.bbox)
      .filter((b): b is NormalizedBBox => Boolean(b && b.width > 0 && b.height > 0));
    if (boxes.length === 0) {
      throw new Error(
        'Approved detections on this image lack bounding coordinates. Draw manual redaction boxes on the canvas before generating.'
      );
    }
    const imgResult = await activeProcessors.redactImageBytes({
      bytes: originalBytes,
      ext,
      contentType: outputMime,
      boxes,
    });
    outputBytes = imgResult.outputBytes;
    outputMime = imgResult.contentType;
    outputExt = imgResult.fileExtension;
    strippedMetadataFields = imgResult.strippedMetadataFields;
    verificationSummary = `Permanently painted ${boxes.length} opaque redaction box(es), stripped image metadata (${strippedMetadataFields.join(', ')}), and verified redacted pixels.`;
  } else if (ext === 'pdf') {
    const pdf = await activeProcessors.extractPdfLayouts(originalBytes);
    const outDoc = await PDFDocument.create();
    const regularFont = await outDoc.embedFont(StandardFonts.Helvetica);
    const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setProducer('PROOFLY Local Privacy Pipeline');
    outDoc.setCreator('PROOFLY Browser Redaction Engine');

    const forbiddenSecrets = new Set<string>();
    let redactedRegionCount = 0;
    let usedScannedRaster = false;

    for (const pageLayout of pdf.pages) {
      const pageApproved = approved.filter((d) => d.pageNumber === pageLayout.pageNumber);
      const approvedBoxesOnPage = pageApproved
        .map((d) => d.bbox)
        .filter((b): b is NormalizedBBox => Boolean(b));

      const outPage = outDoc.addPage([pageLayout.width, pageLayout.height]);

      if (pageLayout.isScannedImageOnly) {
        if (!activeProcessors.renderScannedPdfPageRedactedPng) {
          throw new Error(
            `Page ${pageLayout.pageNumber} is a scanned image PDF and requires a browser canvas to raster-redact safely.`
          );
        }
        const pngBytes = await activeProcessors.renderScannedPdfPageRedactedPng({
          bytes: originalBytes,
          pageNumber: pageLayout.pageNumber,
          boxes: approvedBoxesOnPage,
        });
        const embeddedPng = await outDoc.embedPng(pngBytes);
        outPage.drawImage(embeddedPng, {
          x: 0,
          y: 0,
          width: pageLayout.width,
          height: pageLayout.height,
        });
        usedScannedRaster = true;
        redactedRegionCount += approvedBoxesOnPage.length;
        continue;
      }

      const textApprovedSpans = collectForbiddenTextTokens(
        pageLayout.fullText,
        pageApproved,
        secretsByDetId
      );
      for (const s of textApprovedSpans) {
        if (s.secretText.trim().length >= 3) {
          forbiddenSecrets.add(s.secretText.trim());
        }
      }
      for (const det of pageApproved) {
        const storedSecret = secretsByDetId[det.id];
        if (storedSecret && storedSecret.trim().length >= 3) {
          forbiddenSecrets.add(storedSecret.trim());
        }
      }

      for (const item of pageLayout.items) {
        const overlappingTextSpans = textApprovedSpans.filter(
          (s) => s.start < item.endOffset && s.end > item.startOffset
        );
        const overlappingBox = approvedBoxesOnPage.some((box) => boxesOverlap(item.bbox, box));

        let finalStr = item.str;
        let wasRedacted = false;

        if (overlappingTextSpans.length > 0) {
          let scrubbed = item.str;
          for (const s of overlappingTextSpans) {
            const localStart = Math.max(0, s.start - item.startOffset);
            const localEnd = Math.min(item.str.length, s.end - item.startOffset);
            if (localEnd > localStart) {
              const fragment = item.str.slice(localStart, localEnd).trim();
              if (fragment.length >= 3) forbiddenSecrets.add(fragment);
            }
            if (s.secretText && scrubbed.includes(s.secretText)) {
              scrubbed = scrubbed
                .split(s.secretText)
                .join(' '.repeat(Math.min(18, s.secretText.length)));
            }
          }
          if (scrubbed === item.str) {
            const s0 = overlappingTextSpans[0];
            const ls = Math.max(0, s0.start - item.startOffset);
            const le = Math.min(item.str.length, s0.end - item.startOffset);
            scrubbed = `${item.str.slice(0, ls)}${' '.repeat(
              Math.max(4, Math.min(18, le - ls))
            )}${item.str.slice(le)}`;
          }
          finalStr = scrubbed;
          wasRedacted = true;
        } else if (overlappingBox) {
          const trimmed = item.str.trim();
          if (trimmed.length >= 3) forbiddenSecrets.add(trimmed);
          finalStr = '';
          wasRedacted = true;
        }

        for (const secret of forbiddenSecrets) {
          if (secret.length >= 4 && finalStr.includes(secret)) {
            finalStr = finalStr.split(secret).join(' '.repeat(Math.min(18, secret.length)));
            wasRedacted = true;
          }
        }

        if (wasRedacted && finalStr.trim() === '') {
          continue;
        }

        const safeAscii = finalStr.replace(/[^\x20-\x7E]/g, ' ');
        if (safeAscii.trim().length > 0) {
          outPage.drawText(safeAscii, {
            x: Math.max(12, Math.min(pageLayout.width - 24, item.pdfX)),
            y: Math.max(12, Math.min(pageLayout.height - 16, item.pdfY)),
            size: Math.max(7, Math.min(28, item.fontSize)),
            font: item.isBold ? boldFont : regularFont,
            color: rgb(0.08, 0.1, 0.14),
          });
        }
      }

      for (const box of approvedBoxesOnPage) {
        const bx = box.x * pageLayout.width;
        const bw = Math.max(24, box.width * pageLayout.width);
        const bh = Math.max(12, box.height * pageLayout.height);
        const by = pageLayout.height - box.y * pageLayout.height - bh;

        outPage.drawRectangle({
          x: Math.max(4, bx),
          y: Math.max(4, by),
          width: Math.min(pageLayout.width - 8, bw),
          height: bh,
          color: rgb(0.06, 0.09, 0.16),
        });
        outPage.drawText('[REDACTED]', {
          x: Math.max(6, bx + 3),
          y: Math.max(6, by + Math.max(2, (bh - 7) / 2)),
          size: Math.min(8, Math.max(6, bh * 0.55)),
          font: boldFont,
          color: rgb(0.95, 0.97, 1),
        });
        redactedRegionCount += 1;
      }
    }

    outputBytes = await outDoc.save();

    // Post-write verification on generated PDF
    const verifyLayouts = await activeProcessors.extractPdfLayouts(outputBytes);
    const extractedAllText = verifyLayouts.pages.map((p) => p.fullText).join('\n');
    const rawLatin1 = new TextDecoder('latin1').decode(outputBytes);

    for (const secret of forbiddenSecrets) {
      if (secret.length >= 3 && extractedAllText.includes(secret)) {
        throw new Error(
          'Post-redaction PDF verification found an approved sensitive token still extractable from the generated PDF.'
        );
      }
      if (secret.length >= 6 && rawLatin1.includes(secret)) {
        throw new Error(
          'Post-redaction PDF verification found raw unredacted bytes in the generated PDF stream.'
        );
      }
    }

    strippedMetadataFields = [
      ...(pdf.metadataKeys.length > 0
        ? pdf.metadataKeys.map((k) => `PDF Info:${k}`)
        : ['PDF Info Dictionary']),
      'Annotations/AcroForms',
      usedScannedRaster ? 'Scanned Layer Raster-Rebuilt' : 'Embedded Source XObjects',
    ];
    verificationSummary = `Rebuilt clean PDF removing ${forbiddenSecrets.size} sensitive string(s) across ${Math.max(
      1,
      redactedRegionCount
    )} region(s), stripped metadata/annotations, and verified zero approved tokens remain.`;
  } else {
    throw new Error(`Unsupported format ".${ext}" for redaction generation.`);
  }

  if (outputBytes.byteLength > MAX_EVIDENCE_FILE_BYTES) {
    throw new Error(`Generated redacted file exceeds ${MAX_EVIDENCE_FILE_LABEL} ceiling.`);
  }

  // Count prior derivatives for version numbering
  const allWorkspaceEvidence = ctx.listWorkspaceEvidence ? await ctx.listWorkspaceEvidence() : [];
  const priorDerivatives = allWorkspaceEvidence.filter(
    (item) => item.isRedactedDerivative && item.originalEvidenceId === originalEvidence.id
  ).length;
  const redactionVersion = priorDerivatives + 1;
  const baseForName =
    outputExt !== ext && !(ext === 'jpeg' && outputExt === 'jpg') && !(ext === 'jpg' && outputExt === 'jpeg')
      ? originalEvidence.originalFileName.replace(/\.[^.]+$/, `.${outputExt}`)
      : originalEvidence.originalFileName;
  const named = deriveRedactedFileName(baseForName, redactionVersion);
  const nowIso = new Date().toISOString();

  const outAb = new ArrayBuffer(outputBytes.byteLength);
  new Uint8Array(outAb).set(outputBytes);

  const derivedDescription =
    input.description?.trim() ||
    `Privacy-redacted derivative (v${redactionVersion}) of "${originalEvidence.originalFileName}". Original evidence preserved unmodified.`;

  const derivedEvidence = await saveLocalEvidenceUpload({
    workspaceId: ctx.workspaceId,
    actorUid: ctx.ownerUid,
    actorName: ctx.actorName || 'Operator',
    originalFileName: named.originalFileName,
    safeFileName: named.safeFileName,
    canonicalContentType: outputMime,
    fileExtension: outputExt,
    fileBuffer: outAb,
    category: originalEvidence.category,
    description: derivedDescription,
    documentDate: originalEvidence.documentDate,
    transactionIds: input.linkSameTransactions !== false ? originalEvidence.transactionIds : [],
    reviewStatus: 'verified',
    extractionStatus: 'completed',
    isRedactedDerivative: true,
    originalEvidenceId: originalEvidence.id,
    redactionJobId: job.id,
    redactionVersion,
    redactionVerificationStatus: verificationStatus,
    approvedDetectionCount: approved.length,
    redactedAt: nowIso,
    redactedBy: ctx.ownerUid,
  });

  const { categoryCounts, reviewCounts } = computeLocalDetectionCounts(detections);
  const completedJob: RedactionJobRecord = {
    ...job,
    status: 'completed',
    confirmedBy: ctx.ownerUid,
    confirmedByName: ctx.actorName || 'Operator',
    confirmedAt: nowIso,
    derivedEvidenceId: derivedEvidence.id,
    derivedStoragePath: derivedEvidence.storagePath,
    derivedFileName: derivedEvidence.originalFileName,
    derivedFileSizeBytes: derivedEvidence.fileSizeBytes,
    derivedSha256: derivedEvidence.sha256,
    redactionVersion,
    verificationStatus,
    verificationSummary,
    strippedMetadataFields,
    limitations: Array.from(new Set([...job.limitations, ...extraLimitations])),
    categoryCounts,
    reviewCounts,
    updatedAt: nowIso,
  };

  const auditEntry = buildAuditEntry({
    workspaceId: ctx.workspaceId,
    jobId: job.id,
    evidenceId: originalEvidence.id,
    derivedEvidenceId: derivedEvidence.id,
    action: 'derivative_generated',
    actorUid: ctx.ownerUid,
    actorName: ctx.actorName,
    actorRole: ctx.actorRole,
    summary: `Generated verified redacted derivative v${redactionVersion} (${derivedEvidence.originalFileName}) removing ${approved.length} approved item(s).`,
    reviewCounts,
    totalDetections: detections.length,
    verificationStatus,
    originalSha256: currentOriginalSha256,
    derivedSha256: derivedEvidence.sha256,
    nowIso,
  });

  await activeStoreAdapter.putJob({
    ...stored,
    job: completedJob,
    clientRequestId: input.clientRequestId,
  });
  await activeStoreAdapter.appendAudit({
    id: auditEntry.id,
    workspaceId: ctx.workspaceId,
    ownerUid: ctx.ownerUid,
    audit: auditEntry,
  });

  return {
    job: completedJob,
    derivedEvidence,
    originalEvidence,
    auditEntry,
    idempotentReplay: false,
  };
}
