import Papa from 'papaparse';
import type {
  EvidenceCategory,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
} from '../../types/evidence';
import type { EvidenceMatchResult } from '../../types/intelligence';
import type { WorkspaceRole } from '../../types/auth';
import { hasPermission } from '../../utils/permissions';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatFileSize,
  validateEvidenceFile,
  sanitizeReferenceIdentifiers,
  EVIDENCE_CATEGORY_LABELS,
} from '../../utils/evidenceValidation';
import { computeSha256Hex } from '../../utils/evidenceHash';
import {
  collection,
  getDocs,
  limit,
  query,
  where,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { timestampToIso } from '../firebase/firestore';
import { mapEvidenceDoc, uploadEvidenceFile } from './evidenceService';
import { runMatchingForEvidence } from '../intelligence/matchingService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export const MAX_IMPORT_FILES_PER_BATCH = 25;
export const MAX_PARSED_CSV_ROWS = 250;
export const MAX_PARSED_PDF_PAGES = 10;
export const MAX_PARSED_TEXT_CHARS = 20_000;

export type ImportSourceProfile =
  | 'gmail_export'
  | 'whatsapp_export'
  | 'ecommerce_export'
  | 'courier_export'
  | 'payment_export'
  | 'generic_business';

export interface SourceProfileOption {
  value: ImportSourceProfile;
  label: string;
  description: string;
  recommendedFormats: string[];
  exportGuidance: string;
}

export const IMPORT_SOURCE_PROFILES: Record<ImportSourceProfile, SourceProfileOption> = {
  gmail_export: {
    value: 'gmail_export',
    label: 'Gmail Export',
    description: 'Email confirmations, invoices, or customer messages saved or printed as PDF, TXT, or CSV.',
    recommendedFormats: ['PDF', 'TXT', 'CSV'],
    exportGuidance:
      'Save or print relevant Gmail threads as PDF, or export text/CSV summaries. Direct Gmail API connection is not used.',
  },
  whatsapp_export: {
    value: 'whatsapp_export',
    label: 'WhatsApp Export',
    description: 'Exported chat .txt files and separately exported media attachments (PDF, JPG, PNG).',
    recommendedFormats: ['TXT', 'PDF', 'JPG', 'PNG', 'WEBP'],
    exportGuidance:
      'In WhatsApp, choose "Export Chat without media" to get the .txt chat log, and export images/PDF attachments separately. Direct WhatsApp account access is not used.',
  },
  ecommerce_export: {
    value: 'ecommerce_export',
    label: 'E-commerce Export',
    description: 'Shopify, WooCommerce, or marketplace order CSVs, invoice PDFs, and packing slips.',
    recommendedFormats: ['CSV', 'PDF', 'PNG', 'JPG'],
    exportGuidance:
      'Download orders or payments as CSV, or download official invoice/receipt PDFs from your storefront.',
  },
  courier_export: {
    value: 'courier_export',
    label: 'Courier Export',
    description: 'Courier waybill PDFs, tracking CSV reports, and proof-of-delivery photos.',
    recommendedFormats: ['PDF', 'CSV', 'JPG', 'PNG'],
    exportGuidance:
      'Download consignment/AWB waybill PDFs or tracking status CSV exports from Pathao, Steadfast, RedX, DHL, or your courier portal.',
  },
  payment_export: {
    value: 'payment_export',
    label: 'Payment Export',
    description: 'Bank statements, bKash/Nagad statements, payment gateway settlement CSVs, and receipts.',
    recommendedFormats: ['CSV', 'PDF', 'JPG', 'PNG'],
    exportGuidance:
      'Export monthly or transaction settlement CSVs or download official PDF transaction slips from your payment provider.',
  },
  generic_business: {
    value: 'generic_business',
    label: 'Other Business Evidence',
    description: 'Contracts, receipts, general PDFs, spreadsheets, notes, and photos.',
    recommendedFormats: ['PDF', 'CSV', 'TXT', 'JPG', 'PNG', 'WEBP'],
    exportGuidance:
      'Select any business evidence file in an accepted format (up to 4.2 MB each).',
  },
};

export type ImportItemStatus =
  | 'queued'
  | 'validating'
  | 'analyzing'
  | 'ready_for_review'
  | 'duplicate'
  | 'approved'
  | 'uploading'
  | 'uploaded'
  | 'matching'
  | 'completed'
  | 'failed'
  | 'cancelled'
  | 'outcome_unknown'
  | 'skipped';

export interface ImportItemDuplicateInfo {
  isDuplicate: boolean;
  duplicateOfEvidenceId?: string;
  duplicateOfFileName?: string;
  duplicateOfUploadedAt?: string;
  duplicateCheckUnavailable?: boolean;
}

export interface ImportFileItem {
  id: string;
  file: File;
  sourceProfile: ImportSourceProfile;
  status: ImportItemStatus;
  validationError?: string;
  preflightSha256?: string;
  duplicateInfo?: ImportItemDuplicateInfo;
  overrideDuplicate: boolean;
  approvedForImport: boolean;
  isScannedPdf?: boolean;
  partialExtractionWarning?: string;
  extractedTextSummary?: string;
  extractedCategory: EvidenceCategory;
  categoryReason: string;
  userCategory: EvidenceCategory;
  extractedDescription: string;
  userDescription: string;
  extractedDocumentDate?: string;
  userDocumentDate?: string;
  extractedIdentifiers: EvidenceReferenceIdentifiers;
  userIdentifiers: EvidenceReferenceIdentifiers;
  ambiguousFields: Record<string, string[]>;
  uploadProgress: number;
  uploadStage: 'idle' | 'hashing' | 'uploading' | 'saving';
  uploadedRecord?: EvidenceRecord;
  matchingSuggestions?: EvidenceMatchResult[];
  matchingError?: string;
  errorMessage?: string;
  retryEligible?: boolean;
  reconciliationState?: ReconciliationState;
  reconciliationError?: string;
  userConfirmedManualRetryAfterReconciliation?: boolean;
}

export type ReconciliationState =
  | 'idle'
  | 'reconciling'
  | 'found_on_server'
  | 'confirmed_absent'
  | 'reconciliation_failed';

export interface LocalExtractionResult {
  extractedText: string;
  summaryText: string;
  suggestedCategory: EvidenceCategory;
  categoryReason: string;
  suggestedDescription: string;
  suggestedDate?: string;
  suggestedIdentifiers: EvidenceReferenceIdentifiers;
  ambiguousFields: Record<string, string[]>;
  partialWarning?: string;
  isScannedPdf?: boolean;
}

function generateLocalId(prefix = 'item'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 12)
      : Math.random().toString(36).slice(2, 10);
  return `${prefix}_${rand}`;
}

/**
 * Universal deflate stream decompressor for local PDF text streams.
 * Uses native Web Streams DecompressionStream in both Node.js (18+/22+/24+) and browsers
 * so Vite never bundles or warns about node:zlib in client builds.
 */
export async function decompressDeflateStream(data: Uint8Array): Promise<Uint8Array> {
  if (data.length === 0) return new Uint8Array(0);

  if (typeof DecompressionStream !== 'undefined') {
    // Try standard deflate (zlib wrapped)
    try {
      const ds = new DecompressionStream('deflate');
      const writer = ds.writable.getWriter();
      await writer.write(data as unknown as BufferSource);
      await writer.close();
      const reader = ds.readable.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(value);
          total += value.length;
        }
      }
      const out = new Uint8Array(total);
      let offset = 0;
      for (const chunk of chunks) {
        out.set(chunk, offset);
        offset += chunk.length;
      }
      return out;
    } catch {
      // Fallback: try raw deflate
      try {
        const dsRaw = new DecompressionStream('deflate-raw');
        const writerRaw = dsRaw.writable.getWriter();
        await writerRaw.write(data as unknown as BufferSource);
        await writerRaw.close();
        const readerRaw = dsRaw.readable.getReader();
        const chunksRaw: Uint8Array[] = [];
        let totalRaw = 0;
        while (true) {
          const { done, value } = await readerRaw.read();
          if (done) break;
          if (value) {
            chunksRaw.push(value);
            totalRaw += value.length;
          }
        }
        const outRaw = new Uint8Array(totalRaw);
        let offsetRaw = 0;
        for (const chunk of chunksRaw) {
          outRaw.set(chunk, offsetRaw);
          offsetRaw += chunk.length;
        }
        return outRaw;
      } catch {
        return new Uint8Array(0);
      }
    }
  }

  return new Uint8Array(0);
}

/**
 * Parses literal or hex PDF strings from content stream tokens between BT and ET.
 */
export function extractTextFromPdfContentStream(streamText: string): string {
  const textParts: string[] = [];
  const btEtRegex = /BT([\s\S]*?)ET/g;
  let match: RegExpExecArray | null;

  while ((match = btEtRegex.exec(streamText)) !== null) {
    const block = match[1];

    // Matches literal strings (hello) Tj or TJ array [(hel) 10 (lo)] TJ
    const stringLiteralRegex = /\(((?:[^()\\]|\\.)*)\)\s*(?:Tj|'|")/g;
    let litMatch: RegExpExecArray | null;
    while ((litMatch = stringLiteralRegex.exec(block)) !== null) {
      const rawStr = litMatch[1];
      const unescaped = rawStr
        .replace(/\\([()\\])/g, '$1')
        .replace(/\\n/g, '\n')
        .replace(/\\r/g, '\r')
        .replace(/\\t/g, '\t')
        .replace(/\\([0-7]{1,3})/g, (_, oct) => String.fromCharCode(parseInt(oct, 8)));
      textParts.push(unescaped);
    }

    // Matches TJ array blocks: [ (str1) -100 (str2) ] TJ
    const tjArrayRegex = /\[([\s\S]*?)\]\s*TJ/g;
    let tjMatch: RegExpExecArray | null;
    while ((tjMatch = tjArrayRegex.exec(block)) !== null) {
      const arrayContent = tjMatch[1];
      const elemRegex = /\(((?:[^()\\]|\\.)*)\)/g;
      let elemMatch: RegExpExecArray | null;
      let subWord = '';
      while ((elemMatch = elemRegex.exec(arrayContent)) !== null) {
        subWord += elemMatch[1].replace(/\\([()\\])/g, '$1');
      }
      if (subWord.trim()) {
        textParts.push(subWord);
      }
    }

    // Matches hex strings <48656C6C6F> Tj
    const hexRegex = /<([0-9A-Fa-f\s]+)>\s*(?:Tj|'|")/g;
    let hexMatch: RegExpExecArray | null;
    while ((hexMatch = hexRegex.exec(block)) !== null) {
      const hexClean = hexMatch[1].replace(/\s+/g, '');
      let decoded = '';
      for (let i = 0; i < hexClean.length; i += 2) {
        const code = parseInt(hexClean.slice(i, i + 2), 16);
        if (!isNaN(code)) decoded += String.fromCharCode(code);
      }
      if (decoded.trim()) {
        textParts.push(decoded);
      }
    }
  }

  return textParts.join(' ').replace(/\s+/g, ' ').trim();
}

/**
 * Local searchable PDF parser. Checks for encryption, bounds page processing,
 * decompressing streams locally to extract text without any external API or CDN.
 */
export async function parsePdfFileLocally(
  dataBuffer: ArrayBuffer
): Promise<{
  text: string;
  isEncrypted: boolean;
  isScannedPdf: boolean;
  partialWarning?: string;
  pageCount: number;
}> {
  const bytes = new Uint8Array(dataBuffer);
  const textDecoder = new TextDecoder('latin1');
  const rawString = textDecoder.decode(bytes);

  // Validate PDF header
  if (!rawString.startsWith('%PDF-')) {
    throw new Error('Not a valid PDF file. Missing standard %PDF- header.');
  }

  // Check for password protection / encryption
  if (/\/Encrypt\s+[0-9]+\s+[0-9]+\s+R/i.test(rawString) || /\/Encrypt\s*<</i.test(rawString)) {
    return {
      text: '',
      isEncrypted: true,
      isScannedPdf: false,
      partialWarning: 'PDF is password-protected or encrypted. Manual review required.',
      pageCount: 0,
    };
  }

  // Count /Type /Page objects
  const pageMatches = rawString.match(/\/Type\s*\/Page\b/g) || [];
  const pageCount = pageMatches.length;

  // Extract stream blocks with bounded stream count and wall-clock limit
  const streamRegex = /stream[\r\n]+([\s\S]*?)[\r\n]+endstream/g;
  let streamMatch: RegExpExecArray | null;
  const extractedChunks: string[] = [];
  let streamsProcessed = 0;
  let deflateFailedCount = 0;
  let timeExceeded = false;
  const startTime = Date.now();
  const MAX_PDF_PARSE_MS = 2000;

  while ((streamMatch = streamRegex.exec(rawString)) !== null) {
    if (streamsProcessed >= MAX_PARSED_PDF_PAGES * 3) break;
    if (Date.now() - startTime > MAX_PDF_PARSE_MS) {
      timeExceeded = true;
      break;
    }
    streamsProcessed += 1;

    const streamStartIndex = streamMatch.index;
    const headerPrefix = rawString.slice(Math.max(0, streamStartIndex - 400), streamStartIndex);
    const isFlate = /\/Filter\s*(?:\/FlateDecode|\[\s*\/FlateDecode\s*\])/i.test(headerPrefix);

    const streamRaw = streamMatch[1];
    let contentBytes: Uint8Array;

    if (isFlate) {
      const rawLen = streamRaw.length;
      const compressedBytes = new Uint8Array(rawLen);
      for (let i = 0; i < rawLen; i++) {
        compressedBytes[i] = streamRaw.charCodeAt(i) & 0xff;
      }
      contentBytes = await decompressDeflateStream(compressedBytes);
      if (contentBytes.length === 0 && rawLen > 0) {
        deflateFailedCount += 1;
      }
    } else {
      const rawLen = streamRaw.length;
      contentBytes = new Uint8Array(rawLen);
      for (let i = 0; i < rawLen; i++) {
        contentBytes[i] = streamRaw.charCodeAt(i) & 0xff;
      }
    }

    if (contentBytes.length > 0) {
      const decompressedString = new TextDecoder('latin1').decode(contentBytes);
      const text = extractTextFromPdfContentStream(decompressedString);
      if (text) {
        extractedChunks.push(text);
      }
    }
  }

  const combinedText = extractedChunks.join('\n').slice(0, MAX_PARSED_TEXT_CHARS);
  const trimmed = combinedText.trim();
  const hasExtractedText = trimmed.length > 0;

  // Detect image XObjects or DCT filters to distinguish scanned documents from vector/complex encodings
  const hasImageObjects =
    /\/Subtype\s*\/Image/i.test(rawString) ||
    /\/XObject\s*<<[^>]*\/Image/i.test(rawString) ||
    /\/Filter\s*(?:\/DCTDecode|\[\s*\/DCTDecode\s*\])/i.test(rawString);

  const hasUnsupportedFilters =
    /\/Filter\s*(?:\/JBIG2Decode|\/JPXDecode|\/CCITTFaxDecode|\/Crypt|\/ASCII85Decode|\/LZWDecode|\/RunLengthDecode)/i.test(
      rawString
    ) || /\/Type\s*\/ObjStm/i.test(rawString);
  const hasNonStandardFonts = /\/ToUnicode|\/Identity-[HV]|\/CIDInit/i.test(rawString);

  let isScannedPdf = false;
  let partialWarning: string | undefined;

  if (hasExtractedText) {
    isScannedPdf = false;
    if (timeExceeded) {
      partialWarning = 'PDF local text extraction reached processing time limit; some pages may be omitted. Manual review recommended.';
    } else if (pageCount > MAX_PARSED_PDF_PAGES) {
      partialWarning = `Document contains ${pageCount} pages; text layer analysis bounded to first ${MAX_PARSED_PDF_PAGES} pages.`;
    } else if (deflateFailedCount > 0 || (hasNonStandardFonts && trimmed.length < 50)) {
      partialWarning = 'Some PDF streams or custom font encodings could not be decoded locally. Manual review recommended.';
    }
  } else {
    // No text was extracted by best-effort stream parser
    if (hasImageObjects && !hasUnsupportedFilters && deflateFailedCount === 0) {
      isScannedPdf = true;
      partialWarning = 'Image-based or scanned PDF — no extractable text layer detected. Manual review required.';
    } else if (deflateFailedCount > 0) {
      isScannedPdf = false;
      partialWarning = 'Compressed PDF stream could not be decoded locally (complex or malformed stream). Manual review recommended.';
    } else if (hasUnsupportedFilters || hasNonStandardFonts) {
      isScannedPdf = false;
      partialWarning = 'Unsupported or complex PDF encoding (object streams, custom filters, or non-standard fonts). Text could not be extracted locally; manual review recommended.';
    } else {
      isScannedPdf = false;
      partialWarning = 'No standard BT/ET text operators detected (vector graphic, form object, or unsearchable structure). Manual review recommended.';
    }
  }

  return {
    text: combinedText,
    isEncrypted: false,
    isScannedPdf,
    partialWarning,
    pageCount,
  };
}

/**
 * Parses CSV locally using PapaParse. Handles Unicode, BOM, formula sanitization,
 * distinct reference detection, and row bounds.
 */
export function parseCsvFileLocally(
  csvText: string,
  sourceProfile: ImportSourceProfile
): {
  text: string;
  summaryText: string;
  headers: string[];
  rows: Record<string, string>[];
  suggestedIdentifiers: EvidenceReferenceIdentifiers;
  ambiguousFields: Record<string, string[]>;
  suggestedDate?: string;
  suggestedCategory: EvidenceCategory;
  categoryReason: string;
  partialWarning?: string;
} {
  // Strip UTF-8 BOM if present
  let cleanText = csvText;
  if (cleanText.charCodeAt(0) === 0xfeff) {
    cleanText = cleanText.slice(1);
  }

  const parseResult = Papa.parse(cleanText, {
    header: true,
    skipEmptyLines: 'greedy',
    preview: MAX_PARSED_CSV_ROWS + 1,
  });

  const headers = parseResult.meta.fields || [];
  const rawRows = (parseResult.data as Record<string, unknown>[]).filter(
    (row) => row && typeof row === 'object' && Object.values(row).some((val) => val != null && String(val).trim() !== '')
  );

  const truncated = rawRows.length > MAX_PARSED_CSV_ROWS;
  const rows: Record<string, string>[] = rawRows.slice(0, MAX_PARSED_CSV_ROWS).map((r) => {
    const cleanRow: Record<string, string> = {};
    for (const [k, v] of Object.entries(r)) {
      cleanRow[k] = String(v ?? '').trim();
    }
    return cleanRow;
  });

  // Map normalized header keys
  const normKeyMap = new Map<string, string>();
  for (const h of headers) {
    normKeyMap.set(h.toLowerCase().replace(/[^a-z0-9]/g, ''), h);
  }

  const findHeader = (candidates: string[]): string | undefined => {
    for (const c of candidates) {
      const match = normKeyMap.get(c.toLowerCase().replace(/[^a-z0-9]/g, ''));
      if (match) return match;
    }
    return undefined;
  };

  const txRefCol = findHeader([
    'transactionreference',
    'transactionid',
    'txref',
    'txid',
    'transaction_reference',
    'transaction_id',
  ]);
  const orderRefCol = findHeader([
    'orderreference',
    'orderid',
    'ordernumber',
    'order_reference',
    'order_id',
    'order_number',
    'ponumber',
  ]);
  const invCol = findHeader([
    'invoicenumber',
    'invoiceid',
    'invoiceno',
    'invoice_number',
    'invoice_id',
    'billnumber',
  ]);
  const payRefCol = findHeader([
    'paymentreference',
    'paymentid',
    'paymentref',
    'transactioncode',
    'payment_reference',
    'payment_id',
    'bankref',
  ]);
  const trackCol = findHeader([
    'trackingnumber',
    'couriertrackingnumber',
    'awb',
    'consignmentnumber',
    'tracking_number',
    'awb_number',
    'waybill',
  ]);
  const custNameCol = findHeader([
    'customername',
    'clientname',
    'buyername',
    'recipient',
    'customer_name',
    'receiver_name',
  ]);
  const custEmailCol = findHeader([
    'customeremail',
    'email',
    'clientemail',
    'buyeremail',
    'customer_email',
  ]);
  const custPhoneCol = findHeader([
    'customerphone',
    'phone',
    'mobile',
    'contactnumber',
    'customer_phone',
  ]);
  const custRefCol = findHeader([
    'customerreference',
    'customerid',
    'clientreference',
    'customer_reference',
    'customer_id',
  ]);
  const amountCol = findHeader([
    'amount',
    'total',
    'grandtotal',
    'paidamount',
    'netamount',
    'total_amount',
    'amount_paid',
  ]);
  const currCol = findHeader(['currency', 'curr', 'currencycode']);
  const dateCol = findHeader([
    'orderdate',
    'invoicedate',
    'date',
    'paymentdate',
    'deliverydate',
    'createddate',
    'order_date',
    'invoice_date',
  ]);

  const identifiers: EvidenceReferenceIdentifiers = {};
  const ambiguousFields: Record<string, string[]> = {};

  const processColumnValues = (
    colName: string | undefined,
    fieldKey: keyof EvidenceReferenceIdentifiers,
    cleanFn?: (val: string) => string | undefined
  ) => {
    if (!colName) return;
    const distinct = new Set<string>();
    for (const row of rows) {
      const val = row[colName]?.trim();
      if (val) {
        const cleaned = cleanFn ? cleanFn(val) : val;
        if (cleaned) distinct.add(cleaned);
      }
    }
    if (distinct.size === 1) {
      // Exactly one unambiguous value across all rows
      (identifiers as Record<string, unknown>)[fieldKey] = Array.from(distinct)[0];
    } else if (distinct.size > 1) {
      ambiguousFields[fieldKey] = Array.from(distinct).slice(0, 10);
    }
  };

  processColumnValues(txRefCol, 'transactionReference', (v) => v.toUpperCase());
  processColumnValues(orderRefCol, 'orderReference');
  processColumnValues(invCol, 'invoiceNumber');
  processColumnValues(payRefCol, 'paymentReference');
  processColumnValues(trackCol, 'courierTrackingNumber');
  processColumnValues(custNameCol, 'customerName');
  processColumnValues(custEmailCol, 'customerEmail', (v) => (v.includes('@') ? v.toLowerCase() : undefined));
  processColumnValues(custPhoneCol, 'customerPhone', (v) => v.replace(/[^0-9+]/g, ''));
  processColumnValues(custRefCol, 'customerReference');

  // Amount parsing (integer minor units without float arithmetic)
  if (amountCol) {
    const distinctAmounts = new Set<number>();
    for (const row of rows) {
      const rawVal = row[amountCol]?.replace(/[$,\s]/g, '');
      if (rawVal && /^-?\d+(?:\.\d{1,2})?$/.test(rawVal)) {
        const isNegative = rawVal.startsWith('-');
        const absVal = isNegative ? rawVal.slice(1) : rawVal;
        const parts = absVal.split('.');
        const major = parseInt(parts[0], 10) || 0;
        const minor = parts[1] ? parseInt(parts[1].padEnd(2, '0').slice(0, 2), 10) : 0;
        const totalMinor = (major * 100 + minor) * (isNegative ? -1 : 1);
        distinctAmounts.add(totalMinor);
      }
    }
    if (distinctAmounts.size === 1) {
      identifiers.amountMinor = Array.from(distinctAmounts)[0];
    } else if (distinctAmounts.size > 1) {
      ambiguousFields.amountMinor = Array.from(distinctAmounts).map((n) => (n / 100).toFixed(2));
    }
  }

  // Currency
  if (currCol) {
    const distinctCurrs = new Set<string>();
    for (const row of rows) {
      const val = row[currCol]?.trim().toUpperCase();
      if (val && /^[A-Z]{3}$/.test(val)) distinctCurrs.add(val);
    }
    if (distinctCurrs.size === 1) {
      identifiers.currency = Array.from(distinctCurrs)[0];
    } else if (distinctCurrs.size > 1) {
      ambiguousFields.currency = Array.from(distinctCurrs);
    }
  }

  // Document Date
  let suggestedDate: string | undefined;
  if (dateCol) {
    const distinctDates = new Set<string>();
    for (const row of rows) {
      const val = row[dateCol]?.trim();
      if (val) {
        const parsedIso = normalizeUnambiguousDate(val);
        if (parsedIso) distinctDates.add(parsedIso);
      }
    }
    if (distinctDates.size === 1) {
      suggestedDate = Array.from(distinctDates)[0];
    } else if (distinctDates.size > 1) {
      ambiguousFields.documentDate = Array.from(distinctDates);
    }
  }

  // Categorization based on headers and profile
  let suggestedCategory: EvidenceCategory = 'other';
  let categoryReason = 'No clear category keywords found; defaulted to other business evidence.';

  if (trackCol || sourceProfile === 'courier_export') {
    suggestedCategory = 'waybill';
    categoryReason = `Detected courier waybill/tracking column "${trackCol || 'courier'}" in CSV.`;
  } else if (invCol) {
    suggestedCategory = 'invoice';
    categoryReason = `Detected invoice column "${invCol}" in CSV.`;
  } else if (payRefCol || sourceProfile === 'payment_export') {
    suggestedCategory = 'payment_proof';
    categoryReason = `Detected payment reference column "${payRefCol || 'payment'}" in CSV.`;
  } else if (orderRefCol || sourceProfile === 'ecommerce_export') {
    suggestedCategory = 'receipt';
    categoryReason = `Detected order reference column "${orderRefCol}" in e-commerce CSV.`;
  }

  let partialWarning: string | undefined;
  if (truncated) {
    partialWarning = `CSV exceeds ${MAX_PARSED_CSV_ROWS} rows. Metadata analysis was safely bounded to the first ${MAX_PARSED_CSV_ROWS} rows.`;
  }
  if (Object.keys(ambiguousFields).length > 0) {
    const fieldNames = Object.keys(ambiguousFields).join(', ');
    const note = `Multiple distinct values found for (${fieldNames}). Manual review required.`;
    partialWarning = partialWarning ? `${partialWarning} ${note}` : note;
  }

  const summaryText = `CSV document with ${headers.length} columns and ${rows.length} rows (${headers.slice(0, 6).join(', ')}).`;

  return {
    text: cleanText.slice(0, MAX_PARSED_TEXT_CHARS),
    summaryText,
    headers,
    rows,
    suggestedIdentifiers: identifiers,
    ambiguousFields,
    suggestedDate,
    suggestedCategory,
    categoryReason,
    partialWarning,
  };
}

/**
 * Parses plain text and WhatsApp chat logs. Handles timestamps, multiline messages,
 * multiple senders, and Unicode/Bangla content.
 */
export function parseTxtFileLocally(
  txtContent: string,
  sourceProfile: ImportSourceProfile
): {
  text: string;
  summaryText: string;
  isWhatsApp: boolean;
  participantCount: number;
  messageCount: number;
  suggestedCategory: EvidenceCategory;
  categoryReason: string;
  suggestedIdentifiers: EvidenceReferenceIdentifiers;
  ambiguousFields: Record<string, string[]>;
  suggestedDate?: string;
} {
  // Strip UTF-8 BOM
  let cleanText = txtContent;
  if (cleanText.charCodeAt(0) === 0xfeff) {
    cleanText = cleanText.slice(1);
  }

  const lines = cleanText.split(/\r?\n/);
  const senders = new Set<string>();
  let messageCount = 0;
  let firstDateStr: string | undefined;

  // WhatsApp patterns:
  // 1) [15/03/2026, 14:30:00] Alice: Hello
  // 2) 15/03/2026, 14:30 - Alice: Hello
  // 3) [3/15/26, 2:30:00 PM] Alice: Hello
  const waRegex1 = /^\[(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}),?\s+[\d:APMapm\s]+\]\s+([^:]+):\s+/;
  const waRegex2 = /^(\d{1,4}[-/.]\d{1,2}[-/.]\d{1,4}),?\s+[\d:APMapm\s]+-\s+([^:]+):\s+/;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const m1 = waRegex1.exec(trimmed);
    const m2 = waRegex2.exec(trimmed);
    const m = m1 || m2;
    if (m) {
      messageCount += 1;
      const datePart = m[1];
      const sender = m[2].trim();
      senders.add(sender);
      if (!firstDateStr) {
        firstDateStr = datePart;
      }
    }
  }

  const isWhatsApp = messageCount >= 2 && senders.size >= 1;
  const identifiers: EvidenceReferenceIdentifiers = {};
  const ambiguousFields: Record<string, string[]> = {};

  // Extract explicit structured references from text
  const txMatches = cleanText.match(/(?:^|[^A-Z0-9-])((?:TX|TRX|TXN)[-_][A-Z0-9]{4,20})(?=$|[^A-Z0-9-])/gi) || [];
  const ordMatches = cleanText.match(/(?:^|[^A-Z0-9-])((?:ORD|ORDER)[-_][A-Z0-9]{3,20})(?=$|[^A-Z0-9-])/gi) || [];
  const invMatches = cleanText.match(/(?:^|[^A-Z0-9-])((?:INV|INVOICE)[-_][A-Z0-9]{3,20})(?=$|[^A-Z0-9-])/gi) || [];
  const payMatches = cleanText.match(/(?:^|[^A-Z0-9-])((?:PAY|PMT|REF)[-_][A-Z0-9]{4,24})(?=$|[^A-Z0-9-])/gi) || [];
  const trackMatches = cleanText.match(/(?:^|[^A-Z0-9-])((?:TRACK|AWB)[-_][A-Z0-9]{3,24})(?=$|[^A-Z0-9-])/gi) || [];

  const assignOrAmbiguous = (
    matches: string[],
    field: keyof EvidenceReferenceIdentifiers,
    cleanUpper = false
  ) => {
    const distinct = Array.from(new Set(matches.map((m) => (cleanUpper ? m.trim().toUpperCase() : m.trim()))));
    if (distinct.length === 1) {
      (identifiers as Record<string, unknown>)[field] = distinct[0];
    } else if (distinct.length > 1) {
      ambiguousFields[field] = distinct;
    }
  };

  assignOrAmbiguous(txMatches, 'transactionReference', true);
  assignOrAmbiguous(ordMatches, 'orderReference');
  assignOrAmbiguous(invMatches, 'invoiceNumber');
  assignOrAmbiguous(payMatches, 'paymentReference');
  assignOrAmbiguous(trackMatches, 'courierTrackingNumber');

  let suggestedCategory: EvidenceCategory = 'other';
  let categoryReason = 'General text document with no dominant category markers.';
  let summaryText = `Text file containing ${lines.length} lines.`;

  if (isWhatsApp || sourceProfile === 'whatsapp_export') {
    suggestedCategory = 'customer_message';
    const senderList = Array.from(senders).slice(0, 3).join(', ');
    categoryReason = `Detected WhatsApp exported conversation (${senders.size} participants, ${messageCount} messages).`;
    summaryText = `WhatsApp chat export: ${senders.size} participants (${senderList || 'participants'}), ${messageCount} messages.`;
  } else if (sourceProfile === 'gmail_export') {
    suggestedCategory = 'customer_message';
    categoryReason = 'Exported email text file from Gmail export source profile.';
    summaryText = `Email text export with ${lines.length} lines.`;
  }

  const suggestedDate = firstDateStr ? normalizeUnambiguousDate(firstDateStr) : undefined;

  return {
    text: cleanText.slice(0, MAX_PARSED_TEXT_CHARS),
    summaryText,
    isWhatsApp,
    participantCount: senders.size,
    messageCount,
    suggestedCategory,
    categoryReason,
    suggestedIdentifiers: identifiers,
    ambiguousFields,
    suggestedDate,
  };
}

/**
 * Normalizes unambiguous dates (e.g. YYYY-MM-DD or unambiguous formats) to ISO YYYY-MM-DD.
 * If the date format is ambiguous (e.g. MM/DD vs DD/MM), leaves unset to prevent false assertions.
 */
export function normalizeUnambiguousDate(rawDateStr: string): string | undefined {
  const clean = rawDateStr.trim();
  // Standard ISO: YYYY-MM-DD
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) {
    const [y, m, d] = clean.split('-').map((n) => parseInt(n, 10));
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) return clean;
  }

  // YYYY/MM/DD
  const ymdMatch = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(clean);
  if (ymdMatch) {
    const y = parseInt(ymdMatch[1], 10);
    const m = parseInt(ymdMatch[2], 10);
    const d = parseInt(ymdMatch[3], 10);
    if (m >= 1 && m <= 12 && d >= 1 && d <= 31) {
      return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
    }
  }

  // Explicit text month: e.g. "15 March 2026", "March 15, 2026"
  const monthNames: Record<string, string> = {
    january: '01',
    jan: '01',
    february: '02',
    feb: '02',
    march: '03',
    mar: '03',
    april: '04',
    apr: '04',
    may: '05',
    june: '06',
    jun: '06',
    july: '07',
    jul: '07',
    august: '08',
    aug: '08',
    september: '09',
    sep: '09',
    sept: '09',
    october: '10',
    oct: '10',
    november: '11',
    nov: '11',
    december: '12',
    dec: '12',
  };

  const textMonthRegex1 = /^(\d{1,2})\s+([A-Za-z]+)\s+(\d{4})$/;
  const mText1 = textMonthRegex1.exec(clean);
  if (mText1) {
    const d = parseInt(mText1[1], 10);
    const mon = monthNames[mText1[2].toLowerCase()];
    const y = parseInt(mText1[3], 10);
    if (mon && d >= 1 && d <= 31) {
      return `${y}-${mon}-${String(d).padStart(2, '0')}`;
    }
  }

  const textMonthRegex2 = /^([A-Za-z]+)\s+(\d{1,2}),?\s+(\d{4})$/;
  const mText2 = textMonthRegex2.exec(clean);
  if (mText2) {
    const mon = monthNames[mText2[1].toLowerCase()];
    const d = parseInt(mText2[2], 10);
    const y = parseInt(mText2[3], 10);
    if (mon && d >= 1 && d <= 31) {
      return `${y}-${mon}-${String(d).padStart(2, '0')}`;
    }
  }

  // Ambiguous numeric dates like 03/04/2026 are rejected to avoid month/day confusion
  return undefined;
}

/**
 * Deterministic rule-based categorization engine.
 * Combines source profile, file extension, filename tokens, and extracted text keywords.
 */
export function suggestEvidenceCategory(params: {
  fileName: string;
  fileExtension: string;
  text: string;
  sourceProfile: ImportSourceProfile;
  headers?: string[];
}): { category: EvidenceCategory; reason: string } {
  const { fileName, fileExtension, text, sourceProfile, headers = [] } = params;
  const nameLower = fileName.toLowerCase();
  const textLower = text.toLowerCase();
  const headersLower = headers.map((h) => h.toLowerCase()).join(' ');

  // 1. Photo proof
  if (['jpg', 'jpeg', 'png', 'webp'].includes(fileExtension)) {
    if (
      nameLower.includes('pod') ||
      nameLower.includes('delivery') ||
      nameLower.includes('parcel') ||
      nameLower.includes('package') ||
      nameLower.includes('photo') ||
      sourceProfile === 'courier_export'
    ) {
      return {
        category: 'photo_proof',
        reason: 'Image file associated with delivery or package evidence.',
      };
    }
    if (nameLower.includes('slip') || nameLower.includes('receipt') || sourceProfile === 'payment_export') {
      return {
        category: 'payment_proof',
        reason: 'Image file with payment slip or receipt filename markers.',
      };
    }
  }

  // 2. Waybill / Delivery
  if (
    headersLower.includes('awb') ||
    headersLower.includes('waybill') ||
    headersLower.includes('tracking') ||
    nameLower.includes('waybill') ||
    nameLower.includes('awb') ||
    textLower.includes('consignment note') ||
    textLower.includes('courier waybill')
  ) {
    return {
      category: 'waybill',
      reason: 'Matched courier waybill, tracking, or AWB keywords in file or headers.',
    };
  }

  if (
    nameLower.includes('proof_of_delivery') ||
    nameLower.includes('delivery_confirmation') ||
    textLower.includes('delivery confirmation') ||
    textLower.includes('proof of delivery') ||
    textLower.includes('received by')
  ) {
    return {
      category: 'delivery_confirmation',
      reason: 'Matched delivery confirmation or proof-of-delivery keywords.',
    };
  }

  // 3. Invoice
  if (
    nameLower.includes('invoice') ||
    nameLower.includes('tax_inv') ||
    textLower.includes('tax invoice') ||
    textLower.includes('commercial invoice') ||
    textLower.includes('bill to:') ||
    headersLower.includes('invoice')
  ) {
    return {
      category: 'invoice',
      reason: 'Matched invoice keywords in filename, headers, or document text.',
    };
  }

  // 4. Refund proof
  if (
    nameLower.includes('refund') ||
    nameLower.includes('credit_note') ||
    textLower.includes('refund confirmation') ||
    textLower.includes('credit note') ||
    textLower.includes('refund issued')
  ) {
    return {
      category: 'refund_proof',
      reason: 'Matched refund or credit note keywords.',
    };
  }

  // 5. Payment proof / Receipt
  if (
    nameLower.includes('receipt') ||
    textLower.includes('official receipt') ||
    textLower.includes('sales receipt')
  ) {
    return {
      category: 'receipt',
      reason: 'Matched purchase or sales receipt keywords.',
    };
  }

  if (
    nameLower.includes('payment') ||
    nameLower.includes('bkash') ||
    nameLower.includes('nagad') ||
    nameLower.includes('deposit_slip') ||
    textLower.includes('payment confirmation') ||
    textLower.includes('transfer successful') ||
    textLower.includes('transaction successful') ||
    sourceProfile === 'payment_export'
  ) {
    return {
      category: 'payment_proof',
      reason: 'Matched payment confirmation or bank transfer markers.',
    };
  }

  // 6. Contract
  if (
    nameLower.includes('contract') ||
    nameLower.includes('agreement') ||
    textLower.includes('service agreement') ||
    textLower.includes('terms and conditions')
  ) {
    return {
      category: 'contract',
      reason: 'Matched agreement or contract keywords.',
    };
  }

  // 7. Customer message
  if (
    sourceProfile === 'whatsapp_export' ||
    sourceProfile === 'gmail_export' ||
    nameLower.includes('whatsapp') ||
    nameLower.includes('chat') ||
    nameLower.includes('email')
  ) {
    return {
      category: 'customer_message',
      reason: 'Associated with customer communications or message exports.',
    };
  }

  return {
    category: 'other',
    reason: 'No dominant category rule matched; suggested other for manual review.',
  };
}

/**
 * Orchestrates local analysis of a single File object without any external network call.
 */
export async function analyzeEvidenceFileLocally(
  file: File,
  sourceProfile: ImportSourceProfile
): Promise<LocalExtractionResult> {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';

  if (ext === 'csv') {
    const textContent = await file.text();
    const csvResult = parseCsvFileLocally(textContent, sourceProfile);
    return {
      extractedText: csvResult.text,
      summaryText: csvResult.summaryText,
      suggestedCategory: csvResult.suggestedCategory,
      categoryReason: csvResult.categoryReason,
      suggestedDescription: `Imported CSV: ${file.name} (${csvResult.rows.length} rows)`,
      suggestedDate: csvResult.suggestedDate,
      suggestedIdentifiers: csvResult.suggestedIdentifiers,
      ambiguousFields: csvResult.ambiguousFields,
      partialWarning: csvResult.partialWarning,
    };
  }

  if (ext === 'txt') {
    const textContent = await file.text();
    const txtResult = parseTxtFileLocally(textContent, sourceProfile);
    const catSuggestion = suggestEvidenceCategory({
      fileName: file.name,
      fileExtension: ext,
      text: txtResult.text,
      sourceProfile,
    });
    const category = txtResult.isWhatsApp ? 'customer_message' : catSuggestion.category;
    const reason = txtResult.isWhatsApp ? txtResult.categoryReason : catSuggestion.reason;

    return {
      extractedText: txtResult.text,
      summaryText: txtResult.summaryText,
      suggestedCategory: category,
      categoryReason: reason,
      suggestedDescription: txtResult.summaryText,
      suggestedDate: txtResult.suggestedDate,
      suggestedIdentifiers: txtResult.suggestedIdentifiers,
      ambiguousFields: txtResult.ambiguousFields,
    };
  }

  if (ext === 'pdf') {
    const buffer = await file.arrayBuffer();
    const pdfResult = await parsePdfFileLocally(buffer);
    const catSuggestion = suggestEvidenceCategory({
      fileName: file.name,
      fileExtension: ext,
      text: pdfResult.text,
      sourceProfile,
    });

    const identifiers: EvidenceReferenceIdentifiers = {};
    const ambiguousFields: Record<string, string[]> = {};

    // Extract explicit structured references from text
    const txMatches = pdfResult.text.match(/(?:^|[^A-Z0-9-])((?:TX|TRX|TXN)[-_][A-Z0-9]{4,20})(?=$|[^A-Z0-9-])/gi) || [];
    const ordMatches = pdfResult.text.match(/(?:^|[^A-Z0-9-])((?:ORD|ORDER)[-_][A-Z0-9]{3,20})(?=$|[^A-Z0-9-])/gi) || [];
    const invMatches = pdfResult.text.match(/(?:^|[^A-Z0-9-])((?:INV|INVOICE)[-_][A-Z0-9]{3,20})(?=$|[^A-Z0-9-])/gi) || [];
    const payMatches = pdfResult.text.match(/(?:^|[^A-Z0-9-])((?:PAY|PMT|REF)[-_][A-Z0-9]{4,24})(?=$|[^A-Z0-9-])/gi) || [];
    const trackMatches = pdfResult.text.match(/(?:^|[^A-Z0-9-])((?:TRACK|AWB)[-_][A-Z0-9]{3,24})(?=$|[^A-Z0-9-])/gi) || [];

    const assignOrAmbiguous = (matches: string[], field: keyof EvidenceReferenceIdentifiers) => {
      const distinct = Array.from(new Set(matches.map((m) => m.trim().toUpperCase())));
      if (distinct.length === 1) {
        (identifiers as Record<string, unknown>)[field] = distinct[0];
      } else if (distinct.length > 1) {
        ambiguousFields[field] = distinct;
      }
    };

    assignOrAmbiguous(txMatches, 'transactionReference');
    assignOrAmbiguous(ordMatches, 'orderReference');
    assignOrAmbiguous(invMatches, 'invoiceNumber');
    assignOrAmbiguous(payMatches, 'paymentReference');
    assignOrAmbiguous(trackMatches, 'courierTrackingNumber');

    // Date extraction: search for ISO date
    const dateMatch = /\b(\d{4}-\d{2}-\d{2})\b/.exec(pdfResult.text);
    const suggestedDate = dateMatch ? normalizeUnambiguousDate(dateMatch[1]) : undefined;

    const summaryText = pdfResult.isEncrypted
      ? 'Encrypted / password-protected PDF — manual review required.'
      : pdfResult.isScannedPdf
      ? 'Image-based or scanned PDF — no extractable text layer detected.'
      : pdfResult.text.trim().length > 0
      ? `PDF (${pdfResult.pageCount || 1} pages, best-effort local text extracted).`
      : 'PDF text could not be extracted locally (best-effort parser) — manual review recommended.';

    return {
      extractedText: pdfResult.text,
      summaryText,
      suggestedCategory: catSuggestion.category,
      categoryReason: catSuggestion.reason,
      suggestedDescription: `Imported PDF: ${file.name}`,
      suggestedDate,
      suggestedIdentifiers: identifiers,
      ambiguousFields,
      partialWarning: pdfResult.partialWarning,
      isScannedPdf: pdfResult.isScannedPdf,
    };
  }

  // Images (JPG, JPEG, PNG, WEBP)
  const catSuggestion = suggestEvidenceCategory({
    fileName: file.name,
    fileExtension: ext,
    text: '',
    sourceProfile,
  });

  return {
    extractedText: '',
    summaryText: `Image file (${ext.toUpperCase()}, ${formatFileSize(file.size)}).`,
    suggestedCategory: catSuggestion.category,
    categoryReason: catSuggestion.reason,
    suggestedDescription: `Evidence photo: ${file.name}`,
    suggestedIdentifiers: {},
    ambiguousFields: {},
  };
}

/**
 * Checks for duplicate SHA-256 evidence records inside the current workspace.
 * Bounded single-field query that does not download any files or full collections.
 */
export async function checkWorkspaceDuplicate(
  workspaceId: string,
  sha256Hex: string
): Promise<ImportItemDuplicateInfo> {
  if (!sha256Hex || !/^[a-f0-9]{64}$/.test(sha256Hex)) {
    return { isDuplicate: false };
  }
  if (isDemoWorkspace(workspaceId)) {
    const match = demoRepository
      .queryEvidence({ archivedScope: 'active' })
      .items.find((e) => e.sha256.toLowerCase() === sha256Hex.toLowerCase());
    if (match) {
      return {
        isDuplicate: true,
        duplicateOfEvidenceId: match.id,
        duplicateOfFileName: match.originalFileName,
        duplicateOfUploadedAt: match.uploadedAt,
      };
    }
    return { isDuplicate: false };
  }
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'evidence'),
      where('sha256', '==', sha256Hex),
      where('isArchived', '==', false),
      limit(1)
    );
    const snap = await getDocs(q);
    if (!snap.empty) {
      const docData = snap.docs[0].data();
      return {
        isDuplicate: true,
        duplicateOfEvidenceId: snap.docs[0].id,
        duplicateOfFileName: String(docData.originalFileName ?? 'Existing file'),
        duplicateOfUploadedAt: timestampToIso(docData.uploadedAt),
      };
    }
    return { isDuplicate: false };
  } catch {
    return {
      isDuplicate: false,
      duplicateCheckUnavailable: true,
    };
  }
}

/**
 * Factory for creating a new queue item from a dropped or selected File.
 */
export function createImportQueueItem(
  file: File,
  sourceProfile: ImportSourceProfile
): ImportFileItem {
  const id = generateLocalId('ev_imp');
  const fileCheck = validateEvidenceFile({
    name: file.name,
    size: file.size,
    type: file.type,
    maxBytes: MAX_EVIDENCE_FILE_BYTES,
  });

  return {
    id,
    file,
    sourceProfile,
    status: fileCheck.valid ? 'queued' : 'failed',
    validationError: fileCheck.valid ? undefined : fileCheck.error,
    overrideDuplicate: false,
    approvedForImport: fileCheck.valid,
    extractedCategory: 'other',
    categoryReason: 'Pending local file inspection.',
    userCategory: 'other',
    extractedDescription: `Imported evidence: ${file.name}`,
    userDescription: `Imported evidence: ${file.name}`,
    extractedIdentifiers: {},
    userIdentifiers: {},
    ambiguousFields: {},
    uploadProgress: 0,
    uploadStage: 'idle',
    errorMessage: fileCheck.valid ? undefined : fileCheck.error,
    retryEligible: false,
  };
}

/**
 * Validates whether a workspace role is authorized to import evidence.
 * Consistently adheres to the canonical 'evidence:upload' permission.
 */
export function canRoleImportEvidence(role: WorkspaceRole): boolean {
  return hasPermission(role, 'evidence:upload');
}

export interface ReconcileOutcomeResult {
  reconciled: boolean;
  resolution: 'found_on_server' | 'confirmed_absent' | 'reconciliation_failed';
  existingRecord?: EvidenceRecord;
  error?: string;
}

/**
 * Performs a bounded, authenticated, workspace-scoped reconciliation for an
 * upload whose outcome was unknown (e.g. timeout, lost connection, interrupted request).
 * Queries Firestore strictly by SHA-256 within the workspace to establish whether the
 * server actually created and persisted the authoritative evidence record.
 */
export async function reconcileUnknownUploadOutcome(params: {
  workspaceId: string;
  sha256Hex: string;
  fileName?: string;
  queryFn?: (workspaceId: string, sha256Hex: string) => Promise<EvidenceRecord | null>;
}): Promise<ReconcileOutcomeResult> {
  const { workspaceId, sha256Hex, queryFn } = params;
  if (!workspaceId || !sha256Hex) {
    return {
      reconciled: false,
      resolution: 'reconciliation_failed',
      error: 'Workspace ID and SHA-256 digest are required for reconciliation.',
    };
  }

  try {
    if (queryFn) {
      const match = await queryFn(workspaceId, sha256Hex);
      if (match) {
        return {
          reconciled: true,
          resolution: 'found_on_server',
          existingRecord: match,
        };
      }
      return {
        reconciled: true,
        resolution: 'confirmed_absent',
      };
    }

    if (isDemoWorkspace(workspaceId)) {
      const match = demoRepository
        .queryEvidence({ archivedScope: 'all' })
        .items.find((e) => e.sha256.toLowerCase() === sha256Hex.toLowerCase());
      return match
        ? { reconciled: true, resolution: 'found_on_server', existingRecord: match }
        : { reconciled: true, resolution: 'confirmed_absent' };
    }

    // Default authenticated query against workspaces/{workspaceId}/evidence where sha256 == sha256Hex
    const coll = collection(db, 'workspaces', workspaceId, 'evidence');
    const q = query(coll, where('sha256', '==', sha256Hex.toLowerCase()), limit(1));
    const snap = await getDocs(q);

    if (!snap.empty) {
      const docSnap = snap.docs[0];
      const existingRecord = mapEvidenceDoc(
        workspaceId,
        docSnap.id,
        docSnap.data() as Record<string, unknown>
      );
      return {
        reconciled: true,
        resolution: 'found_on_server',
        existingRecord,
      };
    }

    return {
      reconciled: true,
      resolution: 'confirmed_absent',
    };
  } catch (err) {
    return {
      reconciled: false,
      resolution: 'reconciliation_failed',
      error: err instanceof Error ? err.message : 'Reconciliation query failed.',
    };
  }
}

/**
 * Determines whether an upload failure represents an ambiguous server outcome
 * (e.g., network timeout, lost HTTP response, 5xx gateway error, or in-flight abort
 * during uploading/saving) where the server may have persisted the evidence record.
 */
export function isUploadErrorAmbiguous(
  err: unknown,
  uploadStage: ImportFileItem['uploadStage']
): boolean {
  if (uploadStage === 'hashing') {
    // Request was never transmitted to the server
    return false;
  }

  const msg = (err instanceof Error ? err.message : String(err || '')).toLowerCase();

  // Definitive client/server rejections where no record was saved
  const definitiveRejectionMarkers = [
    'maximum evidence file size',
    'selected file is invalid',
    'invalid evidence metadata',
    'firebase storage bucket is not configured',
    'invalid_upload_payload',
    'unsupported_file_type',
    'file_too_large',
    'permission_denied',
    'permission denied',
    'unauthorized',
    'forbidden',
    'status 400',
    'status 401',
    'status 403',
    'status 413',
    'status 415',
    'status 422',
  ];
  if (definitiveRejectionMarkers.some((marker) => msg.includes(marker))) {
    return false;
  }

  // Ambiguous indicators: timeouts, gateway/network drops, lost/invalid responses, or in-flight aborts
  const ambiguousMarkers = [
    'unable to reach the server',
    'timeout',
    'timed out',
    'network',
    'econnreset',
    'failed to fetch',
    'completed without returning a valid record',
    'status 408',
    'status 500',
    'status 502',
    'status 503',
    'status 504',
    'status 0',
    'canceled',
    'cancelled',
    'abort',
  ];

  if (ambiguousMarkers.some((marker) => msg.includes(marker))) {
    return true;
  }

  // If failure occurred during 'saving' (after upload body transmitted), treat outcome as unknown
  return uploadStage === 'saving';
}

export interface ExecuteImportItemDeps {
  uploadFn?: typeof uploadEvidenceFile;
  matchFn?: typeof runMatchingForEvidence;
}

/**
 * Executes upload and optional matching for a single approved queue item.
 * Enforces unknown-outcome protection on ambiguous errors and prevents
 * matching failures from failing an already-succeeded evidence upload.
 */
export async function executeSingleImportItem(params: {
  item: ImportFileItem;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  canSuggestMatching: boolean;
  onProgress?: (pct: number, uploadStage: 'hashing' | 'uploading' | 'saving') => void;
  onTaskCreated?: (cancelFn: () => void) => void;
  deps?: ExecuteImportItemDeps;
}): Promise<ImportFileItem> {
  const {
    item,
    workspaceId,
    actorUid,
    actorName,
    canSuggestMatching,
    onProgress,
    onTaskCreated,
    deps,
  } = params;

  const uploadFn = deps?.uploadFn || uploadEvidenceFile;
  const matchFn = deps?.matchFn || runMatchingForEvidence;

  let lastStage: ImportFileItem['uploadStage'] = 'hashing';

  let record: EvidenceRecord | null = null;
  let uploadErr: unknown = null;

  try {
    record = await uploadFn({
      workspaceId,
      actorUid,
      actorName,
      input: {
        file: item.file,
        category: item.userCategory,
        description: item.userDescription.trim() || `Imported ${item.file.name}`,
        documentDate: item.userDocumentDate?.trim() || undefined,
        transactionIds: [], // Imported evidence begins as unlinked
        referenceIdentifiers: item.userIdentifiers,
      },
      onProgress: (pct, uploadStage) => {
        lastStage = uploadStage;
        onProgress?.(pct, uploadStage);
      },
      onTaskCreated,
    });
  } catch (err) {
    uploadErr = err;
  }

  if (record) {
    if (!canSuggestMatching) {
      return {
        ...item,
        status: 'completed',
        uploadedRecord: record,
        uploadProgress: 100,
        uploadStage: 'saving',
        errorMessage: undefined,
        retryEligible: false,
      };
    }

    try {
      const suggestions = await matchFn({
        workspaceId,
        evidence: record,
        actorUid,
        actorName,
      });
      return {
        ...item,
        status: 'completed',
        uploadedRecord: record,
        matchingSuggestions: suggestions,
        uploadProgress: 100,
        uploadStage: 'saving',
        errorMessage: undefined,
        retryEligible: false,
      };
    } catch (mErr) {
      // Matching failure does not invalidate an already-persisted evidence upload
      return {
        ...item,
        status: 'completed',
        uploadedRecord: record,
        matchingError:
          mErr instanceof Error ? mErr.message : 'Matching suggestions could not be generated.',
        uploadProgress: 100,
        uploadStage: 'saving',
        errorMessage: undefined,
        retryEligible: false,
      };
    }
  }

  const errMsg = uploadErr instanceof Error ? uploadErr.message : 'Evidence upload failed.';
  const isAmbiguous = isUploadErrorAmbiguous(uploadErr, lastStage);

  if (isAmbiguous) {
    return {
      ...item,
      status: 'outcome_unknown',
      uploadStage: lastStage,
      errorMessage: `Upload outcome unconfirmed (${errMsg}). Check server status before retrying to prevent duplicates.`,
      retryEligible: false,
      reconciliationState: 'idle',
    };
  }

  const isAbortBeforeSend =
    errMsg.toLowerCase().includes('cancel') || errMsg.toLowerCase().includes('abort');

  return {
    ...item,
    status: isAbortBeforeSend ? 'cancelled' : 'failed',
    uploadStage: lastStage,
    errorMessage: errMsg,
    retryEligible: true,
  };
}

/**
 * Reconciles an item in 'outcome_unknown' state against workspace Firestore records
 * using its SHA-256 hash. Prevents duplicate uploads if the server already saved it.
 */
export async function reconcileAndResolveImportItem(params: {
  item: ImportFileItem;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  canSuggestMatching: boolean;
  queryFn?: (workspaceId: string, sha256Hex: string) => Promise<EvidenceRecord | null>;
  matchFn?: typeof runMatchingForEvidence;
  computeSha256Fn?: (buffer: ArrayBuffer) => Promise<{ sha256: string }>;
}): Promise<ImportFileItem> {
  const {
    item,
    workspaceId,
    actorUid,
    actorName,
    canSuggestMatching,
    queryFn,
    matchFn = runMatchingForEvidence,
    computeSha256Fn = computeSha256Hex,
  } = params;

  if (item.status !== 'outcome_unknown') {
    return item;
  }

  let sha256Hex = item.preflightSha256;
  if (!sha256Hex) {
    try {
      const buf = await item.file.arrayBuffer();
      const digest = await computeSha256Fn(buf);
      sha256Hex = digest.sha256;
    } catch {
      return {
        ...item,
        reconciliationState: 'reconciliation_failed',
        reconciliationError: 'Could not compute SHA-256 hash to reconcile upload.',
        retryEligible: false,
      };
    }
  }

  if (!sha256Hex) {
    return {
      ...item,
      reconciliationState: 'reconciliation_failed',
      reconciliationError: 'SHA-256 hash unavailable for reconciliation.',
      retryEligible: false,
    };
  }

  const res = await reconcileUnknownUploadOutcome({
    workspaceId,
    sha256Hex,
    fileName: item.file.name,
    queryFn,
  });

  if (res.resolution === 'found_on_server' && res.existingRecord) {
    let matchingSuggestions = item.matchingSuggestions;
    let matchingError = item.matchingError;
    if (canSuggestMatching) {
      try {
        matchingSuggestions = await matchFn({
          workspaceId,
          evidence: res.existingRecord,
          actorUid,
          actorName,
        });
      } catch (mErr) {
        matchingError =
          mErr instanceof Error ? mErr.message : 'Matching suggestions could not be generated.';
      }
    }

    return {
      ...item,
      preflightSha256: sha256Hex,
      status: 'completed',
      uploadedRecord: res.existingRecord,
      matchingSuggestions,
      matchingError,
      reconciliationState: 'found_on_server',
      reconciliationError: undefined,
      errorMessage: undefined,
      retryEligible: false,
    };
  }

  if (res.resolution === 'confirmed_absent') {
    return {
      ...item,
      preflightSha256: sha256Hex,
      status: 'failed',
      reconciliationState: 'confirmed_absent',
      reconciliationError: undefined,
      errorMessage: 'Server verification confirmed no record was saved. Safe to manually retry.',
      retryEligible: true,
    };
  }

  return {
    ...item,
    preflightSha256: sha256Hex,
    status: 'outcome_unknown',
    reconciliationState: 'reconciliation_failed',
    reconciliationError:
      res.error || 'Could not verify server status. Keep unresolved or confirm manual retry.',
    retryEligible: false,
  };
}

/**
 * Transitions an unresolved 'outcome_unknown' item back to retryable only after
 * explicit user confirmation when reconciliation could not confirm absence.
 */
export function allowManualRetryOnUnknownItem(
  item: ImportFileItem,
  userConfirmed: boolean
): ImportFileItem {
  if (item.status !== 'outcome_unknown') return item;
  if (!userConfirmed && item.reconciliationState !== 'confirmed_absent') {
    throw new Error(
      'Cannot retry an unknown-outcome upload without reconciliation or explicit user confirmation.'
    );
  }
  return {
    ...item,
    status: 'ready_for_review',
    approvedForImport: true,
    retryEligible: true,
    userConfirmedManualRetryAfterReconciliation: userConfirmed,
    errorMessage: undefined,
    reconciliationError: undefined,
  };
}

