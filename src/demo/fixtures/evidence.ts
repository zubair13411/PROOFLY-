import type { EvidenceCategory, EvidenceIntegrityStatus, EvidenceRecord, EvidenceReviewStatus } from '../../types/evidence';
import { extractFileExtension } from '../../utils/evidenceValidation';
import { DEMO_WORKSPACE_ID } from '../demoRuntimeGuard';
import {
  GENERATED_EVIDENCE_ASSETS,
  GENERATED_REDACTED_ASSETS,
  GENERATED_TAMPERED_ASSETS,
} from './generatedAssetManifest';
import { VITTORE_TRANSACTIONS } from './transactions';

interface RawEvidenceMeta {
  id: string;
  txId: string;
  category: EvidenceCategory;
  description: string;
  documentDate: string;
  uploadedAt: string;
  uploadedBy: string;
  uploadedByName: string;
  reviewStatus: EvidenceReviewStatus;
  integrityStatus?: EvidenceIntegrityStatus;
}

const RAW_EVIDENCE_ITEMS: RawEvidenceMeta[] = [
  { id: 'EVD-001', txId: 'VIT-TXN-001', category: 'invoice', description: 'Tax invoice for ProBook 14 Workstation Laptop (Farhan Ahmed).', documentDate: '2026-11-28', uploadedAt: '2026-11-28T09:20:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-002', txId: 'VIT-TXN-001', category: 'payment_proof', description: 'bKash Merchant settlement receipt PAY-VIT-9001.', documentDate: '2026-11-28', uploadedAt: '2026-11-28T09:26:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-003', txId: 'VIT-TXN-001', category: 'waybill', description: 'Steadfast courier dispatch waybill TRK-SF-1001.', documentDate: '2026-11-29', uploadedAt: '2026-11-29T10:00:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-004', txId: 'VIT-TXN-001', category: 'delivery_confirmation', description: 'Signed OTP handover confirmation for TRK-SF-1001.', documentDate: '2026-11-30', uploadedAt: '2026-11-30T14:25:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },

  { id: 'EVD-005', txId: 'VIT-TXN-002', category: 'invoice', description: 'Tax invoice for AeroBuds ANC + MagSafe bundle.', documentDate: '2026-12-01', uploadedAt: '2026-12-01T10:15:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-006', txId: 'VIT-TXN-002', category: 'payment_proof', description: 'SSLCommerz card capture receipt PAY-VIT-9002.', documentDate: '2026-12-01', uploadedAt: '2026-12-01T10:18:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-007', txId: 'VIT-TXN-002', category: 'waybill', description: 'Pathao Express waybill TRK-PT-1002.', documentDate: '2026-12-02', uploadedAt: '2026-12-02T17:15:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-008', txId: 'VIT-TXN-002', category: 'customer_message', description: 'Customer dispute ticket C-001 transcript regarding missing magnetic ring.', documentDate: '2026-12-04', uploadedAt: '2026-12-04T16:40:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'pending_review' },

  { id: 'EVD-009', txId: 'VIT-TXN-003', category: 'invoice', description: 'Apparel tax invoice INV-VIT-2026-003 for BDT 4,200.00.', documentDate: '2026-12-03', uploadedAt: '2026-12-03T11:25:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },
  { id: 'EVD-010', txId: 'VIT-TXN-003', category: 'payment_proof', description: 'Nagad partial settlement receipt for BDT 4,000.00 (BDT 200 balance due).', documentDate: '2026-12-03', uploadedAt: '2026-12-03T11:32:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'pending_review' },
  { id: 'EVD-011', txId: 'VIT-TXN-003', category: 'delivery_confirmation', description: 'RedX signed delivery proof TRK-RX-1003.', documentDate: '2026-12-04', uploadedAt: '2026-12-04T12:12:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },

  { id: 'EVD-012', txId: 'VIT-TXN-004', category: 'invoice', description: 'Voided order invoice for Nordic Ceramic Dinnerware.', documentDate: '2026-12-05', uploadedAt: '2026-12-05T09:10:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'rejected' },
  { id: 'EVD-013', txId: 'VIT-TXN-004', category: 'payment_proof', description: 'Payment gateway HTTP 504 timeout log PAY-VIT-9004.', documentDate: '2026-12-05', uploadedAt: '2026-12-05T09:14:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },

  { id: 'EVD-014', txId: 'VIT-TXN-005', category: 'invoice', description: 'B2B wholesale tax invoice for Dhaka North Logistics Ltd.', documentDate: '2026-12-06', uploadedAt: '2026-12-06T08:45:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-015', txId: 'VIT-TXN-005', category: 'payment_proof', description: 'City Bank BEFTN settlement advice for BDT 124,000.00.', documentDate: '2026-12-06', uploadedAt: '2026-12-06T12:30:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-016', txId: 'VIT-TXN-005', category: 'delivery_confirmation', description: 'Signed VITTORE fleet van POD for 4 pallets.', documentDate: '2026-12-07', uploadedAt: '2026-12-07T11:40:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-017', txId: 'VIT-TXN-005', category: 'contract', description: 'Executed Q4 B2B Office Stationery Supply Agreement.', documentDate: '2026-11-25', uploadedAt: '2026-12-06T08:42:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },

  { id: 'EVD-018', txId: 'VIT-TXN-006', category: 'invoice', description: 'Tax invoice for Sylhet Teak Ergonomic Executive Desk.', documentDate: '2026-12-08', uploadedAt: '2026-12-08T10:05:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  {
    id: 'EVD-019',
    txId: 'VIT-TXN-006',
    category: 'waybill',
    description: 'Heavy freight waybill TRK-HF-1006 (tamper-check MISMATCH demonstration file).',
    documentDate: '2026-12-09',
    uploadedAt: '2026-12-09T09:15:00.000Z',
    uploadedBy: 'demo_uid_tariq',
    uploadedByName: 'Tariq Hasan',
    reviewStatus: 'pending_review',
    integrityStatus: 'hash_mismatch',
  },
  { id: 'EVD-020', txId: 'VIT-TXN-006', category: 'photo_proof', description: 'Transit scratch inspection report for desk front bevel.', documentDate: '2026-12-11', uploadedAt: '2026-12-11T11:45:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'verified' },
  { id: 'EVD-021', txId: 'VIT-TXN-006', category: 'customer_message', description: 'Customer escalation thread for replacement pickup.', documentDate: '2026-12-11', uploadedAt: '2026-12-11T12:15:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'verified' },

  { id: 'EVD-022', txId: 'VIT-TXN-007', category: 'invoice', description: 'Digital software license invoice for Crestline Studio BD.', documentDate: '2026-12-10', uploadedAt: '2026-12-10T11:35:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },
  { id: 'EVD-023', txId: 'VIT-TXN-007', category: 'receipt', description: 'SSLCommerz digital receipt PAY-VIT-9007.', documentDate: '2026-12-10', uploadedAt: '2026-12-10T11:38:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },
  { id: 'EVD-024', txId: 'VIT-TXN-007', category: 'contract', description: 'Software seat license agreement (5 seats active).', documentDate: '2026-12-10', uploadedAt: '2026-12-10T11:42:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },

  { id: 'EVD-025', txId: 'VIT-TXN-008', category: 'invoice', description: 'Artisanal grocery crates invoice INV-VIT-2026-008.', documentDate: '2026-12-12', uploadedAt: '2026-12-12T09:55:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },
  { id: 'EVD-026', txId: 'VIT-TXN-008', category: 'payment_proof', description: 'Nagad Merchant settlement PAY-VIT-9008.', documentDate: '2026-12-12', uploadedAt: '2026-12-12T10:02:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },
  { id: 'EVD-027', txId: 'VIT-TXN-008', category: 'delivery_confirmation', description: 'eCourier handover confirmation TRK-EC-1008.', documentDate: '2026-12-13', uploadedAt: '2026-12-13T16:10:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },

  { id: 'EVD-028', txId: 'VIT-TXN-009', category: 'invoice', description: 'Botanical Skincare gift box invoice INV-VIT-2026-009.', documentDate: '2026-12-14', uploadedAt: '2026-12-14T13:15:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-029', txId: 'VIT-TXN-009', category: 'refund_proof', description: 'bKash full refund voucher REF-VIT-9009 (BDT 8,700.00).', documentDate: '2026-12-16', uploadedAt: '2026-12-16T11:50:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'verified' },
  { id: 'EVD-030', txId: 'VIT-TXN-009', category: 'customer_message', description: 'Sealed gift return chat log from Maliha Kabir.', documentDate: '2026-12-15', uploadedAt: '2026-12-15T10:40:00.000Z', uploadedBy: 'demo_uid_nabila', uploadedByName: 'Nabila Rahman', reviewStatus: 'verified' },

  { id: 'EVD-031', txId: 'VIT-TXN-010', category: 'invoice', description: 'Proforma invoice INV-VIT-2026-010 for 4K Monitor & Keyboard.', documentDate: '2026-12-15', uploadedAt: '2026-12-15T15:30:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'pending_review' },
  { id: 'EVD-032', txId: 'VIT-TXN-010', category: 'payment_proof', description: '3DS authentication declined gateway log PAY-VIT-9010.', documentDate: '2026-12-15', uploadedAt: '2026-12-15T15:32:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },

  { id: 'EVD-033', txId: 'VIT-TXN-011', category: 'contract', description: 'Clinic POS Hardware & Calibration SOW-VIT-011.', documentDate: '2026-12-17', uploadedAt: '2026-12-17T09:45:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-034', txId: 'VIT-TXN-011', category: 'invoice', description: 'Service milestone invoice INV-VIT-2026-011.', documentDate: '2026-12-17', uploadedAt: '2026-12-17T09:48:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  {
    id: 'EVD-035',
    txId: 'VIT-TXN-011',
    category: 'payment_proof',
    description: 'BRAC Bank wire advice (archived cold-storage pointer simulating UNAVAILABLE live bytes).',
    documentDate: '2026-12-17',
    uploadedAt: '2026-12-17T12:15:00.000Z',
    uploadedBy: 'demo_uid_zubair',
    uploadedByName: 'Zubair (Founder & Owner)',
    reviewStatus: 'verified',
    integrityStatus: 'unavailable',
  },

  { id: 'EVD-036', txId: 'VIT-TXN-012', category: 'invoice', description: 'Wholesale PO & invoice for Banani Tech Campus welcome kits.', documentDate: '2026-12-19', uploadedAt: '2026-12-19T10:10:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-037', txId: 'VIT-TXN-012', category: 'payment_proof', description: 'Dutch-Bangla Bank remittance confirmation PAY-VIT-9012.', documentDate: '2026-12-19', uploadedAt: '2026-12-19T11:20:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
  { id: 'EVD-038', txId: 'VIT-TXN-012', category: 'waybill', description: 'Paperfly cargo manifest TRK-PF-1012 (18/20 cartons delivered).', documentDate: '2026-12-19', uploadedAt: '2026-12-19T14:55:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'pending_review' },

  { id: 'EVD-039', txId: 'VIT-TXN-001', category: 'photo_proof', description: 'Reception desk proof-of-delivery photo showing intact tamper-evident seal on ProBook 14 box (.jpg).', documentDate: '2026-11-30', uploadedAt: '2026-12-19T18:25:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-040', txId: 'VIT-TXN-006', category: 'photo_proof', description: 'Close-up quality inspection photo of minor transit scratch along Sylhet Teak desk front bevel (.png).', documentDate: '2026-12-11', uploadedAt: '2026-12-19T18:20:00.000Z', uploadedBy: 'demo_uid_ayesha', uploadedByName: 'Ayesha Karim', reviewStatus: 'verified' },
  { id: 'EVD-041', txId: 'VIT-TXN-008', category: 'photo_proof', description: 'Residential lobby handover photo showing two sealed artisanal grocery crates (.webp).', documentDate: '2026-12-13', uploadedAt: '2026-12-19T18:15:00.000Z', uploadedBy: 'demo_uid_tariq', uploadedByName: 'Tariq Hasan', reviewStatus: 'verified' },
  { id: 'EVD-042', txId: 'VIT-TXN-005', category: 'photo_proof', description: 'Warehouse loading bay dispatch photo of four shrink-wrapped B2B stationery pallets (.jpeg).', documentDate: '2026-12-07', uploadedAt: '2026-12-19T18:10:00.000Z', uploadedBy: 'demo_uid_zubair', uploadedByName: 'Zubair (Founder & Owner)', reviewStatus: 'verified' },
];

const txMap = new Map(VITTORE_TRANSACTIONS.map((tx) => [tx.id, tx]));

export const VITTORE_EVIDENCE_URL_MAP: Record<string, string> = {};

function buildEvidenceRecords(): EvidenceRecord[] {
  const records: EvidenceRecord[] = [];

  for (const item of RAW_EVIDENCE_ITEMS) {
    const asset = GENERATED_EVIDENCE_ASSETS[item.id];
    const tx = txMap.get(item.txId)!;
    const tamperedAsset = GENERATED_TAMPERED_ASSETS[item.id];

    // If EVD-019 has a tampered verification copy, keep the genuine original recorded SHA-256
    // while pointing live byte verification at the tampered copy URL so Web Crypto detects the mismatch.
    VITTORE_EVIDENCE_URL_MAP[item.id] =
      item.integrityStatus === 'unavailable'
        ? '__UNAVAILABLE_COLD_ARCHIVE__'
        : tamperedAsset
        ? tamperedAsset.publicUrl
        : asset.publicUrl;

    records.push({
      id: item.id,
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: asset.fileName,
      safeFileName: asset.fileName,
      storagePath: asset.publicUrl,
      fileSizeBytes: asset.fileSizeBytes,
      contentType: asset.contentType,
      fileExtension: extractFileExtension(asset.fileName) || 'pdf',
      category: item.category,
      description: item.description,
      documentDate: item.documentDate,
      referenceIdentifiers: {
        transactionId: tx.id,
        transactionReference: tx.transactionReference,
        orderReference: tx.orderReference,
        invoiceNumber: tx.invoiceNumber,
        paymentReference: tx.paymentReference,
        courierTrackingNumber: tx.courierTrackingNumber,
        customerReference: tx.customerReference,
        sellerReference: tx.sellerReference,
        customerName: tx.customerName,
        customerEmail: tx.customerEmail,
        customerPhone: tx.customerPhone,
        amountMinor: tx.totalAmountMinor,
        currency: tx.currency,
      },
      uploadedBy: item.uploadedBy,
      uploadedByName: item.uploadedByName,
      uploadedAt: item.uploadedAt,
      updatedAt: item.uploadedAt,
      updatedBy: item.uploadedBy,
      transactionIds: [item.txId],
      primaryTransactionId: item.txId,
      reviewStatus: item.reviewStatus,
      extractionStatus: 'completed',
      integrityStatus: item.integrityStatus ?? 'hash_matches',
      sha256: asset.sha256,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: item.uploadedAt,
      lastIntegrityCheckAt: item.integrityStatus === 'unavailable' ? '2026-12-19T18:00:00.000Z' : '2026-12-19T18:30:00.000Z',
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
      isRedactedDerivative: false,
      originalEvidenceId: null,
      redactionJobId: null,
      redactionVersion: null,
      redactionVerificationStatus: null,
      approvedDetectionCount: null,
      redactedAt: null,
      redactedBy: null,
    });
  }

  // Add pre-redacted derivatives stored in public/demo-assets/vittore/redacted/
  for (const [origId, redAsset] of Object.entries(GENERATED_REDACTED_ASSETS)) {
    const parent = records.find((r) => r.id === origId);
    if (!parent) continue;
    VITTORE_EVIDENCE_URL_MAP[redAsset.id] = redAsset.publicUrl;
    records.push({
      id: redAsset.id,
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: redAsset.fileName,
      safeFileName: redAsset.fileName,
      storagePath: redAsset.publicUrl,
      fileSizeBytes: redAsset.fileSizeBytes,
      contentType: 'application/pdf',
      fileExtension: 'pdf',
      category: parent.category,
      description: `Privacy-redacted derivative v1 of ${parent.originalFileName}. Sensitive PII removed.`,
      documentDate: parent.documentDate,
      referenceIdentifiers: {
        transactionId: parent.primaryTransactionId ?? undefined,
        transactionReference: parent.referenceIdentifiers?.transactionReference,
        orderReference: parent.referenceIdentifiers?.orderReference,
        invoiceNumber: parent.referenceIdentifiers?.invoiceNumber,
      },
      uploadedBy: 'demo_uid_ayesha',
      uploadedByName: 'Ayesha Karim',
      uploadedAt: '2026-12-18T14:00:00.000Z',
      updatedAt: '2026-12-18T14:00:00.000Z',
      updatedBy: 'demo_uid_ayesha',
      transactionIds: [...parent.transactionIds],
      primaryTransactionId: parent.primaryTransactionId,
      reviewStatus: 'verified',
      extractionStatus: 'completed',
      integrityStatus: 'hash_matches',
      sha256: redAsset.sha256,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-12-18T14:00:00.000Z',
      lastIntegrityCheckAt: '2026-12-19T18:30:00.000Z',
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
      isRedactedDerivative: true,
      originalEvidenceId: parent.id,
      redactionJobId: `RED-JOB-${origId}`,
      redactionVersion: 1,
      redactionVerificationStatus: 'verified_redacted',
      approvedDetectionCount: 4,
      redactedAt: '2026-12-18T14:00:00.000Z',
      redactedBy: 'demo_uid_ayesha',
    });
  }

  return records;
}

export const VITTORE_EVIDENCE: EvidenceRecord[] = buildEvidenceRecords();
