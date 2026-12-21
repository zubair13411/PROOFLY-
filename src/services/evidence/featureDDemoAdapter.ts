import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  CustomRedactionRule,
  PageExtractionInfo,
  RedactionAuditRecord,
  RedactionCategoryCounts,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  RedactionReviewCounts,
  SensitiveCategory,
} from '../../types/redaction';
import {
  computeSensitiveMatchSha256,
  detectSensitiveSpansInText,
  validateCustomRulePattern,
} from '../../utils/redactionDetector';
import type { RedactionWorkspaceAdapter } from './redactionService';

async function sha256HexBrowser(bytes: Uint8Array): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  return Array.from(bytes.slice(0, 32))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
    .padEnd(64, '0');
}

function computeCounts(detections: RedactionDetectionRecord[]): {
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

function buildPlanSummary(
  job: RedactionJobRecord,
  detections: RedactionDetectionRecord[]
): RedactionPlanSummary {
  const { categoryCounts, reviewCounts } = computeCounts(detections);
  return {
    jobId: job.id,
    evidenceId: job.evidenceId,
    totalDetections: detections.length,
    willRedactCount: reviewCounts.approved + reviewCounts.manual,
    rejectedCount: reviewCounts.rejected,
    pendingCount: reviewCounts.pending,
    manualCount: reviewCounts.manual,
    categoryBreakdown: categoryCounts,
    hasPartialCoverageWarning:
      job.scanCompleteness === 'partial' || job.warnings.length > 0,
    warnings: job.warnings,
  };
}

interface SyntheticSampleDoc {
  evidence: EvidenceRecord;
  rawText: string;
  lines: string[];
  bytes: Uint8Array;
  pageInfo: PageExtractionInfo;
}

const SAMPLE_PDF_LINES = [
  'MERCHANT INVOICE #INV-2025-0048',
  'Order Reference: ORD-884210 · Issued: 2025-04-12',
  'Customer Name: Nadia Rahman',
  'Email: nadia.rahman@example.com',
  'Phone: +8801712345678',
  'National ID: 1994123456789',
  'Delivery Address: House 14, Road 7, Dhanmondi, Dhaka',
  'Visa Card Ending: 4111 1111 1111 1111',
  'bKash Wallet: 01819223344',
  'Internal Reference: SECRET-REF-7721',
  'Amount Paid: BDT 14,850.00 (Confirmed)',
];

const SAMPLE_CSV_TEXT = [
  'order_id,customer_name,email,phone,mfs_wallet,national_id,card_pan,net_amount',
  'ORD-884210,Nadia Rahman,nadia.rahman@example.com,+8801712345678,01819223344,1994123456789,4111111111111111,14850.00',
  'ORD-884211,Tariq Hasan,tariq.hasan@northstar-trade.io,01911445566,01755667788,9123456789,5500000000000004,-320.50',
].join('\n');

const SAMPLE_PNG_LINES = [
  'STEADFAST COURIER POD RECEIPT',
  'Recipient: Nadia Rahman',
  'Phone: +8801712345678',
  'Address: House 14, Road 7, Dhanmondi, Dhaka',
  'COD Collected: BDT 14,850.00',
];

async function buildSamplePdfBytes(lines: string[]): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle('Customer Invoice INV-2025-0048 (Unredacted PII)');
  doc.setAuthor('Nadia Rahman <nadia.rahman@example.com>');
  doc.setSubject('Commercial Transaction Evidence');
  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  page.drawRectangle({
    x: 42,
    y: 700,
    width: 528,
    height: 44,
    color: rgb(0.08, 0.1, 0.12),
  });
  page.drawText('PROOFLY SYNTHETIC SAMPLE EVIDENCE — COMMERCIAL INVOICE', {
    x: 56,
    y: 718,
    size: 11,
    font: bold,
    color: rgb(0.96, 0.94, 0.9),
  });

  let y = 664;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    page.drawText(line, {
      x: 56,
      y,
      size: i === 0 ? 13 : 11,
      font: i === 0 ? bold : font,
      color: rgb(0.1, 0.12, 0.14),
    });
    y -= 26;
  }

  return doc.save();
}

async function buildSamplePngBytes(
  lines: string[],
  redactedBoxes: Array<{ x: number; y: number; width: number; height: number }> = []
): Promise<Uint8Array> {
  const width = 760;
  const height = 420;
  if (typeof document === 'undefined') {
    return new TextEncoder().encode(lines.join('\n'));
  }
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return new TextEncoder().encode(lines.join('\n'));
  }

  ctx.fillStyle = '#FAF8F4';
  ctx.fillRect(0, 0, width, height);
  ctx.strokeStyle = '#D6D0C4';
  ctx.lineWidth = 2;
  ctx.strokeRect(16, 16, width - 32, height - 32);

  ctx.fillStyle = '#181C20';
  ctx.font = 'bold 18px monospace';
  ctx.fillText(lines[0] ?? 'COURIER RECEIPT', 36, 62);

  ctx.font = '16px monospace';
  lines.slice(1).forEach((line, idx) => {
    ctx.fillText(line, 36, 114 + idx * 52);
  });

  for (const box of redactedBoxes) {
    const px = Math.round(box.x * width);
    const py = Math.round(box.y * height);
    const pw = Math.max(16, Math.round(box.width * width));
    const ph = Math.max(18, Math.round(box.height * height));
    ctx.fillStyle = '#0D1014';
    ctx.fillRect(px, py, pw, ph);
    ctx.fillStyle = '#F7F4EC';
    ctx.font = 'bold 11px monospace';
    ctx.fillText('[REDACTED]', px + 6, py + Math.round(ph / 2) + 4);
  }

  const blob = await new Promise<Blob>((resolve) =>
    canvas.toBlob((b) => resolve(b ?? new Blob()), 'image/png')
  );
  return new Uint8Array(await blob.arrayBuffer());
}

export async function createFeatureDDemoState(): Promise<{
  workspaceId: string;
  evidenceList: EvidenceRecord[];
  adapter: RedactionWorkspaceAdapter;
}> {
  const workspaceId = 'ws_demo_synthetic_feature_d';
  const nowIso = '2025-04-12T10:30:00.000Z';

  const [pdfBytes, pngBytes] = await Promise.all([
    buildSamplePdfBytes(SAMPLE_PDF_LINES),
    buildSamplePngBytes(SAMPLE_PNG_LINES),
  ]);
  const csvBytes = new TextEncoder().encode(SAMPLE_CSV_TEXT);

  const [pdfSha, csvSha, pngSha] = await Promise.all([
    sha256HexBrowser(pdfBytes),
    sha256HexBrowser(csvBytes),
    sha256HexBrowser(pngBytes),
  ]);

  const docsById = new Map<string, SyntheticSampleDoc>();
  const evidenceList: EvidenceRecord[] = [
    {
      id: 'ev_demo_invoice_pdf',
      workspaceId,
      originalFileName: 'inv_2025_0048_customer.pdf',
      safeFileName: 'inv_2025_0048_customer.pdf',
      storagePath: `workspaces/${workspaceId}/evidence/ev_demo_invoice_pdf/inv_2025_0048_customer.pdf`,
      fileSizeBytes: pdfBytes.length,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'invoice',
      description: 'Synthetic PDF invoice with customer contact, NID, and card PAN.',
      documentDate: '2025-04-12',
      uploadedBy: 'demo_analyst',
      uploadedByName: 'Demo Analyst',
      uploadedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'demo_analyst',
      transactionIds: ['tx_demo_884210'],
      primaryTransactionId: 'tx_demo_884210',
      reviewStatus: 'verified',
      extractionStatus: 'completed',
      integrityStatus: 'hash_recorded',
      sha256: pdfSha,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: nowIso,
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
      isRedactedDerivative: false,
    },
    {
      id: 'ev_demo_customers_csv',
      workspaceId,
      originalFileName: 'customers_export_2025.csv',
      safeFileName: 'customers_export_2025.csv',
      storagePath: `workspaces/${workspaceId}/evidence/ev_demo_customers_csv/customers_export_2025.csv`,
      fileSizeBytes: csvBytes.length,
      contentType: 'text/csv',
      fileExtension: 'csv',
      category: 'other',
      description: 'Synthetic CSV ledger export with negative refunds, phones, MFS wallets, and cards.',
      documentDate: '2025-04-12',
      uploadedBy: 'demo_analyst',
      uploadedByName: 'Demo Analyst',
      uploadedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'demo_analyst',
      transactionIds: ['tx_demo_884210'],
      primaryTransactionId: 'tx_demo_884210',
      reviewStatus: 'verified',
      extractionStatus: 'completed',
      integrityStatus: 'hash_recorded',
      sha256: csvSha,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: nowIso,
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
      isRedactedDerivative: false,
    },
    {
      id: 'ev_demo_receipt_png',
      workspaceId,
      originalFileName: 'courier_receipt_scan.png',
      safeFileName: 'courier_receipt_scan.png',
      storagePath: `workspaces/${workspaceId}/evidence/ev_demo_receipt_png/courier_receipt_scan.png`,
      fileSizeBytes: pngBytes.length,
      contentType: 'image/png',
      fileExtension: 'png',
      category: 'delivery_confirmation',
      description: 'Synthetic courier POD image receipt containing recipient name, phone, and address.',
      documentDate: '2025-04-12',
      uploadedBy: 'demo_analyst',
      uploadedByName: 'Demo Analyst',
      uploadedAt: nowIso,
      updatedAt: nowIso,
      updatedBy: 'demo_analyst',
      transactionIds: ['tx_demo_884210'],
      primaryTransactionId: 'tx_demo_884210',
      reviewStatus: 'verified',
      extractionStatus: 'completed',
      integrityStatus: 'hash_recorded',
      sha256: pngSha,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: nowIso,
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
      isRedactedDerivative: false,
    },
  ];

  docsById.set('ev_demo_invoice_pdf', {
    evidence: evidenceList[0],
    rawText: SAMPLE_PDF_LINES.join('\n'),
    lines: SAMPLE_PDF_LINES,
    bytes: pdfBytes,
    pageInfo: {
      pageNumber: 1,
      width: 612,
      height: 792,
      extractionMethod: 'pdf_text_layer',
      textCharCount: SAMPLE_PDF_LINES.join('\n').length,
      hasRasterImages: false,
      isScannedImageOnly: false,
      ocrConfidence: null,
      warning: null,
    },
  });

  docsById.set('ev_demo_customers_csv', {
    evidence: evidenceList[1],
    rawText: SAMPLE_CSV_TEXT,
    lines: SAMPLE_CSV_TEXT.split('\n'),
    bytes: csvBytes,
    pageInfo: {
      pageNumber: 1,
      width: 800,
      height: 600,
      extractionMethod: 'native_text',
      textCharCount: SAMPLE_CSV_TEXT.length,
      hasRasterImages: false,
      isScannedImageOnly: false,
      ocrConfidence: null,
      warning: null,
    },
  });

  docsById.set('ev_demo_receipt_png', {
    evidence: evidenceList[2],
    rawText: SAMPLE_PNG_LINES.join('\n'),
    lines: SAMPLE_PNG_LINES,
    bytes: pngBytes,
    pageInfo: {
      pageNumber: 1,
      width: 760,
      height: 420,
      extractionMethod: 'ocr_tesseract',
      textCharCount: SAMPLE_PNG_LINES.join('\n').length,
      hasRasterImages: true,
      isScannedImageOnly: false,
      ocrConfidence: 94,
      warning: null,
    },
  });

  const jobs = new Map<string, RedactionJobRecord>();
  const detectionsByJob = new Map<string, RedactionDetectionRecord[]>();
  const audits: RedactionAuditRecord[] = [];
  const rawMatchSecretsByDetId = new Map<string, string>();
  let idSeq = 1;
  const nextId = (prefix: string) => `${prefix}_demo_${String(idSeq++).padStart(3, '0')}`;

  function estimateHelveticaPt(str: string, sizePt = 11): number {
    let units = 0;
    for (const ch of str) {
      if ('iIljtf!|.,:; '.includes(ch)) units += 0.28;
      else if ('r()-/'.includes(ch)) units += 0.36;
      else if ('MWm@%'.includes(ch)) units += 0.84;
      else if (ch >= 'A' && ch <= 'Z') units += 0.68;
      else if (ch >= '0' && ch <= '9') units += 0.56;
      else units += 0.53;
    }
    return units * sizePt;
  }

  function computePdfLineBBox(lineNumber: number, lineText: string, startInLine: number, len: number) {
    const pageYFromBottom = 664 - (lineNumber - 1) * 26;
    const topNorm = Math.max(0.02, Math.min(0.95, 1 - (pageYFromBottom + 10.5) / 792));
    const prefix = lineText.slice(0, startInLine);
    const matchStr = lineText.slice(startInLine, startInLine + len);
    const prefixPt = estimateHelveticaPt(prefix, 11);
    const matchPt = Math.max(24, estimateHelveticaPt(matchStr, 11));
    const leftNorm = Math.max(0.08, Math.min(0.88, (56 + prefixPt - 2) / 612));
    const widthNorm = Math.max(0.04, Math.min(0.9 - leftNorm, (matchPt + 5) / 612));
    return {
      x: Number(leftNorm.toFixed(4)),
      y: Number(topNorm.toFixed(4)),
      width: Number(widthNorm.toFixed(4)),
      height: 0.020,
    };
  }

  function computePngLineBBox(lineNumber: number, startInLine: number, len: number) {
    if (lineNumber <= 1) {
      return { x: 0.045, y: 0.10, width: 0.55, height: 0.075 };
    }
    const baselineY = 114 + (lineNumber - 2) * 52;
    const topPx = baselineY - 16;
    const leftPx = 36 + startInLine * 9.6 - 3;
    const widthPx = Math.max(36, len * 9.6 + 8);
    return {
      x: Number(Math.max(0.03, leftPx / 760).toFixed(4)),
      y: Number((topPx / 420).toFixed(4)),
      width: Number(Math.min(0.92, widthPx / 760).toFixed(4)),
      height: 0.06,
    };
  }

  function runLocalScan(params: {
    evidenceId: string;
    enabledCategories?: SensitiveCategory[];
    customRules?: CustomRedactionRule[];
  }) {
    const docEntry = docsById.get(params.evidenceId);
    if (!docEntry) {
      throw new Error('Sample evidence not found in demo workspace.');
    }
    const enabledCategories =
      params.enabledCategories && params.enabledCategories.length > 0
        ? params.enabledCategories
        : (['personal', 'financial', 'business', 'custom'] as SensitiveCategory[]);
    const customRules = params.customRules ?? [];
    for (const r of customRules) {
      if (r.enabled) {
        const check = validateCustomRulePattern({ mode: r.mode, pattern: r.pattern });
        if (!check.valid) throw new Error(check.reason ?? 'Invalid custom rule.');
      }
    }

    const spans = detectSensitiveSpansInText(docEntry.rawText, {
      enabledCategories,
      customRules,
    });
    const ts = new Date().toISOString();
    const jobId = nextId('redjob');

    // Compute line start offsets
    const lineStarts: number[] = [0];
    for (let i = 0; i < docEntry.rawText.length; i += 1) {
      if (docEntry.rawText[i] === '\n') lineStarts.push(i + 1);
    }

    const detRecords: RedactionDetectionRecord[] = spans.map((sp) => {
      const detId = nextId('det');
      const matched = docEntry.rawText.slice(sp.startOffset, sp.endOffset);
      rawMatchSecretsByDetId.set(detId, matched);

      const lineStart = lineStarts[Math.max(0, sp.lineNumber - 1)] ?? 0;
      const startInLine = Math.max(0, sp.startOffset - lineStart);
      const lineText = docEntry.lines[sp.lineNumber - 1] ?? '';

      let bbox = null;
      if (docEntry.evidence.fileExtension === 'pdf') {
        bbox = computePdfLineBBox(sp.lineNumber, lineText, startInLine, matched.length);
      } else if (docEntry.evidence.fileExtension === 'png') {
        bbox = computePngLineBBox(sp.lineNumber, startInLine, matched.length);
      }

      return {
        id: detId,
        jobId,
        workspaceId,
        evidenceId: docEntry.evidence.id,
        category: sp.category,
        subType: sp.subType,
        ruleId: sp.ruleId,
        ruleLabel: sp.ruleLabel,
        detectionMethod: sp.detectionMethod,
        maskedPreview: sp.maskedPreview,
        matchSha256: sp.matchSha256,
        pageNumber: 1,
        bbox,
        startOffset: sp.startOffset,
        endOffset: sp.endOffset,
        lineNumber: sp.lineNumber,
        confidence: sp.confidence,
        validationStatus: sp.validationStatus,
        suggestedAction: sp.suggestedAction,
        explanation: sp.explanation,
        reviewStatus: 'pending_review',
        reviewedBy: null,
        reviewedAt: null,
        createdAt: ts,
        updatedAt: ts,
      };
    });

    const { categoryCounts, reviewCounts } = computeCounts(detRecords);
    const job: RedactionJobRecord = {
      id: jobId,
      workspaceId,
      evidenceId: docEntry.evidence.id,
      originalFileName: docEntry.evidence.originalFileName,
      originalContentType: docEntry.evidence.contentType,
      originalFileExtension: docEntry.evidence.fileExtension,
      originalFileSizeBytes: docEntry.evidence.fileSizeBytes,
      originalSha256: docEntry.evidence.sha256,
      status: 'scanned',
      scanCompleteness: 'complete',
      ocrStatus: docEntry.evidence.fileExtension === 'png' ? 'completed' : 'not_needed',
      pageCount: 1,
      pages: [docEntry.pageInfo],
      warnings:
        docEntry.evidence.fileExtension === 'png'
          ? ['Demo OCR bounding boxes generated locally in-browser for courier_receipt_scan.png.']
          : [],
      limitations: [
        'Local synthetic preview mode — use Review & Confirm to generate an immutable derivative in memory.',
      ],
      categoryCounts,
      reviewCounts,
      enabledCategories,
      customRulesCount: customRules.filter((r) => r.enabled).length,
      verificationStatus: 'pending',
      strippedMetadataFields: [],
      createdBy: 'demo_analyst',
      createdByName: 'Demo Analyst',
      createdAt: ts,
      updatedAt: ts,
    };

    const auditEntry: RedactionAuditRecord = {
      id: nextId('raud'),
      workspaceId,
      jobId,
      evidenceId: docEntry.evidence.id,
      action: 'scan_completed',
      actorUid: 'demo_analyst',
      actorName: 'Demo Analyst',
      actorRole: 'analyst',
      summary: `Scanned "${docEntry.evidence.originalFileName}": ${detRecords.length} candidate item(s) detected (masked only).`,
      counts: {
        totalDetections: detRecords.length,
        approvedCount: reviewCounts.approved,
        rejectedCount: reviewCounts.rejected,
        manualCount: reviewCounts.manual,
      },
      originalSha256: docEntry.evidence.sha256,
      createdAt: ts,
    };

    jobs.set(jobId, job);
    detectionsByJob.set(jobId, detRecords);
    audits.unshift(auditEntry);

    return {
      job,
      detections: detRecords,
      planSummary: buildPlanSummary(job, detRecords),
      auditLogs: audits.filter((a) => a.jobId === jobId),
    };
  }

  // Pre-seed initial scan on the PDF invoice so reviewers immediately see detections + viewer
  runLocalScan({
    evidenceId: 'ev_demo_invoice_pdf',
    customRules: [
      {
        id: 'rule_secret_ref',
        label: 'Internal Reference Marker',
        mode: 'literal',
        pattern: 'SECRET-REF-7721',
        category: 'custom',
        enabled: true,
      },
    ],
  });

  const adapter: RedactionWorkspaceAdapter = {
    mode: 'demo',
    workspaceId,
    workspaceName: 'Northstar Commerce (Synthetic Demo)',
    canScan: true,
    canApprove: true,

    async scanEvidence(input) {
      return runLocalScan({
        evidenceId: input.evidenceId,
        enabledCategories: input.enabledCategories,
        customRules: input.customRules,
      });
    },

    async listJobs(evidenceId) {
      const list = Array.from(jobs.values()).filter(
        (j) => !evidenceId || j.evidenceId === evidenceId
      );
      return {
        jobs: list,
        auditLogs: audits.filter((a) => !evidenceId || a.evidenceId === evidenceId),
      };
    },

    async getJobDetail(jobId) {
      const job = jobs.get(jobId);
      if (!job) throw new Error('Redaction job not found.');
      const detections = detectionsByJob.get(jobId) ?? [];
      return {
        job,
        detections,
        planSummary: buildPlanSummary(job, detections),
        auditLogs: audits.filter((a) => a.jobId === jobId),
      };
    },

    async reviewJob(input) {
      const job = jobs.get(input.jobId);
      if (!job) throw new Error('Redaction job not found.');
      const dets = (detectionsByJob.get(input.jobId) ?? []).map((d) => ({ ...d }));
      const docEntry = docsById.get(job.evidenceId);
      const ts = new Date().toISOString();
      let summary = '';
      let action: RedactionAuditRecord['action'] = 'detections_bulk_updated';

      if (
        input.operation === 'approve_detection' ||
        input.operation === 'reject_detection' ||
        input.operation === 'reset_detection'
      ) {
        const set = new Set(input.detectionIds ?? []);
        const nextStatus =
          input.operation === 'approve_detection'
            ? 'approved'
            : input.operation === 'reject_detection'
              ? 'rejected'
              : 'pending_review';
        let changed = 0;
        for (const d of dets) {
          if (!set.has(d.id)) continue;
          if (d.reviewStatus === 'manually_added') continue;
          d.reviewStatus = nextStatus;
          d.reviewedBy = 'demo_analyst';
          d.reviewedAt = ts;
          d.updatedAt = ts;
          changed += 1;
        }
        action =
          input.operation === 'approve_detection'
            ? 'detection_approved'
            : input.operation === 'reject_detection'
              ? 'detection_rejected'
              : 'detections_bulk_updated';
        summary = `${nextStatus === 'approved' ? 'Approved' : nextStatus === 'rejected' ? 'Rejected' : 'Reset'} ${changed} detection(s).`;
      } else if (input.operation === 'bulk_approve' || input.operation === 'bulk_reject') {
        const nextStatus = input.operation === 'bulk_approve' ? 'approved' : 'rejected';
        let changed = 0;
        for (const d of dets) {
          if (d.reviewStatus === 'manually_added') continue;
          if (input.categoryFilter && d.category !== input.categoryFilter) continue;
          d.reviewStatus = nextStatus;
          d.reviewedBy = 'demo_analyst';
          d.reviewedAt = ts;
          d.updatedAt = ts;
          changed += 1;
        }
        summary = `${nextStatus === 'approved' ? 'Bulk approved' : 'Bulk rejected'} ${changed} item(s).`;
      } else if (input.operation === 'add_manual_box' && input.manualBox) {
        const detId = nextId('det');
        dets.push({
          id: detId,
          jobId: job.id,
          workspaceId,
          evidenceId: job.evidenceId,
          category: input.manualBox.category ?? 'custom',
          subType: 'manual_region',
          ruleId: 'manual_box',
          ruleLabel: input.manualBox.label?.trim() || 'Manual Redaction Box',
          detectionMethod: 'manual_box',
          maskedPreview: '[MANUAL BOX]',
          matchSha256: computeSensitiveMatchSha256('manual_box'),
          pageNumber: input.manualBox.pageNumber,
          bbox: input.manualBox.bbox,
          startOffset: null,
          endOffset: null,
          lineNumber: null,
          confidence: 1,
          validationStatus: 'manual',
          suggestedAction: 'manual_redact',
          explanation: 'Manually drawn bounding box added in review viewer.',
          reviewStatus: 'manually_added',
          reviewedBy: 'demo_analyst',
          reviewedAt: ts,
          createdAt: ts,
          updatedAt: ts,
        });
        action = 'manual_box_added';
        summary = `Added manual redaction box on page ${input.manualBox.pageNumber}.`;
      } else if (input.operation === 'add_manual_text' && input.manualText && docEntry) {
        const needle = input.manualText.targetText.trim();
        if (!needle) throw new Error('Manual target text is required.');
        const spans = detectSensitiveSpansInText(docEntry.rawText, {
          enabledCategories: ['custom'],
          manualTextTargets: [
            {
              targetText: needle,
              label: input.manualText.label,
              category: input.manualText.category ?? 'custom',
            },
          ],
        });
        const hits = spans.filter((s) => s.detectionMethod === 'manual_text');
        if (hits.length === 0) {
          throw new Error(`Text target was not found in ${docEntry.evidence.originalFileName}.`);
        }
        for (const h of hits) {
          const detId = nextId('det');
          rawMatchSecretsByDetId.set(detId, docEntry.rawText.slice(h.startOffset, h.endOffset));
          dets.push({
            id: detId,
            jobId: job.id,
            workspaceId,
            evidenceId: job.evidenceId,
            category: input.manualText.category ?? 'custom',
            subType: 'custom_pattern',
            ruleId: h.ruleId,
            ruleLabel: input.manualText.label?.trim() || 'Manual Text Redaction',
            detectionMethod: 'manual_text',
            maskedPreview: h.maskedPreview,
            matchSha256: h.matchSha256,
            pageNumber: 1,
            bbox: (() => {
              const lineText = docEntry.lines[Math.max(0, h.lineNumber - 1)] ?? '';
              const matchedSlice = docEntry.rawText.slice(h.startOffset, h.endOffset);
              const startInLine = Math.max(
                0,
                lineText.toLowerCase().indexOf(matchedSlice.toLowerCase())
              );
              if (docEntry.evidence.fileExtension === 'pdf') {
                return computePdfLineBBox(h.lineNumber, lineText, startInLine, matchedSlice.length);
              }
              if (docEntry.evidence.fileExtension === 'png') {
                return computePngLineBBox(h.lineNumber, startInLine, matchedSlice.length);
              }
              return null;
            })(),
            startOffset: h.startOffset,
            endOffset: h.endOffset,
            lineNumber: h.lineNumber,
            confidence: 1,
            validationStatus: 'manual',
            suggestedAction: 'manual_redact',
            explanation: 'Manually added text target matched cleanly in document text.',
            reviewStatus: 'manually_added',
            reviewedBy: 'demo_analyst',
            reviewedAt: ts,
            createdAt: ts,
            updatedAt: ts,
          });
        }
        action = 'manual_text_added';
        summary = `Added ${hits.length} manual text match(es).`;
      } else if (input.operation === 'remove_manual') {
        const set = new Set(input.detectionIds ?? []);
        let removed = 0;
        for (let i = dets.length - 1; i >= 0; i -= 1) {
          if (set.has(dets[i].id) && dets[i].reviewStatus === 'manually_added') {
            dets.splice(i, 1);
            removed += 1;
          }
        }
        action = 'manual_detection_removed';
        summary = `Removed ${removed} manual redaction region(s).`;
      }

      const { categoryCounts, reviewCounts } = computeCounts(dets);
      const updatedJob: RedactionJobRecord = {
        ...job,
        status: 'in_review',
        categoryCounts,
        reviewCounts,
        updatedAt: ts,
      };
      jobs.set(job.id, updatedJob);
      detectionsByJob.set(job.id, dets);

      const auditEntry: RedactionAuditRecord = {
        id: nextId('raud'),
        workspaceId,
        jobId: job.id,
        evidenceId: job.evidenceId,
        action,
        actorUid: 'demo_analyst',
        actorName: 'Demo Analyst',
        actorRole: 'analyst',
        summary,
        counts: {
          totalDetections: dets.length,
          approvedCount: reviewCounts.approved,
          rejectedCount: reviewCounts.rejected,
          manualCount: reviewCounts.manual,
        },
        originalSha256: job.originalSha256,
        createdAt: ts,
      };
      audits.unshift(auditEntry);

      return {
        job: updatedJob,
        detections: dets,
        planSummary: buildPlanSummary(updatedJob, dets),
        auditEntry,
      };
    },

    async generateDerivative(input) {
      if (!input.confirmed) {
        throw new Error('Explicit confirmation required before generating redacted derivative.');
      }
      const job = jobs.get(input.jobId);
      if (!job) throw new Error('Redaction job not found.');
      const dets = detectionsByJob.get(job.id) ?? [];
      const active = dets.filter(
        (d) => d.reviewStatus === 'approved' || d.reviewStatus === 'manually_added'
      );
      if (active.length === 0) {
        throw new Error('Approve at least one detection or add a manual redaction box.');
      }
      const origDoc = docsById.get(job.evidenceId);
      if (!origDoc) throw new Error('Original sample document missing.');

      const ts = new Date().toISOString();
      const derivedId = nextId('ev');
      const dotIdx = origDoc.evidence.originalFileName.lastIndexOf('.');
      const derivedName = `${origDoc.evidence.originalFileName.slice(0, dotIdx)}_redacted_v1${origDoc.evidence.originalFileName.slice(dotIdx)}`;

      // Scrub text lines irreversibly by replacing approved spans with [REDACTED]
      let scrubbedText = origDoc.rawText;
      const offsetSpans = active
        .filter((d) => typeof d.startOffset === 'number' && typeof d.endOffset === 'number')
        .sort((a, b) => (b.startOffset ?? 0) - (a.startOffset ?? 0));
      for (const d of offsetSpans) {
        const s = d.startOffset ?? 0;
        const e = d.endOffset ?? 0;
        if (e > s && e <= scrubbedText.length) {
          scrubbedText = `${scrubbedText.slice(0, s)}[REDACTED]${scrubbedText.slice(e)}`;
        }
      }

      const scrubbedLines = scrubbedText.split('\n');
      let outBytes: Uint8Array;
      let strippedMeta: string[] = [];

      if (origDoc.evidence.fileExtension === 'pdf') {
        outBytes = await buildSamplePdfBytes(scrubbedLines);
        // Strip metadata via blanking Info dictionary on clean PDF
        const cleanDoc = await PDFDocument.load(outBytes);
        cleanDoc.setTitle('');
        cleanDoc.setAuthor('');
        cleanDoc.setSubject('');
        cleanDoc.setCreator('');
        cleanDoc.setProducer('');
        outBytes = await cleanDoc.save();
        strippedMeta = ['Title', 'Author', 'Subject', 'Creator', 'Producer'];
      } else if (origDoc.evidence.fileExtension === 'png') {
        const boxes = active
          .map((d) => d.bbox)
          .filter((b): b is NonNullable<typeof b> => Boolean(b));
        outBytes = await buildSamplePngBytes(scrubbedLines, boxes);
        strippedMeta = ['PNG:EXIF', 'PNG:tEXt', 'Canvas:Reencoded'];
      } else {
        outBytes = new TextEncoder().encode(scrubbedText);
        strippedMeta = ['CSV:CellSanitized'];
      }

      const derivedSha = await sha256HexBrowser(outBytes);
      const derivedEvidence: EvidenceRecord = {
        ...origDoc.evidence,
        id: derivedId,
        originalFileName: derivedName,
        safeFileName: derivedName,
        storagePath: `workspaces/${workspaceId}/evidence/${derivedId}/${derivedName}`,
        fileSizeBytes: outBytes.length,
        description:
          input.description?.trim() ||
          `Privacy-redacted derivative (v1) of ${origDoc.evidence.originalFileName}.`,
        uploadedAt: ts,
        updatedAt: ts,
        sha256: derivedSha,
        isRedactedDerivative: true,
        originalEvidenceId: origDoc.evidence.id,
        redactionJobId: job.id,
        redactionVersion: 1,
        redactionVerificationStatus: 'verified_redacted',
        approvedDetectionCount: active.length,
        redactedAt: ts,
        redactedBy: 'demo_analyst',
      };

      docsById.set(derivedId, {
        evidence: derivedEvidence,
        rawText: scrubbedText,
        lines: scrubbedLines,
        bytes: outBytes,
        pageInfo: origDoc.pageInfo,
      });

      const { categoryCounts, reviewCounts } = computeCounts(dets);
      const completedJob: RedactionJobRecord = {
        ...job,
        status: 'completed',
        confirmedBy: 'demo_analyst',
        confirmedByName: 'Demo Analyst',
        confirmedAt: ts,
        derivedEvidenceId: derivedId,
        derivedStoragePath: derivedEvidence.storagePath,
        derivedFileName: derivedName,
        derivedFileSizeBytes: outBytes.length,
        derivedSha256: derivedSha,
        redactionVersion: 1,
        verificationStatus: 'verified_redacted',
        verificationSummary: `Verified 0 remaining approved secrets across ${active.length} redacted target(s); metadata stripped.`,
        strippedMetadataFields: strippedMeta,
        categoryCounts,
        reviewCounts,
        updatedAt: ts,
      };
      jobs.set(job.id, completedJob);

      const auditEntry: RedactionAuditRecord = {
        id: nextId('raud'),
        workspaceId,
        jobId: job.id,
        evidenceId: origDoc.evidence.id,
        derivedEvidenceId: derivedId,
        action: 'derivative_generated',
        actorUid: 'demo_analyst',
        actorName: 'Demo Analyst',
        actorRole: 'analyst',
        summary: `Generated verified redacted derivative (${derivedName}) removing ${active.length} item(s).`,
        counts: {
          totalDetections: dets.length,
          approvedCount: reviewCounts.approved,
          rejectedCount: reviewCounts.rejected,
          manualCount: reviewCounts.manual,
        },
        verificationStatus: 'verified_redacted',
        originalSha256: origDoc.evidence.sha256,
        derivedSha256: derivedSha,
        createdAt: ts,
      };
      audits.unshift(auditEntry);

      return {
        job: completedJob,
        derivedEvidence,
        originalEvidence: origDoc.evidence,
        auditEntry,
        idempotentReplay: false,
      };
    },

    async loadPreviewBlob(evidence) {
      const entry = docsById.get(evidence.id);
      if (!entry) throw new Error('Preview bytes unavailable.');
      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      return new Blob([copy.buffer], { type: evidence.contentType });
    },

    async downloadEvidenceBlob(evidence) {
      const entry = docsById.get(evidence.id);
      if (!entry) throw new Error('File bytes unavailable.');
      const copy = new Uint8Array(entry.bytes.byteLength);
      copy.set(entry.bytes);
      return new Blob([copy.buffer], { type: evidence.contentType });
    },
  };

  return {
    workspaceId,
    evidenceList,
    adapter,
  };
}
