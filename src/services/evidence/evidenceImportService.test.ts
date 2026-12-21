import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowManualRetryOnUnknownItem,
  analyzeEvidenceFileLocally,
  canRoleImportEvidence,
  createImportQueueItem,
  decompressDeflateStream,
  executeSingleImportItem,
  extractTextFromPdfContentStream,
  isUploadErrorAmbiguous,
  normalizeUnambiguousDate,
  parseCsvFileLocally,
  parsePdfFileLocally,
  parseTxtFileLocally,
  reconcileAndResolveImportItem,
  reconcileUnknownUploadOutcome,
  suggestEvidenceCategory,
  MAX_IMPORT_FILES_PER_BATCH,
  MAX_PARSED_CSV_ROWS,
  MAX_PARSED_PDF_PAGES,
  type ImportSourceProfile,
} from './evidenceImportService';
import { MAX_EVIDENCE_FILE_BYTES } from '../../utils/evidenceSizePolicy';
import { validateEvidenceFile } from '../../utils/evidenceValidation';
import { sanitizeCsvField } from '../../utils/csvSanitizer';
import { rowsToCsvString, sanitizeCsvCell } from '../../utils/csvExport';
import { hasPermission } from '../../utils/permissions';
import type { PermissionKey, WorkspaceRole } from '../../types/auth';
import type { EvidenceRecord } from '../../types/evidence';

describe('Feature A: Local-First Evidence Import Center (Unit & Integration)', () => {
  // =========================================================================
  // A. FILE SELECTION AND VALIDATION
  // =========================================================================
  describe('A. File Selection and Validation', () => {
    it('accepts valid PDF, CSV, TXT, JPG, JPEG, PNG, WEBP files within 4.2 MB', () => {
      const allowed = [
        { name: 'invoice.pdf', type: 'application/pdf' },
        { name: 'orders.csv', type: 'text/csv' },
        { name: 'chat.txt', type: 'text/plain' },
        { name: 'receipt.jpg', type: 'image/jpeg' },
        { name: 'photo.jpeg', type: 'image/jpeg' },
        { name: 'delivery.png', type: 'image/png' },
        { name: 'pod.webp', type: 'image/webp' },
      ];

      for (const f of allowed) {
        const res = validateEvidenceFile({ name: f.name, size: 1024, type: f.type });
        assert.equal(res.valid, true, `Expected ${f.name} to be valid`);
      }
    });

    it('rejects empty files (0 bytes)', () => {
      const res = validateEvidenceFile({ name: 'empty.pdf', size: 0, type: 'application/pdf' });
      assert.equal(res.valid, false);
      assert.match(res.error || '', /0 bytes/i);
    });

    it('rejects files exceeding 4,200,000 bytes', () => {
      const res = validateEvidenceFile({
        name: 'oversized.pdf',
        size: MAX_EVIDENCE_FILE_BYTES + 1,
        type: 'application/pdf',
      });
      assert.equal(res.valid, false);
      assert.match(res.error || '', /Maximum evidence file size/i);
    });

    it('accepts files exactly at 4,200,000 bytes', () => {
      const res = validateEvidenceFile({
        name: 'exact_max.pdf',
        size: MAX_EVIDENCE_FILE_BYTES,
        type: 'application/pdf',
      });
      assert.equal(res.valid, true);
    });

    it('rejects unsupported extensions (zip, mbox, eml, docx, exe)', () => {
      const disallowed = ['archive.zip', 'backup.mbox', 'mail.eml', 'report.docx', 'malware.exe'];
      for (const name of disallowed) {
        const res = validateEvidenceFile({ name, size: 2048, type: 'application/octet-stream' });
        assert.equal(res.valid, false, `Expected ${name} to be rejected`);
        assert.match(res.error || '', /Unsupported file type/i);
      }
    });

    it('rejects path traversal characters in filenames', () => {
      const res = validateEvidenceFile({
        name: '../../etc/passwd.pdf',
        size: 1024,
        type: 'application/pdf',
      });
      assert.equal(res.valid, false);
      assert.match(res.error || '', /disallowed path characters/i);
    });

    it('enforces maximum batch file count constraint', () => {
      assert.equal(MAX_IMPORT_FILES_PER_BATCH, 25);
    });
  });

  // =========================================================================
  // B. CSV PARSER
  // =========================================================================
  describe('B. Local CSV Parser', () => {
    it('parses standard CSV with headers, quotes, and commas inside quoted cells', () => {
      const csv = `order_id,customer_name,total,currency,delivery_date\nORD-101,"Doe, John",1500.50,BDT,2026-03-15`;
      const res = parseCsvFileLocally(csv, 'ecommerce_export');
      assert.equal(res.rows.length, 1);
      assert.equal(res.rows[0].order_id, 'ORD-101');
      assert.equal(res.rows[0].customer_name, 'Doe, John');
      assert.equal(res.suggestedIdentifiers.orderReference, 'ORD-101');
      assert.equal(res.suggestedIdentifiers.customerName, 'Doe, John');
      assert.equal(res.suggestedIdentifiers.amountMinor, 150050);
      assert.equal(res.suggestedIdentifiers.currency, 'BDT');
      assert.equal(res.suggestedDate, '2026-03-15');
    });

    it('handles UTF-8 BOM and Bengali Unicode text gracefully', () => {
      const csv = `\uFEFForder_id,customer_name,city\nORD-999,তানভীর আহমেদ,ঢাকা`;
      const res = parseCsvFileLocally(csv, 'ecommerce_export');
      assert.equal(res.rows.length, 1);
      assert.equal(res.rows[0].customer_name, 'তানভীর আহমেদ');
      assert.equal(res.rows[0].city, 'ঢাকা');
    });

    it('preserves raw imported values (negative amounts, +prefixed phones, formula-like strings) without mutating cells', () => {
      const csv = `order_id,phone,amount,notes\nORD-500,+8801712345678,-250.75,=SUM(1+2)\nORD-500,+8801712345678,-250.75,@HYPERLINK("http://evil.com")`;
      const res = parseCsvFileLocally(csv, 'ecommerce_export');
      assert.equal(res.rows[0].phone, '+8801712345678');
      assert.equal(res.rows[0].amount, '-250.75');
      assert.equal(res.rows[0].notes, '=SUM(1+2)');
      assert.equal(res.rows[1].notes, '@HYPERLINK("http://evil.com")');
      assert.equal(res.suggestedIdentifiers.customerPhone, '+8801712345678');
      assert.equal(res.suggestedIdentifiers.amountMinor, -25075);
    });

    it('applies CSV formula-injection sanitization only at the spreadsheet export boundary', () => {
      assert.equal(sanitizeCsvField('=SUM(1+2)'), "'=SUM(1+2)");
      assert.equal(sanitizeCsvField('@HYPERLINK("http://evil.com")'), '\'@HYPERLINK("http://evil.com")');
      assert.equal(sanitizeCsvCell('-250.75'), '-250.75');
      assert.equal(sanitizeCsvCell('+8801712345678'), '+8801712345678');
      assert.equal(sanitizeCsvCell('=CMD()'), "'=CMD()");
      assert.equal(sanitizeCsvCell('+cmd|'), "'+cmd|");

      const exported = rowsToCsvString(
        ['Order', 'Amount', 'Phone', 'Formula'],
        [['ORD-1', '-250.75', '+8801712345678', '=SUM(1+2)']]
      );
      assert.ok(exported.includes('-250.75'));
      assert.ok(exported.includes('+8801712345678'));
      assert.ok(exported.includes("'=SUM(1+2)"));
    });

    it('detects multiple distinct transaction references and marks field ambiguous', () => {
      const csv = `order_reference,invoice_number,amount\nORD-001,INV-10,500\nORD-002,INV-20,600`;
      const res = parseCsvFileLocally(csv, 'ecommerce_export');
      assert.equal(res.suggestedIdentifiers.orderReference, undefined);
      assert.ok(res.ambiguousFields.orderReference);
      assert.deepEqual(res.ambiguousFields.orderReference, ['ORD-001', 'ORD-002']);
      assert.match(res.partialWarning || '', /Multiple distinct values found/i);
    });

    it('bounds rows parsed and issues partial extraction warning when rows exceed limit', () => {
      const rows = ['order_id,total'];
      for (let i = 1; i <= MAX_PARSED_CSV_ROWS + 10; i++) {
        rows.push(`ORD-${i},100`);
      }
      const res = parseCsvFileLocally(rows.join('\n'), 'ecommerce_export');
      assert.equal(res.rows.length, MAX_PARSED_CSV_ROWS);
      assert.match(res.partialWarning || '', /safely bounded/i);
    });
  });

  // =========================================================================
  // C. TXT AND WHATSAPP PARSER
  // =========================================================================
  describe('C. Local TXT and WhatsApp Parser', () => {
    it('detects standard WhatsApp export format and extracts metadata', () => {
      const chat = `15/03/2026, 14:30 - Customer Care: Hello, your order ORD-5544 has been dispatched via tracking TRACK-9988.\n15/03/2026, 14:32 - Buyer: Thank you, received invoice INV-3321.`;
      const res = parseTxtFileLocally(chat, 'whatsapp_export');
      assert.equal(res.isWhatsApp, true);
      assert.equal(res.participantCount, 2);
      assert.equal(res.messageCount, 2);
      assert.equal(res.suggestedCategory, 'customer_message');
      assert.equal(res.suggestedIdentifiers.orderReference, 'ORD-5544');
      assert.equal(res.suggestedIdentifiers.courierTrackingNumber, 'TRACK-9988');
      assert.equal(res.suggestedIdentifiers.invoiceNumber, 'INV-3321');
    });

    it('handles bracketed WhatsApp format [DD/MM/YYYY, HH:MM:SS]', () => {
      const chat = `[12/04/2026, 10:15:30 AM] Seller: Payment ref PMT-778899 received.\n[12/04/2026, 10:16:00 AM] Customer: Great, please confirm transaction TX-4400.`;
      const res = parseTxtFileLocally(chat, 'whatsapp_export');
      assert.equal(res.isWhatsApp, true);
      assert.equal(res.suggestedIdentifiers.paymentReference, 'PMT-778899');
      assert.equal(res.suggestedIdentifiers.transactionReference, 'TX-4400');
    });

    it('handles multiline messages and Bengali Unicode text in chat', () => {
      const chat = `15/03/2026, 14:30 - শফিক: আসসালামু আলাইকুম। আমার অর্ডার সংক্রান্ত তথ্য পাঠাচ্ছি।\nঅর্ডার কোড ORD-8877\n15/03/2026, 14:32 - সাপোর্ট: ধন্যবাদ, তথ্য পেয়েছি।`;
      const res = parseTxtFileLocally(chat, 'whatsapp_export');
      assert.equal(res.isWhatsApp, true);
      assert.equal(res.suggestedIdentifiers.orderReference, 'ORD-8877');
    });

    it('does not log raw personal messages or dump full conversation in description', () => {
      const chat = `15/03/2026, 14:30 - Confidential User: Private medical details and phone +1234567890\n15/03/2026, 14:32 - Assistant: Understood.`;
      const res = parseTxtFileLocally(chat, 'whatsapp_export');
      assert.ok(!res.summaryText.includes('Private medical details'));
      assert.ok(res.summaryText.includes('WhatsApp chat export'));
    });
  });

  // =========================================================================
  // D. PDF PARSER & STREAM EXTRACTOR
  // =========================================================================
  describe('D. Local Searchable PDF Parser', () => {
    it('rejects invalid or corrupted files lacking %PDF- header', async () => {
      const badBuffer = new TextEncoder().encode('NOT A VALID PDF FILE').buffer;
      await assert.rejects(async () => {
        await parsePdfFileLocally(badBuffer);
      }, /standard %PDF- header/i);
    });

    it('detects encrypted/password-protected PDFs safely', async () => {
      const encPdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Encrypt 3 0 R >>\nendobj\ntrailer\n<< /Root 1 0 R /Encrypt 3 0 R >>\n%%EOF`;
      const buffer = new TextEncoder().encode(encPdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isEncrypted, true);
      assert.equal(res.text, '');
      assert.match(res.partialWarning || '', /password-protected or encrypted/i);
    });

    it('extracts searchable text stream from BT ... ET operators', () => {
      const stream = `BT /F1 12 Tf 72 712 Td (Invoice Number:) Tj 100 0 Td (INV-2026-99) Tj ET`;
      const extracted = extractTextFromPdfContentStream(stream);
      assert.equal(extracted, 'Invoice Number: INV-2026-99');
    });

    it('extracts TJ array text with kerning offsets', () => {
      const stream = `BT /F1 12 Tf [(ORD) -100 (-7788)] TJ ET`;
      const extracted = extractTextFromPdfContentStream(stream);
      assert.equal(extracted, 'ORD-7788');
    });

    it('extracts hex encoded PDF text <48656C6C6F>', () => {
      const stream = `BT /F1 12 Tf <48656C6C6F20576F726C64> Tj ET`;
      const extracted = extractTextFromPdfContentStream(stream);
      assert.equal(extracted, 'Hello World');
    });

    it('detects image-based scanned PDF when image XObject exists without text layer', async () => {
      const scannedPdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 15 >>\nstream\nq /Im1 Do Q\nendstream\nendobj\n5 0 obj\n<< /Type /XObject /Subtype /Image /Width 800 /Height 600 >>\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF`;
      const buffer = new TextEncoder().encode(scannedPdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isScannedPdf, true);
      assert.match(res.partialWarning || '', /scanned PDF.*manual review required/i);
    });

    it('does not falsely classify vector/form PDFs without BT/ET as scanned PDFs', async () => {
      const vectorPdf = `%PDF-1.4\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n3 0 obj\n<< /Type /Page /Parent 2 0 R /Contents 4 0 R >>\nendobj\n4 0 obj\n<< /Length 22 >>\nstream\n0 0 100 100 re f\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF`;
      const buffer = new TextEncoder().encode(vectorPdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isScannedPdf, false);
      assert.match(res.partialWarning || '', /No standard BT\/ET text operators detected/i);
    });

    it('flags unsupported filters and object streams honestly for manual review', async () => {
      const complexPdf = `%PDF-1.5\n1 0 obj\n<< /Type /ObjStm /N 2 /First 10 /Filter /ASCII85Decode >>\nstream\n8;X]!\nendstream\nendobj\ntrailer\n<< /Root 1 0 R >>\n%%EOF`;
      const buffer = new TextEncoder().encode(complexPdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isScannedPdf, false);
      assert.match(res.partialWarning || '', /Unsupported or complex PDF encoding/i);
    });

    it('flags unsupported custom CID/Identity-H font encoding when no text can be decoded', async () => {
      const cidPdf = `%PDF-1.4\n1 0 obj\n<< /Type /Font /Subtype /Type0 /Encoding /Identity-H /ToUnicode 2 0 R >>\nendobj\n2 0 obj\n<< /Length 12 >>\nstream\n/CIDInit\nendstream\nendobj\n`;
      const buffer = new TextEncoder().encode(cidPdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isScannedPdf, false);
      assert.match(res.partialWarning || '', /Unsupported or complex PDF encoding/i);
    });

    it('flags corrupted or malformed FlateDecode streams cleanly without crashing', async () => {
      const corruptFlatePdf = `%PDF-1.4\n1 0 obj\n<< /Filter /FlateDecode /Length 10 >>\nstream\nnotvaliddeflate!\nendstream\nendobj\n`;
      const buffer = new TextEncoder().encode(corruptFlatePdf).buffer;
      const res = await parsePdfFileLocally(buffer);
      assert.equal(res.isScannedPdf, false);
      assert.match(res.partialWarning || '', /could not be decoded locally/i);
    });

    it('reports honest summaryText in analyzeEvidenceFileLocally when PDF text could not be extracted', async () => {
      const vectorPdf = `%PDF-1.4\n1 0 obj\n<< /Type /Page /Contents 2 0 R >>\nendobj\n2 0 obj\n<< /Length 12 >>\nstream\n0 0 10 10 re\nendstream\nendobj`;
      const bytes = new TextEncoder().encode(vectorPdf);
      const mockFile = {
        name: 'vector_drawing.pdf',
        size: bytes.byteLength,
        type: 'application/pdf',
        arrayBuffer: async () => bytes.buffer,
      } as unknown as File;

      const analysis = await analyzeEvidenceFileLocally(mockFile, 'generic_business');
      assert.equal(analysis.isScannedPdf, false);
      assert.ok(!analysis.summaryText.includes('Searchable PDF'));
      assert.match(analysis.summaryText, /could not be extracted locally/i);
    });
  });

  // =========================================================================
  // E. CATEGORIZATION RULES
  // =========================================================================
  describe('E. Deterministic Rule Categorization', () => {
    it('categorizes invoices via filename and text keywords', () => {
      const res = suggestEvidenceCategory({
        fileName: 'Tax_Invoice_001.pdf',
        fileExtension: 'pdf',
        text: 'Commercial Tax Invoice Bill To: Acme Corp',
        sourceProfile: 'generic_business',
      });
      assert.equal(res.category, 'invoice');
      assert.match(res.reason, /invoice/i);
    });

    it('categorizes waybills and delivery confirmations', () => {
      const res1 = suggestEvidenceCategory({
        fileName: 'consignment_manifest.pdf',
        fileExtension: 'pdf',
        text: 'Courier Waybill AWB tracking consignment',
        sourceProfile: 'courier_export',
      });
      assert.equal(res1.category, 'waybill');

      const res2 = suggestEvidenceCategory({
        fileName: 'proof_of_delivery.pdf',
        fileExtension: 'pdf',
        text: 'Delivery confirmation received by customer',
        sourceProfile: 'courier_export',
      });
      assert.equal(res2.category, 'delivery_confirmation');
    });

    it('categorizes payment proofs and receipts', () => {
      const res1 = suggestEvidenceCategory({
        fileName: 'bkash_statement.pdf',
        fileExtension: 'pdf',
        text: 'Payment confirmation transfer successful',
        sourceProfile: 'payment_export',
      });
      assert.equal(res1.category, 'payment_proof');

      const res2 = suggestEvidenceCategory({
        fileName: 'purchase_receipt.pdf',
        fileExtension: 'pdf',
        text: 'Official sales receipt paid in full',
        sourceProfile: 'ecommerce_export',
      });
      assert.equal(res2.category, 'receipt');
    });

    it('categorizes photo proof for delivery photos', () => {
      const res = suggestEvidenceCategory({
        fileName: 'parcel_delivery_photo.jpg',
        fileExtension: 'jpg',
        text: '',
        sourceProfile: 'courier_export',
      });
      assert.equal(res.category, 'photo_proof');
    });

    it('defaults to other when no dominant signal matches', () => {
      const res = suggestEvidenceCategory({
        fileName: 'misc_notes.txt',
        fileExtension: 'txt',
        text: 'meeting notes about marketing plan',
        sourceProfile: 'generic_business',
      });
      assert.equal(res.category, 'other');
      assert.match(res.reason, /no dominant category rule/i);
    });
  });

  // =========================================================================
  // F. IDENTIFIER EXTRACTION & AMBIGUITY
  // =========================================================================
  describe('F. Identifier Extraction & Ambiguity Handling', () => {
    it('normalizes unambiguous dates correctly (YYYY-MM-DD)', () => {
      assert.equal(normalizeUnambiguousDate('2026-03-15'), '2026-03-15');
      assert.equal(normalizeUnambiguousDate('2026/04/20'), '2026-04-20');
      assert.equal(normalizeUnambiguousDate('15 March 2026'), '2026-03-15');
      assert.equal(normalizeUnambiguousDate('April 10, 2026'), '2026-04-10');
    });

    it('leaves ambiguous numeric dates unset to prevent month/day transposition errors', () => {
      assert.equal(normalizeUnambiguousDate('03/04/2026'), undefined);
      assert.equal(normalizeUnambiguousDate('05-06-2026'), undefined);
    });

    it('preserves leading zeros in extracted identifier strings', () => {
      const csv = `order_reference\n00012345`;
      const res = parseCsvFileLocally(csv, 'ecommerce_export');
      assert.equal(res.suggestedIdentifiers.orderReference, '00012345');
    });
  });

  // =========================================================================
  // G. QUEUE CREATION AND STATE TRANSITIONS
  // =========================================================================
  describe('G. Queue State Machine & Error Isolation', () => {
    it('initializes valid items in queued state with approvedForImport = true', () => {
      // In Node environment, use a mock File object
      const mockFile = {
        name: 'invoice_valid.pdf',
        size: 50_000,
        type: 'application/pdf',
      } as unknown as File;

      const item = createImportQueueItem(mockFile, 'generic_business');
      assert.equal(item.status, 'queued');
      assert.equal(item.approvedForImport, true);
      assert.equal(item.validationError, undefined);
    });

    it('initializes invalid items in failed state with retryEligible = false', () => {
      const mockFile = {
        name: 'too_large.pdf',
        size: 5_000_000,
        type: 'application/pdf',
      } as unknown as File;

      const item = createImportQueueItem(mockFile, 'generic_business');
      assert.equal(item.status, 'failed');
      assert.equal(item.approvedForImport, false);
      assert.ok(item.validationError);
      assert.equal(item.retryEligible, false);
    });
  });

  // =========================================================================
  // H. DEFLATE DECOMPRESSION COMPATIBILITY
  // =========================================================================
  describe('H. Deflate Stream Decompression Compatibility', () => {
    it('decompresses zlib/deflate data accurately in Node test runner', async () => {
      const zlib = await import('node:zlib');
      const sampleText = 'BT (Sample Compressed Text) Tj ET';
      const compressed = zlib.deflateSync(Buffer.from(sampleText, 'utf8'));

      const decompressed = await decompressDeflateStream(new Uint8Array(compressed));
      const resultText = new TextDecoder().decode(decompressed);
      assert.equal(resultText, sampleText);
    });
  });

  // =========================================================================
  // I. PERMISSION CONSISTENCY (CANONICAL evidence:upload)
  // =========================================================================
  describe('I. RBAC Permission Consistency (Canonical evidence:upload)', () => {
    it('allows authorized roles to import via canonical evidence:upload permission', () => {
      const authorized: WorkspaceRole[] = ['owner', 'admin', 'manager', 'contributor', 'member'];
      for (const role of authorized) {
        assert.equal(canRoleImportEvidence(role), true, `Expected ${role} to be authorized`);
        assert.equal(hasPermission(role, 'evidence:upload'), true);
      }
    });

    it('denies viewer and analyst roles from importing evidence', () => {
      const denied: WorkspaceRole[] = ['viewer', 'analyst'];
      for (const role of denied) {
        assert.equal(canRoleImportEvidence(role), false, `Expected ${role} to be denied`);
        assert.equal(hasPermission(role, 'evidence:upload'), false);
      }
    });

    it('enforces intelligence:suggest separately without broadening viewer permissions', () => {
      assert.equal(hasPermission('viewer', 'intelligence:suggest'), false);
      assert.equal(hasPermission('contributor', 'intelligence:suggest'), true);
      assert.equal(hasPermission('analyst', 'intelligence:suggest'), true);
      assert.equal(hasPermission('owner', 'intelligence:suggest'), true);
      // Confirm non-existent 'evidence:create' is never granted
      assert.equal(hasPermission('owner', 'evidence:create' as PermissionKey), false);
    });
  });

  // =========================================================================
  // J. UPLOAD EXECUTION, MATCHING ISOLATION & UNKNOWN OUTCOME RECONCILIATION
  // =========================================================================
  describe('J. Upload Execution, Error Isolation & Unknown-Outcome Reconciliation', () => {
    const makeMockFile = (name = 'invoice_100.pdf', content = '%PDF-1.4\nhello') => {
      const bytes = new TextEncoder().encode(content);
      return {
        name,
        size: bytes.byteLength,
        type: 'application/pdf',
        arrayBuffer: async () => bytes.buffer,
      } as unknown as File;
    };

    const makeSavedRecord = (sha256 = 'a'.repeat(64)): EvidenceRecord => ({
      id: 'ev_server_123',
      workspaceId: 'ws_1',
      originalFileName: 'invoice_100.pdf',
      safeFileName: 'invoice_100.pdf',
      storagePath: 'workspaces/ws_1/evidence/ev_server_123/invoice_100.pdf',
      fileSizeBytes: 1024,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: 'invoice',
      description: 'Imported invoice',
      documentDate: '2026-03-15',
      referenceIdentifiers: { invoiceNumber: 'INV-100' },
      uploadedBy: 'user_1',
      uploadedByName: 'Operator',
      uploadedAt: '2026-03-15T10:00:00.000Z',
      updatedAt: '2026-03-15T10:00:00.000Z',
      updatedBy: 'user_1',
      transactionIds: [],
      primaryTransactionId: null,
      reviewStatus: 'pending_review',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_recorded',
      sha256,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-03-15T10:00:00.000Z',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    });

    it('completes upload and deterministic matching suggestions cleanly when permitted', async () => {
      const item = createImportQueueItem(makeMockFile(), 'ecommerce_export');
      const saved = makeSavedRecord();
      let uploadCalls = 0;
      let matchCalls = 0;

      const result = await executeSingleImportItem({
        item,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: true,
        deps: {
          uploadFn: async ({ onProgress }) => {
            uploadCalls += 1;
            onProgress?.(50, 'uploading');
            onProgress?.(100, 'saving');
            return saved;
          },
          matchFn: async () => {
            matchCalls += 1;
            return [
              {
                id: 'match_1',
                candidateTransactionId: 'tx_1',
                candidateTransactionReference: 'TX-1',
                workspaceId: 'ws_1',
                evidenceId: saved.id,
                matchingStatus: 'suggested',
                deterministicScore: 90,
                matchingSignals: ['exact_invoice_number'],
                conflictingSignals: [],
                explanation: 'Matched invoice number',
                evidenceUpdatedAtSnapshot: saved.updatedAt,
                reviewedBy: null,
                reviewedAt: null,
                createdBy: 'user_1',
                createdAt: '2026-03-15T10:00:00.000Z',
                updatedAt: '2026-03-15T10:00:00.000Z',
              },
            ];
          },
        },
      });

      assert.equal(uploadCalls, 1);
      assert.equal(matchCalls, 1);
      assert.equal(result.status, 'completed');
      assert.equal(result.uploadedRecord?.id, 'ev_server_123');
      assert.equal(result.matchingSuggestions?.length, 1);
    });

    it('preserves successful upload even when post-upload matching throws an error', async () => {
      const item = createImportQueueItem(makeMockFile(), 'ecommerce_export');
      const saved = makeSavedRecord();

      const result = await executeSingleImportItem({
        item,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: true,
        deps: {
          uploadFn: async ({ onProgress }) => {
            onProgress?.(100, 'saving');
            return saved;
          },
          matchFn: async () => {
            throw new Error('Firestore match query timeout');
          },
        },
      });

      assert.equal(result.status, 'completed');
      assert.equal(result.uploadedRecord?.id, 'ev_server_123');
      assert.match(result.matchingError || '', /timeout/i);
    });

    it('marks definitive client/4xx rejections as failed and retryEligible = true', async () => {
      const item = createImportQueueItem(makeMockFile(), 'generic_business');

      const result = await executeSingleImportItem({
        item,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        deps: {
          uploadFn: async ({ onProgress }) => {
            onProgress?.(12, 'uploading');
            throw new Error('Evidence upload failed with status 400 (Bad Request).');
          },
        },
      });

      assert.equal(result.status, 'failed');
      assert.equal(result.retryEligible, true);
    });

    it('marks pre-send abort during hashing as cancelled rather than outcome_unknown', async () => {
      const item = createImportQueueItem(makeMockFile(), 'generic_business');

      const result = await executeSingleImportItem({
        item,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        deps: {
          uploadFn: async ({ onProgress }) => {
            onProgress?.(5, 'hashing');
            throw new Error('Upload was canceled before completion. No file record was saved.');
          },
        },
      });

      assert.equal(result.status, 'cancelled');
      assert.equal(result.retryEligible, true);
    });

    it('transitions network timeouts, lost responses, and in-flight aborts to outcome_unknown and blocks automatic retry', async () => {
      assert.equal(isUploadErrorAmbiguous(new Error('Unable to reach the server evidence gateway.'), 'uploading'), true);
      assert.equal(isUploadErrorAmbiguous(new Error('Evidence upload failed with status 504 (Gateway Timeout).'), 'saving'), true);
      assert.equal(isUploadErrorAmbiguous(new Error('Upload was canceled before completion.'), 'saving'), true);

      const item = createImportQueueItem(makeMockFile(), 'generic_business');
      const result = await executeSingleImportItem({
        item,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        deps: {
          uploadFn: async ({ onProgress }) => {
            onProgress?.(94, 'saving');
            throw new Error('Unable to reach the server evidence gateway. Check your connection and retry.');
          },
        },
      });

      assert.equal(result.status, 'outcome_unknown');
      assert.equal(result.retryEligible, false);
      assert.throws(() => allowManualRetryOnUnknownItem(result, false), /without reconciliation/i);
    });

    it('reconciles unknown outcome against server SHA-256 and prevents duplicate upload when found', async () => {
      const shaHex = 'b'.repeat(64);
      const saved = makeSavedRecord(shaHex);
      const unknownItem = {
        ...createImportQueueItem(makeMockFile(), 'generic_business'),
        status: 'outcome_unknown' as const,
        preflightSha256: shaHex,
        retryEligible: false,
      };

      const resolved = await reconcileAndResolveImportItem({
        item: unknownItem,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        queryFn: async (wsId, hash) => {
          assert.equal(wsId, 'ws_1');
          assert.equal(hash, shaHex);
          return saved;
        },
      });

      assert.equal(resolved.status, 'completed');
      assert.equal(resolved.reconciliationState, 'found_on_server');
      assert.equal(resolved.uploadedRecord?.id, saved.id);
      assert.equal(resolved.retryEligible, false);
    });

    it('allows retry only after reconciliation confirms the record is absent on the server', async () => {
      const shaHex = 'c'.repeat(64);
      const unknownItem = {
        ...createImportQueueItem(makeMockFile(), 'generic_business'),
        status: 'outcome_unknown' as const,
        preflightSha256: shaHex,
        retryEligible: false,
      };

      const resolved = await reconcileAndResolveImportItem({
        item: unknownItem,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        queryFn: async () => null,
      });

      assert.equal(resolved.status, 'failed');
      assert.equal(resolved.reconciliationState, 'confirmed_absent');
      assert.equal(resolved.retryEligible, true);
    });

    it('keeps item unresolved when reconciliation fails and requires explicit user confirmation to retry', async () => {
      const shaHex = 'd'.repeat(64);
      const unknownItem = {
        ...createImportQueueItem(makeMockFile(), 'generic_business'),
        status: 'outcome_unknown' as const,
        preflightSha256: shaHex,
        retryEligible: false,
      };

      const directCheck = await reconcileUnknownUploadOutcome({
        workspaceId: 'ws_1',
        sha256Hex: shaHex,
        queryFn: async () => {
          throw new Error('Firestore permission or offline error');
        },
      });
      assert.equal(directCheck.reconciled, false);
      assert.equal(directCheck.resolution, 'reconciliation_failed');

      const resolved = await reconcileAndResolveImportItem({
        item: unknownItem,
        workspaceId: 'ws_1',
        actorUid: 'user_1',
        actorName: 'Operator',
        canSuggestMatching: false,
        queryFn: async () => {
          throw new Error('Firestore offline');
        },
      });

      assert.equal(resolved.status, 'outcome_unknown');
      assert.equal(resolved.reconciliationState, 'reconciliation_failed');
      assert.equal(resolved.retryEligible, false);

      // Explicit confirmation allows manual transition back to review
      const confirmed = allowManualRetryOnUnknownItem(resolved, true);
      assert.equal(confirmed.status, 'ready_for_review');
      assert.equal(confirmed.userConfirmedManualRetryAfterReconciliation, true);
    });
  });
});

