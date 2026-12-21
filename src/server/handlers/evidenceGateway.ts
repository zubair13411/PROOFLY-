import crypto from 'node:crypto';
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { z } from 'zod';
import type { WorkspaceRole } from '../../types/auth';
import type { EvidenceCategory, EvidenceRecord, EvidenceReferenceIdentifiers } from '../../types/evidence';
import type { IntegrityCheckRecord, IntegrityComparisonState } from '../../types/integrity';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../../types/workspace';
import { compareSha256Digests } from '../../utils/evidenceHash';
import {
  EVIDENCE_FILE_TOO_LARGE_CODE,
  MAX_EVIDENCE_BASE64_CHARS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES,
} from '../../utils/evidenceSizePolicy';
import {
  EVIDENCE_BLUEPRINT_LIMITS,
  EXTENSION_TO_CANONICAL_MIME,
  buildEvidenceStoragePath,
  formatFileSize,
  sanitizeFileName,
  sanitizeReferenceIdentifiers,
  validateEvidenceFile,
  validateEvidenceMagicBytes,
  validateEvidenceMetadataInput,
} from '../../utils/evidenceValidation';
import { canAccessWorkspace, hasPermission } from '../../utils/permissions';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import {
  getAdminStorageBucket,
  getNamedAdminFirestore,
  hasStorageAdminCredentials,
  isAdminPermissionDeniedError,
  verifyFirebaseBearerToken,
  type VerifiedCaller,
} from '../firebaseTokenVerifier';
import {
  consumeRateLimit,
  RateLimitBackendError,
  type RateLimiterDeps,
} from '../rateLimiterService';
import { verifyShareSessionGrant } from '../shareSessionGrant';
import { buildAuditLogPayload } from './auditLog';
import type { ApiResponsePayload } from './apiHandlers';

export { MAX_EVIDENCE_FILE_BYTES, MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES };

const ALLOWED_CANONICAL_CONTENT_TYPES = new Set(Object.values(EXTENSION_TO_CANONICAL_MIME));

export interface GatewayWorkspaceDoc {
  id: string;
  status: WorkspaceStatus;
}

export interface GatewayMemberDoc {
  uid: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  displayName?: string;
}

export interface GatewayTransactionDoc {
  id: string;
  workspaceId: string;
  transactionReference: string;
  evidenceCount: number;
  isArchived?: boolean;
}

export interface GatewayUploadIdempotencyDoc {
  id: string;
  workspaceId: string;
  evidenceId: string;
  sha256: string;
  fileName: string;
  uploadedBy: string;
  createdAt: string;
}

export interface GatewayEvidenceDoc {
  id: string;
  workspaceId: string;
  originalFileName: string;
  safeFileName: string;
  storagePath: string;
  fileSizeBytes: number;
  contentType: string;
  fileExtension: string;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  uploadedBy: string;
  uploadedByName: string;
  uploadedAt: string;
  updatedAt: string;
  updatedBy: string;
  transactionIds: string[];
  primaryTransactionId: string | null;
  reviewStatus: EvidenceRecord['reviewStatus'];
  extractionStatus: EvidenceRecord['extractionStatus'];
  integrityStatus: EvidenceRecord['integrityStatus'];
  sha256: string;
  hashAlgorithm: 'SHA-256';
  hashCalculatedAt: string | null;
  lastIntegrityCheckAt: string | null;
  isArchived: boolean;
  archivedAt: string | null;
  archivedBy: string | null;
  isRedactedDerivative?: boolean;
  originalEvidenceId?: string;
  redactionJobId?: string;
  redactionVersion?: number;
  redactionVerificationStatus?: EvidenceRecord['redactionVerificationStatus'];
  approvedDetectionCount?: number;
  redactedAt?: string | null;
  redactedBy?: string | null;
}

export interface GatewayShareLinkDoc {
  id: string;
  workspaceId: string;
  resourceType: 'bundle' | 'transaction' | 'evidence' | 'report' | 'dispute_packet';
  resourceIds: string[];
  title: string;
  tokenHash: string;
  passwordHash?: string | null;
  recipientEmail?: string | null;
  expiresAt: string;
  maxUses: number;
  useCount: number;
  isRevoked: boolean;
  allowDownload: boolean;
  redactedOnly?: boolean;
}

export interface EvidenceGatewayStore {
  getWorkspace(workspaceId: string): Promise<GatewayWorkspaceDoc | null>;
  getMember(workspaceId: string, uid: string): Promise<GatewayMemberDoc | null>;
  getTransaction(workspaceId: string, transactionId: string): Promise<GatewayTransactionDoc | null>;
  getEvidence(workspaceId: string, evidenceId: string): Promise<GatewayEvidenceDoc | null>;
  getUploadIdempotencyRecord?(
    workspaceId: string,
    clientRequestId: string
  ): Promise<GatewayUploadIdempotencyDoc | null>;
  findActiveEvidenceBySha256?(
    workspaceId: string,
    sha256: string
  ): Promise<GatewayEvidenceDoc[]>;
  getShareLink(workspaceId: string, shareId: string): Promise<GatewayShareLinkDoc | null>;
  storageObjectExists(storagePath: string, options?: { generation?: string }): Promise<boolean>;
  putStorageObject(params: {
    storagePath: string;
    buffer: Buffer;
    contentType: string;
    metadata: Record<string, string>;
    ifGenerationMatch?: string;
  }): Promise<{ generation: string }>;
  readStorageObject(storagePath: string, options?: { generation?: string }): Promise<Buffer | null>;
  deleteStorageObject(
    storagePath: string,
    options: { generation: string }
  ): Promise<{ deleted: boolean; preconditionFailed?: boolean }>;
  commitEvidenceUpload(params: {
    workspaceId: string;
    evidenceId: string;
    actorUid: string;
    actorName: string;
    evidenceRecord: GatewayEvidenceDoc;
    linkedTransactions: GatewayTransactionDoc[];
    clientRequestId?: string;
  }): Promise<void>;
  commitIntegrityRecheck(params: {
    workspaceId: string;
    evidence: GatewayEvidenceDoc;
    actorUid: string;
    actorName: string;
    nextStatus: EvidenceRecord['integrityStatus'];
    recomputedSha256: string;
    checkRecord: IntegrityCheckRecord;
    checkedAtIso: string;
  }): Promise<void>;
  consumeShareFileAccess?(params: {
    workspaceId: string;
    shareId: string;
    incrementUse: boolean;
    outcome: 'success' | 'denied';
    action: string;
    summary: string;
    actorUid?: string;
    actorEmail?: string | null;
  }): Promise<
    | { allowed: true; useCount: number }
    | { allowed: false; code: 'SHARE_NOT_FOUND' | 'SHARE_REVOKED' | 'SHARE_MAX_USES_EXCEEDED' }
  >;
}

export interface EvidenceGatewayDeps {
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  hasCredentials?: () => boolean;
  store?: EvidenceGatewayStore;
  maxFileBytes?: number;
  now?: () => Date;
  generateId?: (prefix: string) => string;
  rateLimiterDeps?: RateLimiterDeps;
}

export type FileGatewayResponse =
  | { kind: 'json'; status: number; body: Record<string, unknown> }
  | {
      kind: 'binary';
      status: 200;
      buffer: Buffer;
      contentType: string;
      disposition: 'inline' | 'attachment';
      fileName: string;
    };

function adminTimestampToIso(val: unknown): string {
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
  if (
    val &&
    typeof val === 'object' &&
    'toDate' in val &&
    typeof (val as { toDate?: unknown }).toDate === 'function'
  ) {
    return (val as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof val === 'string' && val) {
    return val;
  }
  return new Date(0).toISOString();
}

function nullableAdminTimestampToIso(val: unknown): string | null {
  if (val === null || val === undefined || val === '') return null;
  if (val instanceof Timestamp) {
    return val.toDate().toISOString();
  }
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

function generateGatewayId(prefix: string): string {
  return `${prefix}_${crypto.randomBytes(12).toString('hex')}`;
}

export function sanitizeHeaderFileName(raw: string): string {
  const cleaned = raw
    .split(/[\\/]/)
    .pop()!
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/\.{2,}/g, '.')
    .slice(0, 120);
  return cleaned || 'evidence_file';
}

function timingSafeHexEqual(a: string, b: string): boolean {
  const normA = a.trim().toLowerCase();
  const normB = b.trim().toLowerCase();
  if (normA.length !== normB.length || normA.length === 0) return false;
  return crypto.timingSafeEqual(Buffer.from(normA, 'utf8'), Buffer.from(normB, 'utf8'));
}

function parseStorageGenerationValue(raw: unknown): string | null {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    return /^\d+$/.test(trimmed) ? trimmed : null;
  }
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    return String(raw);
  }
  return null;
}

export function isStoragePreconditionFailedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    code?: unknown;
    status?: unknown;
    response?: { statusCode?: unknown };
    errors?: Array<{ reason?: unknown }>;
  };
  if (
    candidate.code === 412 ||
    candidate.code === '412' ||
    candidate.status === 412 ||
    candidate.response?.statusCode === 412
  ) {
    return true;
  }
  if (
    Array.isArray(candidate.errors) &&
    candidate.errors.some((entry) => entry?.reason === 'conditionNotMet')
  ) {
    return true;
  }
  return false;
}

function isFirestoreAlreadyExistsError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as { code?: unknown };
  return (
    candidate.code === 6 ||
    candidate.code === '6' ||
    candidate.code === 'already-exists' ||
    candidate.code === 'ALREADY_EXISTS'
  );
}

function adminIamPermissionDeniedPayload(): ApiResponsePayload {
  return {
    status: 503,
    body: {
      error:
        'The server runtime service account does not yet have permission to access Firestore or Firebase Storage for this project. Grant roles/datastore.user and roles/storage.objectAdmin in IAM and retry.',
      code: 'ADMIN_IAM_PERMISSION_DENIED',
    },
  };
}

function attachGenerationMatchInterceptor(
  file: ReturnType<ReturnType<typeof getAdminStorageBucket>['file']>,
  generation?: string
): void {
  const trimmed = generation?.trim();
  if (!trimmed) return;
  file.interceptors.push({
    request(reqOpts) {
      const existingQs =
        reqOpts.qs && typeof reqOpts.qs === 'object'
          ? (reqOpts.qs as Record<string, unknown>)
          : {};
      const uriValue = 'uri' in reqOpts && typeof reqOpts.uri === 'string' ? reqOpts.uri : '';
      return {
        ...reqOpts,
        uri: uriValue,
        qs: {
          ...existingQs,
          ifGenerationMatch: trimmed,
        },
      };
    },
  });
}

export function createAdminEvidenceGatewayStore(): EvidenceGatewayStore {
  const db = getNamedAdminFirestore();
  const bucket = getAdminStorageBucket();

  return {
    async getWorkspace(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        status: (data.status as WorkspaceStatus) ?? 'active',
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
      const data = snap.data() ?? {};
      return {
        uid: String(data.uid ?? snap.id),
        role: (data.role as WorkspaceRole) ?? 'viewer',
        status: (data.status as WorkspaceMemberStatus) ?? 'suspended',
        displayName:
          typeof data.displayName === 'string' && data.displayName.trim()
            ? data.displayName.trim()
            : undefined,
      };
    },

    async getTransaction(workspaceId, transactionId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('transactions')
        .doc(transactionId)
        .get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        transactionReference: String(data.transactionReference ?? transactionId),
        evidenceCount: Number(data.evidenceCount ?? 0),
        isArchived: Boolean(data.isArchived),
      };
    },

    async getUploadIdempotencyRecord(workspaceId, clientRequestId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('uploadIdempotency')
        .doc(clientRequestId)
        .get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        evidenceId: String(data.evidenceId ?? ''),
        sha256: String(data.sha256 ?? ''),
        fileName: String(data.fileName ?? ''),
        uploadedBy: String(data.uploadedBy ?? ''),
        createdAt: adminTimestampToIso(data.createdAt),
      };
    },

    async findActiveEvidenceBySha256(workspaceId, sha256) {
      const normalized = sha256.trim().toLowerCase();
      if (!/^[a-f0-9]{64}$/.test(normalized)) return [];
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('evidence')
        .where('isArchived', '==', false)
        .where('sha256', '==', normalized)
        .limit(5)
        .get();
      const results: GatewayEvidenceDoc[] = [];
      for (const docSnap of snap.docs) {
        const mapped = await this.getEvidence(workspaceId, docSnap.id);
        if (mapped) results.push(mapped);
      }
      return results;
    },

    async getEvidence(workspaceId, evidenceId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('evidence')
        .doc(evidenceId)
        .get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      const txIds = Array.isArray(data.transactionIds)
        ? data.transactionIds.map((x) => String(x)).filter(Boolean)
        : [];
      return {
        id: String(data.id ?? snap.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        originalFileName: String(data.originalFileName ?? ''),
        safeFileName: String(data.safeFileName ?? ''),
        storagePath: String(data.storagePath ?? ''),
        fileSizeBytes: Number(data.fileSizeBytes ?? 0),
        contentType: String(data.contentType ?? 'application/octet-stream'),
        fileExtension: String(data.fileExtension ?? ''),
        category: (data.category as EvidenceCategory) ?? 'other',
        description: String(data.description ?? ''),
        documentDate:
          typeof data.documentDate === 'string' && data.documentDate
            ? data.documentDate
            : undefined,
        referenceIdentifiers:
          data.referenceIdentifiers && typeof data.referenceIdentifiers === 'object'
            ? sanitizeReferenceIdentifiers(data.referenceIdentifiers as EvidenceReferenceIdentifiers)
            : undefined,
        uploadedBy: String(data.uploadedBy ?? ''),
        uploadedByName: String(data.uploadedByName ?? 'Member'),
        uploadedAt: adminTimestampToIso(data.uploadedAt),
        updatedAt: adminTimestampToIso(data.updatedAt),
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
        hashCalculatedAt: nullableAdminTimestampToIso(data.hashCalculatedAt),
        lastIntegrityCheckAt: nullableAdminTimestampToIso(data.lastIntegrityCheckAt),
        isArchived: Boolean(data.isArchived),
        archivedAt: nullableAdminTimestampToIso(data.archivedAt),
        archivedBy: typeof data.archivedBy === 'string' && data.archivedBy ? data.archivedBy : null,
        isRedactedDerivative: Boolean(data.isRedactedDerivative),
        originalEvidenceId:
          typeof data.originalEvidenceId === 'string' && data.originalEvidenceId
            ? data.originalEvidenceId
            : undefined,
        redactionJobId:
          typeof data.redactionJobId === 'string' && data.redactionJobId
            ? data.redactionJobId
            : undefined,
        redactionVersion:
          typeof data.redactionVersion === 'number' ? data.redactionVersion : undefined,
        redactionVerificationStatus:
          typeof data.redactionVerificationStatus === 'string'
            ? (data.redactionVerificationStatus as EvidenceRecord['redactionVerificationStatus'])
            : undefined,
        approvedDetectionCount:
          typeof data.approvedDetectionCount === 'number'
            ? data.approvedDetectionCount
            : undefined,
        redactedAt: nullableAdminTimestampToIso(data.redactedAt),
        redactedBy: typeof data.redactedBy === 'string' && data.redactedBy ? data.redactedBy : null,
      };
    },

    async getShareLink(workspaceId, shareId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('shareLinks')
        .doc(shareId)
        .get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        resourceType: (data.resourceType as GatewayShareLinkDoc['resourceType']) ?? 'bundle',
        resourceIds: Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [],
        title: String(data.title ?? 'Shared Evidence'),
        tokenHash: String(data.tokenHash ?? ''),
        passwordHash: typeof data.passwordHash === 'string' ? data.passwordHash : null,
        recipientEmail: typeof data.recipientEmail === 'string' ? data.recipientEmail : null,
        expiresAt: adminTimestampToIso(data.expiresAt),
        maxUses: Number(data.maxUses ?? 1),
        useCount: Number(data.useCount ?? 0),
        isRevoked: Boolean(data.isRevoked),
        allowDownload: Boolean(data.allowDownload),
        redactedOnly: Boolean(data.redactedOnly),
      };
    },

    async storageObjectExists(storagePath, options) {
      const file = bucket.file(storagePath);
      attachGenerationMatchInterceptor(file, options?.generation);
      const [exists] = await file.exists();
      return exists;
    },

    async putStorageObject({ storagePath, buffer, contentType, metadata, ifGenerationMatch }) {
      const file = bucket.file(storagePath);
      const expectedMatch = ifGenerationMatch ?? '0';
      return await new Promise<{ generation: string }>((resolve, reject) => {
        let settled = false;
        let responseGeneration: string | null = null;
        const writeStream = file.createWriteStream({
          resumable: false,
          contentType,
          preconditionOpts: {
            ifGenerationMatch: expectedMatch,
          },
          metadata: {
            contentType,
            cacheControl: 'private, no-store',
            metadata,
          },
        });

        writeStream.on('response', (resp: { body?: { generation?: unknown } } | undefined) => {
          const parsedGen = parseStorageGenerationValue(resp?.body?.generation);
          if (parsedGen) {
            responseGeneration = parsedGen;
          }
        });

        writeStream.once('error', (err: Error) => {
          if (!settled) {
            settled = true;
            reject(err);
          }
        });

        writeStream.once('finish', () => {
          if (settled) return;
          settled = true;
          const metadataGen = parseStorageGenerationValue(
            (file.metadata as { generation?: unknown } | undefined)?.generation
          );
          const generation = responseGeneration ?? metadataGen;
          if (!generation) {
            reject(new Error('Storage upload completed without returning a valid object generation.'));
            return;
          }
          resolve({ generation });
        });

        writeStream.end(buffer);
      });
    },

    async readStorageObject(storagePath, options) {
      const file = bucket.file(storagePath);
      attachGenerationMatchInterceptor(file, options?.generation);
      const [exists] = await file.exists();
      if (!exists) return null;
      const [contents] = await file.download();
      return contents;
    },

    async deleteStorageObject(storagePath, options) {
      const expectedGen = options.generation.trim();
      if (!expectedGen) {
        throw new Error('Expected generation is required for conditional Storage delete.');
      }
      try {
        await bucket.file(storagePath).delete({
          ifGenerationMatch: expectedGen,
          ignoreNotFound: true,
        });
        return { deleted: true, preconditionFailed: false };
      } catch (err) {
        if (isStoragePreconditionFailedError(err)) {
          return { deleted: false, preconditionFailed: true };
        }
        throw err;
      }
    },

    async commitEvidenceUpload({
      workspaceId,
      evidenceId,
      actorUid,
      actorName,
      evidenceRecord,
      linkedTransactions,
      clientRequestId,
    }) {
      const batch = db.batch();
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const evidenceRef = wsRef.collection('evidence').doc(evidenceId);

      const docPayload: Record<string, unknown> = {
        id: evidenceRecord.id,
        workspaceId,
        originalFileName: evidenceRecord.originalFileName,
        safeFileName: evidenceRecord.safeFileName,
        storagePath: evidenceRecord.storagePath,
        fileSizeBytes: evidenceRecord.fileSizeBytes,
        contentType: evidenceRecord.contentType,
        fileExtension: evidenceRecord.fileExtension,
        category: evidenceRecord.category,
        description: evidenceRecord.description,
        uploadedBy: actorUid,
        uploadedByName: actorName,
        uploadedAt: FieldValue.serverTimestamp(),
        updatedAt: FieldValue.serverTimestamp(),
        updatedBy: actorUid,
        transactionIds: evidenceRecord.transactionIds,
        primaryTransactionId: evidenceRecord.primaryTransactionId,
        reviewStatus: 'pending_review',
        extractionStatus: 'not_requested',
        integrityStatus: evidenceRecord.integrityStatus,
        sha256: evidenceRecord.sha256,
        hashAlgorithm: 'SHA-256',
        hashCalculatedAt: FieldValue.serverTimestamp(),
        lastIntegrityCheckAt: null,
        isArchived: false,
        archivedAt: null,
        archivedBy: null,
      };
      if (evidenceRecord.documentDate) {
        docPayload.documentDate = evidenceRecord.documentDate;
      }
      if (evidenceRecord.referenceIdentifiers) {
        docPayload.referenceIdentifiers = evidenceRecord.referenceIdentifiers;
      }

      batch.create(evidenceRef, docPayload);

      if (clientRequestId) {
        batch.create(wsRef.collection('uploadIdempotency').doc(clientRequestId), {
          id: clientRequestId,
          workspaceId,
          evidenceId,
          sha256: evidenceRecord.sha256,
          fileName: evidenceRecord.originalFileName,
          uploadedBy: actorUid,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      const uploadEvtId = generateGatewayId('evt');
      batch.set(wsRef.collection('activityEvents').doc(uploadEvtId), {
        id: uploadEvtId,
        workspaceId,
        ...(linkedTransactions[0]
          ? {
              transactionId: linkedTransactions[0].id,
              transactionReference: linkedTransactions[0].transactionReference,
            }
          : {}),
        entityType: 'evidence',
        entityId: evidenceId,
        eventType: 'evidence_uploaded',
        summary: `Uploaded ${evidenceRecord.originalFileName} (${evidenceRecord.category.replace('_', ' ')}).`,
        actorUid,
        actorName,
        createdAt: FieldValue.serverTimestamp(),
      });

      const hashEvtId = generateGatewayId('evt');
      batch.set(wsRef.collection('activityEvents').doc(hashEvtId), {
        id: hashEvtId,
        workspaceId,
        ...(linkedTransactions[0]
          ? {
              transactionId: linkedTransactions[0].id,
              transactionReference: linkedTransactions[0].transactionReference,
            }
          : {}),
        entityType: 'evidence',
        entityId: evidenceId,
        eventType: 'evidence_hash_recorded',
        summary: `Recorded SHA-256 digest (${evidenceRecord.sha256.slice(0, 12)}...) for ${evidenceRecord.originalFileName}.`,
        actorUid,
        actorName,
        createdAt: FieldValue.serverTimestamp(),
      });

      for (const tx of linkedTransactions) {
        const txRef = wsRef.collection('transactions').doc(tx.id);
        batch.set(txRef.collection('evidenceLinks').doc(evidenceId), {
          id: evidenceId,
          workspaceId,
          transactionId: tx.id,
          evidenceId,
          linkedBy: actorUid,
          linkedAt: FieldValue.serverTimestamp(),
        });
        batch.update(txRef, {
          evidenceCount: tx.evidenceCount + 1,
          lastEvidenceLinkId: evidenceId,
          updatedBy: actorUid,
          updatedAt: FieldValue.serverTimestamp(),
        });

        const linkEvtId = generateGatewayId('evt');
        batch.set(wsRef.collection('activityEvents').doc(linkEvtId), {
          id: linkEvtId,
          workspaceId,
          transactionId: tx.id,
          transactionReference: tx.transactionReference,
          entityType: 'evidence',
          entityId: evidenceId,
          eventType: 'evidence_linked',
          summary: `Linked ${evidenceRecord.originalFileName} to ${tx.transactionReference}.`,
          actorUid,
          actorName,
          createdAt: FieldValue.serverTimestamp(),
        });
      }

      await batch.commit();
    },

    async commitIntegrityRecheck({
      workspaceId,
      evidence,
      actorUid,
      actorName,
      nextStatus,
      checkRecord,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const batch = db.batch();
      batch.update(wsRef.collection('evidence').doc(evidence.id), {
        integrityStatus: nextStatus,
        lastIntegrityCheckAt: FieldValue.serverTimestamp(),
        updatedBy: actorUid,
        updatedAt: FieldValue.serverTimestamp(),
      });

      const checkPayload: Record<string, unknown> = {
        id: checkRecord.id,
        workspaceId,
        evidenceId: checkRecord.evidenceId,
        evidenceName: checkRecord.evidenceName,
        category: checkRecord.category,
        storagePath: checkRecord.storagePath,
        recordedSha256: checkRecord.recordedSha256,
        recomputedSha256: checkRecord.recomputedSha256,
        status: checkRecord.status,
        checkedBy: actorUid,
        checkedByName: actorName,
        checkedAt: FieldValue.serverTimestamp(),
        createdAt: FieldValue.serverTimestamp(),
      };
      if (checkRecord.priorStatus) {
        checkPayload.priorStatus = checkRecord.priorStatus;
      }
      if (checkRecord.notes) {
        checkPayload.notes = checkRecord.notes;
      }
      batch.set(wsRef.collection('integrityChecks').doc(checkRecord.id), checkPayload);

      const evtId = generateGatewayId('evt');
      batch.set(wsRef.collection('activityEvents').doc(evtId), {
        id: evtId,
        workspaceId,
        ...(evidence.primaryTransactionId
          ? { transactionId: evidence.primaryTransactionId }
          : {}),
        entityType: 'evidence',
        entityId: evidence.id,
        eventType:
          nextStatus === 'hash_mismatch' ? 'evidence_hash_mismatch' : 'evidence_hash_rechecked',
        summary:
          nextStatus === 'hash_matches'
            ? `SHA-256 check matched stored bytes for ${evidence.originalFileName}.`
            : nextStatus === 'hash_mismatch'
              ? `WARNING: SHA-256 mismatch detected on ${evidence.originalFileName}.`
              : `SHA-256 re-check unavailable for ${evidence.originalFileName}.`,
        actorUid,
        actorName,
        createdAt: FieldValue.serverTimestamp(),
      });

      await batch.commit();
    },

    async consumeShareFileAccess({
      workspaceId,
      shareId,
      incrementUse,
      outcome,
      action,
      summary,
      actorUid,
      actorEmail,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const shareRef = wsRef.collection('shareLinks').doc(shareId);
      const logPayload = buildAuditLogPayload({
        workspaceId,
        actorUid: actorUid || 'external_viewer',
        actorEmail: actorEmail ?? undefined,
        actorName: actorEmail || 'External Recipient',
        actorRole: 'external',
        action,
        category: 'sharing',
        targetType: 'share',
        targetId: shareId,
        outcome,
        summary,
      });

      if (outcome !== 'success') {
        await wsRef.collection('auditLogs').doc(logPayload.id).set({
          ...logPayload,
          createdAt: FieldValue.serverTimestamp(),
        });
        return { allowed: true, useCount: 0 };
      }

      return await db.runTransaction(async (tx) => {
        const shareSnap = await tx.get(shareRef);
        if (!shareSnap.exists) {
          return { allowed: false, code: 'SHARE_NOT_FOUND' };
        }
        const data = shareSnap.data() ?? {};
        const currentUseCount = Number(data.useCount ?? 0);
        const currentMaxUses = Number(data.maxUses ?? 1);
        if (Boolean(data.isRevoked)) {
          return { allowed: false, code: 'SHARE_REVOKED' };
        }
        if (incrementUse) {
          if (currentMaxUses <= 0 || currentUseCount >= currentMaxUses) {
            return { allowed: false, code: 'SHARE_MAX_USES_EXCEEDED' };
          }
          const nextUseCount = currentUseCount + 1;
          tx.update(shareRef, {
            useCount: nextUseCount,
            lastAccessedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(wsRef.collection('auditLogs').doc(logPayload.id), {
            ...logPayload,
            createdAt: FieldValue.serverTimestamp(),
          });
          return { allowed: true, useCount: nextUseCount };
        }

        if (currentMaxUses <= 0 || currentUseCount > currentMaxUses) {
          return { allowed: false, code: 'SHARE_MAX_USES_EXCEEDED' };
        }
        tx.set(wsRef.collection('auditLogs').doc(logPayload.id), {
          ...logPayload,
          createdAt: FieldValue.serverTimestamp(),
        });
        return { allowed: true, useCount: currentUseCount };
      });
    },
  };
}

const UploadSchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  actorName: z.string().max(80).optional(),
  fileName: z.string().min(1).max(EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
  contentType: z.string().max(120).optional().default(''),
  fileBase64: z.string().min(1),
  category: z.enum([
    'invoice',
    'receipt',
    'payment_proof',
    'waybill',
    'delivery_confirmation',
    'customer_message',
    'refund_proof',
    'contract',
    'photo_proof',
    'other',
  ]),
  description: z.string().max(EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX).optional().default(''),
  documentDate: z.string().max(10).optional().or(z.literal('')),
  transactionIds: z
    .array(z.string().min(BLUEPRINT_LIMITS.ID_MIN).max(BLUEPRINT_LIMITS.ID_MAX))
    .max(EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS)
    .optional(),
  referenceIdentifiers: z.record(z.string(), z.unknown()).optional(),
  clientRequestId: z
    .string()
    .min(8)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN)
    .optional(),
  localSha256: z
    .string()
    .regex(/^[a-fA-F0-9]{64}$/)
    .optional(),
  capturedOfflineAt: z.string().max(64).optional(),
});

const SyncReconcileSchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  clientRequestId: z
    .string()
    .min(8)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  localSha256: z.string().regex(/^[a-fA-F0-9]{64}$/),
  fileName: z.string().min(1).max(EVIDENCE_BLUEPRINT_LIMITS.ORIGINAL_NAME_MAX),
  transactionIds: z
    .array(z.string().min(BLUEPRINT_LIMITS.ID_MIN).max(BLUEPRINT_LIMITS.ID_MAX))
    .max(EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS)
    .optional()
    .default([]),
});

const EvidenceFileQuerySchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  evidenceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  disposition: z.enum(['inline', 'attachment']).optional().default('inline'),
});

const EvidenceActionSchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  evidenceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  actorName: z.string().max(80).optional(),
});

const PublicShareFileSchema = z.object({
  workspaceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  shareId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  evidenceId: z
    .string()
    .min(EVIDENCE_BLUEPRINT_LIMITS.ID_MIN)
    .max(EVIDENCE_BLUEPRINT_LIMITS.ID_MAX)
    .regex(EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN),
  token: z.string().min(16).max(256).regex(/^[a-fA-F0-9]+$/),
  password: z.string().max(128).optional(),
  sessionGrant: z.string().max(1024).optional(),
  disposition: z.enum(['inline', 'attachment']).optional().default('inline'),
});

async function verifyGatewayCaller(params: {
  authHeader: string | undefined;
  deps?: EvidenceGatewayDeps;
}): Promise<{ ok: true; caller: VerifiedCaller } | { ok: false; error: ApiResponsePayload }> {
  const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
  let caller: VerifiedCaller;
  try {
    caller = await verifyFn(params.authHeader);
  } catch {
    return {
      ok: false,
      error: {
        status: 401,
        body: { error: 'Valid Firebase Bearer token required.', code: 'UNAUTHENTICATED' },
      },
    };
  }

  if (!caller.emailVerified) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Verified email address required for Evidence Vault storage operations.',
          code: 'EMAIL_NOT_VERIFIED',
        },
      },
    };
  }

  return { ok: true, caller };
}

async function authorizeWorkspaceCaller(params: {
  caller: VerifiedCaller;
  workspaceId: string;
  requiredPermission:
    | 'evidence:upload'
    | 'evidence:read'
    | 'evidence:recheck_integrity'
    | 'evidence:archive';
  deps?: EvidenceGatewayDeps;
}): Promise<
  | { ok: true; caller: VerifiedCaller; member: GatewayMemberDoc; store: EvidenceGatewayStore }
  | { ok: false; error: ApiResponsePayload }
> {
  const { caller } = params;
  const hasCreds = params.deps?.hasCredentials ?? hasStorageAdminCredentials;
  if (!params.deps?.store && !hasCreds()) {
    return {
      ok: false,
      error: {
        status: 503,
        body: {
          error:
            'Server-authorized Firebase Storage operations require server-side Firebase Admin IAM credentials.',
          code: 'ADMIN_CREDENTIALS_REQUIRED',
        },
      },
    };
  }

  const store = params.deps?.store ?? createAdminEvidenceGatewayStore();
  let workspace: GatewayWorkspaceDoc | null;
  let member: GatewayMemberDoc | null;
  try {
    [workspace, member] = await Promise.all([
      store.getWorkspace(params.workspaceId),
      store.getMember(params.workspaceId, caller.uid),
    ]);
  } catch (err) {
    if (isAdminPermissionDeniedError(err)) {
      return {
        ok: false,
        error: adminIamPermissionDeniedPayload(),
      };
    }
    throw err;
  }

  if (!workspace || workspace.status !== 'active') {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Workspace does not exist or is not active.',
          code: 'WORKSPACE_INACTIVE',
        },
      },
    };
  }

  if (!member || !canAccessWorkspace(workspace.status, member.status)) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: 'Active membership in this workspace is required for storage access.',
          code: 'WORKSPACE_MEMBERSHIP_DENIED',
        },
      },
    };
  }

  if (!hasPermission(member.role, params.requiredPermission)) {
    return {
      ok: false,
      error: {
        status: 403,
        body: {
          error: `Permission denied: workspace role '${member.role}' lacks '${params.requiredPermission}'.`,
          code: 'INSUFFICIENT_ROLE_PERMISSION',
        },
      },
    };
  }

  return { ok: true, caller, member, store };
}

function validateEvidenceBinding(
  workspaceId: string,
  evidenceId: string,
  evidence: GatewayEvidenceDoc
): ApiResponsePayload | null {
  if (evidence.workspaceId !== workspaceId) {
    return {
      status: 403,
      body: {
        error: 'Evidence record does not belong to the requested workspace.',
        code: 'CROSS_WORKSPACE_DENIED',
      },
    };
  }

  const candidateSafeName =
    evidence.safeFileName || sanitizeFileName(evidence.originalFileName || 'file');
  let expectedPath = '';
  try {
    expectedPath = buildEvidenceStoragePath(workspaceId, evidenceId, candidateSafeName);
  } catch {
    return {
      status: 403,
      body: {
        error: 'Evidence record contains an invalid canonical storage path.',
        code: 'STORAGE_PATH_MISMATCH',
      },
    };
  }

  if (evidence.storagePath !== expectedPath) {
    return {
      status: 403,
      body: {
        error: 'Evidence storage path does not match canonical workspace isolation binding.',
        code: 'STORAGE_PATH_MISMATCH',
      },
    };
  }

  if (!ALLOWED_CANONICAL_CONTENT_TYPES.has(evidence.contentType)) {
    return {
      status: 403,
      body: {
        error: 'Evidence content type is outside the approved allowlist.',
        code: 'DISALLOWED_CONTENT_TYPE',
      },
    };
  }

  return null;
}

function resolveEffectiveMaxBytes(override?: number): number {
  if (typeof override === 'number' && Number.isFinite(override) && override > 0) {
    return Math.min(override, MAX_EVIDENCE_FILE_BYTES);
  }
  return MAX_EVIDENCE_FILE_BYTES;
}

function isValidBase64Shape(clean: string): boolean {
  const len = clean.length;
  if (len === 0 || len % 4 !== 0) {
    return false;
  }
  let padding = 0;
  if (clean.charCodeAt(len - 1) === 61) {
    padding += 1;
    if (clean.charCodeAt(len - 2) === 61) {
      padding += 1;
    }
  }
  const dataEnd = len - padding;
  for (let i = 0; i < dataEnd; i += 1) {
    const c = clean.charCodeAt(i);
    const valid =
      (c >= 65 && c <= 90) || // A-Z
      (c >= 97 && c <= 122) || // a-z
      (c >= 48 && c <= 57) || // 0-9
      c === 43 || // +
      c === 47; // /
    if (!valid) {
      return false;
    }
  }
  return true;
}

export function decodeStrictBase64(raw: string, alreadyStripped = false): Buffer | null {
  const clean = alreadyStripped ? raw : raw.replace(/\s+/g, '');
  if (!isValidBase64Shape(clean)) {
    return null;
  }
  const buffer = Buffer.from(clean, 'base64');
  if (buffer.toString('base64') !== clean) {
    return null;
  }
  return buffer;
}

function buildMaxSizeErrorResponse(actualBytes: number, maxBytes: number): ApiResponsePayload {
  return {
    status: 413,
    body: {
      error: `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL} (${maxBytes.toLocaleString('en-US')} bytes). Received ${formatFileSize(
        actualBytes
      )} (${actualBytes.toLocaleString('en-US')} bytes).`,
      code: EVIDENCE_FILE_TOO_LARGE_CODE,
      maxFileBytes: maxBytes,
    },
  };
}

export async function handleEvidenceUpload(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: EvidenceGatewayDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyGatewayCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) {
    return callerCheck.error;
  }

  const parsed = UploadSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid evidence upload payload.',
        code: 'INVALID_UPLOAD_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    };
  }

  const data = parsed.data;
  const authz = await authorizeWorkspaceCaller({
    caller: callerCheck.caller,
    workspaceId: data.workspaceId,
    requiredPermission: 'evidence:upload',
    deps: params.deps,
  });
  if (!authz.ok) {
    return authz.error;
  }

  const maxBytes = resolveEffectiveMaxBytes(params.deps?.maxFileBytes);
  const maxBase64Chars =
    maxBytes === MAX_EVIDENCE_FILE_BYTES
      ? MAX_EVIDENCE_BASE64_CHARS
      : Math.ceil(maxBytes / 3) * 4;
  // Reject excessive Base64 envelopes before decoding buffer allocations.
  const strippedChars = data.fileBase64.replace(/\s+/g, '');
  if (strippedChars.length > maxBase64Chars) {
    const estimatedBytes = Math.floor((strippedChars.length * 3) / 4);
    return buildMaxSizeErrorResponse(estimatedBytes, maxBytes);
  }

  const buffer = decodeStrictBase64(strippedChars, true);
  if (!buffer) {
    return {
      status: 400,
      body: { error: 'Malformed Base64 file payload.', code: 'INVALID_FILE_ENCODING' },
    };
  }
  if (buffer.length === 0) {
    return {
      status: 400,
      body: { error: 'Empty files (0 bytes) cannot be stored.', code: 'EMPTY_FILE' },
    };
  }
  // Authoritative server check against decoded binary length — ignores any client-supplied size.
  if (buffer.length > maxBytes) {
    return buildMaxSizeErrorResponse(buffer.length, maxBytes);
  }

  const fileCheck = validateEvidenceFile({
    name: data.fileName,
    size: buffer.length,
    type: data.contentType,
    maxBytes,
  });
  if (!fileCheck.valid) {
    return {
      status: 400,
      body: {
        error: fileCheck.error ?? 'Selected file is invalid.',
        code: 'INVALID_EVIDENCE_FILE',
      },
    };
  }

  const magicCheck = validateEvidenceMagicBytes({
    bytes: buffer,
    extension: fileCheck.fileExtension,
  });
  if (!magicCheck.valid) {
    return {
      status: 400,
      body: {
        error: magicCheck.error ?? 'Uploaded file contents do not match the declared file type.',
        code: 'INVALID_EVIDENCE_FILE',
      },
    };
  }

  const uniqueTxIds = Array.from(new Set((data.transactionIds ?? []).filter(Boolean)));
  const cleanRefs = sanitizeReferenceIdentifiers(
    data.referenceIdentifiers as EvidenceReferenceIdentifiers | undefined
  );
  const metaCheck = validateEvidenceMetadataInput({
    category: data.category,
    description: data.description,
    documentDate: data.documentDate || undefined,
    transactionIds: uniqueTxIds,
    referenceIdentifiers: cleanRefs,
  });
  if (!metaCheck.valid) {
    return {
      status: 400,
      body: {
        error: Object.values(metaCheck.errors)[0] ?? 'Invalid evidence metadata.',
        code: 'INVALID_EVIDENCE_METADATA',
      },
    };
  }

  const { store, caller, member } = authz;
  const uploadedSha256 = crypto.createHash('sha256').update(buffer).digest('hex');

  if (data.localSha256 && data.localSha256.toLowerCase() !== uploadedSha256) {
    return {
      status: 400,
      body: {
        error: 'Uploaded file bytes do not match the locally computed SHA-256 digest. Re-check local file integrity and retry sync.',
        code: 'LOCAL_SHA256_MISMATCH',
      },
    };
  }

  if (data.clientRequestId && store.getUploadIdempotencyRecord) {
    const existingIdem = await store.getUploadIdempotencyRecord(
      data.workspaceId,
      data.clientRequestId
    );
    if (existingIdem) {
      if (existingIdem.sha256 !== uploadedSha256) {
        return {
          status: 409,
          body: {
            error:
              'This offline clientRequestId was already synchronized with different file bytes.',
            code: 'IDEMPOTENCY_CONFLICT',
            existingEvidenceId: existingIdem.evidenceId,
          },
        };
      }
      const existingEv = await store.getEvidence(data.workspaceId, existingIdem.evidenceId);
      if (existingEv) {
        return {
          status: 200,
          body: {
            evidence: existingEv,
            idempotentReplay: true,
          },
        };
      }
    }
  }

  const linkedTransactions: GatewayTransactionDoc[] = [];
  for (const txId of uniqueTxIds) {
    if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(txId)) {
      return {
        status: 400,
        body: { error: 'Linked transaction contains an invalid ID.', code: 'INVALID_TX_ID' },
      };
    }
    const txDoc = await store.getTransaction(data.workspaceId, txId);
    if (!txDoc || txDoc.workspaceId !== data.workspaceId) {
      return {
        status: 404,
        body: {
          error: `Linked transaction '${txId}' does not exist in this workspace.`,
          code: 'TRANSACTION_NOT_FOUND',
        },
      };
    }
    if (txDoc.isArchived) {
      return {
        status: 409,
        body: {
          error: `Linked transaction '${txId}' is archived and cannot receive new offline links.`,
          code: 'TRANSACTION_ARCHIVED',
        },
      };
    }
    linkedTransactions.push(txDoc);
  }

  // Server generates evidenceId & canonical isolated storage path — never accepts client paths.
  const idGenerator = params.deps?.generateId ?? generateGatewayId;
  const evidenceId = idGenerator('ev');
  if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(evidenceId)) {
    return {
      status: 500,
      body: { error: 'Generated evidence identifier is invalid.', code: 'INVALID_EVIDENCE_ID' },
    };
  }
  const storagePath = buildEvidenceStoragePath(
    data.workspaceId,
    evidenceId,
    fileCheck.safeFileName
  );
  const nowIso = (params.deps?.now ?? (() => new Date()))().toISOString();
  // Derive uploader display name strictly from server-side membership/auth claims, ignoring client-supplied spoofing.
  const safeActorName =
    (member.displayName || caller.email || 'Member').trim().slice(0, 80) || 'Member';

  // Preflight check for existing Firestore document or Storage object (advisory; atomic create-only upload enforces safety).
  let existingEvidence: GatewayEvidenceDoc | null = null;
  let alreadyExists = false;
  try {
    [existingEvidence, alreadyExists] = await Promise.all([
      store.getEvidence(data.workspaceId, evidenceId),
      store.storageObjectExists(storagePath),
    ]);
  } catch (err) {
    if (isAdminPermissionDeniedError(err)) {
      return adminIamPermissionDeniedPayload();
    }
    return {
      status: 500,
      body: {
        error: 'Unable to verify storage path availability prior to upload.',
        code: 'STORAGE_PREFLIGHT_FAILED',
      },
    };
  }

  if (existingEvidence || alreadyExists) {
    return {
      status: 409,
      body: { error: 'Storage path collision detected; retry upload.', code: 'STORAGE_COLLISION' },
    };
  }

  let createdGeneration: string | null = null;
  try {
    const putResult = await store.putStorageObject({
      storagePath,
      buffer,
      contentType: fileCheck.canonicalContentType,
      metadata: {
        workspaceId: data.workspaceId,
        evidenceId,
        uploadedBy: caller.uid,
        sha256: uploadedSha256,
      },
      ifGenerationMatch: '0',
    });
    const parsedGen = parseStorageGenerationValue(putResult?.generation);
    if (parsedGen) {
      createdGeneration = parsedGen;
    }
  } catch (err) {
    if (isStoragePreconditionFailedError(err)) {
      return {
        status: 409,
        body: { error: 'Storage path collision detected; retry upload.', code: 'STORAGE_COLLISION' },
      };
    }
    if (isAdminPermissionDeniedError(err)) {
      return adminIamPermissionDeniedPayload();
    }
    return {
      status: 500,
      body: { error: 'Unable to store file bytes in Firebase Storage.', code: 'STORAGE_WRITE_FAILED' },
    };
  }

  if (!createdGeneration) {
    return {
      status: 500,
      body: {
        error: 'Unable to determine created object generation from Firebase Storage upload response.',
        code: 'STORAGE_WRITE_FAILED',
      },
    };
  }

  const rollbackCreatedObject = async (): Promise<
    'deleted' | 'precondition_refused' | 'failed'
  > => {
    try {
      const delRes = await store.deleteStorageObject(storagePath, {
        generation: createdGeneration,
      });
      if (delRes.preconditionFailed || !delRes.deleted) {
        return 'precondition_refused';
      }
      return 'deleted';
    } catch {
      return 'failed';
    }
  };

  // Verify the exact uploaded object generation in Storage and recompute SHA-256 from stored bytes.
  let storedBuffer: Buffer | null = null;
  let storedExists = false;
  try {
    storedExists = await store.storageObjectExists(storagePath, { generation: createdGeneration });
    if (storedExists) {
      storedBuffer = await store.readStorageObject(storagePath, { generation: createdGeneration });
    }
  } catch {
    const rollbackStatus = await rollbackCreatedObject();
    return {
      status: 500,
      body: {
        error:
          rollbackStatus === 'deleted'
            ? 'Uploaded file could not be verified in Firebase Storage; metadata was not created and uploaded bytes were rolled back.'
            : rollbackStatus === 'precondition_refused'
              ? 'Uploaded file could not be verified in Firebase Storage; rollback skipped because a different object generation now exists at the target path.'
              : 'Uploaded file could not be verified in Firebase Storage; metadata was not created and cleanup of uploaded object also failed.',
        code: 'STORAGE_UPLOAD_VERIFICATION_FAILED',
      },
    };
  }

  if (!storedExists || !storedBuffer || storedBuffer.length === 0 || storedBuffer.length !== buffer.length) {
    const rollbackStatus = await rollbackCreatedObject();
    return {
      status: 500,
      body: {
        error:
          rollbackStatus === 'deleted'
            ? 'Uploaded file is missing or incomplete in Firebase Storage; metadata was not created.'
            : rollbackStatus === 'precondition_refused'
              ? 'Uploaded file is missing or incomplete in Firebase Storage; rollback skipped because a different object generation now exists at the target path.'
              : 'Uploaded file is missing or incomplete in Firebase Storage; cleanup of uploaded object also failed.',
        code: 'STORAGE_UPLOAD_VERIFICATION_FAILED',
      },
    };
  }

  const verifiedSha256 = crypto.createHash('sha256').update(storedBuffer).digest('hex');
  if (verifiedSha256 !== uploadedSha256) {
    const rollbackStatus = await rollbackCreatedObject();
    return {
      status: 500,
      body: {
        error:
          rollbackStatus === 'deleted'
            ? 'Uploaded Storage bytes failed SHA-256 integrity verification; metadata was not created and uploaded bytes were rolled back.'
            : rollbackStatus === 'precondition_refused'
              ? 'Uploaded Storage bytes failed SHA-256 integrity verification; rollback skipped because a different object generation now exists at the target path.'
              : 'Uploaded Storage bytes failed SHA-256 integrity verification; metadata was not created and cleanup of uploaded object also failed.',
        code: 'STORAGE_UPLOAD_VERIFICATION_FAILED',
      },
    };
  }

  const evidenceRecord: GatewayEvidenceDoc = {
    id: evidenceId,
    workspaceId: data.workspaceId,
    originalFileName: fileCheck.originalFileName,
    safeFileName: fileCheck.safeFileName,
    storagePath,
    fileSizeBytes: storedBuffer.length,
    contentType: fileCheck.canonicalContentType,
    fileExtension: fileCheck.fileExtension,
    category: data.category,
    description: data.description.trim().slice(0, EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX),
    ...(data.documentDate?.trim() ? { documentDate: data.documentDate.trim() } : {}),
    ...(cleanRefs ? { referenceIdentifiers: cleanRefs } : {}),
    uploadedBy: caller.uid,
    uploadedByName: safeActorName,
    uploadedAt: nowIso,
    updatedAt: nowIso,
    updatedBy: caller.uid,
    transactionIds: uniqueTxIds,
    primaryTransactionId: uniqueTxIds[0] ?? null,
    reviewStatus: 'pending_review',
    extractionStatus: 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256: verifiedSha256,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: nowIso,
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
  };

  try {
    await store.commitEvidenceUpload({
      workspaceId: data.workspaceId,
      evidenceId,
      actorUid: caller.uid,
      actorName: safeActorName,
      evidenceRecord,
      linkedTransactions,
      ...(data.clientRequestId ? { clientRequestId: data.clientRequestId } : {}),
    });
  } catch (err) {
    const rollbackStatus = await rollbackCreatedObject();
    if (isFirestoreAlreadyExistsError(err)) {
      if (data.clientRequestId && store.getUploadIdempotencyRecord) {
        const racedIdem = await store.getUploadIdempotencyRecord(
          data.workspaceId,
          data.clientRequestId
        );
        if (racedIdem && racedIdem.sha256 === verifiedSha256) {
          const racedEv = await store.getEvidence(data.workspaceId, racedIdem.evidenceId);
          if (racedEv) {
            return {
              status: 200,
              body: {
                evidence: racedEv,
                idempotentReplay: true,
              },
            };
          }
        }
      }
      return {
        status: 409,
        body: {
          error:
            rollbackStatus === 'deleted'
              ? 'Evidence record collision detected in Firestore; uploaded bytes were rolled back.'
              : rollbackStatus === 'precondition_refused'
                ? 'Evidence record collision detected in Firestore; rollback skipped because a different object generation now exists at the target path.'
                : 'Evidence record collision detected in Firestore; cleanup of uploaded object also failed.',
          code: 'STORAGE_COLLISION',
        },
      };
    }
    if (isAdminPermissionDeniedError(err)) {
      return adminIamPermissionDeniedPayload();
    }
    return {
      status: 500,
      body: {
        error:
          rollbackStatus === 'deleted'
            ? 'Failed to persist evidence metadata in Firestore; uploaded bytes were rolled back.'
            : rollbackStatus === 'precondition_refused'
              ? 'Failed to persist evidence metadata in Firestore; rollback skipped because a different object generation now exists at the target path.'
              : 'Failed to persist evidence metadata in Firestore; cleanup of uploaded object also failed.',
        code: 'FIRESTORE_COMMIT_FAILED',
      },
    };
  }

  return {
    status: 201,
    body: {
      evidence: evidenceRecord,
      idempotentReplay: false,
    },
  };
}

export async function handleEvidenceSyncReconcile(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: EvidenceGatewayDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyGatewayCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) {
    return callerCheck.error;
  }

  const parsed = SyncReconcileSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: 'Invalid sync reconciliation payload.',
        code: 'INVALID_RECONCILE_PAYLOAD',
        issues: parsed.error.issues.map((i) => ({
          path: i.path.join('.'),
          message: i.message,
        })),
      },
    };
  }

  const data = parsed.data;
  const authz = await authorizeWorkspaceCaller({
    caller: callerCheck.caller,
    workspaceId: data.workspaceId,
    requiredPermission: 'evidence:upload',
    deps: params.deps,
  });
  if (!authz.ok) {
    return authz.error;
  }

  const { store } = authz;
  const normalizedSha = data.localSha256.toLowerCase();

  if (store.getUploadIdempotencyRecord) {
    const idem = await store.getUploadIdempotencyRecord(data.workspaceId, data.clientRequestId);
    if (idem) {
      if (idem.sha256 !== normalizedSha) {
        return {
          status: 200,
          body: {
            status: 'conflict',
            conflictReason: 'idempotency_payload_mismatch',
            message:
              'This clientRequestId already exists on the server with a different SHA-256 hash.',
          },
        };
      }
      const existingEv = await store.getEvidence(data.workspaceId, idem.evidenceId);
      if (existingEv) {
        return {
          status: 200,
          body: {
            status: 'already_synced',
            existingByRequestId: existingEv,
            message: `Already synchronized on server as ${existingEv.originalFileName}.`,
          },
        };
      }
    }
  }

  const uniqueTxIds = Array.from(new Set(data.transactionIds.filter(Boolean)));
  const missingTransactionIds: string[] = [];
  const archivedTransactionIds: string[] = [];

  for (const txId of uniqueTxIds) {
    if (!EVIDENCE_BLUEPRINT_LIMITS.ID_PATTERN.test(txId)) {
      missingTransactionIds.push(txId);
      continue;
    }
    const tx = await store.getTransaction(data.workspaceId, txId);
    if (!tx || tx.workspaceId !== data.workspaceId) {
      missingTransactionIds.push(txId);
    } else if (tx.isArchived) {
      archivedTransactionIds.push(txId);
    }
  }

  if (archivedTransactionIds.length > 0) {
    return {
      status: 200,
      body: {
        status: 'conflict',
        conflictReason: 'linked_transaction_archived',
        archivedTransactionIds,
        missingTransactionIds,
        message: `Linked transaction(s) archived on server (${archivedTransactionIds.join(', ')}).`,
      },
    };
  }

  if (missingTransactionIds.length > 0) {
    return {
      status: 200,
      body: {
        status: 'conflict',
        conflictReason: 'linked_transaction_missing',
        missingTransactionIds,
        message: `Linked transaction(s) no longer exist on server (${missingTransactionIds.join(', ')}).`,
      },
    };
  }

  if (store.findActiveEvidenceBySha256) {
    const dupes = await store.findActiveEvidenceBySha256(data.workspaceId, normalizedSha);
    if (dupes.length > 0) {
      return {
        status: 200,
        body: {
          status: 'conflict',
          conflictReason: 'duplicate_sha256_on_server',
          duplicateBySha256: dupes,
          message: `Matching SHA-256 file already exists on server (${dupes[0].originalFileName}).`,
        },
      };
    }
  }

  return {
    status: 200,
    body: {
      status: 'clear_to_upload',
      message: 'No server conflicts detected; safe to upload.',
    },
  };
}

export async function handleEvidenceRetrieve(params: {
  authHeader: string | undefined;
  query: unknown;
  deps?: EvidenceGatewayDeps;
}): Promise<FileGatewayResponse> {
  const callerCheck = await verifyGatewayCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) {
    return { kind: 'json', status: callerCheck.error.status, body: callerCheck.error.body };
  }

  const parsed = EvidenceFileQuerySchema.safeParse(params.query);
  if (!parsed.success) {
    return {
      kind: 'json',
      status: 400,
      body: {
        error: 'Invalid workspaceId or evidenceId parameters.',
        code: 'INVALID_FILE_QUERY',
      },
    };
  }

  const { workspaceId, evidenceId, disposition } = parsed.data;
  const authz = await authorizeWorkspaceCaller({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'evidence:read',
    deps: params.deps,
  });
  if (!authz.ok) {
    return { kind: 'json', status: authz.error.status, body: authz.error.body };
  }

  const { store } = authz;
  const evidence = await store.getEvidence(workspaceId, evidenceId);
  if (!evidence) {
    return {
      kind: 'json',
      status: 404,
      body: { error: 'Evidence record not found in this workspace.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }

  const bindingErr = validateEvidenceBinding(workspaceId, evidenceId, evidence);
  if (bindingErr) {
    return { kind: 'json', status: bindingErr.status, body: bindingErr.body };
  }

  const maxBytes = resolveEffectiveMaxBytes(params.deps?.maxFileBytes);
  if (evidence.fileSizeBytes > maxBytes) {
    const errRes = buildMaxSizeErrorResponse(evidence.fileSizeBytes, maxBytes);
    return { kind: 'json', status: errRes.status, body: errRes.body };
  }

  const buffer = await store.readStorageObject(evidence.storagePath);
  if (!buffer) {
    return {
      kind: 'json',
      status: 404,
      body: {
        error: 'Stored evidence object could not be located in Firebase Storage.',
        code: 'STORAGE_OBJECT_NOT_FOUND',
      },
    };
  }

  if (buffer.length > maxBytes) {
    const errRes = buildMaxSizeErrorResponse(buffer.length, maxBytes);
    return { kind: 'json', status: errRes.status, body: errRes.body };
  }

  return {
    kind: 'binary',
    status: 200,
    buffer,
    contentType: evidence.contentType,
    disposition,
    fileName: sanitizeHeaderFileName(evidence.safeFileName || evidence.originalFileName),
  };
}

function mapGatewayIntegrityStatusToCheckStatus(
  status: EvidenceRecord['integrityStatus']
): IntegrityComparisonState {
  switch (status) {
    case 'hash_matches':
      return 'MATCH';
    case 'hash_mismatch':
      return 'MISMATCH';
    case 'unavailable':
      return 'UNAVAILABLE';
    default:
      return 'NOT_YET_CHECKED';
  }
}

export async function handleEvidenceIntegrityRecheck(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: EvidenceGatewayDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyGatewayCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) {
    return callerCheck.error;
  }

  const parsed = EvidenceActionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid integrity re-check parameters.', code: 'INVALID_RECHECK_PAYLOAD' },
    };
  }

  const { workspaceId, evidenceId, actorName } = parsed.data;
  const authz = await authorizeWorkspaceCaller({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'evidence:recheck_integrity',
    deps: params.deps,
  });
  if (!authz.ok) {
    return authz.error;
  }

  const { store, caller } = authz;
  const evidence = await store.getEvidence(workspaceId, evidenceId);
  if (!evidence) {
    return {
      status: 404,
      body: { error: 'Evidence record not found in this workspace.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }

  const bindingErr = validateEvidenceBinding(workspaceId, evidenceId, evidence);
  if (bindingErr) {
    return bindingErr;
  }

  const normalizedRecordedSha256 = (evidence.sha256 ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(normalizedRecordedSha256)) {
    return {
      status: 400,
      body: {
        error: 'No baseline SHA-256 digest was recorded when this file was uploaded.',
        code: 'MISSING_BASELINE_HASH',
      },
    };
  }

  const maxBytes = resolveEffectiveMaxBytes(params.deps?.maxFileBytes);
  if (evidence.fileSizeBytes > maxBytes) {
    return buildMaxSizeErrorResponse(evidence.fileSizeBytes, maxBytes);
  }

  let buffer: Buffer | null;
  try {
    buffer = await store.readStorageObject(evidence.storagePath);
  } catch {
    return {
      status: 500,
      body: {
        error: 'Unable to read stored evidence object from Firebase Storage.',
        code: 'STORAGE_READ_FAILED',
      },
    };
  }

  const checkedAtIso = (params.deps?.now ?? (() => new Date()))().toISOString();
  const safeActorName = (actorName || caller.email || 'Member').trim().slice(0, 80) || 'Member';
  const evidenceDisplayName =
    (evidence.originalFileName || evidence.safeFileName || evidence.id).slice(0, 180) ||
    evidence.id;

  if (!buffer) {
    const unavailableCheckRecord: IntegrityCheckRecord = {
      id: generateGatewayId('chk'),
      workspaceId,
      evidenceId: evidence.id,
      evidenceName: evidenceDisplayName,
      category: evidence.category,
      storagePath: evidence.storagePath.slice(0, 300),
      recordedSha256: normalizedRecordedSha256,
      recomputedSha256: '',
      status: 'UNAVAILABLE',
      checkedBy: caller.uid,
      checkedByName: safeActorName,
      checkedAt: checkedAtIso,
      createdAt: checkedAtIso,
      priorStatus: evidence.integrityStatus,
      notes: 'Stored evidence object could not be located in Firebase Storage.',
    };

    try {
      await store.commitIntegrityRecheck({
        workspaceId,
        evidence,
        actorUid: caller.uid,
        actorName: safeActorName,
        nextStatus: 'unavailable',
        recomputedSha256: '',
        checkRecord: unavailableCheckRecord,
        checkedAtIso,
      });
    } catch {
      return {
        status: 500,
        body: {
          error: 'Failed to persist integrity check state and audit history.',
          code: 'FIRESTORE_COMMIT_FAILED',
        },
      };
    }

    return {
      status: 404,
      body: {
        error: 'Stored evidence object could not be located in Firebase Storage.',
        code: 'STORAGE_OBJECT_NOT_FOUND',
        evidence: {
          ...evidence,
          integrityStatus: 'unavailable',
          lastIntegrityCheckAt: checkedAtIso,
          updatedAt: checkedAtIso,
          updatedBy: caller.uid,
        },
        integrityCheck: unavailableCheckRecord,
        status: 'UNAVAILABLE',
      },
    };
  }

  if (buffer.length > maxBytes) {
    return buildMaxSizeErrorResponse(buffer.length, maxBytes);
  }

  const recomputedHex = crypto.createHash('sha256').update(buffer).digest('hex');
  const nextStatus = compareSha256Digests(normalizedRecordedSha256, recomputedHex);
  const checkStatus = mapGatewayIntegrityStatusToCheckStatus(nextStatus);

  const checkRecord: IntegrityCheckRecord = {
    id: generateGatewayId('chk'),
    workspaceId,
    evidenceId: evidence.id,
    evidenceName: evidenceDisplayName,
    category: evidence.category,
    storagePath: evidence.storagePath.slice(0, 300),
    recordedSha256: normalizedRecordedSha256,
    recomputedSha256: recomputedHex,
    status: checkStatus,
    checkedBy: caller.uid,
    checkedByName: safeActorName,
    checkedAt: checkedAtIso,
    createdAt: checkedAtIso,
    priorStatus: evidence.integrityStatus,
  };

  try {
    await store.commitIntegrityRecheck({
      workspaceId,
      evidence,
      actorUid: caller.uid,
      actorName: safeActorName,
      nextStatus,
      recomputedSha256: recomputedHex,
      checkRecord,
      checkedAtIso,
    });
  } catch {
    return {
      status: 500,
      body: {
        error: 'Failed to persist integrity verification result and audit history.',
        code: 'FIRESTORE_COMMIT_FAILED',
      },
    };
  }

  return {
    status: 200,
    body: {
      evidence: {
        ...evidence,
        integrityStatus: nextStatus,
        lastIntegrityCheckAt: checkedAtIso,
        updatedAt: checkedAtIso,
        updatedBy: caller.uid,
      },
      integrityCheck: checkRecord,
      status: checkStatus,
    },
  };
}

/**
 * PROOFLY enforces strict non-destructive evidence preservation (Firestore rules deny all deletes
 * on `evidence`). Direct hard deletion through the file gateway is explicitly blocked for all roles;
 * authorized admins/managers must use soft-archival instead.
 */
export async function handleEvidenceDelete(params: {
  authHeader: string | undefined;
  rawBody: unknown;
  deps?: EvidenceGatewayDeps;
}): Promise<ApiResponsePayload> {
  const callerCheck = await verifyGatewayCaller({
    authHeader: params.authHeader,
    deps: params.deps,
  });
  if (!callerCheck.ok) {
    return callerCheck.error;
  }

  const parsed = EvidenceActionSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid delete request parameters.', code: 'INVALID_DELETE_PAYLOAD' },
    };
  }

  const { workspaceId, evidenceId } = parsed.data;
  const authz = await authorizeWorkspaceCaller({
    caller: callerCheck.caller,
    workspaceId,
    requiredPermission: 'evidence:archive',
    deps: params.deps,
  });
  if (!authz.ok) {
    return authz.error;
  }

  const evidence = await authz.store.getEvidence(workspaceId, evidenceId);
  if (!evidence) {
    return {
      status: 404,
      body: { error: 'Evidence record not found in this workspace.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }

  const bindingErr = validateEvidenceBinding(workspaceId, evidenceId, evidence);
  if (bindingErr) {
    return bindingErr;
  }

  return {
    status: 403,
    body: {
      error:
        'Permanent evidence deletion is disabled by PROOFLY audit preservation policy. Use soft-archive instead.',
      code: 'EVIDENCE_IMMUTABLE_USE_ARCHIVE',
    },
  };
}

export async function handlePublicShareFileRetrieve(params: {
  rawBody: unknown;
  authHeader?: string;
  clientIp?: string | null;
  deps?: EvidenceGatewayDeps;
}): Promise<FileGatewayResponse> {
  const parsed = PublicShareFileSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      kind: 'json',
      status: 400,
      body: { error: 'Invalid share file access parameters.', code: 'INVALID_SHARE_FILE_REQUEST' },
    };
  }

  const hasCreds = params.deps?.hasCredentials ?? hasStorageAdminCredentials;
  if (!params.deps?.store && !hasCreds()) {
    return {
      kind: 'json',
      status: 503,
      body: {
        error:
          'External unauthenticated share file delivery requires server-side Firebase Admin SDK IAM credentials.',
        code: 'SHARE_VERIFICATION_REQUIRES_ADMIN_SDK',
      },
    };
  }

  const { workspaceId, shareId, evidenceId, token, password, sessionGrant, disposition } =
    parsed.data;
  let shareRate;
  try {
    shareRate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        routeKey: '/api/public/share-file',
        maxRequests: 60,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return {
        kind: 'json',
        status: err.statusCode,
        body: { error: err.message, code: err.code },
      };
    }
    return {
      kind: 'json',
      status: 503,
      body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' },
    };
  }
  if (!shareRate.allowed) {
    return {
      kind: 'json',
      status: 429,
      body: {
        error: 'Too many file requests for this share link. Please wait a minute and retry.',
        code: 'RATE_LIMIT_EXCEEDED',
      },
    };
  }

  const store = params.deps?.store ?? createAdminEvidenceGatewayStore();
  const nowMs = (params.deps?.now ?? (() => new Date()))().getTime();

  let workspace: GatewayWorkspaceDoc | null;
  let share: GatewayShareLinkDoc | null;
  try {
    [workspace, share] = await Promise.all([
      store.getWorkspace(workspaceId),
      store.getShareLink(workspaceId, shareId),
    ]);
  } catch (err) {
    if (isAdminPermissionDeniedError(err)) {
      return { kind: 'json', ...adminIamPermissionDeniedPayload() };
    }
    throw err;
  }

  if (!workspace || workspace.status !== 'active') {
    return {
      kind: 'json',
      status: 403,
      body: { error: 'Workspace is inactive or unavailable.', code: 'WORKSPACE_INACTIVE' },
    };
  }

  if (!share || share.workspaceId !== workspaceId) {
    return {
      kind: 'json',
      status: 404,
      body: { error: 'Share link not found or expired.', code: 'SHARE_NOT_FOUND' },
    };
  }

  if (share.isRevoked) {
    return {
      kind: 'json',
      status: 403,
      body: { error: 'This share link has been revoked.', code: 'SHARE_REVOKED' },
    };
  }

  if (share.expiresAt && new Date(share.expiresAt).getTime() <= nowMs) {
    return {
      kind: 'json',
      status: 410,
      body: { error: 'This share link has expired.', code: 'SHARE_EXPIRED' },
    };
  }

  const presentedHash = crypto.createHash('sha256').update(token, 'utf8').digest('hex');
  if (!timingSafeHexEqual(presentedHash, share.tokenHash)) {
    return {
      kind: 'json',
      status: 403,
      body: { error: 'Invalid share security token.', code: 'SHARE_TOKEN_INVALID' },
    };
  }

  let hasValidSessionGrant = false;
  if (sessionGrant) {
    const grantCheck = verifyShareSessionGrant({
      grant: sessionGrant,
      workspaceId,
      shareId,
      recipientEmail: share.recipientEmail ?? null,
      nowMs,
      secret: params.deps?.rateLimiterDeps?.secret,
    });
    if (!grantCheck.valid) {
      return {
        kind: 'json',
        status: 403,
        body: {
          error: 'Share preview session token is invalid or expired. Reload the share link and try again.',
          code: 'INVALID_SHARE_SESSION',
        },
      };
    }
    if (
      share.maxUses <= 0 ||
      grantCheck.payload.n < 1 ||
      grantCheck.payload.n > share.maxUses ||
      share.useCount > share.maxUses
    ) {
      return {
        kind: 'json',
        status: 403,
        body: {
          error: 'This share link has reached its maximum view limit.',
          code: 'SHARE_MAX_USES_EXCEEDED',
        },
      };
    }
    hasValidSessionGrant = true;
  } else if (share.maxUses <= 0 || share.useCount >= share.maxUses) {
    return {
      kind: 'json',
      status: 403,
      body: {
        error: 'This share link has reached its maximum view limit.',
        code: 'SHARE_MAX_USES_EXCEEDED',
      },
    };
  }

  let verifiedRecipientUid: string | undefined;
  let verifiedRecipientEmail: string | null = null;
  if (share.recipientEmail) {
    const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
    let caller: VerifiedCaller | null = null;
    try {
      caller = await verifyFn(params.authHeader);
    } catch {
      return {
        kind: 'json',
        status: 401,
        body: {
          error: 'Sign in with the designated recipient email to access this file.',
          code: 'SHARE_RECIPIENT_AUTH_REQUIRED',
        },
      };
    }
    if (
      !caller.emailVerified ||
      !caller.email ||
      caller.email.trim().toLowerCase() !== share.recipientEmail.trim().toLowerCase()
    ) {
      return {
        kind: 'json',
        status: 403,
        body: {
          error: 'Authenticated email does not match the authorized share recipient.',
          code: 'SHARE_RECIPIENT_MISMATCH',
        },
      };
    }
    verifiedRecipientUid = caller.uid;
    verifiedRecipientEmail = caller.email;
  }

  if (share.passwordHash) {
    const { verifySharePassword } = await import('../sharePassword');
    if (!password || !verifySharePassword(password, share.passwordHash)) {
      return {
        kind: 'json',
        status: 403,
        body: {
          error: 'Valid share password required to access this file.',
          code: 'SHARE_PASSWORD_INVALID',
        },
      };
    }
  }

  if (disposition === 'attachment' && !share.allowDownload) {
    return {
      kind: 'json',
      status: 403,
      body: {
        error: 'Downloading is disabled for this read-only share link.',
        code: 'SHARE_DOWNLOAD_DISABLED',
      },
    };
  }

  const evidence = await store.getEvidence(workspaceId, evidenceId);
  if (!evidence) {
    return {
      kind: 'json',
      status: 404,
      body: { error: 'Shared evidence record not found.', code: 'EVIDENCE_NOT_FOUND' },
    };
  }

  if (evidence.isArchived) {
    return {
      kind: 'json',
      status: 403,
      body: { error: 'Archived evidence cannot be served via share links.', code: 'EVIDENCE_ARCHIVED' },
    };
  }

  const bindingErr = validateEvidenceBinding(workspaceId, evidenceId, evidence);
  if (bindingErr) {
    return { kind: 'json', status: bindingErr.status, body: bindingErr.body };
  }

  const scopedIds = Array.isArray(share.resourceIds) ? share.resourceIds : [];
  const inScope =
    share.resourceType === 'transaction' || share.resourceType === 'dispute_packet'
      ? scopedIds.includes(evidenceId) ||
        evidence.transactionIds.some((txId) => scopedIds.includes(txId))
      : scopedIds.includes(evidenceId);

  if (!inScope) {
    return {
      kind: 'json',
      status: 403,
      body: {
        error: 'Requested file is outside the scope of this share link.',
        code: 'SHARE_SCOPE_VIOLATION',
      },
    };
  }

  if (share.redactedOnly && !evidence.isRedactedDerivative) {
    return {
      kind: 'json',
      status: 403,
      body: {
        error:
          'This external share link is restricted to redacted derivative files only. Original evidence cannot be accessed.',
        code: 'SHARE_ORIGINAL_ACCESS_DENIED',
      },
    };
  }

  const maxBytes = resolveEffectiveMaxBytes(params.deps?.maxFileBytes);
  if (evidence.fileSizeBytes > maxBytes) {
    const errRes = buildMaxSizeErrorResponse(evidence.fileSizeBytes, maxBytes);
    return { kind: 'json', status: errRes.status, body: errRes.body };
  }

  const buffer = await store.readStorageObject(evidence.storagePath);
  if (!buffer) {
    return {
      kind: 'json',
      status: 404,
      body: {
        error: 'Shared evidence file bytes were not found in Storage.',
        code: 'STORAGE_OBJECT_NOT_FOUND',
      },
    };
  }

  if (buffer.length > maxBytes) {
    const errRes = buildMaxSizeErrorResponse(buffer.length, maxBytes);
    return { kind: 'json', status: errRes.status, body: errRes.body };
  }

  if (store.consumeShareFileAccess) {
    const consumed = await store.consumeShareFileAccess({
      workspaceId,
      shareId,
      incrementUse: !hasValidSessionGrant,
      outcome: 'success',
      action: disposition === 'attachment' ? 'share.file_downloaded' : 'share.file_previewed',
      summary: `Delivered ${evidence.safeFileName || evidence.originalFileName} (${disposition}) via share "${share.title}".`,
      actorUid: verifiedRecipientUid,
      actorEmail: verifiedRecipientEmail,
    });
    if (!consumed.allowed) {
      if (consumed.code === 'SHARE_NOT_FOUND') {
        return {
          kind: 'json',
          status: 404,
          body: { error: 'Share link not found or expired.', code: 'SHARE_NOT_FOUND' },
        };
      }
      if (consumed.code === 'SHARE_REVOKED') {
        return {
          kind: 'json',
          status: 403,
          body: { error: 'This share link has been revoked.', code: 'SHARE_REVOKED' },
        };
      }
      return {
        kind: 'json',
        status: 403,
        body: {
          error: 'This share link has reached its maximum view limit.',
          code: 'SHARE_MAX_USES_EXCEEDED',
        },
      };
    }
  }

  return {
    kind: 'binary',
    status: 200,
    buffer,
    contentType: evidence.contentType,
    disposition,
    fileName: sanitizeHeaderFileName(evidence.safeFileName || evidence.originalFileName),
  };
}
