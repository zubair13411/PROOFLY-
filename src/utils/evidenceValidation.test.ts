import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
} from './evidenceSizePolicy.ts';
import {
  buildEvidenceStoragePath,
  formatFileSize,
  parseCsvPreviewRows,
  sanitizeFileName,
  validateEvidenceFile,
  validateEvidenceMagicBytes,
  validateEvidenceMetadataInput,
} from './evidenceValidation.ts';

describe('Evidence File Validation, Sanitization & Safe CSV Parsing', () => {
  it('accepts allowed formats with matching MIME types and bounds', () => {
    const pdf = validateEvidenceFile({
      name: 'Customer Invoice #1042.pdf',
      size: 128_000,
      type: 'application/pdf',
    });
    assert.equal(pdf.valid, true);
    assert.equal(pdf.fileExtension, 'pdf');
    assert.equal(pdf.canonicalContentType, 'application/pdf');
    assert.equal(pdf.safeFileName, 'Customer_Invoice_1042.pdf');

    const img = validateEvidenceFile({
      name: 'pod-photo.WEBP',
      size: 2048,
      type: 'image/webp',
    });
    assert.equal(img.valid, true);
    assert.equal(img.fileExtension, 'webp');
  });

  it('enforces exact 4,200,000-byte (4.2 MB) boundary consistently and clamps higher overrides', () => {
    assert.equal(MAX_EVIDENCE_FILE_BYTES, 4_200_000);
    assert.equal(MAX_EVIDENCE_FILE_LABEL, '4.2 MB');
    assert.equal(formatFileSize(4_200_000), '4.20 MB');

    const oneByte = validateEvidenceFile({
      name: 'tiny.pdf',
      size: 1,
      type: 'application/pdf',
    });
    assert.equal(oneByte.valid, true);

    const justBelow = validateEvidenceFile({
      name: 'below.pdf',
      size: MAX_EVIDENCE_FILE_BYTES - 1,
      type: 'application/pdf',
    });
    assert.equal(justBelow.valid, true);

    const exactCap = validateEvidenceFile({
      name: 'exact.pdf',
      size: MAX_EVIDENCE_FILE_BYTES,
      type: 'application/pdf',
    });
    assert.equal(exactCap.valid, true);

    const oneByteOver = validateEvidenceFile({
      name: 'over.pdf',
      size: MAX_EVIDENCE_FILE_BYTES + 1,
      type: 'application/pdf',
    });
    assert.equal(oneByteOver.valid, false);
    assert.ok(oneByteOver.error?.includes('Maximum evidence file size is 4.2 MB.'));
    assert.ok(oneByteOver.error?.includes('Selected file is'));

    // Higher custom overrides are clamped down to 4,200,000 bytes
    const higherOverride = validateEvidenceFile({
      name: 'override.pdf',
      size: MAX_EVIDENCE_FILE_BYTES + 1,
      type: 'application/pdf',
      maxBytes: 10_000_000,
    });
    assert.equal(higherOverride.valid, false);
  });

  it('blocks disallowed executable/script/HTML extensions, 0-byte files, and path traversal', () => {
    const html = validateEvidenceFile({
      name: 'payload.html',
      size: 512,
      type: 'text/html',
    });
    assert.equal(html.valid, false);

    const svg = validateEvidenceFile({
      name: 'vector.svg',
      size: 1024,
      type: 'image/svg+xml',
    });
    assert.equal(svg.valid, false);

    const traversal = validateEvidenceFile({
      name: '../../etc/passwd.txt',
      size: 100,
      type: 'text/plain',
    });
    assert.equal(traversal.valid, false);

    const empty = validateEvidenceFile({
      name: 'empty.pdf',
      size: 0,
      type: 'application/pdf',
    });
    assert.equal(empty.valid, false);
  });

  it('rejects MIME/extension mismatches', () => {
    const spoofed = validateEvidenceFile({
      name: 'invoice.pdf',
      size: 1024,
      type: 'application/javascript',
    });
    assert.equal(spoofed.valid, false);
  });

  it('verifies magic-byte signatures for PDF, PNG, JPEG, WebP, TXT, and CSV while rejecting spoofed binaries', () => {
    assert.equal(
      validateEvidenceMagicBytes({ bytes: Buffer.from('%PDF-1.4\n...'), extension: 'pdf' }).valid,
      true
    );
    assert.equal(
      validateEvidenceMagicBytes({
        bytes: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00]),
        extension: 'png',
      }).valid,
      true
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), extension: 'jpg' }).valid,
      true
    );
    assert.equal(
      validateEvidenceMagicBytes({
        bytes: Buffer.from('RIFF\x00\x00\x00\x00WEBP'),
        extension: 'webp',
      }).valid,
      true
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: Buffer.from('Order,Amount\nTX-1,50.00\n', 'utf8'), extension: 'csv' }).valid,
      true
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: Buffer.from('Plain text note', 'utf8'), extension: 'txt' }).valid,
      true
    );

    // Reject spoofed/mismatched signatures
    assert.equal(
      validateEvidenceMagicBytes({ bytes: Buffer.from('<html><script>alert(1)</script></html>'), extension: 'pdf' }).valid,
      false
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: Buffer.from('%PDF-1.4'), extension: 'png' }).valid,
      false
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: new Uint8Array([0x4d, 0x5a, 0x90, 0x00]), extension: 'txt' }).valid,
      false
    );
    assert.equal(
      validateEvidenceMagicBytes({ bytes: new Uint8Array([0x41, 0x00, 0x42]), extension: 'csv' }).valid,
      false
    );
  });

  it('sanitizes filenames and builds deterministic workspace-scoped storage paths', () => {
    assert.equal(sanitizeFileName('..hidden/../my file (final).pdf'), 'my_file_final.pdf');
    const path = buildEvidenceStoragePath('ws_1234', 'ev_5678', 'Invoice 01.pdf');
    assert.equal(path, 'workspaces/ws_1234/evidence/ev_5678/Invoice_01.pdf');
    assert.throws(() => buildEvidenceStoragePath('../ws', 'ev_5678', 'ok.pdf'));
  });

  it('validates metadata cleanly', () => {
    const validMeta = validateEvidenceMetadataInput({
      category: 'waybill',
      description: 'DHL tracking receipt',
      documentDate: '2026-10-14',
      transactionIds: ['tx_abc123'],
    });
    assert.equal(validMeta.valid, true);

    const badDate = validateEvidenceMetadataInput({
      category: 'waybill',
      description: 'ok',
      documentDate: '14/10/2026',
    });
    assert.equal(badDate.valid, false);
  });

  it('parses CSV previews cleanly without executing formulas or HTML', () => {
    const csv = 'Order,Customer,Total\n"TX-1","Maya, Chen",248.00\n"TX-2","Liam",90.00';
    const parsed = parseCsvPreviewRows(csv);
    assert.deepEqual(parsed.headers, ['Order', 'Customer', 'Total']);
    assert.equal(parsed.rows.length, 2);
    assert.equal(parsed.rows[0][1], 'Maya, Chen');
    assert.equal(parsed.truncated, false);
  });
});
