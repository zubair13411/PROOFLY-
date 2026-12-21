import crypto from 'node:crypto';
import { FieldValue, Timestamp, type Firestore } from 'firebase-admin/firestore';
import { z } from 'zod';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';
import {
  getNamedAdminFirestore,
  hasFirestoreAdminCredentials,
  verifyFirebaseBearerToken,
  type VerifiedCaller,
} from '../firebaseTokenVerifier';
import {
  consumeRateLimit,
  RateLimitBackendError,
  type RateLimiterDeps,
} from '../rateLimiterService';
import {
  hashSha256Hex,
  timingSafeHexEqual,
  verifySharePassword,
} from '../sharePassword';
import { buildAuditLogPayload } from './auditLog';
import type { ApiResponsePayload } from './apiHandlers';
import { createShareSessionGrant } from '../shareSessionGrant';

const VerifyShareSchema = z.object({
  workspaceId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  shareId: z
    .string()
    .min(BLUEPRINT_LIMITS.ID_MIN)
    .max(BLUEPRINT_LIMITS.ID_MAX)
    .regex(BLUEPRINT_LIMITS.ID_PATTERN),
  token: z
    .string()
    .min(16)
    .max(256)
    .regex(/^[a-fA-F0-9]+$/),
  password: z.string().max(128).optional(),
});

export interface PublicShareStoreRecord {
  id: string;
  workspaceId: string;
  resourceType: 'bundle' | 'transaction' | 'evidence' | 'report' | 'dispute_packet';
  resourceIds: string[];
  title: string;
  description?: string;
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

export interface PublicShareStore {
  isWorkspaceActive(workspaceId: string): Promise<boolean>;
  getShare(workspaceId: string, shareId: string): Promise<PublicShareStoreRecord | null>;
  recordShareAccess(params: {
    workspaceId: string;
    shareId: string;
    nextUseCount: number;
    outcome: 'success' | 'denied';
    summary: string;
    action: string;
    actorEmail?: string | null;
    actorUid?: string;
  }): Promise<void>;
  getEvidenceItems(
    workspaceId: string,
    evidenceIds: string[],
    options?: { redactedOnly?: boolean }
  ): Promise<Record<string, unknown>[]>;
  getScopedTransactionsAndPackets(params: {
    workspaceId: string;
    transactionIds: string[];
    includeDisputeDetails: boolean;
    redactedOnly?: boolean;
  }): Promise<{
    transactions: Record<string, unknown>[];
    complaints: Record<string, unknown>[];
    aiFindings: Record<string, unknown>[];
    linkedEvidence: Record<string, unknown>[];
  }>;
  getScopedReports(workspaceId: string, reportIds: string[]): Promise<Record<string, unknown>[]>;
}

export interface VerifyPublicShareDeps {
  hasCredentials?: () => boolean;
  verifyToken?: (header: string | undefined) => Promise<VerifiedCaller>;
  store?: PublicShareStore;
  now?: () => Date;
  rateLimitKey?: string;
  rateLimiterDeps?: RateLimiterDeps;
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

function scrubSensitiveTextForRedactedShare(raw: unknown): string {
  const text = typeof raw === 'string' ? raw : '';
  if (!text) return '';
  return text
    .replace(/[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g, '[REDACTED_EMAIL]')
    .replace(/(?:\+?\d[\d\s().-]{6,}\d)/g, '[REDACTED_NUMBER]')
    .replace(/\b[A-Z]{2}\d{2}[A-Z0-9]{10,30}\b/g, '[REDACTED_ACCOUNT]');
}

function projectPublicEvidenceItem(
  workspaceId: string,
  evId: string,
  ed: Record<string, unknown>,
  redactedOnly = false
): Record<string, unknown> {
  const rawOriginalName = String(ed.originalFileName ?? 'document');
  const rawSafeName = String(ed.safeFileName ?? 'document');
  return {
    id: String(ed.id ?? evId),
    workspaceId,
    originalFileName: redactedOnly
      ? scrubSensitiveTextForRedactedShare(rawOriginalName) || `redacted_${evId}`
      : rawOriginalName,
    safeFileName: redactedOnly
      ? scrubSensitiveTextForRedactedShare(rawSafeName) || `redacted_${evId}`
      : rawSafeName,
    storagePath: '',
    fileSizeBytes: Number(ed.fileSizeBytes ?? 0),
    contentType: String(ed.contentType ?? 'application/pdf'),
    fileExtension: String(ed.fileExtension ?? 'pdf'),
    category: String(ed.category ?? 'other'),
    description: redactedOnly ? '' : String(ed.description ?? ''),
    documentDate: typeof ed.documentDate === 'string' ? ed.documentDate : undefined,
    uploadedBy: '',
    uploadedByName: redactedOnly ? 'Workspace Member' : String(ed.uploadedByName ?? 'Workspace Member'),
    uploadedAt: adminTsToIso(ed.uploadedAt),
    updatedAt: adminTsToIso(ed.updatedAt),
    updatedBy: '',
    transactionIds: Array.isArray(ed.transactionIds) ? ed.transactionIds.map(String) : [],
    primaryTransactionId:
      typeof ed.primaryTransactionId === 'string' ? ed.primaryTransactionId : null,
    reviewStatus: String(ed.reviewStatus ?? 'verified'),
    extractionStatus: String(ed.extractionStatus ?? 'not_requested'),
    integrityStatus: String(ed.integrityStatus ?? 'hash_recorded'),
    sha256: String(ed.sha256 ?? ''),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: null,
    lastIntegrityCheckAt: null,
    isArchived: Boolean(ed.isArchived),
    archivedAt: null,
    archivedBy: null,
    isRedactedDerivative: Boolean(ed.isRedactedDerivative),
    redactionVersion:
      typeof ed.redactionVersion === 'number' && Number.isFinite(ed.redactionVersion)
        ? ed.redactionVersion
        : undefined,
    originalEvidenceId:
      typeof ed.originalEvidenceId === 'string' && ed.originalEvidenceId
        ? ed.originalEvidenceId
        : undefined,
    redactionVerificationStatus:
      typeof ed.redactionVerificationStatus === 'string'
        ? ed.redactionVerificationStatus
        : undefined,
    redactedAt: ed.redactedAt ? adminTsToIso(ed.redactedAt) : null,
  };
}

function projectPublicTransactionRecord(
  td: Record<string, unknown>,
  fallbackId: string,
  redactedOnly = false
): Record<string, unknown> {
  return {
    id: String(td.id ?? fallbackId),
    transactionReference: String(td.transactionReference ?? fallbackId),
    transactionCategory: String(td.transactionCategory ?? 'other'),
    customerName: redactedOnly ? 'Redacted Customer' : String(td.customerName ?? ''),
    productOrService: redactedOnly
      ? scrubSensitiveTextForRedactedShare(td.productOrService)
      : String(td.productOrService ?? ''),
    quantity: Number(td.quantity ?? 1),
    totalAmountMinor: Number(td.totalAmountMinor ?? 0),
    currency: String(td.currency ?? 'USD'),
    orderDate: String(td.orderDate ?? ''),
    paymentMethod: String(td.paymentMethod ?? ''),
    paymentStatus: String(td.paymentStatus ?? ''),
    deliveryStatus: String(td.deliveryStatus ?? ''),
    transactionStatus: String(td.transactionStatus ?? ''),
    orderReference: redactedOnly ? '' : String(td.orderReference ?? ''),
    invoiceNumber: redactedOnly ? '' : String(td.invoiceNumber ?? ''),
    courierTrackingNumber: redactedOnly ? '' : String(td.courierTrackingNumber ?? ''),
    evidenceCount: Number(td.evidenceCount ?? 0),
    unresolvedComplaintCount: Number(td.unresolvedComplaintCount ?? 0),
    notes: redactedOnly ? '' : String(td.notes ?? ''),
    provenance: 'recorded_fact',
  };
}

function projectPublicComplaintRecord(
  cd: Record<string, unknown>,
  fallbackId: string,
  transactionId: string,
  redactedOnly = false
): Record<string, unknown> {
  return {
    id: String(cd.id ?? fallbackId),
    transactionId: String(cd.transactionId ?? transactionId),
    title: redactedOnly ? 'Redacted Dispute Record' : String(cd.title ?? ''),
    description: redactedOnly ? '' : String(cd.description ?? ''),
    category: String(cd.category ?? 'other'),
    status: String(cd.status ?? 'open'),
    priority: String(cd.priority ?? 'medium'),
    reportedAt: String(cd.reportedAt ?? ''),
    resolutionSummary: redactedOnly ? '' : String(cd.resolutionSummary ?? ''),
    provenance: 'recorded_fact',
  };
}

function projectPublicAiFindingRecord(
  md: Record<string, unknown>,
  fallbackId: string,
  transactionId: string,
  redactedOnly = false
): Record<string, unknown> {
  const status = String(md.matchingStatus ?? 'suggested');
  return {
    id: String(md.id ?? fallbackId),
    transactionId: String(md.transactionId ?? transactionId),
    evidenceId: String(md.evidenceId ?? ''),
    matchingStatus: status,
    deterministicScore: Number(md.deterministicScore ?? 0),
    explanation: redactedOnly
      ? scrubSensitiveTextForRedactedShare(md.explanation)
      : String(md.explanation ?? ''),
    provenance:
      typeof md.provenance === 'string' && md.provenance
        ? md.provenance
        : status === 'confirmed' || status === 'rejected'
          ? 'human_reviewed'
          : 'ai_suggestion',
  };
}

function projectPublicReportRecord(
  rd: Record<string, unknown>,
  fallbackId: string,
  redactedOnly = false
): Record<string, unknown> {
  return {
    id: String(rd.id ?? fallbackId),
    reportNumber: String(rd.reportNumber ?? fallbackId),
    title: redactedOnly
      ? scrubSensitiveTextForRedactedShare(rd.title ?? 'PROOFLY Report')
      : String(rd.title ?? 'PROOFLY Report'),
    reportType: String(rd.reportType ?? 'transaction_dossier'),
    description: redactedOnly ? '' : String(rd.description ?? ''),
    summary: redactedOnly ? '' : String(rd.summary ?? ''),
    format: String(rd.format ?? 'pdf'),
    recordCounts: rd.recordCounts && typeof rd.recordCounts === 'object' ? rd.recordCounts : {},
    createdAt: adminTsToIso(rd.createdAt),
    provenance: 'recorded_fact',
  };
}

function maskEmailHint(email: string): string {
  const [local, domain] = email.split('@');
  if (!local || !domain) return '***';
  return `${local.slice(0, 2)}***@${domain}`;
}

export function createFirestorePublicShareStore(dbArg?: Firestore): PublicShareStore {
  const db = dbArg ?? getNamedAdminFirestore();

  return {
    async isWorkspaceActive(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      return snap.exists && String(snap.data()?.status ?? '') === 'active';
    },

    async getShare(workspaceId, shareId) {
      const snap = await db
        .collection('workspaces')
        .doc(workspaceId)
        .collection('shareLinks')
        .doc(shareId)
        .get();
      if (!snap.exists) return null;
      const d = snap.data() ?? {};
      return {
        id: String(d.id ?? shareId),
        workspaceId: String(d.workspaceId ?? workspaceId),
        resourceType: (d.resourceType as PublicShareStoreRecord['resourceType']) ?? 'bundle',
        resourceIds: Array.isArray(d.resourceIds) ? d.resourceIds.map(String).slice(0, 25) : [],
        title: String(d.title ?? 'Shared Record'),
        description: typeof d.description === 'string' ? d.description : undefined,
        tokenHash: String(d.tokenHash ?? ''),
        passwordHash: typeof d.passwordHash === 'string' ? d.passwordHash : null,
        recipientEmail: typeof d.recipientEmail === 'string' ? d.recipientEmail : null,
        expiresAt: adminTsToIso(d.expiresAt),
        maxUses: Number(d.maxUses ?? 1),
        useCount: Number(d.useCount ?? 0),
        isRevoked: Boolean(d.isRevoked),
        allowDownload: Boolean(d.allowDownload),
        redactedOnly: Boolean(d.redactedOnly),
      };
    },

    async recordShareAccess({
      workspaceId,
      shareId,
      nextUseCount,
      outcome,
      summary,
      action,
      actorEmail,
      actorUid,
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

      if (outcome === 'success') {
        await db.runTransaction(async (tx) => {
          const shareSnap = await tx.get(shareRef);
          if (!shareSnap.exists) {
            throw new Error('SHARE_NOT_FOUND');
          }
          const data = shareSnap.data() ?? {};
          const currentUseCount = Number(data.useCount ?? 0);
          const currentMaxUses = Number(data.maxUses ?? 1);
          if (Boolean(data.isRevoked)) {
            throw new Error('SHARE_REVOKED');
          }
          if (currentMaxUses <= 0 || currentUseCount >= currentMaxUses) {
            throw new Error('SHARE_MAX_USES_EXCEEDED');
          }
          tx.update(shareRef, {
            useCount: Math.max(nextUseCount, currentUseCount + 1),
            lastAccessedAt: FieldValue.serverTimestamp(),
            updatedAt: FieldValue.serverTimestamp(),
          });
          tx.set(wsRef.collection('auditLogs').doc(logPayload.id), {
            ...logPayload,
            createdAt: FieldValue.serverTimestamp(),
          });
        });
        return;
      }

      await wsRef.collection('auditLogs').doc(logPayload.id).set({
        ...logPayload,
        createdAt: FieldValue.serverTimestamp(),
      });
    },

    async getEvidenceItems(workspaceId, evidenceIds, options) {
      const items: Record<string, unknown>[] = [];
      const redactedOnly = Boolean(options?.redactedOnly);
      for (const evId of evidenceIds.slice(0, 25)) {
        if (!BLUEPRINT_LIMITS.ID_PATTERN.test(evId)) continue;
        const snap = await db
          .collection('workspaces')
          .doc(workspaceId)
          .collection('evidence')
          .doc(evId)
          .get();
        if (!snap.exists) continue;
        const ed = snap.data() ?? {};
        if (ed.isArchived) continue;
        if (redactedOnly && ed.isRedactedDerivative !== true) continue;
        items.push(projectPublicEvidenceItem(workspaceId, evId, ed, redactedOnly));
      }
      return items;
    },

    async getScopedTransactionsAndPackets({
      workspaceId,
      transactionIds,
      includeDisputeDetails,
      redactedOnly,
    }) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const transactions: Record<string, unknown>[] = [];
      const complaints: Record<string, unknown>[] = [];
      const aiFindings: Record<string, unknown>[] = [];
      const linkedEvidenceMap = new Map<string, Record<string, unknown>>();

      for (const txId of transactionIds.slice(0, 25)) {
        if (!BLUEPRINT_LIMITS.ID_PATTERN.test(txId)) continue;
        const txSnap = await wsRef.collection('transactions').doc(txId).get();
        if (!txSnap.exists) continue;
        const td = txSnap.data() ?? {};
        if (td.isArchived) continue;

        transactions.push(
          projectPublicTransactionRecord(td, txId, Boolean(redactedOnly))
        );

        const evSnap = await wsRef
          .collection('evidence')
          .where('transactionIds', 'array-contains', txId)
          .limit(30)
          .get();
        for (const eDoc of evSnap.docs) {
          const ed = eDoc.data() ?? {};
          if (ed.isArchived) continue;
          if (redactedOnly && ed.isRedactedDerivative !== true) continue;
          linkedEvidenceMap.set(
            eDoc.id,
            projectPublicEvidenceItem(workspaceId, eDoc.id, ed, Boolean(redactedOnly))
          );
        }

        if (includeDisputeDetails) {
          const cmpSnap = await wsRef
            .collection('complaints')
            .where('transactionId', '==', txId)
            .limit(20)
            .get();
          for (const cDoc of cmpSnap.docs) {
            const cd = cDoc.data() ?? {};
            complaints.push(
              projectPublicComplaintRecord(cd, cDoc.id, txId, Boolean(redactedOnly))
            );
          }

          const matchSnap = await wsRef
            .collection('matchingSuggestions')
            .where('candidateTransactionId', '==', txId)
            .limit(20)
            .get();
          for (const mDoc of matchSnap.docs) {
            const md = mDoc.data() ?? {};
            aiFindings.push(
              projectPublicAiFindingRecord(md, mDoc.id, txId, Boolean(redactedOnly))
            );
          }
        }
      }

      return {
        transactions,
        complaints,
        aiFindings,
        linkedEvidence: Array.from(linkedEvidenceMap.values()),
      };
    },

    async getScopedReports(workspaceId, reportIds) {
      const wsRef = db.collection('workspaces').doc(workspaceId);
      const reports: Record<string, unknown>[] = [];
      for (const repId of reportIds.slice(0, 25)) {
        if (!BLUEPRINT_LIMITS.ID_PATTERN.test(repId)) continue;
        const repSnap = await wsRef.collection('reports').doc(repId).get();
        if (!repSnap.exists) continue;
        const rd = repSnap.data() ?? {};
        if (rd.isArchived) continue;
        reports.push(projectPublicReportRecord(rd, repId, false));
      }
      return reports;
    },
  };
}

export async function handleVerifyPublicShare(params: {
  rawBody: unknown;
  authHeader?: string;
  clientIp?: string | null;
  deps?: VerifyPublicShareDeps;
  hasCredentials?: () => boolean;
}): Promise<ApiResponsePayload> {
  const parsed = VerifyShareSchema.safeParse(params.rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: { error: 'Invalid share link verification parameters.' },
    };
  }

  const { workspaceId, shareId, token, password } = parsed.data;
  let rate;
  try {
    rate = await consumeRateLimit(
      {
        clientIp: params.clientIp ?? '',
        routeKey: '/api/public/share-verify',
        maxRequests: 30,
        windowMs: 60_000,
      },
      params.deps?.rateLimiterDeps
    );
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    return { status: 503, body: { error: 'Rate limit backend unavailable.', code: 'RATE_LIMIT_BACKEND_UNAVAILABLE' } };
  }
  if (!rate.allowed) {
    return {
      status: 429,
      body: { error: 'Too many verification attempts. Please wait a minute and retry.' },
    };
  }

  const credsCheck =
    params.deps?.hasCredentials ?? params.hasCredentials ?? hasFirestoreAdminCredentials;
  if (!params.deps?.store && !credsCheck()) {
    return {
      status: 503,
      body: {
        error:
          'External unauthenticated share link verification requires server-side Firebase Admin SDK IAM credentials.',
        code: 'SHARE_VERIFICATION_REQUIRES_ADMIN_SDK',
      },
    };
  }

  const store = params.deps?.store ?? createFirestorePublicShareStore();
  const presentedHash = hashSha256Hex(token);
  const nowMs = (params.deps?.now ?? (() => new Date()))().getTime();

  try {
    const [wsActive, share] = await Promise.all([
      store.isWorkspaceActive(workspaceId),
      store.getShare(workspaceId, shareId),
    ]);

    if (!wsActive) {
      return { status: 403, body: { error: 'Workspace is inactive or unavailable.' } };
    }

    if (!share || share.workspaceId !== workspaceId) {
      return { status: 404, body: { error: 'Share link not found or expired.' } };
    }

    if (!timingSafeHexEqual(presentedHash, share.tokenHash)) {
      await store.recordShareAccess({
        workspaceId,
        shareId,
        nextUseCount: share.useCount,
        outcome: 'denied',
        action: 'share.access_denied',
        summary: 'Denied external share access due to invalid security token.',
      });
      return { status: 403, body: { error: 'Invalid share security token.' } };
    }

    if (share.isRevoked) {
      return { status: 403, body: { error: 'This share link has been revoked.' } };
    }

    if (share.expiresAt && new Date(share.expiresAt).getTime() <= nowMs) {
      return { status: 410, body: { error: 'This share link has expired.' } };
    }

    if (share.maxUses <= 0 || share.useCount >= share.maxUses) {
      return {
        status: 403,
        body: {
          error: 'This share link has reached its maximum view limit.',
          code: 'SHARE_MAX_USES_EXCEEDED',
        },
      };
    }

    let verifiedEmail: string | null = null;
    let verifiedUid: string | undefined;

    if (share.recipientEmail) {
      const verifyFn = params.deps?.verifyToken ?? verifyFirebaseBearerToken;
      let caller: VerifiedCaller | null = null;
      try {
        caller = await verifyFn(params.authHeader);
      } catch {
        return {
          status: 401,
          body: {
            error: `Sign in with the designated recipient email (${maskEmailHint(
              share.recipientEmail
            )}) to access this restricted share.`,
            code: 'SHARE_RECIPIENT_AUTH_REQUIRED',
            shareMeta: {
              id: share.id,
              title: share.title,
              resourceType: share.resourceType,
              expiresAt: share.expiresAt,
              requiresRecipientAuth: true,
              recipientHint: maskEmailHint(share.recipientEmail),
              requiresPassword: Boolean(share.passwordHash),
            },
          },
        };
      }

      if (
        !caller.emailVerified ||
        !caller.email ||
        caller.email.trim().toLowerCase() !== share.recipientEmail.trim().toLowerCase()
      ) {
        await store.recordShareAccess({
          workspaceId,
          shareId,
          nextUseCount: share.useCount,
          outcome: 'denied',
          action: 'share.access_denied',
          actorUid: caller.uid,
          actorEmail: caller.email,
          summary: `Denied restricted share access to ${caller.email || caller.uid}.`,
        });
        return {
          status: 403,
          body: {
            error: 'Your signed-in account does not match the authorized recipient email for this share.',
            code: 'SHARE_RECIPIENT_MISMATCH',
          },
        };
      }

      verifiedEmail = caller.email;
      verifiedUid = caller.uid;
    }

    if (share.passwordHash) {
      if (!password) {
        return {
          status: 401,
          body: {
            error: 'This shared record is password-protected.',
            code: 'SHARE_PASSWORD_REQUIRED',
            shareMeta: {
              id: share.id,
              title: share.title,
              resourceType: share.resourceType,
              expiresAt: share.expiresAt,
              requiresPassword: true,
              requiresRecipientAuth: Boolean(share.recipientEmail),
            },
          },
        };
      }
      if (!verifySharePassword(password, share.passwordHash)) {
        await store.recordShareAccess({
          workspaceId,
          shareId,
          nextUseCount: share.useCount,
          outcome: 'denied',
          action: 'share.access_denied',
          actorUid: verifiedUid,
          actorEmail: verifiedEmail,
          summary: 'Denied external share access due to incorrect password.',
        });
        return {
          status: 403,
          body: {
            error: 'Incorrect share password. Verify with the workspace sender.',
            code: 'SHARE_PASSWORD_INVALID',
            shareMeta: {
              id: share.id,
              title: share.title,
              resourceType: share.resourceType,
              expiresAt: share.expiresAt,
              requiresPassword: true,
            },
          },
        };
      }
    }

    const nextUseCount = share.useCount + 1;
    await store.recordShareAccess({
      workspaceId,
      shareId,
      nextUseCount,
      outcome: 'success',
      action: 'share.accessed',
      actorUid: verifiedUid,
      actorEmail: verifiedEmail,
      summary: `External share "${share.title}" accessed (${nextUseCount}/${share.maxUses}).`,
    });

    const resourceIds = share.resourceIds.slice(0, 25);
    let evidenceItems: Record<string, unknown>[] = [];
    let transactions: Record<string, unknown>[] = [];
    let complaints: Record<string, unknown>[] = [];
    let aiFindings: Record<string, unknown>[] = [];
    let reports: Record<string, unknown>[] = [];

    const redactedOnly = Boolean(share.redactedOnly);
    if (share.resourceType === 'evidence' || share.resourceType === 'bundle') {
      const rawItems = await store.getEvidenceItems(workspaceId, resourceIds, { redactedOnly });
      evidenceItems = redactedOnly
        ? rawItems
            .filter((item) => item.isRedactedDerivative === true)
            .map((item, idx) =>
              projectPublicEvidenceItem(workspaceId, String(item.id ?? `ev_${idx}`), item, true)
            )
        : rawItems;
    } else if (
      share.resourceType === 'transaction' ||
      share.resourceType === 'dispute_packet'
    ) {
      const scoped = await store.getScopedTransactionsAndPackets({
        workspaceId,
        transactionIds: resourceIds,
        includeDisputeDetails: share.resourceType === 'dispute_packet',
        redactedOnly,
      });
      transactions = redactedOnly
        ? scoped.transactions.map((tx, idx) =>
            projectPublicTransactionRecord(tx, String(tx.id ?? `tx_${idx}`), true)
          )
        : scoped.transactions;
      complaints = redactedOnly
        ? scoped.complaints.map((cmp, idx) =>
            projectPublicComplaintRecord(
              cmp,
              String(cmp.id ?? `cmp_${idx}`),
              String(cmp.transactionId ?? ''),
              true
            )
          )
        : scoped.complaints;
      aiFindings = redactedOnly
        ? scoped.aiFindings.map((finding, idx) =>
            projectPublicAiFindingRecord(
              finding,
              String(finding.id ?? `ai_${idx}`),
              String(finding.transactionId ?? ''),
              true
            )
          )
        : scoped.aiFindings;
      evidenceItems = redactedOnly
        ? scoped.linkedEvidence
            .filter((item) => item.isRedactedDerivative === true)
            .map((item, idx) =>
              projectPublicEvidenceItem(workspaceId, String(item.id ?? `ev_${idx}`), item, true)
            )
        : scoped.linkedEvidence;
    } else if (share.resourceType === 'report') {
      const rawReports = await store.getScopedReports(workspaceId, resourceIds);
      reports = redactedOnly
        ? rawReports.map((rep, idx) =>
            projectPublicReportRecord(rep, String(rep.id ?? `rep_${idx}`), true)
          )
        : rawReports;
    }

    const sanitizedDescription = share.description
      ? redactedOnly
        ? scrubSensitiveTextForRedactedShare(share.description)
        : share.description
      : undefined;

    const sessionGrant = createShareSessionGrant({
      workspaceId,
      shareId,
      useNumber: nextUseCount,
      maxUses: share.maxUses,
      recipientEmail: share.recipientEmail ?? null,
      expiresAt: share.expiresAt,
      nowMs,
      secret: params.deps?.rateLimiterDeps?.secret,
    });

    return {
      status: 200,
      body: {
        shareLink: {
          id: share.id,
          workspaceId,
          resourceType: share.resourceType,
          title: redactedOnly ? scrubSensitiveTextForRedactedShare(share.title) : share.title,
          ...(sanitizedDescription ? { description: sanitizedDescription } : {}),
          expiresAt: share.expiresAt,
          allowDownload: share.allowDownload,
          redactedOnly,
          remainingViews: Math.max(0, share.maxUses - nextUseCount),
          recipientRestricted: Boolean(share.recipientEmail),
          requiresPassword: Boolean(share.passwordHash),
        },
        sessionGrant,
        evidenceItems,
        transactions,
        complaints,
        aiFindings,
        reports,
        disclaimer:
          'Read-only external snapshot generated by PROOFLY. Recorded transaction/evidence facts are separated from unverified AI suggestions.',
      },
    };
  } catch (err) {
    if (err instanceof RateLimitBackendError) {
      return { status: err.statusCode, body: { error: err.message, code: err.code } };
    }
    const errMsg = err instanceof Error ? err.message : '';
    if (errMsg === 'SHARE_MAX_USES_EXCEEDED') {
      return {
        status: 403,
        body: {
          error: 'This share link has reached its maximum view limit.',
          code: 'SHARE_MAX_USES_EXCEEDED',
        },
      };
    }
    if (errMsg === 'SHARE_REVOKED') {
      return {
        status: 403,
        body: { error: 'This share link has been revoked.', code: 'SHARE_REVOKED' },
      };
    }
    if (errMsg === 'SHARE_NOT_FOUND') {
      return {
        status: 404,
        body: { error: 'Share link not found or expired.', code: 'SHARE_NOT_FOUND' },
      };
    }
    return {
      status: 500,
      body: { error: 'Unable to verify share link right now.' },
    };
  }
}
