import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';

const ROOT = process.cwd();
const OUT_ROOT = path.join(ROOT, 'public', 'demo-assets', 'vittore');
const EVIDENCE_DIR = path.join(OUT_ROOT, 'evidence');
const REDACTED_DIR = path.join(OUT_ROOT, 'redacted');
const TAMPERED_DIR = path.join(OUT_ROOT, 'tampered');
const IMPORTS_DIR = path.join(OUT_ROOT, 'imports');
const MANIFEST_TS_PATH = path.join(ROOT, 'src', 'demo', 'fixtures', 'generatedAssetManifest.ts');

for (const dir of [EVIDENCE_DIR, REDACTED_DIR, TAMPERED_DIR, IMPORTS_DIR, path.dirname(MANIFEST_TS_PATH)]) {
  fs.mkdirSync(dir, { recursive: true });
}

function sha256Hex(buffer) {
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

function redactTextLine(line) {
  return line
    .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED_EMAIL]')
    .replace(/\+?8801[3-9]\d{8}\b/g, '[REDACTED_PHONE]')
    .replace(/\b01[3-9]\d{8}\b/g, '[REDACTED_PHONE]')
    .replace(/\b(?:\d[ -]?){13,16}\b/g, '[REDACTED_ACCOUNT_OR_CARD]')
    .replace(/\b(?:19\d{2}|20\d{2})\d{9,13}\b/g, '[REDACTED_NID]')
    .replace(/\bSECRET-[A-Z0-9-]+\b/gi, '[REDACTED_INTERNAL_REF]')
    .replace(/(Customer Name|Recipient|Contact Name):\s*.+$/i, '$1: [REDACTED_PERSON]')
    .replace(/(Address|Delivery Address|Billing Address):\s*.+$/i, '$1: [REDACTED_ADDRESS]');
}

async function createWatermarkedPdf({
  title,
  docId,
  txRef,
  category,
  issuedAt,
  metadataAuthor,
  lines,
  redacted = false,
  tamperedBanner = null,
}) {
  const doc = await PDFDocument.create();
  if (redacted) {
    doc.setTitle('');
    doc.setAuthor('');
    doc.setSubject('');
    doc.setKeywords([]);
    doc.setProducer('');
    doc.setCreator('');
  } else {
    doc.setTitle(`${docId} — ${title} [VITTORE DEMO]`);
    doc.setAuthor(metadataAuthor || 'VITTORE Operations Desk (Zubair)');
    doc.setSubject(`VITTORE Fictional Demonstration Evidence (${txRef})`);
    doc.setKeywords(['VITTORE', 'PROOFLY', 'DEMO', docId, txRef]);
  }

  const page = doc.addPage([612, 792]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);

  // Header band
  page.drawRectangle({
    x: 36,
    y: 706,
    width: 540,
    height: 52,
    color: redacted ? rgb(0.11, 0.14, 0.17) : rgb(0.06, 0.1, 0.14),
  });
  page.drawText('VITTORE DEMO — PROOFLY EVIDENCE RECORD', {
    x: 48,
    y: 738,
    size: 11,
    font: bold,
    color: rgb(0.98, 0.96, 0.92),
  });
  page.drawText(
    redacted
      ? `${docId} | REDACTED DERIVATIVE | Workspace: VITTORE-DEMO`
      : `${docId} | ${txRef} | Category: ${category.toUpperCase()}`,
    {
      x: 48,
      y: 720,
      size: 9,
      font,
      color: rgb(0.78, 0.84, 0.88),
    }
  );

  // Watermark diagonal / subtle banner
  page.drawRectangle({
    x: 36,
    y: 676,
    width: 540,
    height: 22,
    color: tamperedBanner ? rgb(0.99, 0.91, 0.91) : rgb(0.95, 0.96, 0.97),
    borderColor: tamperedBanner ? rgb(0.78, 0.16, 0.16) : rgb(0.84, 0.86, 0.89),
    borderWidth: 0.75,
  });
  page.drawText(
    tamperedBanner ||
      'VITTORE | Founder: Zubair | Dhaka, Bangladesh | Everything You Need, All in One Place.',
    {
      x: 46,
      y: 683,
      size: 8.5,
      font: bold,
      color: tamperedBanner ? rgb(0.65, 0.1, 0.1) : rgb(0.24, 0.28, 0.33),
    }
  );

  // Document Title & Metadata line
  page.drawText(title, {
    x: 42,
    y: 646,
    size: 13.5,
    font: bold,
    color: rgb(0.08, 0.11, 0.14),
  });
  page.drawText(`Issued: ${issuedAt}   |   Transaction: ${txRef}   |   Currency: BDT`, {
    x: 42,
    y: 628,
    size: 9,
    font,
    color: rgb(0.36, 0.41, 0.46),
  });

  page.drawLine({
    start: { x: 42, y: 616 },
    end: { x: 570, y: 616 },
    thickness: 0.75,
    color: rgb(0.85, 0.87, 0.9),
  });

  let y = 590;
  for (const rawLine of lines) {
    const line = redacted ? redactTextLine(rawLine) : rawLine;
    const isRedactedField = redacted && line.includes('[REDACTED_');
    if (isRedactedField) {
      const colonIdx = line.indexOf(':');
      const prefix = colonIdx >= 0 ? line.slice(0, colonIdx + 1) : '';
      const suffix = colonIdx >= 0 ? line.slice(colonIdx + 1).trim() : line;
      page.drawText(prefix, {
        x: 42,
        y,
        size: 10,
        font: bold,
        color: rgb(0.12, 0.15, 0.19),
      });
      page.drawRectangle({
        x: 196,
        y: y - 3,
        width: 190,
        height: 14,
        color: rgb(0.08, 0.09, 0.11),
      });
      page.drawText(suffix, {
        x: 202,
        y,
        size: 9,
        font: bold,
        color: rgb(0.98, 0.98, 0.98),
      });
    } else {
      page.drawText(line, {
        x: 42,
        y,
        size: 10,
        font: line.startsWith('TOTAL') || line.startsWith('AMOUNT') ? bold : font,
        color: rgb(0.12, 0.15, 0.19),
      });
    }
    y -= 24;
  }

  // Disclaimer footer
  page.drawRectangle({
    x: 36,
    y: 36,
    width: 540,
    height: 36,
    color: rgb(0.96, 0.97, 0.98),
    borderColor: rgb(0.85, 0.87, 0.9),
    borderWidth: 0.75,
  });
  page.drawText(
    'VITTORE DEMO — FICTIONAL RECORD — NOT A REAL COMMERCIAL DOCUMENT',
    {
      x: 48,
      y: 55,
      size: 8.5,
      font: bold,
      color: rgb(0.18, 0.22, 0.28),
    }
  );
  page.drawText(
    'Generated locally for PROOFLY Enterprise Showcase (Workspace: VITTORE-DEMO). No real PII or financial accounts.',
    {
      x: 48,
      y: 43,
      size: 7.5,
      font,
      color: rgb(0.42, 0.46, 0.52),
    }
  );

  // Deterministic save flags
  return doc.save({ useObjectStreams: false });
}

const EVIDENCE_SPECS = [
  {
    id: 'EVD-001',
    txRef: 'VIT-TXN-001',
    category: 'invoice',
    fileName: 'EVD-001_VIT-TXN-001_invoice_probook14.pdf',
    title: 'Tax Invoice INV-VIT-2026-001 — Workstation Laptop',
    issuedAt: '2026-11-28',
    author: 'Zubair (VITTORE Finance)',
    hasRedactedCopy: true,
    sensitiveTokensToVerifyAbsentInRedacted: ['farhan.ahmed@example.com', '+8801711223301', '1991452109876', '4111 1111 1111 1111', 'SECRET-VITTORE-101'],
    lines: [
      'Invoice Number: INV-VIT-2026-001   |   Order Ref: ORD-VIT-9001',
      'Customer Name: Farhan Ahmed',
      'Email: farhan.ahmed@example.com',
      'Phone: +8801711223301',
      'National ID: 1991452109876',
      'Delivery Address: House 22, Road 11, Banani, Dhaka 1213',
      'Item: VITTORE ProBook 14 Workstation Laptop (Qty: 1)',
      'Card Reference: 4111 1111 1111 1111',
      'Internal Cost Code: SECRET-VITTORE-101',
      'TOTAL INVOICED: BDT 95,000.00 (Paid in full)',
    ],
  },
  {
    id: 'EVD-002',
    txRef: 'VIT-TXN-001',
    category: 'payment_proof',
    fileName: 'EVD-002_VIT-TXN-001_bkash_settlement.pdf',
    title: 'bKash Merchant Settlement Receipt PAY-VIT-9001',
    issuedAt: '2026-11-28',
    author: 'bKash Gateway Log (Demo)',
    lines: [
      'Payment Reference: PAY-VIT-9001   |   Invoice: INV-VIT-2026-001',
      'Customer Name: Farhan Ahmed',
      'bKash Wallet: 01711223301',
      'Merchant Account: VITTORE-DHAKA-MERCHANT-01',
      'Gateway Authorization: AUTH-BK-882190',
      'AMOUNT SETTLED: BDT 95,000.00 (Cleared)',
    ],
  },
  {
    id: 'EVD-003',
    txRef: 'VIT-TXN-001',
    category: 'waybill',
    fileName: 'EVD-003_VIT-TXN-001_steadfast_waybill.pdf',
    title: 'Steadfast Courier Dispatch Waybill TRK-SF-1001',
    issuedAt: '2026-11-29',
    lines: [
      'Courier Tracking Number: TRK-SF-1001   |   Order Ref: ORD-VIT-9001',
      'Sender: VITTORE Central Hub, Tejgaon, Dhaka',
      'Recipient: Farhan Ahmed (+8801711223301)',
      'Address: House 22, Road 11, Banani, Dhaka 1213',
      'Parcel Weight: 2.4 kg (Tamper-sealed electronics carton)',
      'Declared Value: BDT 95,000.00',
    ],
  },
  {
    id: 'EVD-004',
    txRef: 'VIT-TXN-001',
    category: 'delivery_confirmation',
    fileName: 'EVD-004_VIT-TXN-001_signed_pod.pdf',
    title: 'Signed Proof of Delivery — TRK-SF-1001',
    issuedAt: '2026-11-30',
    lines: [
      'Tracking Reference: TRK-SF-1001   |   Order Ref: ORD-VIT-9001',
      'Recipient: Farhan Ahmed',
      'Delivery Timestamp: 2026-11-30T14:22:00+06:00',
      'OTP Verified: YES (Handover Code #4921)',
      'Condition at Handover: Seal intact, serial verified.',
    ],
  },
  {
    id: 'EVD-005',
    txRef: 'VIT-TXN-002',
    category: 'invoice',
    fileName: 'EVD-005_VIT-TXN-002_invoice_aerobuds.pdf',
    title: 'Tax Invoice INV-VIT-2026-002 — AeroBuds Bundle',
    issuedAt: '2026-12-01',
    hasRedactedCopy: true,
    sensitiveTokensToVerifyAbsentInRedacted: ['samira.chowdhury@example.com', '+8801812334402', '1995881234567'],
    lines: [
      'Invoice Number: INV-VIT-2026-002   |   Order Ref: ORD-VIT-9002',
      'Customer Name: Samira Chowdhury',
      'Email: samira.chowdhury@example.com',
      'Phone: +8801812334402',
      'National ID: 1995881234567',
      'Delivery Address: Flat 4B, Green Road, Kalabagan, Dhaka 1205',
      'Item: AeroBuds ANC Wireless + MagSafe Charger Bundle (Qty: 2)',
      'TOTAL INVOICED: BDT 14,500.00',
    ],
  },
  {
    id: 'EVD-006',
    txRef: 'VIT-TXN-002',
    category: 'payment_proof',
    fileName: 'EVD-006_VIT-TXN-002_sslcommerz_receipt.pdf',
    title: 'SSLCommerz Card Capture Receipt PAY-VIT-9002',
    issuedAt: '2026-12-01',
    lines: [
      'Payment Reference: PAY-VIT-9002   |   Invoice: INV-VIT-2026-002',
      'Cardholder: Samira Chowdhury',
      'Visa Masked Ending: 4111 1111 1111 1111',
      'AMOUNT CHARGED: BDT 14,500.00 (Captured)',
    ],
  },
  {
    id: 'EVD-007',
    txRef: 'VIT-TXN-002',
    category: 'waybill',
    fileName: 'EVD-007_VIT-TXN-002_pathao_waybill.pdf',
    title: 'Pathao Courier Waybill TRK-PT-1002',
    issuedAt: '2026-12-02',
    lines: [
      'Courier Tracking Number: TRK-PT-1002   |   Order Ref: ORD-VIT-9002',
      'Recipient: Samira Chowdhury (+8801812334402)',
      'Address: Flat 4B, Green Road, Kalabagan, Dhaka 1205',
      'Status: Delivered 2026-12-02T17:10:00+06:00',
    ],
  },
  {
    id: 'EVD-008',
    txRef: 'VIT-TXN-002',
    category: 'customer_message',
    fileName: 'EVD-008_VIT-TXN-002_dispute_ticket_msg.pdf',
    title: 'Customer Dispute Message Transcript — C-001',
    issuedAt: '2026-12-04',
    lines: [
      'Complaint Ref: C-001   |   Transaction: VIT-TXN-002',
      'Customer Name: Samira Chowdhury (samira.chowdhury@example.com)',
      'Message: One charger unit missing magnetic alignment ring inside bundle box.',
      'Requested Resolution: Replacement accessory dispatch without return of earbuds.',
    ],
  },
  {
    id: 'EVD-009',
    txRef: 'VIT-TXN-003',
    category: 'invoice',
    fileName: 'EVD-009_VIT-TXN-003_invoice_apparel_4200.pdf',
    title: 'Tax Invoice INV-VIT-2026-003 — Heritage Loom Set (BDT 4,200)',
    issuedAt: '2026-12-03',
    lines: [
      'Invoice Number: INV-VIT-2026-003   |   Order Ref: ORD-VIT-9003',
      'Customer Name: Rasheda Begum',
      'Email: rasheda.begum@example.com   |   Phone: +8801913445503',
      'Item: Heritage Loom Linen Panjabi & Kurta Set (Qty: 2 @ BDT 2,100.00)',
      'TOTAL INVOICED: BDT 4,200.00',
      'Note: Partial Nagad deposit BDT 4,000.00 received; BDT 200.00 balance due.',
    ],
  },
  {
    id: 'EVD-010',
    txRef: 'VIT-TXN-003',
    category: 'payment_proof',
    fileName: 'EVD-010_VIT-TXN-003_nagad_partial_4000.pdf',
    title: 'Nagad Partial Payment Receipt PAY-VIT-9003 (BDT 4,000)',
    issuedAt: '2026-12-03',
    lines: [
      'Payment Reference: PAY-VIT-9003   |   Invoice: INV-VIT-2026-003',
      'Customer Name: Rasheda Begum',
      'Nagad Wallet: 01913445503',
      'INVOICE TOTAL: BDT 4,200.00',
      'AMOUNT RECEIVED: BDT 4,000.00 (PARTIAL SETTLEMENT)',
      'OUTSTANDING BALANCE: BDT 200.00',
    ],
  },
  {
    id: 'EVD-011',
    txRef: 'VIT-TXN-003',
    category: 'delivery_confirmation',
    fileName: 'EVD-011_VIT-TXN-003_redx_pod.pdf',
    title: 'RedX Courier POD — TRK-RX-1003',
    issuedAt: '2026-12-04',
    lines: [
      'Courier Tracking Number: TRK-RX-1003   |   Order Ref: ORD-VIT-9003',
      'Recipient: Rasheda Begum',
      'Delivered to: Mirpur DOHS Avenue 4, Dhaka 1216',
      'POD Signed: 2026-12-04T12:05:00+06:00',
    ],
  },
  {
    id: 'EVD-012',
    txRef: 'VIT-TXN-004',
    category: 'invoice',
    fileName: 'EVD-012_VIT-TXN-004_voided_invoice_dinnerware.pdf',
    title: 'Order Invoice INV-VIT-2026-004 — Nordic Dinnerware (Payment Failed)',
    issuedAt: '2026-12-05',
    lines: [
      'Invoice Number: INV-VIT-2026-004   |   Order Ref: ORD-VIT-9004',
      'Customer Name: Mehedi Hasan',
      'Email: mehedi.hasan@example.com   |   Phone: +8801614556604',
      'Item: Nordic Ceramic Dinnerware 18-Piece Set (Qty: 1)',
      'Order Value: BDT 6,800.00 (PAYMENT FAILED — NOT RECOGNIZED REVENUE)',
    ],
  },
  {
    id: 'EVD-013',
    txRef: 'VIT-TXN-004',
    category: 'payment_proof',
    fileName: 'EVD-013_VIT-TXN-004_gateway_timeout_log.pdf',
    title: 'Gateway Failure Trace PAY-VIT-9004 (Timeout Voided)',
    issuedAt: '2026-12-05',
    lines: [
      'Payment Reference: PAY-VIT-9004   |   Invoice: INV-VIT-2026-004',
      'Gateway Response: HTTP 504 UPSTREAM_ISSUER_TIMEOUT',
      'Captured Amount: BDT 0.00 (Attempted BDT 6,800.00 reversed automatically)',
      'Audit Note: Excluded from collected VITTORE revenue.',
    ],
  },
  {
    id: 'EVD-014',
    txRef: 'VIT-TXN-005',
    category: 'invoice',
    fileName: 'EVD-014_VIT-TXN-005_b2b_wholesale_invoice.pdf',
    title: 'B2B Tax Invoice INV-VIT-2026-005 — Dhaka North Logistics Ltd.',
    issuedAt: '2026-12-06',
    hasRedactedCopy: true,
    sensitiveTokensToVerifyAbsentInRedacted: ['procurement@dhakanorth-example.com', '+8801715667705', '01715667705'],
    lines: [
      'Invoice Number: INV-VIT-2026-005   |   Order Ref: ORD-VIT-9005',
      'Corporate Buyer: Dhaka North Logistics Ltd.',
      'Contact Email: procurement@dhakanorth-example.com',
      'Phone: +8801715667705',
      'Warehouse Address: Plot 8, Tejgaon I/A, Dhaka 1208',
      'Item: Bulk A4 Laser Paper (120 Reams) & Archival Binders',
      'TOTAL INVOICED: BDT 124,000.00 (Paid via City Bank EFT)',
    ],
  },
  {
    id: 'EVD-015',
    txRef: 'VIT-TXN-005',
    category: 'payment_proof',
    fileName: 'EVD-015_VIT-TXN-005_citybank_eft.pdf',
    title: 'City Bank EFT Credit Advice PAY-VIT-9005',
    issuedAt: '2026-12-06',
    lines: [
      'Payment Reference: PAY-VIT-9005   |   Invoice: INV-VIT-2026-005',
      'Remitter: Dhaka North Logistics Ltd.',
      'Beneficiary: VITTORE Enterprise BD (Zubair)',
      'EFT Reference: CBL-BEFTN-20261206-5501',
      'AMOUNT RECEIVED: BDT 124,000.00 (Cleared)',
    ],
  },
  {
    id: 'EVD-016',
    txRef: 'VIT-TXN-005',
    category: 'delivery_confirmation',
    fileName: 'EVD-016_VIT-TXN-005_fleet_van_pod.pdf',
    title: 'VITTORE Fleet Van Receiving Slip TRK-VF-1005',
    issuedAt: '2026-12-07',
    lines: [
      'Dispatch Reference: TRK-VF-1005   |   Order Ref: ORD-VIT-9005',
      'Receiving Officer: Warehouse Supervisor, Tejgaon Depot',
      'Pallets Delivered: 4 pallets (120 Reams + 60 Binders)',
      'Timestamp: 2026-12-07T11:30:00+06:00',
    ],
  },
  {
    id: 'EVD-017',
    txRef: 'VIT-TXN-005',
    category: 'contract',
    fileName: 'EVD-017_VIT-TXN-005_q4_supply_agreement.pdf',
    title: 'Q4 B2B Office Stationery Supply Agreement — VITTORE x Dhaka North',
    issuedAt: '2026-11-25',
    lines: [
      'Agreement ID: MSA-VIT-2026-Q4   |   Buyer: Dhaka North Logistics Ltd.',
      'Seller: VITTORE (Owner: Zubair, Dhaka, Bangladesh)',
      'Payment Terms: 100% BEFTN against VAT Challan within 24 hours',
      'Warranty / Replacement SLA: Damaged cartons replaced within 48 hours.',
    ],
  },
  {
    id: 'EVD-018',
    txRef: 'VIT-TXN-006',
    category: 'invoice',
    fileName: 'EVD-018_VIT-TXN-006_invoice_teak_desk.pdf',
    title: 'Tax Invoice INV-VIT-2026-006 — Sylhet Teak Executive Desk',
    issuedAt: '2026-12-08',
    lines: [
      'Invoice Number: INV-VIT-2026-006   |   Order Ref: ORD-VIT-9006',
      'Customer Name: Tanvir Islam',
      'Email: tanvir.islam@example.com   |   Phone: +8801816778806',
      'Item: Sylhet Teak Ergonomic Executive Desk (Qty: 1)',
      'TOTAL INVOICED: BDT 38,500.00',
    ],
  },
  {
    id: 'EVD-019',
    txRef: 'VIT-TXN-006',
    category: 'waybill',
    fileName: 'EVD-019_VIT-TXN-006_freight_waybill.pdf',
    title: 'Heavy Freight Courier Waybill TRK-HF-1006 (Original Sealed Manifest)',
    issuedAt: '2026-12-09',
    createTamperedCopy: true,
    lines: [
      'Freight Tracking Number: TRK-HF-1006   |   Order Ref: ORD-VIT-9006',
      'Customer Name: Tanvir Islam (+8801816778806)',
      'Address: Road 3, Sector 7, Uttara, Dhaka 1230',
      'Package Weight: 44.0 kg (Crated Hardwood Desk)',
      'Carrier Inspection Note: Crate corner intact at dispatch dock.',
    ],
  },
  {
    id: 'EVD-020',
    txRef: 'VIT-TXN-006',
    category: 'photo_proof',
    fileName: 'EVD-020_VIT-TXN-006_damage_inspection_report.pdf',
    title: 'Photo Inspection Dossier — Surface Scratch on Desk Edge',
    issuedAt: '2026-12-11',
    lines: [
      'Inspection ID: INSP-VIT-006   |   Complaint Refs: C-005, C-006',
      'Recorded Finding: 7cm lacquer abrasion on front-right bevel edge.',
      'Courier Return Pickup Reference: RET-HF-9006',
      'Assessed Remediation: Full replacement unit queued upon carrier claim.',
    ],
  },
  {
    id: 'EVD-021',
    txRef: 'VIT-TXN-006',
    category: 'customer_message',
    fileName: 'EVD-021_VIT-TXN-006_customer_escalation_thread.pdf',
    title: 'Customer Escalation Log — Tanvir Islam (Desk Return)',
    issuedAt: '2026-12-11',
    lines: [
      'Customer Name: Tanvir Islam (tanvir.islam@example.com)',
      'Message 1: Uploaded unboxing inspection photos at handover.',
      'Message 2: Confirmed pickup slot for replacement crate.',
    ],
  },
  {
    id: 'EVD-022',
    txRef: 'VIT-TXN-007',
    category: 'invoice',
    fileName: 'EVD-022_VIT-TXN-007_digital_erp_invoice.pdf',
    title: 'Digital License Invoice INV-VIT-2026-007 — VITTORE ERP Templates',
    issuedAt: '2026-12-10',
    hasRedactedCopy: true,
    sensitiveTokensToVerifyAbsentInRedacted: ['accounts@crestline-example.com', '+8801917889907'],
    lines: [
      'Invoice Number: INV-VIT-2026-007   |   Order Ref: ORD-VIT-9007',
      'Customer Name: Crestline Studio BD',
      'Email: accounts@crestline-example.com   |   Phone: +8801917889907',
      'Product: VITTORE Retail ERP & VAT Invoice Template Suite (5 Seats)',
      'TOTAL INVOICED: BDT 22,500.00 (Paid)',
    ],
  },
  {
    id: 'EVD-023',
    txRef: 'VIT-TXN-007',
    category: 'receipt',
    fileName: 'EVD-023_VIT-TXN-007_ssl_digital_receipt.pdf',
    title: 'Instant Checkout Receipt PAY-VIT-9007 — Digital Delivery',
    issuedAt: '2026-12-10',
    lines: [
      'Payment Reference: PAY-VIT-9007   |   Invoice: INV-VIT-2026-007',
      'Buyer: Crestline Studio BD',
      'License Delivery: Instant portal download (5 workspace seats)',
      'AMOUNT SETTLED: BDT 22,500.00',
    ],
  },
  {
    id: 'EVD-024',
    txRef: 'VIT-TXN-007',
    category: 'contract',
    fileName: 'EVD-024_VIT-TXN-007_software_eula.pdf',
    title: 'Commercial Seat License & Support Agreement — Crestline Studio BD',
    issuedAt: '2026-12-10',
    lines: [
      'License Grant: 5 commercial production seats (VITTORE Software Division)',
      'Order Ref: ORD-VIT-9007   |   License Keys Verified: 5/5 Active',
      'Support SLA: 12 months template updates included.',
    ],
  },
  {
    id: 'EVD-025',
    txRef: 'VIT-TXN-008',
    category: 'invoice',
    fileName: 'EVD-025_VIT-TXN-008_pantry_crate_invoice.pdf',
    title: 'Tax Invoice INV-VIT-2026-008 — Artisanal Grocery & Honey Crates',
    issuedAt: '2026-12-12',
    lines: [
      'Invoice Number: INV-VIT-2026-008   |   Order Ref: ORD-VIT-9008',
      'Buyer: Gulshan Pantry Club (orders@gulshanpantry-example.com)',
      'Phone: +8801718990008',
      'Items: Sundarbans Honey, Cold-Pressed Mustard Oil & Organic Tea (10 Crates)',
      'TOTAL INVOICED: BDT 18,500.00',
    ],
  },
  {
    id: 'EVD-026',
    txRef: 'VIT-TXN-008',
    category: 'payment_proof',
    fileName: 'EVD-026_VIT-TXN-008_nagad_settlement.pdf',
    title: 'Nagad Merchant Settlement Receipt PAY-VIT-9008',
    issuedAt: '2026-12-12',
    lines: [
      'Payment Reference: PAY-VIT-9008   |   Order Ref: ORD-VIT-9008',
      'Nagad Merchant ID: VITTORE-GROCERY-BD',
      'AMOUNT SETTLED: BDT 18,500.00 (Confirmed)',
    ],
  },
  {
    id: 'EVD-027',
    txRef: 'VIT-TXN-008',
    category: 'delivery_confirmation',
    fileName: 'EVD-027_VIT-TXN-008_ecourier_pod.pdf',
    title: 'eCourier Cold-Safe Handover Confirmation TRK-EC-1008',
    issuedAt: '2026-12-13',
    lines: [
      'Tracking Number: TRK-EC-1008   |   Order Ref: ORD-VIT-9008',
      'Delivered To: Gulshan-2 Circle Receiving Desk, Dhaka',
      'Batch Seal Code Verified: VIT-FOOD-DEC12',
    ],
  },
  {
    id: 'EVD-028',
    txRef: 'VIT-TXN-009',
    category: 'invoice',
    fileName: 'EVD-028_VIT-TXN-009_skincare_invoice.pdf',
    title: 'Tax Invoice INV-VIT-2026-009 — Botanical Skincare Gift Box',
    issuedAt: '2026-12-14',
    lines: [
      'Invoice Number: INV-VIT-2026-009   |   Order Ref: ORD-VIT-9009',
      'Customer Name: Maliha Kabir',
      'Email: maliha.kabir@example.com   |   Phone: +8801619001109',
      'Item: Botanical Skincare & Mineral Sunscreen Gift Box (Qty: 3)',
      'ORIGINAL AMOUNT: BDT 8,700.00 (Subsequently Refunded)',
    ],
  },
  {
    id: 'EVD-029',
    txRef: 'VIT-TXN-009',
    category: 'refund_proof',
    fileName: 'EVD-029_VIT-TXN-009_bkash_refund_voucher.pdf',
    title: 'bKash Full Refund Voucher REF-VIT-9009 (BDT 8,700)',
    issuedAt: '2026-12-16',
    lines: [
      'Refund Reference: REF-VIT-9009   |   Original Order: ORD-VIT-9009',
      'Customer: Maliha Kabir (01619001109)',
      'Returned Parcel Tracking: TRK-PT-RET-1009 (Sealed unused)',
      'REFUND EXECUTED: BDT 8,700.00 (100% Reversed)',
    ],
  },
  {
    id: 'EVD-030',
    txRef: 'VIT-TXN-009',
    category: 'customer_message',
    fileName: 'EVD-030_VIT-TXN-009_return_authorization_chat.pdf',
    title: 'Customer Support Chat — Sealed Gift Return Request',
    issuedAt: '2026-12-15',
    lines: [
      'Ticket: C-009   |   Customer: Maliha Kabir',
      'Note: Event postponed; customer requested unopened box return under 7-day policy.',
      'Resolution: Pickup completed & refund issued.',
    ],
  },
  {
    id: 'EVD-031',
    txRef: 'VIT-TXN-010',
    category: 'invoice',
    fileName: 'EVD-031_VIT-TXN-010_proforma_monitor.pdf',
    title: 'Proforma Invoice INV-VIT-2026-010 — 4K Monitor & Keyboard (Unpaid)',
    issuedAt: '2026-12-15',
    lines: [
      'Invoice Number: INV-VIT-2026-010   |   Order Ref: ORD-VIT-9010',
      'Customer Name: Sajid Anwar',
      'Email: sajid.anwar@example.com   |   Phone: +8801720112210',
      'Item: Mechanical Keyboard RGB & 27-inch 4K Dock Monitor',
      'Proforma Amount: BDT 46,000.00 (PAYMENT FAILED — NOT COLLECTED)',
    ],
  },
  {
    id: 'EVD-032',
    txRef: 'VIT-TXN-010',
    category: 'payment_proof',
    fileName: 'EVD-032_VIT-TXN-010_3ds_declined_trace.pdf',
    title: '3DS Authentication Declined Log PAY-VIT-9010',
    issuedAt: '2026-12-15',
    lines: [
      'Payment Reference: PAY-VIT-9010   |   Order Ref: ORD-VIT-9010',
      'Gateway Code: 3DS_CHALLENGE_ABANDONED',
      'Settled Amount: BDT 0.00',
      'Next Step: Payment retry link queued pending customer confirmation.',
    ],
  },
  {
    id: 'EVD-033',
    txRef: 'VIT-TXN-011',
    category: 'contract',
    fileName: 'EVD-033_VIT-TXN-011_pos_service_sow.pdf',
    title: 'Professional Services SOW — Uttara MedCare Clinic POS Rollout',
    issuedAt: '2026-12-17',
    lines: [
      'Statement of Work: SOW-VIT-011   |   Order Ref: ORD-VIT-9011',
      'Client: Uttara MedCare Clinic (admin@uttaramed-example.com)',
      'Scope: POS Hardware Installation, Barcode Calibration & Staff Training',
      'Contract Fee: BDT 55,000.00',
    ],
  },
  {
    id: 'EVD-034',
    txRef: 'VIT-TXN-011',
    category: 'invoice',
    fileName: 'EVD-034_VIT-TXN-011_service_milestone_invoice.pdf',
    title: 'Service Invoice INV-VIT-2026-011 — Clinic POS Deployment',
    issuedAt: '2026-12-17',
    lines: [
      'Invoice Number: INV-VIT-2026-011   |   Order Ref: ORD-VIT-9011',
      'Client: Uttara MedCare Clinic (+8801821223311)',
      'TOTAL INVOICED: BDT 55,000.00 (Paid via BRAC Bank Wire)',
    ],
  },
  {
    id: 'EVD-035',
    txRef: 'VIT-TXN-011',
    category: 'payment_proof',
    fileName: 'EVD-035_VIT-TXN-011_brac_wire_advice.pdf',
    title: 'BRAC Bank Wire Advice PAY-VIT-9011 (Cold-Archive Demo Pointer)',
    issuedAt: '2026-12-17',
    lines: [
      'Payment Reference: PAY-VIT-9011   |   Invoice: INV-VIT-2026-011',
      'Remitter: Uttara MedCare Clinic',
      'AMOUNT SETTLED: BDT 55,000.00',
      'Storage Note: Integrity ledger simulates cold-tier UNAVAILABLE live bytes.',
    ],
  },
  {
    id: 'EVD-036',
    txRef: 'VIT-TXN-012',
    category: 'invoice',
    fileName: 'EVD-036_VIT-TXN-012_campus_wholesale_po.pdf',
    title: 'Wholesale Invoice INV-VIT-2026-012 — Banani Tech Campus Kits',
    issuedAt: '2026-12-19',
    lines: [
      'Invoice Number: INV-VIT-2026-012   |   Order Ref: ORD-VIT-9012',
      'Buyer: Banani Tech Campus (supply@bananicampus-example.com)',
      'Phone: +8801922334412',
      'Item: Annual Developer Notebooks, Pens & Printed Welcome Kits (200 Sets)',
      'TOTAL INVOICED: BDT 130,000.00',
    ],
  },
  {
    id: 'EVD-037',
    txRef: 'VIT-TXN-012',
    category: 'payment_proof',
    fileName: 'EVD-037_VIT-TXN-012_dbbl_deposit_slip.pdf',
    title: 'Dutch-Bangla Bank Remittance Confirmation PAY-VIT-9012',
    issuedAt: '2026-12-19',
    lines: [
      'Payment Reference: PAY-VIT-9012   |   Invoice: INV-VIT-2026-012',
      'Remitter: Banani Tech Campus',
      'AMOUNT SETTLED: BDT 130,000.00 (Verified)',
    ],
  },
  {
    id: 'EVD-038',
    txRef: 'VIT-TXN-012',
    category: 'waybill',
    fileName: 'EVD-038_VIT-TXN-012_paperfly_cargo_waybill.pdf',
    title: 'Paperfly Cargo Manifest TRK-PF-1012 (20 Cartons)',
    issuedAt: '2026-12-19',
    lines: [
      'Tracking Number: TRK-PF-1012   |   Order Ref: ORD-VIT-9012',
      'Consignment: 20 Cartons (18 arrived at campus; 2 cartons held at hub inspection)',
      'Linked Complaint: C-012 (Carrier delay escalation)',
    ],
  },
];

async function main() {
  const manifest = {
    generatedAt: new Date().toISOString(),
    evidenceFiles: {},
    redactedFiles: {},
    tamperedFiles: {},
    importFiles: {},
  };

  for (const spec of EVIDENCE_SPECS) {
    const bytes = await createWatermarkedPdf({
      title: spec.title,
      docId: spec.id,
      txRef: spec.txRef,
      category: spec.category,
      issuedAt: spec.issuedAt,
      metadataAuthor: spec.author,
      lines: spec.lines,
      redacted: false,
    });
    const filePath = path.join(EVIDENCE_DIR, spec.fileName);
    fs.writeFileSync(filePath, bytes);
    const digest = sha256Hex(bytes);
    manifest.evidenceFiles[spec.id] = {
      id: spec.id,
      fileName: spec.fileName,
      publicUrl: `/demo-assets/vittore/evidence/${spec.fileName}`,
      fileSizeBytes: bytes.length,
      sha256: digest,
      contentType: 'application/pdf',
    };

    if (spec.hasRedactedCopy) {
      const redFileName = spec.fileName.replace(/\.pdf$/i, '_REDACTED.pdf');
      const redBytes = await createWatermarkedPdf({
        title: `${spec.title} (Redacted)`,
        docId: `${spec.id}-RED`,
        txRef: spec.txRef,
        category: spec.category,
        issuedAt: spec.issuedAt,
        lines: spec.lines,
        redacted: true,
      });
      const rawLatin = Buffer.from(redBytes).toString('latin1');
      for (const token of spec.sensitiveTokensToVerifyAbsentInRedacted || []) {
        if (rawLatin.includes(token)) {
          throw new Error(`Redaction leak in ${redFileName}: token ${token} found in PDF bytes`);
        }
      }
      const redPath = path.join(REDACTED_DIR, redFileName);
      fs.writeFileSync(redPath, redBytes);
      manifest.redactedFiles[spec.id] = {
        id: `${spec.id}-RED`,
        originalEvidenceId: spec.id,
        fileName: redFileName,
        publicUrl: `/demo-assets/vittore/redacted/${redFileName}`,
        fileSizeBytes: redBytes.length,
        sha256: sha256Hex(redBytes),
        contentType: 'application/pdf',
      };
    }

    if (spec.createTamperedCopy) {
      const tamperedFileName = `${spec.id}-tampered-copy.pdf`;
      const tamperedLines = spec.lines.map((line) =>
        line.includes('Crate corner intact')
          ? 'Carrier Inspection Note: [ALTERED AFTER DISPATCH] Minor edge dent noted manually.'
          : line
      );
      const tamperedBytes = await createWatermarkedPdf({
        title: `${spec.title} — ALTERED COPY`,
        docId: `${spec.id}-TAMPERED`,
        txRef: spec.txRef,
        category: spec.category,
        issuedAt: spec.issuedAt,
        lines: tamperedLines,
        redacted: false,
        tamperedBanner: 'VITTORE DEMO — SEPARATE TAMPERED COPY FOR INTEGRITY MISMATCH TEST',
      });
      const tamperedPath = path.join(TAMPERED_DIR, tamperedFileName);
      fs.writeFileSync(tamperedPath, tamperedBytes);
      manifest.tamperedFiles[spec.id] = {
        id: `${spec.id}-TAMPERED`,
        originalEvidenceId: spec.id,
        fileName: tamperedFileName,
        publicUrl: `/demo-assets/vittore/tampered/${tamperedFileName}`,
        fileSizeBytes: tamperedBytes.length,
        sha256: sha256Hex(tamperedBytes),
        contentType: 'application/pdf',
      };
    }
  }

  // Generate CSV & TXT sample import/evidence files
  const ordersCsv = [
    '# VITTORE DEMO — FICTIONAL COMMERCIAL EXPORT (NOT REAL TRANSACTIONS)',
    'transaction_ref,order_ref,invoice_no,customer_name,email,phone,amount_bdt,payment_status,delivery_status',
    'VIT-TXN-001,ORD-VIT-9001,INV-VIT-2026-001,Farhan Ahmed,farhan.ahmed@example.com,+8801711223301,95000.00,paid,delivered',
    'VIT-TXN-002,ORD-VIT-9002,INV-VIT-2026-002,Samira Chowdhury,samira.chowdhury@example.com,+8801812334402,14500.00,paid,delivered',
    'VIT-TXN-003,ORD-VIT-9003,INV-VIT-2026-003,Rasheda Begum,rasheda.begum@example.com,+8801913445503,4200.00,partially_paid,delivered',
    'VIT-TXN-004,ORD-VIT-9004,INV-VIT-2026-004,Mehedi Hasan,mehedi.hasan@example.com,+8801614556604,6800.00,failed,not_applicable',
  ].join('\n');
  const csvPath = path.join(IMPORTS_DIR, 'vittore_sample_orders_import.csv');
  fs.writeFileSync(csvPath, ordersCsv, 'utf8');
  manifest.importFiles['vittore_sample_orders_import.csv'] = {
    fileName: 'vittore_sample_orders_import.csv',
    publicUrl: '/demo-assets/vittore/imports/vittore_sample_orders_import.csv',
    fileSizeBytes: Buffer.byteLength(ordersCsv, 'utf8'),
    sha256: sha256Hex(Buffer.from(ordersCsv, 'utf8')),
    contentType: 'text/csv',
  };

  const courierTxt = [
    'VITTORE DEMO — COURIER SETTLEMENT MANIFEST NOTE',
    'FICTIONAL RECORD — NOT A REAL COMMERCIAL DOCUMENT',
    'Origin: VITTORE Central Hub, Dhaka, Bangladesh',
    'Partner Couriers: Steadfast, Pathao, RedX, eCourier, Paperfly',
    'Tracking References: TRK-SF-1001, TRK-PT-1002, TRK-RX-1003, TRK-HF-1006, TRK-EC-1008, TRK-PF-1012',
  ].join('\n');
  const txtPath = path.join(IMPORTS_DIR, 'vittore_courier_dispatch_note.txt');
  fs.writeFileSync(txtPath, courierTxt, 'utf8');
  manifest.importFiles['vittore_courier_dispatch_note.txt'] = {
    fileName: 'vittore_courier_dispatch_note.txt',
    publicUrl: '/demo-assets/vittore/imports/vittore_courier_dispatch_note.txt',
    fileSizeBytes: Buffer.byteLength(courierTxt, 'utf8'),
    sha256: sha256Hex(Buffer.from(courierTxt, 'utf8')),
    contentType: 'text/plain',
  };

  const tsOutput = `// AUTO-GENERATED BY scripts/generate-vittore-demo-assets.mjs — DO NOT EDIT MANUALLY
export interface GeneratedDemoAssetMeta {
  id: string;
  fileName: string;
  publicUrl: string;
  fileSizeBytes: number;
  sha256: string;
  contentType: string;
  originalEvidenceId?: string;
}

export const GENERATED_EVIDENCE_ASSETS: Record<string, GeneratedDemoAssetMeta> = ${JSON.stringify(
    manifest.evidenceFiles,
    null,
    2
  )};

export const GENERATED_REDACTED_ASSETS: Record<string, GeneratedDemoAssetMeta> = ${JSON.stringify(
    manifest.redactedFiles,
    null,
    2
  )};

export const GENERATED_TAMPERED_ASSETS: Record<string, GeneratedDemoAssetMeta> = ${JSON.stringify(
    manifest.tamperedFiles,
    null,
    2
  )};

export const GENERATED_IMPORT_ASSETS: Record<string, Omit<GeneratedDemoAssetMeta, 'id'>> = ${JSON.stringify(
    manifest.importFiles,
    null,
    2
  )};
`;

  fs.writeFileSync(MANIFEST_TS_PATH, tsOutput, 'utf8');
  console.log(
    `Generated ${Object.keys(manifest.evidenceFiles).length} evidence PDFs, ${
      Object.keys(manifest.redactedFiles).length
    } redacted PDFs, ${Object.keys(manifest.tamperedFiles).length} tampered copy, ${
      Object.keys(manifest.importFiles).length
    } CSV/TXT imports.`
  );
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
