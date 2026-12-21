import type {
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
} from '../../types/redaction';
import { pureSha256Utf8Hex } from '../../utils/evidenceMerkleTree';
import { DEMO_WORKSPACE_ID } from '../demoRuntimeGuard';
import { VITTORE_EVIDENCE } from './evidence';
import { GENERATED_REDACTED_ASSETS } from './generatedAssetManifest';

const JOB_EVIDENCE_IDS = [
  'EVD-001',
  'EVD-005',
  'EVD-014',
  'EVD-022',
  'EVD-002',
  'EVD-003',
  'EVD-006',
  'EVD-008',
  'EVD-009',
  'EVD-018',
  'EVD-025',
  'EVD-028',
];

function buildRedactionFixtures(): {
  jobs: RedactionJobRecord[];
  detections: RedactionDetectionRecord[];
  audits: RedactionAuditRecord[];
} {
  const jobs: RedactionJobRecord[] = [];
  const detections: RedactionDetectionRecord[] = [];
  const audits: RedactionAuditRecord[] = [];

  for (let i = 0; i < JOB_EVIDENCE_IDS.length; i += 1) {
    const evId = JOB_EVIDENCE_IDS[i];
    const ev = VITTORE_EVIDENCE.find((item) => item.id === evId);
    if (!ev) continue;

    const jobId = `RED-JOB-${evId}`;
    const redAsset = GENERATED_REDACTED_ASSETS[evId];
    const isCompleted = Boolean(redAsset);
    const createdAt = `2026-12-${String(14 + (i % 5)).padStart(2, '0')}T10:${String((i * 7) % 60).padStart(2, '0')}:00.000Z`;
    const updatedAt = isCompleted ? '2026-12-18T14:00:00.000Z' : createdAt;

    const detSpecs: Array<{
      suffix: string;
      category: RedactionDetectionRecord['category'];
      subType: RedactionDetectionRecord['subType'];
      ruleId: string;
      ruleLabel: string;
      maskedPreview: string;
      validationStatus: RedactionDetectionRecord['validationStatus'];
      confidence: number;
      lineNumber: number;
      reviewStatus: RedactionDetectionRecord['reviewStatus'];
    }> = [
      {
        suffix: 'email',
        category: 'personal',
        subType: 'email',
        ruleId: 'PII_EMAIL',
        ruleLabel: 'Email Address',
        maskedPreview: 'c***@example.com',
        validationStatus: 'regex_matched',
        confidence: 98,
        lineNumber: 3,
        reviewStatus: isCompleted ? 'approved' : i % 2 === 0 ? 'approved' : 'pending_review',
      },
      {
        suffix: 'phone',
        category: 'personal',
        subType: 'phone',
        ruleId: 'PII_BD_PHONE',
        ruleLabel: 'Bangladesh Mobile Phone',
        maskedPreview: '+88017*****01',
        validationStatus: 'bd_phone_valid',
        confidence: 97,
        lineNumber: 4,
        reviewStatus: isCompleted ? 'approved' : 'pending_review',
      },
      {
        suffix: 'wallet_or_card',
        category: 'financial',
        subType: i % 2 === 0 ? 'card_number' : 'mfs_wallet',
        ruleId: i % 2 === 0 ? 'FIN_CARD_LUHN' : 'FIN_MFS_WALLET',
        ruleLabel: i % 2 === 0 ? 'Payment Card Reference' : 'Mobile Financial Wallet',
        maskedPreview: i % 2 === 0 ? '4111 **** **** 1111' : '0171****301',
        validationStatus: i % 2 === 0 ? 'luhn_valid' : 'bd_phone_valid',
        confidence: 94,
        lineNumber: 7,
        reviewStatus: isCompleted ? 'approved' : 'pending_review',
      },
      {
        suffix: 'nid_or_ref',
        category: i === 0 ? 'business' : 'personal',
        subType: i === 0 ? 'confidential_id' : 'national_id',
        ruleId: i === 0 ? 'BIZ_SECRET_REF' : 'PII_BD_NID',
        ruleLabel: i === 0 ? 'Internal Cost Reference' : 'National ID Pattern',
        maskedPreview: i === 0 ? 'SECRET-***-101' : '1991*********876',
        validationStatus: i === 0 ? 'context_matched' : 'bd_nid_format_valid',
        confidence: 92,
        lineNumber: 8,
        reviewStatus: isCompleted ? 'approved' : 'rejected',
      },
    ];

    const jobDetections: RedactionDetectionRecord[] = detSpecs.map((d, idx) => ({
      id: `DET-${evId}-${idx + 1}`,
      jobId,
      workspaceId: DEMO_WORKSPACE_ID,
      evidenceId: evId,
      category: d.category,
      subType: d.subType,
      ruleId: d.ruleId,
      ruleLabel: d.ruleLabel,
      detectionMethod: 'pattern',
      maskedPreview: d.maskedPreview,
      matchSha256: pureSha256Utf8Hex(`${evId}:${d.suffix}`),
      pageNumber: 1,
      bbox: { x: 0.08, y: 0.25 + idx * 0.07, width: 0.45, height: 0.035 },
      startOffset: idx * 32,
      endOffset: idx * 32 + 18,
      lineNumber: d.lineNumber,
      confidence: d.confidence,
      validationStatus: d.validationStatus,
      suggestedAction: d.reviewStatus === 'rejected' ? 'review_optional' : 'redact_recommended',
      explanation: `Detected ${d.ruleLabel} on page 1 line ${d.lineNumber} of ${ev.originalFileName}.`,
      reviewStatus: d.reviewStatus,
      reviewedBy: d.reviewStatus !== 'pending_review' ? 'demo_uid_ayesha' : null,
      reviewedAt: d.reviewStatus !== 'pending_review' ? updatedAt : null,
      createdAt,
      updatedAt,
    }));

    detections.push(...jobDetections);

    const categoryCounts = {
      personal: jobDetections.filter((d) => d.category === 'personal').length,
      financial: jobDetections.filter((d) => d.category === 'financial').length,
      business: jobDetections.filter((d) => d.category === 'business').length,
      custom: jobDetections.filter((d) => d.category === 'custom').length,
      total: jobDetections.length,
    };

    const reviewCounts = {
      pending: jobDetections.filter((d) => d.reviewStatus === 'pending_review').length,
      approved: jobDetections.filter((d) => d.reviewStatus === 'approved').length,
      rejected: jobDetections.filter((d) => d.reviewStatus === 'rejected').length,
      manual: jobDetections.filter((d) => d.reviewStatus === 'manually_added').length,
    };

    jobs.push({
      id: jobId,
      workspaceId: DEMO_WORKSPACE_ID,
      evidenceId: evId,
      originalFileName: ev.originalFileName,
      originalContentType: ev.contentType,
      originalFileExtension: ev.fileExtension,
      originalFileSizeBytes: ev.fileSizeBytes,
      originalSha256: ev.sha256,
      status: isCompleted ? 'completed' : reviewCounts.approved > 0 ? 'in_review' : 'scanned',
      scanCompleteness: 'complete',
      ocrStatus: 'not_needed',
      pageCount: 1,
      pages: [
        {
          pageNumber: 1,
          width: 612,
          height: 792,
          extractionMethod: 'pdf_text_layer',
          textCharCount: 410,
          hasRasterImages: false,
          isScannedImageOnly: false,
          ocrConfidence: null,
          warning: null,
        },
      ],
      warnings: [],
      limitations: [
        'Redacted derivative creates a clean new PDF without modifying or overwriting the sealed original record.',
      ],
      categoryCounts,
      reviewCounts,
      enabledCategories: ['personal', 'financial', 'business'],
      customRulesCount: 0,
      confirmedBy: isCompleted ? 'demo_uid_ayesha' : null,
      confirmedByName: isCompleted ? 'Ayesha Karim' : null,
      confirmedAt: isCompleted ? updatedAt : null,
      derivedEvidenceId: redAsset ? redAsset.id : null,
      derivedStoragePath: redAsset ? redAsset.publicUrl : null,
      derivedFileName: redAsset ? redAsset.fileName : null,
      derivedFileSizeBytes: redAsset ? redAsset.fileSizeBytes : null,
      derivedSha256: redAsset ? redAsset.sha256 : null,
      redactionVersion: redAsset ? 1 : null,
      verificationStatus: isCompleted ? 'verified_redacted' : 'pending',
      verificationSummary: isCompleted
        ? 'Verified clean: all approved customer PII, metadata fields, and internal refs absent from derivative PDF bytes.'
        : 'Awaiting human review confirmation prior to derivative export.',
      strippedMetadataFields: isCompleted ? ['Title', 'Author', 'Subject', 'Keywords'] : [],
      failureReason: null,
      createdBy: 'demo_uid_ayesha',
      createdByName: 'Ayesha Karim',
      createdAt,
      updatedAt,
    });

    audits.push({
      id: `REDAUD-${evId}-SCAN`,
      workspaceId: DEMO_WORKSPACE_ID,
      jobId,
      evidenceId: evId,
      action: 'scan_completed',
      actorUid: 'demo_uid_ayesha',
      actorName: 'Ayesha Karim',
      actorRole: 'manager',
      summary: `Scanned ${ev.originalFileName}; identified ${jobDetections.length} candidate sensitive fields.`,
      counts: {
        totalDetections: jobDetections.length,
        approvedCount: reviewCounts.approved,
        rejectedCount: reviewCounts.rejected,
        manualCount: 0,
      },
      originalSha256: ev.sha256,
      createdAt,
    });

    if (isCompleted && redAsset) {
      audits.push({
        id: `REDAUD-${evId}-GEN`,
        workspaceId: DEMO_WORKSPACE_ID,
        jobId,
        evidenceId: evId,
        derivedEvidenceId: redAsset.id,
        action: 'derivative_generated',
        actorUid: 'demo_uid_ayesha',
        actorName: 'Ayesha Karim',
        actorRole: 'manager',
        summary: `Generated verified redacted PDF ${redAsset.fileName} with stripped metadata and 0 byte leaks.`,
        counts: {
          totalDetections: jobDetections.length,
          approvedCount: reviewCounts.approved,
          rejectedCount: reviewCounts.rejected,
          manualCount: 0,
        },
        verificationStatus: 'verified_redacted',
        originalSha256: ev.sha256,
        derivedSha256: redAsset.sha256,
        createdAt: updatedAt,
      });
    }
  }

  return { jobs, detections, audits };
}

const BUILT = buildRedactionFixtures();
export const VITTORE_REDACTION_JOBS = BUILT.jobs;
export const VITTORE_REDACTION_DETECTIONS = BUILT.detections;
export const VITTORE_REDACTION_AUDITS = BUILT.audits;
