import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import { createWorker } from 'tesseract.js';
import type {
  CustomRedactionRule,
  DetectionReviewStatus,
  NormalizedBBox,
  PageExtractionInfo,
  RedactionDetectionRecord,
  RedactionScanCompleteness,
  RedactionVerificationStatus,
  SensitiveCategory,
} from '../types/redaction';
import {
  computeSensitiveMatchSha256,
  detectSensitiveSpansInText,
  type DetectedTextSpan,
} from '../utils/redactionDetector';

const require = createRequire(import.meta.url);

export class RedactionEngineError extends Error {
  readonly code: string;
  readonly statusCode: number;
  readonly details?: Record<string, unknown>;

  constructor(
    code: string,
    message: string,
    statusCode = 400,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'RedactionEngineError';
    this.code = code;
    this.statusCode = statusCode;
    this.details = details;
  }
}

export interface OcrWordBox {
  text: string;
  bbox: { x0: number; y0: number; x1: number; y1: number };
  confidence?: number;
}

export interface OcrResult {
  text: string;
  words: OcrWordBox[];
  confidence: number | null;
  status: 'completed' | 'unavailable' | 'failed';
  warning?: string;
}

export type ImageOcrRunner = (pngOrJpegBuffer: Buffer) => Promise<OcrResult>;

const DEFAULT_OCR_TIMEOUT_MS = 22_000;
const MAX_PDF_PAGES_FOR_REDACTION = 40;

let webpInitPromise: Promise<{
  decode: (buffer: ArrayBuffer) => Promise<ImageData>;
  encode: (image: ImageData, options?: Record<string, unknown>) => Promise<ArrayBuffer>;
}> | null = null;

async function getWebpCodecs() {
  if (!webpInitPromise) {
    webpInitPromise = (async () => {
      const pkgDir = path.dirname(require.resolve('@jsquash/webp/package.json'));
      const decMod = (await import('@jsquash/webp/decode.js')) as unknown as {
        default: (buffer: ArrayBuffer) => Promise<ImageData>;
        init: (module: WebAssembly.Module) => Promise<void>;
      };
      const encMod = (await import('@jsquash/webp/encode.js')) as unknown as {
        default: (image: ImageData, options?: Record<string, unknown>) => Promise<ArrayBuffer>;
        init: (module: WebAssembly.Module) => Promise<void>;
      };

      const decWasm = fs.readFileSync(path.join(pkgDir, 'codec/dec/webp_dec.wasm'));
      const encWasm = fs.readFileSync(path.join(pkgDir, 'codec/enc/webp_enc.wasm'));

      await decMod.init(await WebAssembly.compile(decWasm));
      await encMod.init(await WebAssembly.compile(encWasm));

      return {
        decode: decMod.default,
        encode: encMod.default,
      };
    })();
  }
  return webpInitPromise;
}

export async function runOfflineTesseractOcr(imageBuffer: Buffer): Promise<OcrResult> {
  let engData: { langPath?: string } | null = null;
  try {
    engData = require('@tesseract.js-data/eng') as { langPath?: string };
  } catch {
    return {
      text: '',
      words: [],
      confidence: null,
      status: 'unavailable',
      warning:
        'Offline English OCR language pack (@tesseract.js-data/eng) is unavailable in this runtime.',
    };
  }

  let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;

  try {
    worker = await createWorker('eng', 1, {
      langPath: engData?.langPath,
      gzip: true,
      cacheMethod: 'none',
    });

    const recognizePromise = worker.recognize(imageBuffer, {}, { text: true, blocks: true });
    const timeoutPromise = new Promise<never>((_, reject) => {
      timer = setTimeout(() => {
        reject(new Error('OCR_TIMEOUT'));
      }, DEFAULT_OCR_TIMEOUT_MS);
    });

    const result = await Promise.race([recognizePromise, timeoutPromise]);
    const words: OcrWordBox[] = [];
    const blocks = (result?.data?.blocks ?? []) as Array<{
      paragraphs?: Array<{
        lines?: Array<{
          words?: Array<{
            text?: string;
            confidence?: number;
            bbox?: { x0: number; y0: number; x1: number; y1: number };
          }>;
        }>;
      }>;
    }>;

    for (const block of blocks) {
      for (const para of block.paragraphs ?? []) {
        for (const line of para.lines ?? []) {
          for (const word of line.words ?? []) {
            if (word.text && word.bbox) {
              words.push({
                text: word.text,
                confidence: typeof word.confidence === 'number' ? word.confidence : undefined,
                bbox: word.bbox,
              });
            }
          }
        }
      }
    }

    return {
      text: result?.data?.text ?? '',
      words,
      confidence:
        typeof result?.data?.confidence === 'number'
          ? Math.round(result.data.confidence)
          : null,
      status: 'completed',
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'OCR processing failed.';
    return {
      text: '',
      words: [],
      confidence: null,
      status: 'failed',
      warning:
        message === 'OCR_TIMEOUT'
          ? 'Local image OCR timed out before finishing; inspect visually and add manual redaction boxes.'
          : `Local image OCR could not complete (${message}); inspect visually and add manual redaction boxes.`,
    };
  } finally {
    if (timer) clearTimeout(timer);
    if (worker) {
      await worker.terminate().catch(() => {});
    }
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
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

export interface DecodedRgbaImage {
  width: number;
  height: number;
  data: Uint8Array;
  pngForOcr: Buffer;
}

export async function decodeImageToRgba(
  bytes: Buffer,
  fileExtension: string
): Promise<DecodedRgbaImage> {
  if (!bytes || bytes.length === 0) {
    throw new RedactionEngineError('CORRUPT_OR_EMPTY_FILE', 'Image file buffer is empty.', 400);
  }
  const ext = fileExtension.toLowerCase();

  try {
    if (ext === 'png') {
      const parsed = PNG.sync.read(bytes);
      return {
        width: parsed.width,
        height: parsed.height,
        data: new Uint8Array(parsed.data),
        pngForOcr: bytes,
      };
    }

    if (ext === 'jpg' || ext === 'jpeg') {
      const parsed = jpeg.decode(bytes, { useTArray: true, formatAsRGBA: true });
      if (!parsed.width || !parsed.height || !parsed.data) {
        throw new Error('Invalid JPEG dimensions.');
      }
      const png = new PNG({ width: parsed.width, height: parsed.height });
      png.data = Buffer.from(parsed.data);
      return {
        width: parsed.width,
        height: parsed.height,
        data: new Uint8Array(parsed.data),
        pngForOcr: PNG.sync.write(png),
      };
    }

    if (ext === 'webp') {
      const codecs = await getWebpCodecs();
      const ab = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      const decoded = await codecs.decode(ab);
      if (!decoded.width || !decoded.height || !decoded.data) {
        throw new Error('Invalid WebP image data.');
      }
      const png = new PNG({ width: decoded.width, height: decoded.height });
      png.data = Buffer.from(decoded.data);
      return {
        width: decoded.width,
        height: decoded.height,
        data: new Uint8Array(decoded.data),
        pngForOcr: PNG.sync.write(png),
      };
    }
  } catch (err) {
    throw new RedactionEngineError(
      'CORRUPT_OR_EMPTY_FILE',
      `Failed to decode ${ext.toUpperCase()} image: ${
        err instanceof Error ? err.message : 'corrupted image bytes'
      }`,
      400
    );
  }

  throw new RedactionEngineError(
    'UNSUPPORTED_DOCUMENT_FORMAT',
    `Unsupported image extension ".${ext}".`,
    400
  );
}

export async function encodeCleanRgbaImage(
  rgba: { width: number; height: number; data: Uint8Array },
  fileExtension: string
): Promise<{ buffer: Buffer; strippedMetadataFields: string[] }> {
  const ext = fileExtension.toLowerCase();
  if (ext === 'png') {
    const png = new PNG({ width: rgba.width, height: rgba.height });
    png.data = Buffer.from(rgba.data);
    return {
      buffer: PNG.sync.write(png),
      strippedMetadataFields: ['PNG tEXt/iTXt/zTXt chunks', 'EXIF/XMP/ICC'],
    };
  }

  if (ext === 'jpg' || ext === 'jpeg') {
    const encoded = jpeg.encode(
      {
        width: rgba.width,
        height: rgba.height,
        data: Buffer.from(rgba.data),
      },
      92
    );
    return {
      buffer: Buffer.from(encoded.data),
      strippedMetadataFields: ['EXIF APP1', 'XMP/IPTC', 'JPEG comments'],
    };
  }

  if (ext === 'webp') {
    const codecs = await getWebpCodecs();
    const imageDataObj = {
      width: rgba.width,
      height: rgba.height,
      data: new Uint8ClampedArray(rgba.data),
      colorSpace: 'srgb',
    } as unknown as ImageData;
    const encodedAb = await codecs.encode(imageDataObj, {
      lossless: 1,
      quality: 100,
    });
    return {
      buffer: Buffer.from(encodedAb),
      strippedMetadataFields: ['WebP EXIF/XMP/ICCP chunks'],
    };
  }

  throw new RedactionEngineError(
    'UNSUPPORTED_DOCUMENT_FORMAT',
    `Unsupported output image extension ".${ext}".`,
    400
  );
}

interface PdfPageTextLayout {
  pageNumber: number;
  width: number;
  height: number;
  fullText: string;
  hasRasterImages: boolean;
  isScannedImageOnly: boolean;
  hasAnnotations: boolean;
  items: Array<{
    str: string;
    startOffset: number;
    endOffset: number;
    bbox: NormalizedBBox;
    pdfX: number;
    pdfY: number;
    fontSize: number;
    isBold: boolean;
  }>;
}

async function loadPdfJs() {
  const pdfjs = (await import('pdfjs-dist/legacy/build/pdf.mjs')) as {
    getDocument: (src: Record<string, unknown>) => { promise: Promise<unknown> };
    OPS?: Record<string, number>;
  };
  return pdfjs;
}

async function extractPdfLayouts(bytes: Buffer): Promise<{
  pageCount: number;
  pages: PdfPageTextLayout[];
  metadataKeys: string[];
}> {
  if (!bytes || bytes.length < 8) {
    throw new RedactionEngineError('PDF_CORRUPT', 'PDF file is empty or truncated.', 400);
  }

  let pdfDocMeta: PDFDocument;
  try {
    pdfDocMeta = await PDFDocument.load(bytes, { ignoreEncryption: false });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/encrypt|password/i.test(msg)) {
      throw new RedactionEngineError(
        'PDF_ENCRYPTED',
        'Password-protected or encrypted PDF documents cannot be inspected or cleanly redacted automatically.',
        422
      );
    }
    throw new RedactionEngineError(
      'PDF_CORRUPT',
      `Unable to parse PDF structure: ${msg || 'corrupted PDF file.'}`,
      400
    );
  }

  if (pdfDocMeta.isEncrypted) {
    throw new RedactionEngineError(
      'PDF_ENCRYPTED',
      'Encrypted PDFs are rejected because hidden encrypted objects cannot be reliably scrubbed.',
      422
    );
  }

  const metadataKeys: string[] = [];
  if (pdfDocMeta.getTitle()) metadataKeys.push('Title');
  if (pdfDocMeta.getAuthor()) metadataKeys.push('Author');
  if (pdfDocMeta.getSubject()) metadataKeys.push('Subject');
  if (pdfDocMeta.getCreator()) metadataKeys.push('Creator');
  if (pdfDocMeta.getProducer()) metadataKeys.push('Producer');
  if (pdfDocMeta.getKeywords()) metadataKeys.push('Keywords');

  const pdfjs = await loadPdfJs();
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(bytes),
    disableWorker: true,
    verbosity: 0,
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let doc: any;
  try {
    doc = await loadingTask.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/password|encrypt/i.test(msg)) {
      throw new RedactionEngineError(
        'PDF_ENCRYPTED',
        'Password-protected PDFs cannot be scanned or redacted.',
        422
      );
    }
    throw new RedactionEngineError(
      'PDF_CORRUPT',
      `Failed to parse PDF text stream: ${msg || 'invalid PDF document.'}`,
      400
    );
  }

  const numPages = Math.min(doc.numPages as number, MAX_PDF_PAGES_FOR_REDACTION);
  const ops = pdfjs.OPS ?? {};
  const imageOpCodes = new Set<number>(
    [
      ops.paintImageXObject,
      ops.paintInlineImageXObject,
      ops.paintImageMaskXObject,
      ops.paintFormXObjectBegin,
    ].filter((v): v is number => typeof v === 'number')
  );

  const pages: PdfPageTextLayout[] = [];
  for (let pageNum = 1; pageNum <= numPages; pageNum += 1) {
    const page = await doc.getPage(pageNum);
    const viewport = page.getViewport({ scale: 1.0 });
    const width = Math.max(1, viewport.width as number);
    const height = Math.max(1, viewport.height as number);

    let hasRasterImages = false;
    try {
      const opList = (await page.getOperatorList()) as { fnArray?: number[] };
      hasRasterImages = (opList?.fnArray ?? []).some((fn) =>
        fn === ops.paintImageXObject ||
        fn === ops.paintInlineImageXObject ||
        fn === ops.paintImageMaskXObject
      );
      void imageOpCodes;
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

    const textContent = (await page.getTextContent()) as {
      items: Array<{
        str?: string;
        transform?: number[];
        width?: number;
        height?: number;
        hasEOL?: boolean;
        fontName?: string;
      }>;
    };

    const items: PdfPageTextLayout['items'] = [];
    let bufferStr = '';
    let prevY: number | null = null;

    for (const rawItem of textContent.items) {
      const str = rawItem.str ?? '';
      if (!str) {
        if (rawItem.hasEOL && bufferStr && !bufferStr.endsWith('\n')) {
          bufferStr += '\n';
        }
        continue;
      }

      const tr = rawItem.transform ?? [12, 0, 0, 12, 40, height - 40];
      const tx = tr[4] ?? 40;
      const ty = tr[5] ?? height - 40;
      const fontSize = Math.max(6, Math.min(48, Math.hypot(tr[2] ?? 0, tr[3] ?? 12) || 11));
      const [vpX, vpBaseY] = viewport.convertToViewportPoint(tx, ty) as [number, number];

      if (prevY !== null && Math.abs(vpBaseY - prevY) > fontSize * 0.65) {
        if (bufferStr && !bufferStr.endsWith('\n')) {
          bufferStr += '\n';
        }
      } else if (bufferStr && !bufferStr.endsWith('\n') && !bufferStr.endsWith(' ') && !str.startsWith(' ')) {
        bufferStr += ' ';
      }

      const startOffset = bufferStr.length;
      bufferStr += str;
      const endOffset = bufferStr.length;

      if (rawItem.hasEOL) {
        bufferStr += '\n';
      }

      const itemW = Math.max(rawItem.width ?? str.length * fontSize * 0.52, 4);
      const itemH = Math.max(rawItem.height || fontSize, 8);
      const topY = Math.max(0, vpBaseY - itemH * 0.85);

      const bbox: NormalizedBBox = {
        x: Number(clamp01(vpX / width).toFixed(4)),
        y: Number(clamp01(topY / height).toFixed(4)),
        width: Number(clamp01(itemW / width).toFixed(4)),
        height: Number(clamp01((itemH * 1.15) / height).toFixed(4)),
      };

      const fontName = String(rawItem.fontName ?? '');
      items.push({
        str,
        startOffset,
        endOffset,
        bbox,
        pdfX: tx,
        pdfY: ty,
        fontSize,
        isBold: /bold|black|heavy|g_d0_f2/i.test(fontName),
      });

      prevY = vpBaseY;
    }

    const trimmedLen = bufferStr.trim().length;
    const isScannedImageOnly = hasRasterImages && trimmedLen < 20;

    pages.push({
      pageNumber: pageNum,
      width,
      height,
      fullText: bufferStr,
      hasRasterImages,
      isScannedImageOnly,
      hasAnnotations,
      items,
    });
  }

  return {
    pageCount: doc.numPages as number,
    pages,
    metadataKeys,
  };
}

export interface DocumentExtractionOutput {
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
  }>;
}

export async function extractDocumentForRedaction(params: {
  bytes: Buffer;
  fileExtension: string;
  enabledCategories?: SensitiveCategory[];
  customRules?: CustomRedactionRule[];
  manualTextTargets?: Array<{
    targetText: string;
    label?: string;
    category?: SensitiveCategory;
  }>;
  ocrRunner?: ImageOcrRunner;
}): Promise<DocumentExtractionOutput> {
  const ext = params.fileExtension.toLowerCase();
  const warnings: string[] = [];
  const limitations: string[] = [];

  // 1. Plain text & CSV
  if (ext === 'txt' || ext === 'csv') {
    if (!params.bytes || params.bytes.length === 0) {
      throw new RedactionEngineError('CORRUPT_OR_EMPTY_FILE', 'Text/CSV file is empty.', 400);
    }
    if (params.bytes.includes(0)) {
      throw new RedactionEngineError(
        'CORRUPT_OR_EMPTY_FILE',
        'Binary null bytes detected inside plain text/CSV document.',
        400
      );
    }

    const text = params.bytes.toString('utf8');
    const lines = text.split(/\r?\n/);
    const maxLineLen = Math.max(40, ...lines.map((l) => l.length));
    const width = 820;
    const height = Math.max(420, lines.length * 24 + 80);

    const spans = detectSensitiveSpansInText(text, {
      enabledCategories: params.enabledCategories,
      customRules: params.customRules,
      manualTextTargets: params.manualTextTargets,
    });

    const lineStarts: number[] = [0];
    for (let i = 0; i < text.length; i += 1) {
      if (text.charCodeAt(i) === 10) lineStarts.push(i + 1);
    }

    const detections = spans.map((span) => {
      const lineIdx = Math.max(0, span.lineNumber - 1);
      const lineStart = lineStarts[lineIdx] ?? 0;
      const colStart = Math.max(0, span.startOffset - lineStart);
      const spanChars = Math.max(2, span.endOffset - span.startOffset);
      const bbox: NormalizedBBox = {
        x: Number(clamp01((28 + (colStart / maxLineLen) * (width - 56)) / width).toFixed(4)),
        y: Number(clamp01((32 + lineIdx * 24) / height).toFixed(4)),
        width: Number(
          clamp01(Math.max(0.06, ((spanChars / maxLineLen) * (width - 56)) / width)).toFixed(4)
        ),
        height: Number(clamp01(20 / height).toFixed(4)),
      };
      return { pageNumber: 1, bbox, span };
    });

    return {
      scanCompleteness: 'complete',
      ocrStatus: 'not_needed',
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width,
          height,
          extractionMethod: 'native_text',
          textCharCount: text.length,
          hasRasterImages: false,
          isScannedImageOnly: false,
          warning: null,
        },
      ],
      warnings,
      limitations,
      detections,
    };
  }

  // 2. Raster Images (PNG / JPG / JPEG / WEBP)
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
    const decoded = await decodeImageToRgba(params.bytes, ext);
    const ocrRunner = params.ocrRunner ?? runOfflineTesseractOcr;
    const ocr = await ocrRunner(decoded.pngForOcr);

    if (ocr.warning) warnings.push(ocr.warning);

    let scanCompleteness: RedactionScanCompleteness = 'complete';
    if (ocr.status !== 'completed') {
      scanCompleteness = 'partial';
      limitations.push(
        'Offline OCR did not complete on this image. Manual pixel box redaction on the preview canvas is required.'
      );
    } else {
      limitations.push(
        'OCR accuracy depends on image resolution and contrast; visually inspect the image before confirming derivative generation.'
      );
      if (ocr.confidence !== null && ocr.confidence < 65) {
        scanCompleteness = 'partial';
        warnings.push(
          `Image OCR reported lower confidence (${ocr.confidence}%); review image carefully and add manual boxes for any missed text.`
        );
      }
    }

    // Build OCR text + word offset table for bounding-box mapping
    let ocrText = '';
    const wordOffsets: Array<{
      charStart: number;
      charEnd: number;
      bbox: NormalizedBBox;
    }> = [];

    if (ocr.words.length > 0) {
      for (const word of ocr.words) {
        if (ocrText.length > 0) ocrText += ' ';
        const start = ocrText.length;
        ocrText += word.text;
        const end = ocrText.length;
        wordOffsets.push({
          charStart: start,
          charEnd: end,
          bbox: {
            x: Number(clamp01(word.bbox.x0 / decoded.width).toFixed(4)),
            y: Number(clamp01(word.bbox.y0 / decoded.height).toFixed(4)),
            width: Number(
              clamp01(Math.max(0.01, (word.bbox.x1 - word.bbox.x0) / decoded.width)).toFixed(4)
            ),
            height: Number(
              clamp01(Math.max(0.01, (word.bbox.y1 - word.bbox.y0) / decoded.height)).toFixed(4)
            ),
          },
        });
      }
    } else {
      ocrText = ocr.text;
    }

    const spans = detectSensitiveSpansInText(ocrText, {
      enabledCategories: params.enabledCategories,
      customRules: params.customRules,
      manualTextTargets: params.manualTextTargets,
    });

    const detections = spans.map((span) => {
      const matchedBoxes = wordOffsets
        .filter((w) => w.charStart < span.endOffset && w.charEnd > span.startOffset)
        .map((w) => w.bbox);
      return {
        pageNumber: 1,
        bbox: mergeBBoxes(matchedBoxes, 0.006),
        span,
      };
    });

    return {
      scanCompleteness,
      ocrStatus: ocr.status,
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width: decoded.width,
          height: decoded.height,
          extractionMethod: ocr.status === 'completed' ? 'ocr_tesseract' : 'unreadable',
          textCharCount: ocrText.length,
          hasRasterImages: true,
          isScannedImageOnly: false,
          ocrConfidence: ocr.confidence,
          warning: ocr.warning ?? null,
        },
      ],
      warnings,
      limitations,
      detections,
    };
  }

  // 3. PDF Documents
  if (ext === 'pdf') {
    const pdf = await extractPdfLayouts(params.bytes);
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
    const detections: DocumentExtractionOutput['detections'] = [];

    for (const p of pdf.pages) {
      let pageWarning: string | null = null;
      if (p.isScannedImageOnly) {
        anyPartial = true;
        pageWarning =
          'Page appears to contain scanned raster imagery with minimal selectable text. Embedded image pixels inside PDFs require exporting to PNG/JPG for pixel redaction.';
        warnings.push(`Page ${p.pageNumber}: ${pageWarning}`);
      } else if (p.hasRasterImages) {
        warnings.push(
          `Page ${p.pageNumber} includes embedded graphics/images; clean text reconstruction omits source XObjects to prevent hidden data leaks.`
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
          // Proportionally narrow horizontal bbox if span is a substring inside a larger item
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
        });
      }
    }

    if (anyPartial) {
      limitations.push(
        'One or more PDF pages contain rasterized/scanned images without selectable text. Review and use image pixel redaction for scanned pages.'
      );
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

  throw new RedactionEngineError(
    'UNSUPPORTED_DOCUMENT_FORMAT',
    `Unsupported document extension ".${ext}". Supported formats: txt, csv, png, jpg, jpeg, webp, pdf.`,
    400
  );
}

export interface RedactionExecutionResult {
  outputBuffer: Buffer;
  verificationStatus: Exclude<RedactionVerificationStatus, 'pending'>;
  verificationSummary: string;
  strippedMetadataFields: string[];
  limitations: string[];
  redactedRegionCount: number;
  derivedSha256: string;
}

function getApprovedList(detections: RedactionDetectionRecord[]): RedactionDetectionRecord[] {
  const activeStatuses = new Set<DetectionReviewStatus>(['approved', 'manually_added']);
  return detections.filter((d) => activeStatuses.has(d.reviewStatus));
}

function assertHexSha256(bytes: Buffer): string {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}

function collectForbiddenTextTokens(
  rawText: string,
  approved: RedactionDetectionRecord[]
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

    // Fallback: locate matching token occurrences via SHA-256 over scanned detector spans if offsets shifted
    if (det.matchSha256 && det.matchSha256 !== computeSensitiveMatchSha256('manual_box')) {
      const rescanned = detectSensitiveSpansInText(rawText, { enabledCategories: ['personal', 'financial', 'business'] });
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

  // Merge overlapping spans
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

export async function generateRedactedArtifact(params: {
  originalBytes: Buffer;
  fileExtension: string;
  detections: RedactionDetectionRecord[];
  manualTextPatterns?: Array<{
    targetText: string;
    label?: string;
    category?: SensitiveCategory;
  }>;
}): Promise<RedactionExecutionResult> {
  const approved = getApprovedList(params.detections);
  if (approved.length === 0) {
    throw new RedactionEngineError(
      'NO_APPROVED_REDACTIONS',
      'At least one approved detection or manual redaction region is required before generating a redacted derivative.',
      400
    );
  }

  const ext = params.fileExtension.toLowerCase();

  // I. Plain Text & CSV
  if (ext === 'txt' || ext === 'csv') {
    if (params.originalBytes.includes(0)) {
      throw new RedactionEngineError(
        'CORRUPT_OR_EMPTY_FILE',
        'Cannot redact binary content disguised as plain text/CSV.',
        400
      );
    }

    const rawText = params.originalBytes.toString('utf8');
    const spans = collectForbiddenTextTokens(rawText, approved);

    // Also include explicit manual text patterns if provided
    if (params.manualTextPatterns && params.manualTextPatterns.length > 0) {
      const extraSpans = detectSensitiveSpansInText(rawText, {
        enabledCategories: ['custom'],
        manualTextTargets: params.manualTextPatterns,
      });
      for (const s of extraSpans) {
        spans.push({
          start: s.startOffset,
          end: s.endOffset,
          secretText: rawText.slice(s.startOffset, s.endOffset),
        });
      }
    }

    if (spans.length === 0) {
      throw new RedactionEngineError(
        'VERIFICATION_FAILED',
        'Could not resolve approved detection offsets against the original text file without risking incomplete redaction.',
        422
      );
    }

    // Re-merge after adding extra spans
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

    const forbiddenSecrets = merged
      .map((s) => s.secretText.trim())
      .filter((s) => s.length >= 3);

    let outText = rawText;
    for (let i = merged.length - 1; i >= 0; i -= 1) {
      const s = merged[i];
      outText = `${outText.slice(0, s.start)}[REDACTED]${outText.slice(s.end)}`;
    }

    // Also scrub any remaining exact duplicates of forbidden tokens (e.g. from same line/header)
    for (const secret of forbiddenSecrets) {
      if (secret.length >= 4 && outText.includes(secret)) {
        outText = outText.split(secret).join('[REDACTED]');
      }
    }

    // Post-write verification
    for (const secret of forbiddenSecrets) {
      if (outText.includes(secret)) {
        throw new RedactionEngineError(
          'VERIFICATION_FAILED',
          'Post-redaction verification found a target string still present in the generated text/CSV.',
          500
        );
      }
    }

    const outputBuffer = Buffer.from(outText, 'utf8');
    return {
      outputBuffer,
      verificationStatus: 'verified_redacted',
      verificationSummary: `Replaced ${merged.length} sensitive text span(s) cleanly with [REDACTED] and verified zero approved tokens remain in the output bytes.`,
      strippedMetadataFields: [],
      limitations: [],
      redactedRegionCount: merged.length,
      derivedSha256: assertHexSha256(outputBuffer),
    };
  }

  // II. Raster Images (PNG / JPG / JPEG / WEBP)
  if (ext === 'png' || ext === 'jpg' || ext === 'jpeg' || ext === 'webp') {
    const boxes = approved
      .map((d) => d.bbox)
      .filter((b): b is NormalizedBBox => Boolean(b && b.width > 0 && b.height > 0));

    if (boxes.length === 0) {
      throw new RedactionEngineError(
        'MISSING_IMAGE_COORDINATES',
        'Approved detections on this image lack bounding coordinates. Draw manual pixel redaction boxes on the canvas before generating.',
        400
      );
    }

    const img = await decodeImageToRgba(params.originalBytes, ext);
    const fillColor = { r: 15, g: 23, b: 42, a: 255 }; // Solid opaque slate #0f172a

    const pixelRects: Array<{ x0: number; y0: number; x1: number; y1: number }> = [];
    for (const b of boxes) {
      const x0 = Math.max(0, Math.floor(b.x * img.width) - 2);
      const y0 = Math.max(0, Math.floor(b.y * img.height) - 2);
      const x1 = Math.min(img.width, Math.ceil((b.x + b.width) * img.width) + 2);
      const y1 = Math.min(img.height, Math.ceil((b.y + b.height) * img.height) + 2);
      pixelRects.push({ x0, y0, x1, y1 });

      for (let y = y0; y < y1; y += 1) {
        const rowBase = y * img.width;
        for (let x = x0; x < x1; x += 1) {
          const idx = (rowBase + x) * 4;
          img.data[idx] = fillColor.r;
          img.data[idx + 1] = fillColor.g;
          img.data[idx + 2] = fillColor.b;
          img.data[idx + 3] = fillColor.a;
        }
      }
    }

    const encoded = await encodeCleanRgbaImage(img, ext);
    const verifiedImg = await decodeImageToRgba(encoded.buffer, ext);

    // Post-write pixel verification: sample interior pixels of every redacted region
    const isLossless = ext === 'png' || ext === 'webp';
    const maxChannelDelta = isLossless ? 3 : 32;

    for (const rect of pixelRects) {
      const ix0 = Math.min(rect.x1 - 1, rect.x0 + 2);
      const iy0 = Math.min(rect.y1 - 1, rect.y0 + 2);
      const ix1 = Math.max(ix0 + 1, rect.x1 - 2);
      const iy1 = Math.max(iy0 + 1, rect.y1 - 2);

      const stepX = Math.max(1, Math.floor((ix1 - ix0) / 8));
      const stepY = Math.max(1, Math.floor((iy1 - iy0) / 8));

      for (let y = iy0; y < iy1; y += stepY) {
        for (let x = ix0; x < ix1; x += stepX) {
          const idx = (y * verifiedImg.width + x) * 4;
          const dr = Math.abs(verifiedImg.data[idx] - fillColor.r);
          const dg = Math.abs(verifiedImg.data[idx + 1] - fillColor.g);
          const db = Math.abs(verifiedImg.data[idx + 2] - fillColor.b);
          if (dr > maxChannelDelta || dg > maxChannelDelta || db > maxChannelDelta) {
            throw new RedactionEngineError(
              'VERIFICATION_FAILED',
              'Post-redaction pixel verification detected non-opaque pixels inside a redacted region.',
              500
            );
          }
        }
      }
    }

    return {
      outputBuffer: encoded.buffer,
      verificationStatus: 'verified_redacted',
      verificationSummary: `Permanently overwrote ${pixelRects.length} pixel region(s), stripped image metadata (${encoded.strippedMetadataFields.join(', ')}), and verified opaque interior pixels in the encoded output.`,
      strippedMetadataFields: encoded.strippedMetadataFields,
      limitations: [],
      redactedRegionCount: pixelRects.length,
      derivedSha256: assertHexSha256(encoded.buffer),
    };
  }

  // III. PDF Documents (Clean stream reconstruction + Metadata/Annotation Scrub + Post-write Extraction Verification)
  if (ext === 'pdf') {
    const pdf = await extractPdfLayouts(params.originalBytes);
    const outDoc = await PDFDocument.create();
    const regularFont = await outDoc.embedFont(StandardFonts.Helvetica);
    const boldFont = await outDoc.embedFont(StandardFonts.HelveticaBold);

    // Explicitly clear all sensitive/identifying PDF metadata
    outDoc.setTitle('');
    outDoc.setAuthor('');
    outDoc.setSubject('');
    outDoc.setKeywords([]);
    outDoc.setProducer('PROOFLY Redaction Engine');
    outDoc.setCreator('PROOFLY Privacy Pipeline');

    const forbiddenSecrets = new Set<string>();
    let redactedRegionCount = 0;

    for (const pageLayout of pdf.pages) {
      const pageApproved = approved.filter((d) => d.pageNumber === pageLayout.pageNumber);
      if (pageLayout.isScannedImageOnly && pageApproved.length > 0) {
        throw new RedactionEngineError(
          'UNSUPPORTED_PDF_IMAGE_LAYER',
          `Page ${pageLayout.pageNumber} is a scanned image PDF without a selectable text layer. Export scanned pages to PNG/JPG and redact pixels directly so underlying image bytes cannot survive.`,
          422
        );
      }

      const outPage = outDoc.addPage([pageLayout.width, pageLayout.height]);

      // Determine exact text-offset spans on this page that are approved for removal
      const textApprovedSpans = collectForbiddenTextTokens(pageLayout.fullText, pageApproved);
      for (const s of textApprovedSpans) {
        if (s.secretText.trim().length >= 3) {
          forbiddenSecrets.add(s.secretText.trim());
        }
      }

      const approvedBoxesOnPage = pageApproved
        .map((d) => d.bbox)
        .filter((b): b is NormalizedBBox => Boolean(b));

      // Scrub every item on this page cleanly BEFORE writing PDF draw operators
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
              scrubbed = scrubbed.split(s.secretText).join(' '.repeat(Math.min(18, s.secretText.length)));
            }
          }
          if (scrubbed === item.str) {
            const s0 = overlappingTextSpans[0];
            const ls = Math.max(0, s0.start - item.startOffset);
            const le = Math.min(item.str.length, s0.end - item.startOffset);
            scrubbed = `${item.str.slice(0, ls)}${' '.repeat(Math.max(4, Math.min(18, le - ls)))}${item.str.slice(le)}`;
          }
          finalStr = scrubbed;
          wasRedacted = true;
        } else if (overlappingBox) {
          const trimmed = item.str.trim();
          if (trimmed.length >= 3) {
            forbiddenSecrets.add(trimmed);
          }
          finalStr = '';
          wasRedacted = true;
        }

        // Extra defense: scrub any duplicate approved token anywhere in this item
        for (const secret of forbiddenSecrets) {
          if (secret.length >= 4 && finalStr.includes(secret)) {
            finalStr = finalStr.split(secret).join(' '.repeat(Math.min(18, secret.length)));
            wasRedacted = true;
          }
        }

        if (wasRedacted && finalStr.trim() === '') {
          // Omit literal PII string completely; opaque bar drawn below renders redaction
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

      // Draw permanent solid opaque bars where regions were removed (with crisp [REDACTED] label)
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

    const savedBytes = Buffer.from(await outDoc.save());

    // Mandatory Post-Write Verification on the GENERATED PDF!
    const verifyLayouts = await extractPdfLayouts(savedBytes);
    const extractedAllText = verifyLayouts.pages.map((p) => p.fullText).join('\n');
    const rawLatin1 = savedBytes.toString('latin1');

    for (const secret of forbiddenSecrets) {
      if (secret.length >= 3 && extractedAllText.includes(secret)) {
        throw new RedactionEngineError(
          'VERIFICATION_FAILED',
          'Post-redaction PDF verification found an approved sensitive token still extractable from the generated PDF.',
          500
        );
      }
      if (secret.length >= 6 && rawLatin1.includes(secret)) {
        throw new RedactionEngineError(
          'VERIFICATION_FAILED',
          'Post-redaction PDF verification found raw unredacted bytes in the generated PDF stream.',
          500
        );
      }
    }

    // Verify metadata was cleared
    const verifyDoc = await PDFDocument.load(savedBytes);
    if (verifyDoc.getTitle() || verifyDoc.getAuthor() || verifyDoc.getSubject()) {
      throw new RedactionEngineError(
        'VERIFICATION_FAILED',
        'Post-redaction PDF verification found unstripped PDF metadata.',
        500
      );
    }

    const strippedMetadataFields = [
      ...(pdf.metadataKeys.length > 0 ? pdf.metadataKeys.map((k) => `PDF Info:${k}`) : ['PDF Info Dictionary']),
      'Annotations/AcroForms',
      'Embedded Source XObjects',
    ];

    return {
      outputBuffer: savedBytes,
      verificationStatus: 'verified_redacted',
      verificationSummary: `Rebuilt clean PDF text streams omitting ${forbiddenSecrets.size} approved sensitive string(s) across ${Math.max(1, redactedRegionCount)} region(s), stripped metadata/annotations, and verified zero approved tokens remain in post-write PDF extraction or raw PDF streams.`,
      strippedMetadataFields,
      limitations: [
        'Clean PDF reconstruction strips source embedded graphics/annotations to eliminate hidden data leakage while preserving text layout.',
      ],
      redactedRegionCount: Math.max(redactedRegionCount, forbiddenSecrets.size),
      derivedSha256: assertHexSha256(savedBytes),
    };
  }

  throw new RedactionEngineError(
    'UNSUPPORTED_DOCUMENT_FORMAT',
    `Unsupported format ".${ext}" for redaction generation.`,
    400
  );
}
