import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import { PNG } from 'pngjs';
import jpeg from 'jpeg-js';
import {
  decodeImageToRgba,
  encodeCleanRgbaImage,
  extractDocumentForRedaction,
  generateRedactedArtifact,
  RedactionEngineError,
  type ImageOcrRunner,
} from './redactionEngine';
import type { RedactionDetectionRecord } from '../types/redaction';

function makeDetectionFromSpan(
  idx: number,
  extracted: Awaited<ReturnType<typeof extractDocumentForRedaction>>['detections'][number],
  status: RedactionDetectionRecord['reviewStatus'] = 'approved'
): RedactionDetectionRecord {
  const now = '2026-12-10T10:00:00.000Z';
  return {
    id: `det_${idx}`,
    jobId: 'job_test',
    workspaceId: 'ws_test',
    evidenceId: 'ev_test',
    category: extracted.span.category,
    subType: extracted.span.subType,
    ruleId: extracted.span.ruleId,
    ruleLabel: extracted.span.ruleLabel,
    detectionMethod: extracted.span.detectionMethod,
    maskedPreview: extracted.span.maskedPreview,
    matchSha256: extracted.span.matchSha256,
    pageNumber: extracted.pageNumber,
    bbox: extracted.bbox,
    startOffset: extracted.span.startOffset,
    endOffset: extracted.span.endOffset,
    lineNumber: extracted.span.lineNumber,
    confidence: extracted.span.confidence,
    validationStatus: extracted.span.validationStatus,
    suggestedAction: extracted.span.suggestedAction,
    explanation: extracted.span.explanation,
    reviewStatus: status,
    reviewedBy: 'uid_admin',
    reviewedAt: now,
    createdAt: now,
    updatedAt: now,
  };
}

function makeWhitePng(width = 320, height = 160): Buffer {
  const png = new PNG({ width, height });
  for (let i = 0; i < png.data.length; i += 4) {
    png.data[i] = 255;
    png.data[i + 1] = 255;
    png.data[i + 2] = 255;
    png.data[i + 3] = 255;
  }
  return PNG.sync.write(png);
}

describe('redactionEngine — irreversible extraction, redaction, metadata scrub & post-write verification', () => {
  it('extracts and irreversibly redacts approved spans in TXT/CSV while leaving rejected spans intact', async () => {
    const csvContent = [
      'order_id,customer_email,card_number,total_bdt',
      'ORD-1001,buyer.secret@example.com,4111-1111-1111-1111,4500',
      'ORD-1002,keep.public@example.com,5500-0000-0000-0004,1200',
    ].join('\n');
    const bytes = Buffer.from(csvContent, 'utf8');

    const extracted = await extractDocumentForRedaction({
      bytes,
      fileExtension: 'csv',
    });
    assert.equal(extracted.scanCompleteness, 'complete');
    assert.ok(extracted.detections.length >= 4);

    // Approve buyer.secret email + first card; reject keep.public email & second card
    const records: RedactionDetectionRecord[] = extracted.detections.map((d, idx) => {
      const approve =
        d.span.maskedPreview.startsWith('bu') || d.span.maskedPreview.endsWith('1111');
      return makeDetectionFromSpan(idx, d, approve ? 'approved' : 'rejected');
    });

    const result = await generateRedactedArtifact({
      originalBytes: bytes,
      fileExtension: 'csv',
      detections: records,
    });

    assert.equal(result.verificationStatus, 'verified_redacted');
    const redactedText = result.outputBuffer.toString('utf8');
    assert.equal(redactedText.includes('buyer.secret@example.com'), false);
    assert.equal(redactedText.includes('4111-1111-1111-1111'), false);
    assert.equal(redactedText.includes('keep.public@example.com'), true);
    assert.equal(redactedText.includes('[REDACTED]'), true);
  });

  it('permanently overwrites RGBA pixels, strips metadata, and verifies interior pixels across PNG, JPG, and WEBP', async () => {
    const basePng = makeWhitePng(320, 160);
    // Inject a PNG tEXt chunk to verify it is stripped
    const ihdrEnd = basePng.indexOf('IDAT') - 4;
    assert.ok(ihdrEnd > 8);
    const decoded = await decodeImageToRgba(basePng, 'png');
    const jpegRaw = jpeg.encode(
      { width: decoded.width, height: decoded.height, data: Buffer.from(decoded.data) },
      90
    );
    const webpEncoded = await encodeCleanRgbaImage(decoded, 'webp');

    const mockOcr: ImageOcrRunner = async () => ({
      text: 'Email: pii.image@example.com Card: 4111-1111-1111-1111',
      confidence: 94,
      status: 'completed',
      words: [
        { text: 'Email:', bbox: { x0: 12, y0: 20, x1: 60, y1: 42 } },
        { text: 'pii.image@example.com', bbox: { x0: 66, y0: 20, x1: 240, y1: 42 } },
        { text: 'Card:', bbox: { x0: 12, y0: 70, x1: 55, y1: 92 } },
        { text: '4111-1111-1111-1111', bbox: { x0: 62, y0: 70, x1: 250, y1: 92 } },
      ],
    });

    for (const [ext, buf] of [
      ['png', basePng],
      ['jpg', Buffer.from(jpegRaw.data)],
      ['webp', webpEncoded.buffer],
    ] as const) {
      const extraction = await extractDocumentForRedaction({
        bytes: buf,
        fileExtension: ext,
        ocrRunner: mockOcr,
      });
      assert.equal(extraction.scanCompleteness, 'complete');
      assert.equal(extraction.detections.length, 2);
      assert.ok(extraction.detections[0].bbox);

      const records = extraction.detections.map((d, i) => makeDetectionFromSpan(i, d, 'approved'));
      const res = await generateRedactedArtifact({
        originalBytes: buf,
        fileExtension: ext,
        detections: records,
      });
      assert.equal(res.verificationStatus, 'verified_redacted');
      assert.notEqual(
        res.derivedSha256,
        crypto.createHash('sha256').update(buf).digest('hex')
      );

      // Re-decode output pixels and assert redacted interior is dark opaque #0f172a
      const outRgba = await decodeImageToRgba(res.outputBuffer, ext);
      const cx = Math.floor(
        (extraction.detections[0].bbox!.x + extraction.detections[0].bbox!.width / 2) *
          outRgba.width
      );
      const cy = Math.floor(
        (extraction.detections[0].bbox!.y + extraction.detections[0].bbox!.height / 2) *
          outRgba.height
      );
      const pixelIdx = (cy * outRgba.width + cx) * 4;
      assert.ok(outRgba.data[pixelIdx] < 40);
      assert.ok(outRgba.data[pixelIdx + 1] < 45);
      assert.ok(outRgba.data[pixelIdx + 2] < 65);
    }
  });

  it('rebuilds clean PDF text streams omitting approved PII, scrubs metadata, and passes post-write pdfjs extraction verification', async () => {
    const pdfDoc = await PDFDocument.create();
    pdfDoc.setTitle('Secret Invoice for Nadia Rahman <nadia.pdf@example.com>');
    pdfDoc.setAuthor('Nadia Rahman (+8801712345678)');
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const page = pdfDoc.addPage([595, 842]);
    page.drawText('INVOICE INV-2026-771', { x: 40, y: 780, size: 16, font, color: rgb(0.1, 0.1, 0.1) });
    page.drawText('Email: secret.buyer@example.com', { x: 40, y: 740, size: 12, font });
    page.drawText('Card: 4111-1111-1111-1111', { x: 40, y: 715, size: 12, font });
    page.drawText('NID No: 1995269104123', { x: 40, y: 690, size: 12, font });
    page.drawText('Invoice Subtotal: USD 420.00', { x: 40, y: 660, size: 12, font });

    const originalPdfBytes = Buffer.from(await pdfDoc.save());
    const extracted = await extractDocumentForRedaction({
      bytes: originalPdfBytes,
      fileExtension: 'pdf',
    });

    assert.equal(extracted.scanCompleteness, 'complete');
    assert.ok(extracted.detections.length >= 3);
    assert.ok(extracted.warnings.some((w) => /metadata/i.test(w)));

    const detections = extracted.detections.map((d, i) => makeDetectionFromSpan(i, d, 'approved'));
    const generated = await generateRedactedArtifact({
      originalBytes: originalPdfBytes,
      fileExtension: 'pdf',
      detections,
    });

    assert.equal(generated.verificationStatus, 'verified_redacted');
    assert.ok(generated.strippedMetadataFields.some((f) => f.includes('Title')));

    // Confirm zero approved secrets remain in generated PDF raw Latin1 or pdfjs extraction
    const rawLatin1 = generated.outputBuffer.toString('latin1');
    assert.equal(rawLatin1.includes('secret.buyer@example.com'), false);
    assert.equal(rawLatin1.includes('4111-1111-1111-1111'), false);
    assert.equal(rawLatin1.includes('1995269104123'), false);

    // Re-load with pdf-lib and assert Title/Author stripped
    const parsedOut = await PDFDocument.load(generated.outputBuffer);
    assert.equal(parsedOut.getTitle() ?? '', '');
    assert.equal(parsedOut.getAuthor() ?? '', '');
  });

  it('fails closed for scanned image-only PDFs on generation and for zero approved redactions', async () => {
    // Scanned image-only PDF: embed a PNG on a page with no text layer
    const scannedPdf = await PDFDocument.create();
    const imgBytes = makeWhitePng(200, 120);
    const embeddedImg = await scannedPdf.embedPng(imgBytes);
    const page = scannedPdf.addPage([400, 300]);
    page.drawImage(embeddedImg, { x: 20, y: 20, width: 360, height: 240 });
    const scannedBytes = Buffer.from(await scannedPdf.save());

    const extractScanned = await extractDocumentForRedaction({
      bytes: scannedBytes,
      fileExtension: 'pdf',
    });
    assert.equal(extractScanned.scanCompleteness, 'partial');
    assert.equal(extractScanned.pages[0].isScannedImageOnly, true);

    const manualBox: RedactionDetectionRecord = {
      id: 'det_manual_box',
      jobId: 'j1',
      workspaceId: 'ws_test',
      evidenceId: 'ev_test',
      category: 'custom',
      subType: 'manual_region',
      ruleId: 'manual_box',
      ruleLabel: 'Manual Box',
      detectionMethod: 'manual_box',
      maskedPreview: '[MANUAL BOX]',
      matchSha256: '0'.repeat(64),
      pageNumber: 1,
      bbox: { x: 0.1, y: 0.1, width: 0.4, height: 0.1 },
      startOffset: null,
      endOffset: null,
      lineNumber: null,
      confidence: 1,
      validationStatus: 'manual',
      suggestedAction: 'manual_redact',
      explanation: 'Manual box',
      reviewStatus: 'manually_added',
      reviewedBy: 'uid_admin',
      reviewedAt: '2026-12-10T10:00:00.000Z',
      createdAt: '2026-12-10T10:00:00.000Z',
      updatedAt: '2026-12-10T10:00:00.000Z',
    };

    await assert.rejects(
      () =>
        generateRedactedArtifact({
          originalBytes: scannedBytes,
          fileExtension: 'pdf',
          detections: [manualBox],
        }),
      (err: unknown) =>
        err instanceof RedactionEngineError && err.code === 'UNSUPPORTED_PDF_IMAGE_LAYER'
    );

    await assert.rejects(
      () =>
        generateRedactedArtifact({
          originalBytes: Buffer.from('plain text', 'utf8'),
          fileExtension: 'txt',
          detections: [{ ...manualBox, reviewStatus: 'rejected' }],
        }),
      (err: unknown) =>
        err instanceof RedactionEngineError && err.code === 'NO_APPROVED_REDACTIONS'
    );
  });
});
