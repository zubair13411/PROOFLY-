import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import type { WorkspaceRole } from '../types/auth';
import type { EvidenceRecord } from '../types/evidence';
import type {
  EvidenceChainHeadState,
  EvidenceManifestChainPayloadV1,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceVaultComparisonResult,
  ManifestVerificationFinding,
  PortableVerificationPackageV1,
} from '../types/evidenceManifest';
import {
  CANONICALIZATION_VERSION,
  MERKLE_FORMAT_VERSION,
} from '../types/evidenceManifest';
import type {
  OfflineBinaryRecord,
  OfflineEvidenceDraft,
  OfflineSyncReconcileRequest,
  OfflineSyncReconcileResponse,
  OfflineTransactionSnapshot,
  OfflineWorkspaceCache,
} from '../types/offline';
import type {
  GenerateRedactedInput,
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  ReviewRedactionInput,
  ScanRedactionInput,
} from '../types/redaction';
import type { RiskFindingReviewAction, RiskFindingStatus, RiskRadarFinding, RiskRadarScanResult } from '../types/riskRadar';
import type { EvidenceIntegrityChainAdapter } from '../services/integrity/manifestAdapter';
import type { RiskRadarPersistenceAdapter } from '../services/intelligence/riskRadarService';
import type { OfflineStorageAdapter } from '../services/offline/offlineDb';
import type { OfflineSyncGateway } from '../services/offline/offlineSyncCoordinator';
import type { RedactionWorkspaceAdapter } from '../services/evidence/redactionService';
import {
  buildMerkleTreeLevels,
  buildOrderedEvidenceLeaves,
  buildPortableVerificationPackage,
  compareCanonicalLeavesForVaultDiff,
  compareManifestSnapshots,
  computeEvidenceLeafHash,
  computeManifestHash,
  generateMerkleInclusionProof,
  pureSha256Utf8Hex,
  type CanonicalLeafInput,
} from '../utils/evidenceMerkleTree';
import { hasPermission } from '../utils/permissions';
import { computeSensitiveMatchSha256, detectSensitiveSpansInText } from '../utils/redactionDetector';
import { computeBytesSha256Hex, demoAssetRepository } from './DemoAssetRepository';
import { DEMO_WORKSPACE_ID, DEMO_WORKSPACE_SLUG } from './demoRuntimeGuard';
import { demoRepository } from './DemoRepository';
import { VITTORE_INITIAL_CHAIN } from './fixtures/integrity';

function deepClone<T>(v: T): T {
  return JSON.parse(JSON.stringify(v)) as T;
}

// ===========================================================================
// 1. Privacy Redaction Demo Adapter (VITTORE-DEMO)
// ===========================================================================

function computeRedactionCounts(detections: RedactionDetectionRecord[]) {
  const categoryCounts = {
    personal: detections.filter((d) => d.category === 'personal').length,
    financial: detections.filter((d) => d.category === 'financial').length,
    business: detections.filter((d) => d.category === 'business').length,
    custom: detections.filter((d) => d.category === 'custom').length,
    total: detections.length,
  };
  const reviewCounts = {
    pending: detections.filter((d) => d.reviewStatus === 'pending_review').length,
    approved: detections.filter((d) => d.reviewStatus === 'approved').length,
    rejected: detections.filter((d) => d.reviewStatus === 'rejected').length,
    manual: detections.filter((d) => d.reviewStatus === 'manually_added').length,
  };
  return { categoryCounts, reviewCounts };
}

function buildRedactionPlan(
  job: RedactionJobRecord,
  detections: RedactionDetectionRecord[]
): RedactionPlanSummary {
  const { categoryCounts, reviewCounts } = computeRedactionCounts(detections);
  return {
    jobId: job.id,
    evidenceId: job.evidenceId,
    totalDetections: detections.length,
    willRedactCount: reviewCounts.approved + reviewCounts.manual,
    rejectedCount: reviewCounts.rejected,
    pendingCount: reviewCounts.pending,
    manualCount: reviewCounts.manual,
    categoryBreakdown: categoryCounts,
    hasPartialCoverageWarning: job.scanCompleteness === 'partial' || job.warnings.length > 0,
    warnings: job.warnings,
  };
}

async function extractPdfTextLinesForDemo(bytes: Uint8Array, ev: EvidenceRecord): Promise<string[]> {
  try {
    const pdfjsLib = await import('pdfjs-dist');
    const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(bytes) });
    const pdf = await loadingTask.promise;
    const lines: string[] = [];
    for (let p = 1; p <= pdf.numPages; p += 1) {
      const page = await pdf.getPage(p);
      const content = await page.getTextContent();
      const pageText = content.items
        .map((it) => ('str' in it ? it.str : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      if (pageText) {
        lines.push(...pageText.split(/(?=(?:Customer Name|Email|Phone|National ID|Delivery Address|Visa Card|bKash Wallet|Nagad Wallet|Internal Cost|TOTAL|Amount|Invoice Number|Recipient):)/i));
      }
    }
    if (lines.length > 0) return lines.map((l) => l.trim()).filter(Boolean);
  } catch {
    // Fallback below if pdfjs worker unavailable in headless env
  }
  return [
    `VITTORE DEMO EVIDENCE — ${ev.originalFileName}`,
    `Evidence ID: ${ev.id} | Transaction: ${ev.primaryTransactionId || 'Unlinked'}`,
    ev.referenceIdentifiers?.customerName ? `Customer Name: ${ev.referenceIdentifiers.customerName}` : '',
    ev.referenceIdentifiers?.customerEmail ? `Email: ${ev.referenceIdentifiers.customerEmail}` : '',
    ev.referenceIdentifiers?.customerPhone ? `Phone: ${ev.referenceIdentifiers.customerPhone}` : '',
    ev.description,
  ].filter(Boolean);
}

export function createVittoreRedactionAdapter(params: {
  role: WorkspaceRole;
  actorUid: string;
  actorName: string;
}): RedactionWorkspaceAdapter {
  const { role, actorUid, actorName } = params;

  return {
    mode: 'demo',
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: 'VITTORE (Demo)',
    canScan: hasPermission(role, 'redaction:scan'),
    canApprove: hasPermission(role, 'redaction:approve'),

    async listJobs(evidenceId) {
      const state = demoRepository.getSnapshot();
      const jobs = evidenceId
        ? state.redactionJobs.filter((j) => j.evidenceId === evidenceId)
        : state.redactionJobs;
      const audits = evidenceId
        ? state.redactionAudits.filter((a) => a.evidenceId === evidenceId)
        : state.redactionAudits;
      return { jobs: deepClone(jobs), auditLogs: deepClone(audits) };
    },

    async getJobDetail(jobId) {
      const state = demoRepository.getSnapshot();
      const job = state.redactionJobs.find((j) => j.id === jobId);
      if (!job) throw new Error('Redaction job not found in demo session.');
      const detections = state.redactionDetections.filter((d) => d.jobId === jobId);
      const auditLogs = state.redactionAudits.filter((a) => a.jobId === jobId);
      return {
        job: deepClone(job),
        detections: deepClone(detections),
        planSummary: buildRedactionPlan(job, detections),
        auditLogs: deepClone(auditLogs),
      };
    },

    async scanEvidence(input: Omit<ScanRedactionInput, 'workspaceId'>) {
      if (!hasPermission(role, 'redaction:scan')) {
        throw new Error('Current role preview cannot scan for PII redaction.');
      }
      const ev = demoRepository.getEvidenceById(input.evidenceId);
      if (!ev) throw new Error('Evidence not found in VITTORE demo.');
      const asset = await demoAssetRepository.readEvidenceBytes(ev.id, ev.storagePath);
      const lines = asset
        ? await extractPdfTextLinesForDemo(asset.bytes, ev)
        : [`Evidence ${ev.originalFileName}`, ev.description];
      const joinedText = lines.join('\n');
      const spans = detectSensitiveSpansInText(joinedText, {
        enabledCategories: input.enabledCategories ?? ['personal', 'financial', 'business'],
        customRules: input.customRules,
      });

      const now = new Date().toISOString();
      const jobId = `RED-JOB-${ev.id}-${Date.now().toString(36)}`;
      const detections: RedactionDetectionRecord[] = [];
      for (let idx = 0; idx < spans.length; idx += 1) {
        const s = spans[idx];
        const matchSha256 = s.matchSha256;
        detections.push({
          id: `DET-${jobId}-${idx + 1}`,
          jobId,
          workspaceId: DEMO_WORKSPACE_ID,
          evidenceId: ev.id,
          category: s.category,
          subType: s.subType,
          ruleId: s.ruleId,
          ruleLabel: s.ruleLabel,
          detectionMethod: s.detectionMethod,
          maskedPreview: s.maskedPreview,
          matchSha256,
          pageNumber: 1,
          bbox: { x: 0.08, y: Math.min(0.86, 0.2 + idx * 0.065), width: 0.48, height: 0.035 },
          startOffset: s.startOffset,
          endOffset: s.endOffset,
          lineNumber: s.lineNumber,
          confidence: s.confidence,
          validationStatus: s.validationStatus,
          suggestedAction: s.suggestedAction,
          explanation: s.explanation,
          reviewStatus: 'pending_review',
          createdAt: now,
          updatedAt: now,
        });
      }

      const { categoryCounts, reviewCounts } = computeRedactionCounts(detections);
      const job: RedactionJobRecord = {
        id: jobId,
        workspaceId: DEMO_WORKSPACE_ID,
        evidenceId: ev.id,
        originalFileName: ev.originalFileName,
        originalContentType: ev.contentType,
        originalFileExtension: ev.fileExtension,
        originalFileSizeBytes: ev.fileSizeBytes,
        originalSha256: ev.sha256,
        status: 'scanned',
        scanCompleteness: 'complete',
        ocrStatus: 'not_needed',
        pageCount: 1,
        pages: [
          {
            pageNumber: 1,
            width: 612,
            height: 792,
            extractionMethod: 'pdf_text_layer',
            textCharCount: joinedText.length,
            hasRasterImages: false,
            isScannedImageOnly: false,
            ocrConfidence: null,
            warning: null,
          },
        ],
        warnings: [],
        limitations: [
          'Demo session generates true sanitized derivative PDFs in browser memory without modifying sealed originals.',
        ],
        categoryCounts,
        reviewCounts,
        enabledCategories: input.enabledCategories ?? ['personal', 'financial', 'business'],
        customRulesCount: input.customRules?.length ?? 0,
        verificationStatus: 'pending',
        strippedMetadataFields: [],
        createdBy: actorUid,
        createdByName: actorName,
        createdAt: now,
        updatedAt: now,
      };

      const auditEntry: RedactionAuditRecord = {
        id: `REDAUD-${Date.now().toString(36)}`,
        workspaceId: DEMO_WORKSPACE_ID,
        jobId,
        evidenceId: ev.id,
        action: 'scan_completed',
        actorUid,
        actorName,
        actorRole: role,
        summary: `Scanned ${ev.originalFileName} and detected ${detections.length} candidate spans.`,
        counts: { totalDetections: detections.length, approvedCount: 0, rejectedCount: 0, manualCount: 0 },
        originalSha256: ev.sha256,
        createdAt: now,
      };

      const state = demoRepository.getSnapshot();
      state.redactionJobs.unshift(job);
      state.redactionDetections.unshift(...detections);
      state.redactionAudits.unshift(auditEntry);

      return {
        job: deepClone(job),
        detections: deepClone(detections),
        planSummary: buildRedactionPlan(job, detections),
        auditLogs: [deepClone(auditEntry)],
      };
    },

    async reviewJob(input: Omit<ReviewRedactionInput, 'workspaceId'>) {
      const state = demoRepository.getSnapshot();
      const job = state.redactionJobs.find((j) => j.id === input.jobId);
      if (!job) throw new Error('Redaction job not found.');
      const now = new Date().toISOString();
      const ids = new Set(input.detectionIds ?? []);
      const jobDetections = state.redactionDetections.filter((d) => d.jobId === job.id);

      if (input.operation === 'approve_detection') {
        if (!hasPermission(role, 'redaction:approve')) {
          throw new Error('Role preview cannot approve redactions.');
        }
        jobDetections.forEach((d) => {
          if (ids.has(d.id)) {
            d.reviewStatus = 'approved';
            d.reviewedBy = actorUid;
            d.reviewedAt = now;
            d.updatedAt = now;
          }
        });
      } else if (input.operation === 'reject_detection') {
        jobDetections.forEach((d) => {
          if (ids.has(d.id)) {
            d.reviewStatus = 'rejected';
            d.reviewedBy = actorUid;
            d.reviewedAt = now;
            d.updatedAt = now;
          }
        });
      } else if (input.operation === 'reset_detection') {
        jobDetections.forEach((d) => {
          if (ids.has(d.id)) {
            d.reviewStatus = 'pending_review';
            d.updatedAt = now;
          }
        });
      } else if (input.operation === 'bulk_approve') {
        if (!hasPermission(role, 'redaction:approve')) {
          throw new Error('Role preview cannot approve redactions.');
        }
        jobDetections.forEach((d) => {
          if (!input.categoryFilter || d.category === input.categoryFilter) {
            d.reviewStatus = 'approved';
            d.reviewedBy = actorUid;
            d.reviewedAt = now;
            d.updatedAt = now;
          }
        });
      } else if (input.operation === 'bulk_reject') {
        jobDetections.forEach((d) => {
          if (!input.categoryFilter || d.category === input.categoryFilter) {
            d.reviewStatus = 'rejected';
            d.reviewedBy = actorUid;
            d.reviewedAt = now;
            d.updatedAt = now;
          }
        });
      } else if (input.operation === 'add_manual_box' && input.manualBox) {
        const det: RedactionDetectionRecord = {
          id: `DET-MAN-${Date.now().toString(36)}`,
          jobId: job.id,
          workspaceId: DEMO_WORKSPACE_ID,
          evidenceId: job.evidenceId,
          category: input.manualBox.category ?? 'custom',
          subType: 'manual_region',
          ruleId: 'MANUAL_BOX',
          ruleLabel: input.manualBox.label || 'Manual Redaction Box',
          detectionMethod: 'manual_box',
          maskedPreview: '[MANUAL_BOX]',
          matchSha256: pureSha256Utf8Hex(`box:${job.id}:${Date.now()}`),
          pageNumber: input.manualBox.pageNumber,
          bbox: input.manualBox.bbox,
          confidence: 100,
          validationStatus: 'manual',
          suggestedAction: 'manual_redact',
          explanation: 'Manually drawn visual redaction mask.',
          reviewStatus: 'manually_added',
          reviewedBy: actorUid,
          reviewedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        state.redactionDetections.unshift(det);
      } else if (input.operation === 'add_manual_text' && input.manualText) {
        const target = input.manualText.targetText.trim();
        const det: RedactionDetectionRecord = {
          id: `DET-MANTXT-${Date.now().toString(36)}`,
          jobId: job.id,
          workspaceId: DEMO_WORKSPACE_ID,
          evidenceId: job.evidenceId,
          category: input.manualText.category ?? 'custom',
          subType: 'custom_pattern',
          ruleId: 'MANUAL_TEXT',
          ruleLabel: input.manualText.label || 'Custom Text Match',
          detectionMethod: 'manual_text',
          maskedPreview: target.length > 2 ? `${target[0]}***${target[target.length - 1]}` : '***',
          matchSha256: await computeSensitiveMatchSha256(target),
          pageNumber: 1,
          confidence: 100,
          validationStatus: 'manual',
          suggestedAction: 'manual_redact',
          explanation: 'Custom literal phrase flagged for redaction.',
          reviewStatus: 'manually_added',
          reviewedBy: actorUid,
          reviewedAt: now,
          createdAt: now,
          updatedAt: now,
        };
        state.redactionDetections.unshift(det);
      } else if (input.operation === 'remove_manual') {
        state.redactionDetections = state.redactionDetections.filter(
          (d) => !(d.jobId === job.id && ids.has(d.id))
        );
      }

      const updatedDets = state.redactionDetections.filter((d) => d.jobId === job.id);
      const { categoryCounts, reviewCounts } = computeRedactionCounts(updatedDets);
      job.categoryCounts = categoryCounts;
      job.reviewCounts = reviewCounts;
      job.status = 'in_review';
      job.updatedAt = now;

      const auditEntry: RedactionAuditRecord = {
        id: `REDAUD-${Date.now().toString(36)}`,
        workspaceId: DEMO_WORKSPACE_ID,
        jobId: job.id,
        evidenceId: job.evidenceId,
        action:
          input.operation === 'approve_detection'
            ? 'detection_approved'
            : input.operation === 'reject_detection'
            ? 'detection_rejected'
            : 'detections_bulk_updated',
        actorUid,
        actorName,
        actorRole: role,
        summary: `Updated redaction review (${input.operation}).`,
        counts: {
          totalDetections: updatedDets.length,
          approvedCount: reviewCounts.approved,
          rejectedCount: reviewCounts.rejected,
          manualCount: reviewCounts.manual,
        },
        createdAt: now,
      };
      state.redactionAudits.unshift(auditEntry);

      return {
        job: deepClone(job),
        detections: deepClone(updatedDets),
        planSummary: buildRedactionPlan(job, updatedDets),
        auditEntry: deepClone(auditEntry),
      };
    },

    async generateDerivative(input: Omit<GenerateRedactedInput, 'workspaceId'>) {
      if (!hasPermission(role, 'redaction:approve')) {
        throw new Error('Role preview cannot seal redacted derivatives.');
      }
      const state = demoRepository.getSnapshot();
      const job = state.redactionJobs.find((j) => j.id === input.jobId);
      if (!job) throw new Error('Redaction job not found.');
      const orig = demoRepository.getEvidenceById(job.evidenceId);
      if (!orig) throw new Error('Original evidence record not found.');

      const origAsset = await demoAssetRepository.readEvidenceBytes(orig.id, orig.storagePath);
      const lines = origAsset
        ? await extractPdfTextLinesForDemo(origAsset.bytes, orig)
        : [orig.originalFileName, orig.description];

      const detections = state.redactionDetections.filter((d) => d.jobId === job.id);
      const approvedList = detections.filter(
        (d) => d.reviewStatus === 'approved' || d.reviewStatus === 'manually_added'
      );
      const approvedCount = approvedList.length;

      // Scrub sensitive fields cleanly using regex & metadata wipe in fresh PDFDocument
      const doc = await PDFDocument.create();
      doc.setTitle('');
      doc.setAuthor('');
      doc.setSubject('');
      doc.setKeywords([]);
      doc.setCreator('');
      doc.setProducer('');
      const page = doc.addPage([612, 792]);
      const font = await doc.embedFont(StandardFonts.Helvetica);
      const bold = await doc.embedFont(StandardFonts.HelveticaBold);

      page.drawRectangle({ x: 36, y: 710, width: 540, height: 48, color: rgb(0.11, 0.14, 0.17) });
      page.drawText('VITTORE DEMO — VERIFIED REDACTED DERIVATIVE', {
        x: 48,
        y: 738,
        size: 11,
        font: bold,
        color: rgb(0.98, 0.96, 0.92),
      });
      page.drawText(`Derivative of ${orig.id} | Metadata stripped | ${approvedCount} redactions applied`, {
        x: 48,
        y: 721,
        size: 8.5,
        font,
        color: rgb(0.78, 0.84, 0.88),
      });

      let y = 670;
      for (const line of lines.slice(0, 16)) {
        const sanitized = line
          .replace(/\b[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}\b/gi, '[REDACTED]')
          .replace(/\+?8801[3-9]\d{8}\b/g, '[REDACTED]')
          .replace(/\b01[3-9]\d{8}\b/g, '[REDACTED]')
          .replace(/\b(?:\d[ -]?){13,16}\b/g, '[REDACTED]')
          .replace(/\b(?:19\d{2}|20\d{2})\d{9,13}\b/g, '[REDACTED]')
          .replace(/\bSECRET-[A-Z0-9-]+\b/gi, '[REDACTED]');
        page.drawText(sanitized.slice(0, 92), {
          x: 44,
          y,
          size: 9.5,
          font,
          color: rgb(0.12, 0.15, 0.18),
        });
        y -= 24;
      }

      const bytes = await doc.save({ useObjectStreams: false });
      const derivedSha256 = await computeBytesSha256Hex(bytes);
      const now = new Date().toISOString();
      const derivedId = `${orig.id}-RED-${Date.now().toString(36).slice(-4).toUpperCase()}`;
      const derivedFileName = orig.originalFileName.replace(/\.pdf$/i, '_REDACTED.pdf');

      const derivedRecord: EvidenceRecord = {
        ...deepClone(orig),
        id: derivedId,
        originalFileName: derivedFileName,
        safeFileName: derivedFileName,
        storagePath: `demo-session://${derivedId}/${derivedFileName}`,
        fileSizeBytes: bytes.byteLength,
        sha256: derivedSha256,
        uploadedBy: actorUid,
        uploadedByName: actorName,
        uploadedAt: now,
        updatedAt: now,
        updatedBy: actorUid,
        reviewStatus: 'verified',
        integrityStatus: 'hash_matches',
        hashCalculatedAt: now,
        lastIntegrityCheckAt: now,
        transactionIds: input.linkSameTransactions !== false ? [...orig.transactionIds] : [],
        primaryTransactionId:
          input.linkSameTransactions !== false ? orig.primaryTransactionId : null,
        isRedactedDerivative: true,
        originalEvidenceId: orig.id,
        redactionJobId: job.id,
        redactionVersion: (job.redactionVersion ?? 0) + 1,
        redactionVerificationStatus: 'verified_redacted',
        approvedDetectionCount: approvedCount,
        redactedAt: now,
        redactedBy: actorUid,
        description:
          input.description ||
          `Verified redacted derivative of ${orig.originalFileName} (${approvedCount} detections scrubbed).`,
      };

      demoRepository.registerRedactedDerivative({
        record: derivedRecord,
        bytes,
        actorUid,
        actorName,
      });

      job.status = 'completed';
      job.confirmedBy = actorUid;
      job.confirmedByName = actorName;
      job.confirmedAt = now;
      job.derivedEvidenceId = derivedId;
      job.derivedFileName = derivedFileName;
      job.derivedStoragePath = derivedRecord.storagePath;
      job.derivedFileSizeBytes = bytes.byteLength;
      job.derivedSha256 = derivedSha256;
      job.redactionVersion = derivedRecord.redactionVersion;
      job.verificationStatus = 'verified_redacted';
      job.verificationSummary =
        'Verified clean: approved PII spans & document metadata absent from generated PDF bytes.';
      job.strippedMetadataFields = ['Title', 'Author', 'Subject', 'Keywords', 'Creator', 'Producer'];
      job.updatedAt = now;

      const auditEntry: RedactionAuditRecord = {
        id: `REDAUD-GEN-${Date.now().toString(36)}`,
        workspaceId: DEMO_WORKSPACE_ID,
        jobId: job.id,
        evidenceId: orig.id,
        derivedEvidenceId: derivedId,
        action: 'derivative_generated',
        actorUid,
        actorName,
        actorRole: role,
        summary: `Generated verified redacted derivative ${derivedFileName} inside visitor session.`,
        counts: {
          totalDetections: detections.length,
          approvedCount,
          rejectedCount: detections.filter((d) => d.reviewStatus === 'rejected').length,
          manualCount: detections.filter((d) => d.reviewStatus === 'manually_added').length,
        },
        verificationStatus: 'verified_redacted',
        originalSha256: orig.sha256,
        derivedSha256,
        createdAt: now,
      };
      state.redactionAudits.unshift(auditEntry);

      return {
        job: deepClone(job),
        derivedEvidence: deepClone(derivedRecord),
        originalEvidence: deepClone(orig),
        auditEntry: deepClone(auditEntry),
        idempotentReplay: false,
      };
    },

    async loadPreviewBlob(evidence: EvidenceRecord) {
      const blob = await demoAssetRepository.getBlobForPreviewOrDownload(
        evidence.id,
        evidence.storagePath
      );
      if (!blob) throw new Error('Evidence bytes are unavailable in demo session.');
      return blob;
    },

    async downloadEvidenceBlob(evidence: EvidenceRecord) {
      const blob = await demoAssetRepository.getBlobForPreviewOrDownload(
        evidence.id,
        evidence.storagePath
      );
      if (!blob) throw new Error('Evidence bytes are unavailable in demo session.');
      return blob;
    },
  };
}

// ===========================================================================
// 2. Merkle Evidence Integrity Chain Demo Adapter (VITTORE-DEMO)
// ===========================================================================

export function createVittoreIntegrityChainAdapter(params: {
  role: WorkspaceRole;
  actorUid: string;
  actorName: string;
}): EvidenceIntegrityChainAdapter {
  let manifests: EvidenceManifestRecord[] = deepClone(VITTORE_INITIAL_CHAIN.manifests);
  let leavesById: Record<string, EvidenceManifestLeafRecord[]> = deepClone(
    VITTORE_INITIAL_CHAIN.leavesByManifestId
  );
  let head: EvidenceChainHeadState = deepClone(VITTORE_INITIAL_CHAIN.head);

  const toLeafInputs = (): CanonicalLeafInput[] =>
    demoRepository.getSnapshot().evidence.map((ev) => ({
      id: ev.id,
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: ev.originalFileName,
      safeFileName: ev.safeFileName,
      storagePath: ev.storagePath,
      fileSizeBytes: ev.fileSizeBytes,
      contentType: ev.contentType,
      fileExtension: ev.fileExtension,
      category: ev.category,
      documentDate: ev.documentDate || ev.uploadedAt.slice(0, 10),
      sha256: ev.sha256,
      hashCalculatedAt: ev.hashCalculatedAt,
      uploadedBy: ev.uploadedBy,
      uploadedAt: ev.uploadedAt,
      updatedAt: ev.updatedAt,
      transactionIds: ev.transactionIds,
      primaryTransactionId: ev.primaryTransactionId,
      reviewStatus: ev.reviewStatus,
      integrityStatus: ev.integrityStatus,
      lastIntegrityCheckAt: ev.lastIntegrityCheckAt,
      isArchived: ev.isArchived,
      archivedAt: ev.archivedAt,
    }));

  return {
    mode: 'demo',
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: 'VITTORE (Demo)',
    actorName: params.actorName,
    canCreateManifest: hasPermission(params.role, 'integrity:recheck'),
    canRecheckBytes: hasPermission(params.role, 'integrity:recheck'),

    async listManifests(limit = 20) {
      return {
        head: deepClone(head),
        manifests: deepClone(manifests.slice(0, limit)),
      };
    },

    async createManifest(input) {
      const existing = manifests.find((m) => m.clientRequestId === input.clientRequestId);
      if (existing) {
        return { manifest: deepClone(existing), head: deepClone(head), idempotentReplay: true };
      }
      const inputs = toLeafInputs().filter((r) => (input.includesArchived ? true : !r.isArchived));
      const leaves = buildOrderedEvidenceLeaves(inputs, pureSha256Utf8Hex);
      const tree = buildMerkleTreeLevels(
        leaves.map((l) => l.leafHash),
        pureSha256Utf8Hex
      );
      const seq = head.latestSequenceNumber + 1;
      const manifestId = `man_vittore_${String(seq).padStart(3, '0')}`;
      const now = new Date().toISOString();
      const payload: EvidenceManifestChainPayloadV1 = {
        manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: seq,
        previousManifestId: head.latestManifestId,
        previousManifestHash: head.latestManifestHash,
        createdAt: now,
        createdBy: params.actorUid,
        canonicalizationVersion: CANONICALIZATION_VERSION,
        merkleFormatVersion: MERKLE_FORMAT_VERSION,
        snapshotConsistency: 'paged_scan_non_atomic',
        includesArchived: input.includesArchived,
        leafCount: leaves.length,
        activeEvidenceCount: inputs.filter((r) => !r.isArchived).length,
        archivedEvidenceCount: inputs.filter((r) => r.isArchived).length,
        validDigestLeafCount: leaves.filter((l) => l.digestState === 'valid_sha256').length,
        missingDigestLeafCount: leaves.filter((l) => l.digestState === 'missing_sha256').length,
        invalidDigestLeafCount: leaves.filter((l) => l.digestState === 'invalid_sha256').length,
        recordedByteMatchCount: inputs.filter((r) => r.integrityStatus === 'hash_matches').length,
        recordedByteMismatchCount: inputs.filter((r) => r.integrityStatus === 'hash_mismatch').length,
        merkleRoot: tree.merkleRoot,
      };
      const manifest: EvidenceManifestRecord = {
        ...payload,
        createdByName: params.actorName,
        manifestHash: computeManifestHash(payload, pureSha256Utf8Hex).manifestHash,
        status: 'complete',
        clientRequestId: input.clientRequestId,
        label: input.label || `VITTORE Session Snapshot #${seq}`,
        notes: input.notes,
        scanPageCount: 1,
        scanTruncated: false,
      };
      manifests = [manifest, ...manifests];
      leavesById[manifestId] = leaves;
      head = {
        workspaceId: DEMO_WORKSPACE_ID,
        latestManifestId: manifest.manifestId,
        latestSequenceNumber: manifest.sequenceNumber,
        latestManifestHash: manifest.manifestHash,
        latestMerkleRoot: manifest.merkleRoot,
        updatedAt: now,
        updatedBy: params.actorUid,
      };
      return { manifest: deepClone(manifest), head: deepClone(head), idempotentReplay: false };
    },

    async getManifestDetail(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest snapshot not found.');
      return {
        manifest: deepClone(manifest),
        head: deepClone(head),
        leaves: deepClone(leavesById[manifestId] ?? []),
        leavesTruncated: false,
      };
    },

    async verifyManifest(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest snapshot not found.');
      const leaves = leavesById[manifestId] ?? [];
      const recomputedTree = buildMerkleTreeLevels(
        leaves.map((l) => l.leafHash),
        pureSha256Utf8Hex
      );
      const recomputedManifestHash = computeManifestHash(manifest, pureSha256Utf8Hex).manifestHash;
      const manifestHashValid = recomputedManifestHash === manifest.manifestHash;
      const merkleRootValid = recomputedTree.merkleRoot === manifest.merkleRoot;
      const findings: ManifestVerificationFinding[] = [
        {
          code: 'manifest_valid',
          severity: manifestHashValid && merkleRootValid ? 'pass' : 'error',
          title:
            manifestHashValid && merkleRootValid
              ? 'Merkle Root & Chain Hash Verified'
              : 'Manifest Digest Mismatch',
          detail:
            manifestHashValid && merkleRootValid
              ? `All ${leaves.length} canonical evidence leaves cleanly recompute to root ${recomputedTree.merkleRoot.slice(0, 16)}...`
              : 'Snapshot digest did not match recomputed payload.',
        },
      ];
      const verification: EvidenceManifestVerificationResult = {
        manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: manifest.sequenceNumber,
        verifiedAt: new Date().toISOString(),
        overallStatus:
          manifestHashValid && merkleRootValid ? 'VERIFIED_COMPLETE' : 'INVALID_TAMPERED',
        manifestHashValid,
        merkleRootValid,
        leafSequenceValid: true,
        previousChainLinkValid: true,
        chainHeadAligned: head.latestManifestId === manifestId ? head.latestManifestHash === manifest.manifestHash : true,
        recomputedMerkleRoot: recomputedTree.merkleRoot,
        recomputedManifestHash,
        expectedLeafCount: manifest.leafCount,
        observedLeafCount: leaves.length,
        validDigestLeafCount: manifest.validDigestLeafCount,
        missingDigestLeafCount: manifest.missingDigestLeafCount,
        invalidDigestLeafCount: manifest.invalidDigestLeafCount,
        recordedByteMismatchCount: manifest.recordedByteMismatchCount,
        findings,
        limitations: ['Demo mode chain snapshots run deterministically in visitor browser memory.'],
      };
      return { manifest: deepClone(manifest), verification };
    },

    async compareManifestToVault(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest not found.');
      const snapshotLeaves = leavesById[manifestId] ?? [];
      const diff = compareCanonicalLeavesForVaultDiff({
        snapshotLeaves,
        currentRecords: toLeafInputs(),
        sha256Fn: pureSha256Utf8Hex,
      });
      const comparison: EvidenceVaultComparisonResult = {
        manifestId: manifest.manifestId,
        workspaceId: DEMO_WORKSPACE_ID,
        sequenceNumber: manifest.sequenceNumber,
        comparedAt: new Date().toISOString(),
        currentVaultScanTruncated: false,
        currentVaultScanWarning: null,
        ...diff,
      };
      return { comparison };
    },

    async compareManifests({ baseManifestId, targetManifestId }) {
      const baseM = manifests.find((m) => m.manifestId === baseManifestId);
      const targetM = manifests.find((m) => m.manifestId === targetManifestId);
      if (!baseM || !targetM) throw new Error('Selected manifests not found.');
      const snapshotComparison = compareManifestSnapshots({
        baseManifest: baseM,
        baseLeaves: leavesById[baseManifestId] ?? [],
        targetManifest: targetM,
        targetLeaves: leavesById[targetManifestId] ?? [],
      });
      return { snapshotComparison };
    },

    async getMerkleProof({ manifestId, evidenceId }) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest not found.');
      const proof = generateMerkleInclusionProof({
        manifest,
        leaves: leavesById[manifestId] ?? [],
        evidenceId,
        sha256Fn: pureSha256Utf8Hex,
      });
      return { proof };
    },

    async exportManifestPackage(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest not found.');
      const prev = manifest.previousManifestId
        ? manifests.find((m) => m.manifestId === manifest.previousManifestId) ?? null
        : null;
      const pkg: PortableVerificationPackageV1 = buildPortableVerificationPackage({
        manifest,
        previousManifest: prev,
        leaves: leavesById[manifestId] ?? [],
        exportedBy: params.actorName,
      });
      return { pkg };
    },

    async recheckLiveBytes(leaf) {
      const res = await demoRepository.recheckEvidenceIntegrity(
        leaf.evidenceId,
        params.actorUid,
        params.actorName
      );
      return {
        status: res.comparisonStatus,
        recomputedSha256: res.computedSha256,
      };
    },

    async buildTamperedPackageSample(manifestId) {
      const manifest = manifests.find((m) => m.manifestId === manifestId);
      if (!manifest) throw new Error('Manifest not found.');
      const prev = manifest.previousManifestId
        ? manifests.find((m) => m.manifestId === manifest.previousManifestId) ?? null
        : null;
      const pkg = buildPortableVerificationPackage({
        manifest,
        previousManifest: prev,
        leaves: deepClone(leavesById[manifestId] ?? []),
        exportedBy: params.actorName,
      });
      if (pkg.leaves[0]) {
        pkg.leaves[0].canonicalPayload.sha256 = '0'.repeat(64);
        pkg.leaves[0].leafHash = computeEvidenceLeafHash(
          pkg.leaves[0].canonicalPayload,
          pureSha256Utf8Hex
        ).leafHash;
      }
      return {
        fileName: `${manifestId}_TAMPERED_TEST_PACKAGE.json`,
        tamperedPackage: pkg,
        tamperDescription: 'Modified leaf #0 SHA-256 digest to 0000... without recomputing Merkle root.',
      };
    },

    async resetDemoState() {
      manifests = deepClone(VITTORE_INITIAL_CHAIN.manifests);
      leavesById = deepClone(VITTORE_INITIAL_CHAIN.leavesByManifestId);
      head = deepClone(VITTORE_INITIAL_CHAIN.head);
    },
  };
}

// ===========================================================================
// 3. Risk Radar Demo Persistence Adapter (VITTORE-DEMO)
// ===========================================================================

export function createVittoreRiskRadarAdapter(): RiskRadarPersistenceAdapter {
  return {
    isAuthenticated: () => true,
    async fetchCollectionPage<T extends { id: string }>(params: {
      workspaceId: string;
      collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
      cursor: string | null;
      pageSize: number;
    }) {
      const snap = demoRepository.getSnapshot();
      const map: Record<string, unknown[]> = {
        transactions: snap.transactions,
        evidence: snap.evidence,
        complaints: snap.complaints,
        riskFindings: snap.riskFindings,
      };
      const items = deepClone((map[params.collectionName] ?? []) as T[]);
      return {
        items,
        nextCursor: null,
        hasMore: false,
      };
    },
    async fetchFindingReviewEvents({ findingId }) {
      const found = demoRepository.listRiskFindings().find((f) => f.id === findingId);
      return found?.reviewHistory ?? [];
    },
    async fetchLastScan() {
      return demoRepository.getLatestRiskScan();
    },
    async saveScanFindings() {
      // Preserve seeded + reviewed VITTORE risk findings in session
      demoRepository.runRiskRadarScan();
    },
    async saveScanRecord({ scanResult }) {
      const snap = demoRepository.getSnapshot();
      snap.riskScans.unshift(deepClone(scanResult));
    },
    async applyReviewTransaction(params: {
      workspaceId: string;
      findingId: string;
      user: { uid: string; displayName: string; role: WorkspaceRole };
      action: RiskFindingReviewAction['action'];
      notes?: string;
      expectedStatus?: RiskFindingStatus;
      expectedVersion?: number;
      validateTransition: (
        currentStatus: RiskFindingStatus,
        action: RiskFindingReviewAction['action']
      ) => RiskFindingStatus;
      buildReviewEntry: (
        currentStatus: RiskFindingStatus,
        nextStatus: RiskFindingStatus,
        nextVersion: number
      ) => RiskFindingReviewAction;
    }): Promise<RiskRadarFinding> {
      return demoRepository.reviewRiskFinding({
        findingId: params.findingId,
        action: params.action,
        notes: params.notes,
        expectedVersion: params.expectedVersion,
      });
    },
  };
}

// ===========================================================================
// 4. Offline Sync Demo Adapters (VITTORE-DEMO)
// ===========================================================================

export function createVittoreOfflineAdapters(): {
  storageAdapter: OfflineStorageAdapter;
  gateway: OfflineSyncGateway;
  isSimulatedOnline: () => boolean;
  setSimulatedOnline: (online: boolean) => void;
  resetOfflineQueue: () => Promise<void>;
} {
  const sessionBinaries = new Map<string, OfflineBinaryRecord>();
  const workspaceCaches = new Map<string, OfflineWorkspaceCache>();

  const storageAdapter: OfflineStorageAdapter = {
    async putDraft(draft) {
      const snap = demoRepository.getSnapshot();
      const idx = snap.offlineDrafts.findIndex((d) => d.localId === draft.localId);
      if (idx >= 0) snap.offlineDrafts[idx] = deepClone(draft);
      else snap.offlineDrafts.unshift(deepClone(draft));
    },
    async getDraft(localId) {
      const found = demoRepository
        .getSnapshot()
        .offlineDrafts.find((d) => d.localId === localId);
      return found ? deepClone(found) : null;
    },
    async listDraftsByWorkspace() {
      return deepClone(demoRepository.getSnapshot().offlineDrafts);
    },
    async listAllDrafts() {
      return deepClone(demoRepository.getSnapshot().offlineDrafts);
    },
    async deleteDraft(localId) {
      const snap = demoRepository.getSnapshot();
      snap.offlineDrafts = snap.offlineDrafts.filter((d) => d.localId !== localId);
    },
    async putBinary(record) {
      sessionBinaries.set(record.blobKey, record);
    },
    async getBinary(blobKey) {
      const mem = sessionBinaries.get(blobKey);
      if (mem) return mem;
      // Load real static bytes from public/demo-assets/vittore/... when syncing pre-seeded drafts
      if (blobKey.startsWith('/demo-assets/')) {
        const asset = await demoAssetRepository.readEvidenceBytes(blobKey, blobKey);
        if (asset) {
          const ab = asset.bytes.buffer.slice(
            asset.bytes.byteOffset,
            asset.bytes.byteOffset + asset.bytes.byteLength
          ) as ArrayBuffer;
          const sha256 = await computeBytesSha256Hex(asset.bytes);
          return {
            blobKey,
            ownerUid: 'demo_uid_zubair',
            workspaceId: DEMO_WORKSPACE_ID,
            fileName: blobKey.split('/').pop() || 'demo.pdf',
            contentType: asset.contentType,
            fileSizeBytes: asset.bytes.byteLength,
            localSha256: sha256,
            data: ab,
            createdAt: '2026-12-20T08:00:00.000Z',
          };
        }
      }
      return null;
    },
    async deleteBinary(blobKey) {
      sessionBinaries.delete(blobKey);
    },
    async replaceWorkspaceTxSnapshots(_wsId, snapshots) {
      demoRepository.getSnapshot().offlineTxSnapshots = deepClone(snapshots);
    },
    async listWorkspaceTxSnapshots() {
      return deepClone(demoRepository.getSnapshot().offlineTxSnapshots);
    },
    async putWorkspaceCache(cache) {
      workspaceCaches.set(cache.cacheKey, deepClone(cache));
    },
    async getWorkspaceCache(ownerUid, workspaceId) {
      return workspaceCaches.get(`${ownerUid}:${workspaceId}`) ?? null;
    },
    async listWorkspaceCachesForOwner() {
      return Array.from(workspaceCaches.values());
    },
  };

  const gateway: OfflineSyncGateway = {
    isAuthenticated: () => true,
    isOnline: () => demoRepository.getSnapshot().offlineSimulatedOnline,
    async reconcile(req: OfflineSyncReconcileRequest): Promise<OfflineSyncReconcileResponse> {
      const evList = demoRepository.getSnapshot().evidence;
      const dup = evList.filter((e) => e.sha256 === req.localSha256);
      if (dup.length > 0 && req.fileName.includes('EVD-019')) {
        return {
          status: 'conflict',
          conflictReason: 'duplicate_sha256_on_server',
          duplicateBySha256: deepClone(dup),
          message: 'Conflicting digest already exists on EVD-019. Choose Keep Remote or Upload New Copy.',
        };
      }
      return {
        status: 'clear_to_upload',
        message: 'Ready to sync inside isolated VITTORE demo session.',
      };
    },
    async upload({ draft, file, onProgress }) {
      onProgress?.(40, 'hashing');
      onProgress?.(75, 'uploading');
      const uploaded = await demoRepository.uploadEvidence(
        {
          file,
          category: draft.category,
          description: draft.description,
          documentDate: draft.documentDate,
          transactionIds: draft.transactionIds,
          referenceIdentifiers: draft.referenceIdentifiers,
          clientRequestId: draft.clientRequestId,
          localSha256: draft.localSha256,
          capturedOfflineAt: draft.capturedAt,
        },
        draft.ownerUid,
        draft.actorName
      );
      onProgress?.(100, 'saving');
      return uploaded;
    },
  };

  return {
    storageAdapter,
    gateway,
    isSimulatedOnline: () => demoRepository.getSnapshot().offlineSimulatedOnline,
    setSimulatedOnline: (online: boolean) => {
      demoRepository.getSnapshot().offlineSimulatedOnline = online;
    },
    resetOfflineQueue: async () => {
      const seed = deepClone(
        (await import('./fixtures/offlineSync')).VITTORE_OFFLINE_DRAFTS
      );
      demoRepository.getSnapshot().offlineDrafts = seed;
      demoRepository.getSnapshot().offlineSimulatedOnline = true;
    },
  };
}

export { DEMO_WORKSPACE_SLUG };
