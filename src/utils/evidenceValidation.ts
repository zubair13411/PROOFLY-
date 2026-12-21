import type { EvidenceCategory, EvidenceReferenceIdentifiers } from '../types/evidence';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatEvidenceFileSize,
} from './evidenceSizePolicy';

export { MAX_EVIDENCE_FILE_BYTES, MAX_EVIDENCE_FILE_LABEL };

export const EVIDENCE_BLUEPRINT_LIMITS = {
  ID_MIN: 4,
  ID_MAX: 128,
  ID_PATTERN: /^[a-zA-Z0-9_-]+$/,
  ORIGINAL_NAME_MAX: 160,
  SAFE_NAME_MAX: 120,
  DESCRIPTION_MAX: 1000,
  MAX_LINKED_TRANSACTIONS: 50,
  DATE_PATTERN: /^\d{4}-\d{2}-\d{2}$/,
  SHA256_PATTERN: /^[a-f0-9]{64}$/,
} as const;

export const ALLOWED_EVIDENCE_EXTENSIONS = new Set([
  'pdf',
  'jpg',
  'jpeg',
  'png',
  'webp',
  'txt',
  'csv',
]);

export const EXTENSION_TO_CANONICAL_MIME: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  txt: 'text/plain',
  csv: 'text/csv',
};

const ACCEPTED_MIME_PER_EXTENSION: Record<string, ReadonlySet<string>> = {
  pdf: new Set(['application/pdf']),
  jpg: new Set(['image/jpeg']),
  jpeg: new Set(['image/jpeg']),
  png: new Set(['image/png']),
  webp: new Set(['image/webp']),
  txt: new Set(['text/plain']),
  csv: new Set(['text/csv', 'application/csv', 'application/vnd.ms-excel', 'text/plain']),
};

export const EVIDENCE_CATEGORY_LABELS: Record<EvidenceCategory, string> = {
  invoice: 'Invoice',
  receipt: 'Receipt',
  payment_proof: 'Payment Proof',
  waybill: 'Courier Waybill',
  delivery_confirmation: 'Delivery Confirmation',
  customer_message: 'Customer Message',
  refund_proof: 'Refund Proof',
  contract: 'Contract / Agreement',
  photo_proof: 'Photo Proof',
  other: 'Other Supporting File',
};

export interface ValidatedFileInfo {
  valid: boolean;
  error?: string;
  originalFileName: string;
  safeFileName: string;
  fileExtension: string;
  canonicalContentType: string;
  fileSizeBytes: number;
}

export function extractFileExtension(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop()?.trim() ?? '';
  const lastDot = base.lastIndexOf('.');
  if (lastDot <= 0 || lastDot === base.length - 1) return '';
  return base.slice(lastDot + 1).toLowerCase();
}

export function sanitizeFileName(rawFileName: string): string {
  const strippedPath = rawFileName.split(/[\\/]/).pop() ?? '';
  // Strip ASCII control characters and zero-width characters
  let cleaned = strippedPath.replace(/[\u0000-\u001f\u007f]/g, '').trim();
  // Remove leading dots to prevent hidden filenames or '.' / '..' traversal
  cleaned = cleaned.replace(/^\.+/, '');
  const ext = extractFileExtension(cleaned);
  const stemRaw = ext ? cleaned.slice(0, -(ext.length + 1)) : cleaned;

  const safeStem = stemRaw
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '')
    .slice(0, Math.max(12, EVIDENCE_BLUEPRINT_LIMITS.SAFE_NAME_MAX - (ext ? ext.length + 1 : 0)));

  const finalStem = safeStem || 'evidence_file';
  return ext ? `${finalStem}.${ext}` : finalStem;
}

export function validateEvidenceFile(params: {
  name: string;
  size: number;
  type: string;
  maxBytes?: number;
}): ValidatedFileInfo {
  const requestedCap = params.maxBytes;
  const maxBytes =
    typeof requestedCap === 'number' && Number.isFinite(requestedCap) && requestedCap > 0
      ? Math.min(requestedCap, MAX_EVIDENCE_FILE_BYTES)
      : MAX_EVIDENCE_FILE_BYTES;
  const rawName = (params.name ?? '').trim();

  if (!rawName || rawName === '.' || rawName === '..') {
    return {
      valid: false,
      error: 'Select a valid file with a filename.',
      originalFileName: rawName,
      safeFileName: '',
      fileExtension: '',
      canonicalContentType: '',
      fileSizeBytes: 0,
    };
  }

  if (rawName.includes('\0') || rawName.includes('..')) {
    return {
      valid: false,
      error: 'Filename contains disallowed path characters.',
      originalFileName: rawName,
      safeFileName: '',
      fileExtension: '',
      canonicalContentType: '',
      fileSizeBytes: params.size,
    };
  }

  const ext = extractFileExtension(rawName);
  if (!ext || !ALLOWED_EVIDENCE_EXTENSIONS.has(ext)) {
    return {
      valid: false,
      error:
        'Unsupported file type. Allowed formats: PDF, JPG, JPEG, PNG, WEBP, TXT, and CSV.',
      originalFileName: rawName.slice(0, EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
      safeFileName: '',
      fileExtension: ext,
      canonicalContentType: '',
      fileSizeBytes: params.size,
    };
  }

  if (!Number.isFinite(params.size) || params.size <= 0) {
    return {
      valid: false,
      error: 'Empty files (0 bytes) cannot be stored in the Evidence Vault.',
      originalFileName: rawName.slice(0, EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
      safeFileName: '',
      fileExtension: ext,
      canonicalContentType: '',
      fileSizeBytes: 0,
    };
  }

  if (params.size > maxBytes) {
    return {
      valid: false,
      error: `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL}. Selected file is ${formatEvidenceFileSize(
        params.size
      )} (${params.size.toLocaleString('en-US')} bytes).`,
      originalFileName: rawName.slice(0, EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
      safeFileName: '',
      fileExtension: ext,
      canonicalContentType: '',
      fileSizeBytes: params.size,
    };
  }

  const reportedMime = (params.type ?? '').split(';')[0].trim().toLowerCase();
  const acceptedMimes = ACCEPTED_MIME_PER_EXTENSION[ext];
  // Some OS/browser combinations omit MIME type for .txt or .csv; if reported, enforce allowlist match.
  if (reportedMime && !acceptedMimes.has(reportedMime)) {
    return {
      valid: false,
      error: `File MIME type '${reportedMime}' does not match .${ext} extension.`,
      originalFileName: rawName.slice(0, EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
      safeFileName: '',
      fileExtension: ext,
      canonicalContentType: '',
      fileSizeBytes: params.size,
    };
  }

  const safeFileName = sanitizeFileName(rawName);
  const canonicalContentType = EXTENSION_TO_CANONICAL_MIME[ext];

  return {
    valid: true,
    originalFileName: rawName
      .split(/[\\/]/)
      .pop()!
      .replace(/[\u0000-\u001f\u007f]/g, '')
      .trim()
      .slice(0, EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
    safeFileName,
    fileExtension: ext,
    canonicalContentType,
    fileSizeBytes: params.size,
  };
}

function startsWithBytes(bytes: Uint8Array, sig: ReadonlyArray<number>, offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i += 1) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

export function validateEvidenceMagicBytes(params: {
  bytes: Uint8Array;
  extension: string;
}): { valid: boolean; error?: string } {
  const { bytes } = params;
  const ext = params.extension.trim().toLowerCase().replace(/^\./, '');

  if (!bytes || bytes.length === 0) {
    return { valid: false, error: 'Empty files (0 bytes) cannot be stored in the Evidence Vault.' };
  }

  if (ext === 'pdf') {
    // %PDF-
    if (!startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      return { valid: false, error: 'File contents do not match a valid PDF signature (%PDF-).' };
    }
    return { valid: true };
  }

  if (ext === 'png') {
    // \x89PNG\r\n\x1a\n
    if (!startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      return { valid: false, error: 'File contents do not match a valid PNG image signature.' };
    }
    return { valid: true };
  }

  if (ext === 'jpg' || ext === 'jpeg') {
    // FF D8 FF
    if (!startsWithBytes(bytes, [0xff, 0xd8, 0xff])) {
      return { valid: false, error: 'File contents do not match a valid JPEG image signature.' };
    }
    return { valid: true };
  }

  if (ext === 'webp') {
    // RIFF....WEBP
    if (
      bytes.length < 12 ||
      !startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) ||
      !startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)
    ) {
      return { valid: false, error: 'File contents do not match a valid WebP image signature.' };
    }
    return { valid: true };
  }

  if (ext === 'txt' || ext === 'csv') {
    for (let i = 0; i < bytes.length; i += 1) {
      if (bytes[i] === 0x00) {
        return {
          valid: false,
          error: `Binary NUL bytes are not permitted in .${ext} files.`,
        };
      }
    }
    if (
      startsWithBytes(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d]) || // %PDF-
      startsWithBytes(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]) || // PNG
      startsWithBytes(bytes, [0xff, 0xd8, 0xff]) || // JPEG
      (bytes.length >= 12 &&
        startsWithBytes(bytes, [0x52, 0x49, 0x46, 0x46], 0) &&
        startsWithBytes(bytes, [0x57, 0x45, 0x42, 0x50], 8)) || // WebP
      startsWithBytes(bytes, [0x4d, 0x5a]) || // MZ (PE/EXE)
      startsWithBytes(bytes, [0x7f, 0x45, 0x4c, 0x46]) || // ELF
      startsWithBytes(bytes, [0x50, 0x4b, 0x03, 0x04]) || // ZIP/DOCX/JAR
      startsWithBytes(bytes, [0x47, 0x49, 0x46, 0x38]) // GIF8
    ) {
      return {
        valid: false,
        error: `Binary file signature detected inside .${ext} upload.`,
      };
    }
    try {
      new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
      return {
        valid: false,
        error: `File contents for .${ext} must be valid UTF-8 text.`,
      };
    }
    return { valid: true };
  }

  return { valid: false, error: `Unsupported file format '.${ext}'.` };
}

export function buildEvidenceStoragePath(
  workspaceId: string,
  evidenceId: string,
  safeFileName: string
): string {
  if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(workspaceId)) {
    throw new Error('Invalid workspaceId for evidence storage path.');
  }
  if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(evidenceId)) {
    throw new Error('Invalid evidenceId for evidence storage path.');
  }
  const normalizedName = sanitizeFileName(safeFileName);
  if (!normalizedName || normalizedName.includes('/') || normalizedName.includes('..')) {
    throw new Error('Invalid safeFileName for evidence storage path.');
  }
  return `workspaces/${workspaceId}/evidence/${evidenceId}/${normalizedName}`;
}

export function sanitizeReferenceIdentifiers(
  raw?: EvidenceReferenceIdentifiers
): EvidenceReferenceIdentifiers | undefined {
  if (!raw) return undefined;
  const out: EvidenceReferenceIdentifiers = {};
  const strFields: Array<
    keyof Omit<EvidenceReferenceIdentifiers, 'amountMinor'>
  > = [
    'transactionId',
    'transactionReference',
    'orderReference',
    'invoiceNumber',
    'paymentReference',
    'courierTrackingNumber',
    'customerReference',
    'sellerReference',
    'customerName',
    'customerEmail',
    'customerPhone',
    'currency',
  ];
  for (const key of strFields) {
    const val = raw[key];
    if (typeof val === 'string' && val.trim().length > 0) {
      out[key] = key === 'currency' ? val.trim().toUpperCase() : val.trim();
    }
  }
  if (typeof raw.amountMinor === 'number' && Number.isInteger(raw.amountMinor) && raw.amountMinor >= 0) {
    out.amountMinor = raw.amountMinor;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

export function validateEvidenceMetadataInput(input: {
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  transactionIds?: string[];
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
}): { valid: boolean; errors: Record<string, string> } {
  const errors: Record<string, string> = {};
  const validCategories = Object.keys(EVIDENCE_CATEGORY_LABELS);
  if (!validCategories.includes(input.category)) {
    errors.category = 'Select a valid evidence category.';
  }
  const desc = input.description.trim();
  if (desc.length > EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX) {
    errors.description = `Description must be ${EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX} characters or fewer.`;
  }
  if (input.documentDate && input.documentDate.trim()) {
    if (!EVIDENCE_BLUEPRINT_LIMITS.DATE_PATTERN.test(input.documentDate.trim())) {
      errors.documentDate = 'Document date must use YYYY-MM-DD format.';
    }
  }
  if (input.transactionIds) {
    if (input.transactionIds.length > EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS) {
      errors.transactionIds = `Cannot link more than ${EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS} transactions to a single file.`;
    }
    for (const id of input.transactionIds) {
      if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(id)) {
        errors.transactionIds = 'Linked transaction contains an invalid ID.';
        break;
      }
    }
  }
  if (input.referenceIdentifiers) {
    const refs = input.referenceIdentifiers;
    const boundedStrs: Array<[keyof EvidenceReferenceIdentifiers, number]> = [
      ['transactionId', 128],
      ['transactionReference', 40],
      ['orderReference', 80],
      ['invoiceNumber', 80],
      ['paymentReference', 80],
      ['courierTrackingNumber', 80],
      ['customerReference', 80],
      ['sellerReference', 80],
      ['customerName', 120],
      ['customerEmail', 254],
      ['customerPhone', 32],
    ];
    for (const [field, maxLen] of boundedStrs) {
      const val = refs[field];
      if (typeof val === 'string' && val.trim().length > maxLen) {
        errors[field] = `Reference identifier cannot exceed ${maxLen} characters.`;
      }
    }
    if (refs.currency && refs.currency.trim() && !/^[A-Za-z]{3}$/.test(refs.currency.trim())) {
      errors.currency = 'Currency must be a 3-letter ISO code.';
    }
    if (
      refs.amountMinor !== undefined &&
      (!Number.isInteger(refs.amountMinor) || refs.amountMinor < 0 || refs.amountMinor > 1_000_000_000_000)
    ) {
      errors.amountMinor = 'Amount must be a valid non-negative integer in minor units.';
    }
  }
  return { valid: Object.keys(errors).length === 0, errors };
}

export function formatFileSize(bytes: number): string {
  return formatEvidenceFileSize(bytes);
}

export interface ParsedCsvPreview {
  headers: string[];
  rows: string[][];
  truncated: boolean;
}

export function parseCsvPreviewRows(
  text: string,
  maxRows = 150,
  maxCols = 16
): ParsedCsvPreview {
  const parsedRows: string[][] = [];
  let currentRow: string[] = [];
  let currentField = '';
  let inQuotes = false;

  const normalized = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i += 1) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          currentField += '"';
          i += 1;
        } else {
          inQuotes = false;
        }
      } else {
        currentField += ch;
      }
    } else if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      if (currentRow.length < maxCols) {
        currentRow.push(currentField);
      }
      currentField = '';
    } else if (ch === '\n') {
      if (currentRow.length < maxCols) {
        currentRow.push(currentField);
      }
      if (currentRow.some((cell) => cell.length > 0)) {
        parsedRows.push(currentRow);
      }
      currentRow = [];
      currentField = '';
      if (parsedRows.length > maxRows + 1) {
        return {
          headers: parsedRows[0] ?? [],
          rows: parsedRows.slice(1, maxRows + 1),
          truncated: true,
        };
      }
    } else {
      currentField += ch;
    }
  }

  if (currentField.length > 0 || currentRow.length > 0) {
    if (currentRow.length < maxCols) {
      currentRow.push(currentField);
    }
    if (currentRow.some((cell) => cell.length > 0)) {
      parsedRows.push(currentRow);
    }
  }

  if (parsedRows.length === 0) {
    return { headers: [], rows: [], truncated: false };
  }

  const truncated = parsedRows.length - 1 > maxRows;
  return {
    headers: parsedRows[0] ?? [],
    rows: parsedRows.slice(1, maxRows + 1),
    truncated,
  };
}
