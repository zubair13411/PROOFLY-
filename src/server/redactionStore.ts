import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { AuditLogRecord } from '../types/admin';
import type { EvidenceRecord } from '../types/evidence';
import type {
  RedactionAuditRecord,
  RedactionCategoryCounts,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionJobStatus,
  RedactionReviewCounts,
} from '../types/redaction';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../types/workspace';
import type { WorkspaceRole } from '../types/auth';
import { getAdminStorageBucket, getNamedAdminFirestore } from './firebaseTokenVerifier';

export interface RedactionWorkspaceDoc {
  id: string;
  status: WorkspaceStatus;
}

export interface RedactionMemberDoc {
  uid: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  displayName?: string;
}

export interface RedactionTransactionLinkDoc {
  id: string;
  transactionReference: string;
  evidenceCount: number;
}

export interface RedactionActivityInput {
  id: string;
  workspaceId: string;
  transactionId?: string;
  transactionReference?: string;
  entityType: 'redaction';
  entityId: string;
  eventType:
    | 'redaction_scanned'
    | 'redaction_reviewed'
    | 'redaction_generated'
    | 'redaction_failed';
  summary: string;
  actorUid: string;
  actorName: string;
}

export interface RedactionStore {
  getWorkspace(workspaceId: string): Promise<RedactionWorkspaceDoc | null>;
  getMember(workspaceId: string, uid: string): Promise<RedactionMemberDoc | null>;
  getEvidence(workspaceId: string, evidenceId: string): Promise<EvidenceRecord | null>;
  getLinkedTransactions(
    workspaceId: string,
    transactionIds: string[]
  ): Promise<RedactionTransactionLinkDoc[]>;
  readEvidenceBytes(storagePath: string): Promise<Buffer | null>;
  putRedactedStorageObject(params: {
    storagePath: string;
    buffer: Buffer;
    contentType: string;
    metadata: Record<string, string>;
  }): Promise<void>;
  countDerivativesForOriginal(workspaceId: string, originalEvidenceId: string): Promise<number>;
  getJob(workspaceId: string, jobId: string): Promise<RedactionJobRecord | null>;
  listJobs(workspaceId: string, evidenceId?: string, limit?: number): Promise<RedactionJobRecord[]>;
  listDetections(workspaceId: string, jobId: string): Promise<RedactionDetectionRecord[]>;
  listAuditLogs(
    workspaceId: string,
    filters?: { jobId?: string; evidenceId?: string; limit?: number }
  ): Promise<RedactionAuditRecord[]>;
  saveScanJobAndDetections(params: {
    workspaceId: string;
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    auditEntry: RedactionAuditRecord;
    workspaceAuditEntry: AuditLogRecord;
    activityEvent: RedactionActivityInput;
  }): Promise<void>;
  updateDetectionsReview(params: {
    workspaceId: string;
    jobId: string;
    updatedDetections: RedactionDetectionRecord[];
    addedDetections: RedactionDetectionRecord[];
    removedDetectionIds: string[];
    categoryCounts: RedactionCategoryCounts;
    reviewCounts: RedactionReviewCounts;
    jobStatus: RedactionJobStatus;
    updatedAt: string;
    auditEntry: RedactionAuditRecord;
    workspaceAuditEntry: AuditLogRecord;
    activityEvent: RedactionActivityInput;
  }): Promise<void>;
  markJobGenerationFailed(params: {
    workspaceId: string;
    jobId: string;
    failureReason: string;
    updatedAt: string;
    auditEntry: RedactionAuditRecord;
    workspaceAuditEntry: AuditLogRecord;
    activityEvent: RedactionActivityInput;
  }): Promise<void>;
  commitGeneratedDerivative(params: {
    workspaceId: string;
    jobId: string;
    derivedEvidenceRecord: EvidenceRecord;
    linkedTransactions: RedactionTransactionLinkDoc[];
    jobCompletionPatch: Partial<RedactionJobRecord>;
    auditEntry: RedactionAuditRecord;
    workspaceAuditEntry: AuditLogRecord;
    activityEvent: RedactionActivityInput;
  }): Promise<void>;
}

function adminTsToIso(val: unknown): string {
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) return val;
  return new Date(0).toISOString();
}

function nullableAdminTsToIso(val: unknown): string | null {
  if (!val) return null;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string') return val;
  return null;
}

function mapEvidenceFromAdmin(
  workspaceId: string,
  evidenceId: string,
  data: Record<string, unknown>
): EvidenceRecord {
  const txIds = Array.isArray(data.transactionIds) ? data.transactionIds.map(String) : [];
  return {
    id: String(data.id ?? evidenceId),
    workspaceId: String(data.workspaceId ?? workspaceId),
    originalFileName: String(data.originalFileName ?? ''),
    safeFileName: String(data.safeFileName ?? ''),
    storagePath: String(data.storagePath ?? ''),
    fileSizeBytes: Number(data.fileSizeBytes ?? 0),
    contentType: String(data.contentType ?? 'application/octet-stream'),
    fileExtension: String(data.fileExtension ?? ''),
    category: (data.category as EvidenceRecord['category']) ?? 'other',
    description: String(data.description ?? ''),
    documentDate: typeof data.documentDate === 'string' ? data.documentDate : undefined,
    referenceIdentifiers:
      data.referenceIdentifiers && typeof data.referenceIdentifiers === 'object'
        ? (data.referenceIdentifiers as EvidenceRecord['referenceIdentifiers'])
        : undefined,
    uploadedBy: String(data.uploadedBy ?? ''),
    uploadedByName: String(data.uploadedByName ?? 'Member'),
    uploadedAt: adminTsToIso(data.uploadedAt),
    updatedAt: adminTsToIso(data.updatedAt),
    updatedBy: String(data.updatedBy ?? ''),
    transactionIds: txIds,
    primaryTransactionId:
      typeof data.primaryTransactionId === 'string' && data.primaryTransactionId
        ? data.primaryTransactionId
        : txIds[0] ?? null,
    reviewStatus: (data.reviewStatus as EvidenceRecord['reviewStatus']) ?? 'pending_review',
    extractionStatus:
      (data.extractionStatus as EvidenceRecord['extractionStatus']) ?? 'not_requested',
    integrityStatus:
      (data.integrityStatus as EvidenceRecord['integrityStatus']) ?? 'unavailable',
    sha256: String(data.sha256 ?? ''),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: nullableAdminTsToIso(data.hashCalculatedAt),
    lastIntegrityCheckAt: nullableAdminTsToIso(data.lastIntegrityCheckAt),
    isArchived: Boolean(data.isArchived),
    archivedAt: nullableAdminTsToIso(data.archivedAt),
    archivedBy: typeof data.archivedBy === 'string' ? data.archivedBy : null,
    isRedactedDerivative: Boolean(data.isRedactedDerivative),
    originalEvidenceId:
      typeof data.originalEvidenceId === 'string' ? data.originalEvidenceId : null,
    redactionJobId: typeof data.redactionJobId === 'string' ? data.redactionJobId : null,
    redactionVersion:
      typeof data.redactionVersion === 'number' ? data.redactionVersion : null,
    redactionVerificationStatus:
      typeof data.redactionVerificationStatus === 'string'
        ? (data.redactionVerificationStatus as EvidenceRecord['redactionVerificationStatus'])
        : null,
    approvedDetectionCount:
      typeof data.approvedDetectionCount === 'number' ? data.approvedDetectionCount : null,
    redactedAt: nullableAdminTsToIso(data.redactedAt),
    redactedBy: typeof data.redactedBy === 'string' ? data.redactedBy : null,
  };
}

export function createAdminRedactionStore(dbArg?: Firestore): RedactionStore {
  const db = dbArg ?? getNamedAdminFirestore();

  return {
    async getWorkspace(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      if (!snap.exists) return null;
      const d = snap.data() ?? {};
      return {
        id: String(d.id ?? snap.id),
        status: d.status === 'suspended' ? 'suspended' : 'active',
      };
    },

    async getMember(workspaceId, uid) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('members')
        .doc(uid)
        .get();
      if (!snap.exists) return null;
      const d = snap.data() ?? {};
      return {
        uid: String(d.uid ?? uid),
        role: (d.role as WorkspaceRole) ?? 'viewer',
        status: (d.status as WorkspaceMemberStatus) ?? 'active',
        displayName: typeof d.displayName === 'string' ? d.displayName : undefined,
      };
    },

    async getEvidence(workspaceId, evidenceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('evidence')
        .doc(evidenceId)
        .get();
      if (!snap.exists) return null;
      return mapEvidenceFromAdmin(workspaceId, snap.id, snap.data() ?? {});
    },

    async getLinkedTransactions(workspaceId, transactionIds) {
      const uniqueIds = Array.from(new Set(transactionIds)).slice(0, 25);
      const out: RedactionTransactionLinkDoc[] = [];
      for (const txId of uniqueIds) {
        const snap = await db
          .collection('workspaces')
          .doc(workspaceId)
          .collection('transactions')
          .doc(txId)
          .get();
        if (!snap.exists) continue;
        const d = snap.data() ?? {};
        if (d.isArchived) continue;
        out.push({
          id: String(d.id ?? snap.id),
          transactionReference: String(d.transactionReference ?? snap.id),
          evidenceCount: Number(d.evidenceCount ?? 0),
        });
      }
      return out;
    },

    async readEvidenceBytes(storagePath) {
      const bucket = getAdminStorageBucket();
      const file = bucket.file(storagePath);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [buf] = await file.download();
      return buf;
    },

    async putRedactedStorageObject({ storagePath, buffer, contentType, metadata }) {
      const bucket = getAdminStorageBucket();
      const file = bucket.file(storagePath);
      await new Promise<void>((resolve, reject) => {
        const stream = file.createWriteStream({
          resumable: false,
          contentType,
          preconditionOpts: { ifGenerationMatch: '0' },
          metadata: {
            contentType,
            cacheControl: 'private, no-store',
            metadata,
          },
        });
        stream.once('error', reject);
        stream.once('finish', () => resolve());
        stream.end(buffer);
      });
    },

    async countDerivativesForOriginal(workspaceId, originalEvidenceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('evidence')
        .where('originalEvidenceId', '==', originalEvidenceId)
        .get();
      return snap.size;
    },

    async getJob(workspaceId, jobId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('redactionJobs')
        .doc(jobId)
        .get();
      if (!snap.exists) return null;
      return snap.data() as RedactionJobRecord;
    },

    async listJobs(workspaceId, evidenceId, limitCount = 25) {
      const base = db.collection('workspaces').doc(workspaceId).collection('redactionJobs');
      const query = evidenceId
        ? base.where('evidenceId', '==', evidenceId).limit(limitCount)
        : base.orderBy('createdAt', 'desc').limit(limitCount);
      const snap = await query.get();
      const list = snap.docs.map((docSnap) => docSnap.data() as RedactionJobRecord);
      return list.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async listDetections(workspaceId, jobId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('redactionJobs')
        .doc(jobId)
        .collection('detections')
        .orderBy('pageNumber', 'asc')
        .get();
      return snap.docs.map((d) => d.data() as RedactionDetectionRecord);
    },

    async listAuditLogs(workspaceId, filters) {
      const limitCount = filters?.limit ?? 50;
      const base = db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('redactionAuditLogs');
      const snap = filters?.jobId
        ? await base.where('jobId', '==', filters.jobId).limit(limitCount).get()
        : filters?.evidenceId
          ? await base.where('evidenceId', '==', filters.evidenceId).limit(limitCount).get()
          : await base.orderBy('createdAt', 'desc').limit(limitCount).get();
      const entries = snap.docs.map((d) => d.data() as RedactionAuditRecord);
      return entries.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    },

    async saveScanJobAndDetections({
      workspaceId,
      job,
      detections,
      auditEntry,
      workspaceAuditEntry,
      activityEvent,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const jobRef = wsRef.collection('redactionJobs').doc(job.id);
      const batch = db.batch();

      batch.create(jobRef, job);
      for (const det of detections.slice(0, 350)) {
        batch.create(jobRef.collection('detections').doc(det.id), det);
      }
      batch.create(wsRef.collection('redactionAuditLogs').doc(auditEntry.id), auditEntry);
      batch.set(wsRef.collection('auditLogs').doc(workspaceAuditEntry.id), {
        ...workspaceAuditEntry,
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(wsRef.collection('activityEvents').doc(activityEvent.id), {
        ...activityEvent,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
    },

    async updateDetectionsReview({
      workspaceId,
      jobId,
      updatedDetections,
      addedDetections,
      removedDetectionIds,
      categoryCounts,
      reviewCounts,
      jobStatus,
      updatedAt,
      auditEntry,
      workspaceAuditEntry,
      activityEvent,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const jobRef = wsRef.collection('redactionJobs').doc(jobId);
      const batch = db.batch();

      for (const det of updatedDetections) {
        batch.update(jobRef.collection('detections').doc(det.id), {
          reviewStatus: det.reviewStatus,
          reviewedBy: det.reviewedBy ?? null,
          reviewedAt: det.reviewedAt ?? null,
          updatedAt: det.updatedAt,
        });
      }
      for (const added of addedDetections) {
        batch.create(jobRef.collection('detections').doc(added.id), added);
      }
      for (const delId of removedDetectionIds) {
        batch.delete(jobRef.collection('detections').doc(delId));
      }

      batch.update(jobRef, {
        categoryCounts,
        reviewCounts,
        status: jobStatus,
        updatedAt,
      });
      batch.create(wsRef.collection('redactionAuditLogs').doc(auditEntry.id), auditEntry);
      batch.set(wsRef.collection('auditLogs').doc(workspaceAuditEntry.id), {
        ...workspaceAuditEntry,
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(wsRef.collection('activityEvents').doc(activityEvent.id), {
        ...activityEvent,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
    },

    async markJobGenerationFailed({
      workspaceId,
      jobId,
      failureReason,
      updatedAt,
      auditEntry,
      workspaceAuditEntry,
      activityEvent,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const jobRef = wsRef.collection('redactionJobs').doc(jobId);
      const batch = db.batch();

      batch.update(jobRef, {
        status: 'failed',
        verificationStatus: 'failed',
        failureReason: failureReason.slice(0, 500),
        updatedAt,
      });
      batch.create(wsRef.collection('redactionAuditLogs').doc(auditEntry.id), auditEntry);
      batch.set(wsRef.collection('auditLogs').doc(workspaceAuditEntry.id), {
        ...workspaceAuditEntry,
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(wsRef.collection('activityEvents').doc(activityEvent.id), {
        ...activityEvent,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
    },

    async commitGeneratedDerivative({
      workspaceId,
      jobId,
      derivedEvidenceRecord,
      linkedTransactions,
      jobCompletionPatch,
      auditEntry,
      workspaceAuditEntry,
      activityEvent,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const jobRef = wsRef.collection('redactionJobs').doc(jobId);
      const derivedRef = wsRef.collection('evidence').doc(derivedEvidenceRecord.id);
      const batch = db.batch();

      const derivedPayload: Record<string, unknown> = {
        id: derivedEvidenceRecord.id,
        workspaceId,
        originalFileName: derivedEvidenceRecord.originalFileName,
        safeFileName: derivedEvidenceRecord.safeFileName,
        storagePath: derivedEvidenceRecord.storagePath,
        fileSizeBytes: derivedEvidenceRecord.fileSizeBytes,
        contentType: derivedEvidenceRecord.contentType,
        fileExtension: derivedEvidenceRecord.fileExtension,
        category: derivedEvidenceRecord.category,
        description: derivedEvidenceRecord.description,
        uploadedBy: derivedEvidenceRecord.uploadedBy,
        uploadedByName: derivedEvidenceRecord.uploadedByName,
        uploadedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: derivedEvidenceRecord.updatedBy,
        transactionIds: derivedEvidenceRecord.transactionIds,
        primaryTransactionId: derivedEvidenceRecord.primaryTransactionId,
        reviewStatus: derivedEvidenceRecord.reviewStatus,
        extractionStatus: derivedEvidenceRecord.extractionStatus,
        integrityStatus: derivedEvidenceRecord.integrityStatus,
        sha256: derivedEvidenceRecord.sha256,
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: FieldValue.serverTimestamp(),
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
        isRedactedDerivative: true,
        originalEvidenceId: derivedEvidenceRecord.originalEvidenceId ?? null,
        redactionJobId: derivedEvidenceRecord.redactionJobId ?? null,
        redactionVersion: derivedEvidenceRecord.redactionVersion ?? 1,
        redactionVerificationStatus:
          derivedEvidenceRecord.redactionVerificationStatus ?? 'verified_redacted',
        approvedDetectionCount: derivedEvidenceRecord.approvedDetectionCount ?? 0,
        redactedAt: derivedEvidenceRecord.redactedAt ?? null,
        redactedBy: derivedEvidenceRecord.redactedBy ?? null,
      };
      if (derivedEvidenceRecord.documentDate) {
        derivedPayload.documentDate = derivedEvidenceRecord.documentDate;
      }

      batch.create(derivedRef, derivedPayload);

      for (const tx of linkedTransactions) {
        const txRef = wsRef.collection('transactions').doc(tx.id);
        batch.set(txRef.collection('evidenceLinks').doc(derivedEvidenceRecord.id), {
          id: derivedEvidenceRecord.id,
          workspaceId,
          transactionId: tx.id,
          evidenceId: derivedEvidenceRecord.id,
          linkedBy: derivedEvidenceRecord.uploadedBy,
          linkedAt: FieldValue.serverTimestamp(),
        });
        batch.update(txRef, {
          evidenceCount: tx.evidenceCount + 1,
          lastEvidenceLinkId: derivedEvidenceRecord.id,
          updatedBy: derivedEvidenceRecord.uploadedBy,
          updatedAt: FieldValue.serverTimestamp(),
        });
      }

      batch.update(jobRef, jobCompletionPatch);
      batch.create(wsRef.collection('redactionAuditLogs').doc(auditEntry.id), auditEntry);
      batch.set(wsRef.collection('auditLogs').doc(workspaceAuditEntry.id), {
        ...workspaceAuditEntry,
        createdAt: FieldValue.serverTimestamp(),
      });
      batch.set(wsRef.collection('activityEvents').doc(activityEvent.id), {
        ...activityEvent,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
    },
  };
}
