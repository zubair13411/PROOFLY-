import {
  collection,
  doc,
  getCountFromServer,
  getDoc,
  getDocs,
  limit,
  orderBy,
  query,
  serverTimestamp,
  startAfter,
  where,
  writeBatch,
  type DocumentData,
  type QueryConstraint,
  type QueryDocumentSnapshot,
} from 'firebase/firestore';
import { auth, db, isStorageConfigured } from '../firebase/firebase';
import { getOptionalAppCheckHeaders } from '../firebase/appCheck';
import {
  isAdminApiUnavailableCached,
  markAdminApiUnavailable,
} from '../workspace/adminApiClient';
import {
  OperationType,
  handleFirestoreError,
  nullableTimestampToIso,
  timestampToIso,
} from '../firebase/firestore';
import {
  archiveLocalEvidence,
  filterAndSortEvidenceRecords,
  getLocalEvidenceBlob,
  getLocalEvidenceById,
  isLocalEvidenceRecord,
  linkLocalEvidenceToTransaction,
  listLocalEvidenceForWorkspace,
  recheckLocalEvidenceIntegrity,
  restoreLocalEvidence,
  saveLocalEvidenceUpload,
  unlinkLocalEvidenceFromTransaction,
  updateLocalEvidenceMetadata,
} from './localEvidenceVault';
import { validateBinaryAssetResponse } from '../../utils/demoAssetUrl';

export { isLocalEvidenceRecord };
import type {
  EvidenceCategory,
  EvidenceQueryFilters,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
  EvidenceReviewStatus,
  EvidenceUploadInput,
} from '../../types/evidence';
import type { IntegrityCheckRecord, IntegrityComparisonState } from '../../types/integrity';
import type { TransactionRecord } from '../../types/transaction';
import type {
  OfflineSyncReconcileRequest,
  OfflineSyncReconcileResponse,
} from '../../types/offline';
import {
  EVIDENCE_BLUEPRINT_LIMITS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatFileSize,
  sanitizeReferenceIdentifiers,
  validateEvidenceFile,
  validateEvidenceMetadataInput,
} from '../../utils/evidenceValidation';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';
import { demoAssetRepository } from '../../demo/DemoAssetRepository';

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunkSize));
  }
  return btoa(binary);
}

async function getActiveBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Sign in with a verified account to transfer workspace evidence files.');
  }
  return user.getIdToken();
}

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export function toFriendlyStorageMessage(error: unknown): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code ?? '')
      : '';
  const msg = error instanceof Error ? error.message : String(error ?? '');

  if (code === 'storage/canceled' || msg.toLowerCase().includes('storage/canceled')) {
    return 'Upload was canceled before completion. No file record was saved.';
  }
  if (code === 'storage/unauthorized' || msg.toLowerCase().includes('storage/unauthorized')) {
    return 'Firebase Storage denied this file operation. Confirm your email is verified and Storage rules are deployed on the Firebase project.';
  }
  if (code === 'storage/object-not-found') {
    return 'The underlying file object could not be located in Firebase Storage.';
  }
  if (code === 'storage/quota-exceeded') {
    return 'Firebase Storage bucket quota has been reached for this project.';
  }
  if (
    code === 'storage/bucket-not-found' ||
    code === 'storage/project-not-found' ||
    msg.toLowerCase().includes('bucket')
  ) {
    return 'Firebase Storage bucket is not provisioned or reachable yet. Enable Cloud Storage in Firebase Console for cohesive-listener-vt8c4.';
  }
  if (code === 'storage/retry-limit-exceeded') {
    return 'Network timeout exceeded while transferring the file. Check your connection and retry.';
  }
  return msg || 'File transfer failed in Firebase Storage.';
}

export function mapEvidenceDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): EvidenceRecord {
  const txIds = Array.isArray(data.transactionIds)
    ? data.transactionIds.map((x) => String(x)).filter(Boolean)
    : [];
  const primaryTx =
    typeof data.primaryTransactionId === 'string' && data.primaryTransactionId
      ? data.primaryTransactionId
      : txIds[0] ?? null;

  return {
    id: String(data.id ?? id),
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
      typeof data.documentDate === 'string' && data.documentDate ? data.documentDate : undefined,
    referenceIdentifiers:
      data.referenceIdentifiers && typeof data.referenceIdentifiers === 'object'
        ? sanitizeReferenceIdentifiers(data.referenceIdentifiers as EvidenceReferenceIdentifiers)
        : undefined,
    uploadedBy: String(data.uploadedBy ?? ''),
    uploadedByName: String(data.uploadedByName ?? 'Member'),
    uploadedAt: timestampToIso(data.uploadedAt),
    updatedAt: timestampToIso(data.updatedAt),
    updatedBy: String(data.updatedBy ?? ''),
    transactionIds: txIds,
    primaryTransactionId: primaryTx,
    reviewStatus: (data.reviewStatus as EvidenceReviewStatus) ?? 'pending_review',
    extractionStatus:
      (data.extractionStatus as EvidenceRecord['extractionStatus']) ?? 'not_requested',
    integrityStatus:
      (data.integrityStatus as EvidenceRecord['integrityStatus']) ?? 'unavailable',
    sha256: String(data.sha256 ?? ''),
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: nullableTimestampToIso(data.hashCalculatedAt),
    lastIntegrityCheckAt: nullableTimestampToIso(data.lastIntegrityCheckAt),
    isArchived: Boolean(data.isArchived),
    archivedAt: nullableTimestampToIso(data.archivedAt),
    archivedBy: typeof data.archivedBy === 'string' && data.archivedBy ? data.archivedBy : null,
    isRedactedDerivative: Boolean(data.isRedactedDerivative),
    originalEvidenceId:
      typeof data.originalEvidenceId === 'string' && data.originalEvidenceId
        ? data.originalEvidenceId
        : null,
    redactionJobId:
      typeof data.redactionJobId === 'string' && data.redactionJobId ? data.redactionJobId : null,
    redactionVersion:
      typeof data.redactionVersion === 'number' && Number.isFinite(data.redactionVersion)
        ? data.redactionVersion
        : null,
    redactionVerificationStatus:
      typeof data.redactionVerificationStatus === 'string'
        ? (data.redactionVerificationStatus as EvidenceRecord['redactionVerificationStatus'])
        : null,
    approvedDetectionCount:
      typeof data.approvedDetectionCount === 'number' && Number.isFinite(data.approvedDetectionCount)
        ? data.approvedDetectionCount
        : null,
    redactedAt: nullableTimestampToIso(data.redactedAt),
    redactedBy: typeof data.redactedBy === 'string' && data.redactedBy ? data.redactedBy : null,
  };
}

export class EvidenceUploadHttpError extends Error {
  status: number;
  code?: string;

  constructor(message: string, status: number, code?: string) {
    super(message);
    this.name = 'EvidenceUploadHttpError';
    this.status = status;
    this.code = code;
  }
}

function isServerGatewayUnavailable(status: number, code?: string): boolean {
  return (
    status === 503 &&
    (code === 'ADMIN_CREDENTIALS_REQUIRED' || code === 'ADMIN_IAM_PERMISSION_DENIED')
  );
}

function currentOwnerUid(explicitUid?: string): string {
  return explicitUid || auth.currentUser?.uid || '';
}

export async function reconcileOfflineUploadOnServer(
  req: OfflineSyncReconcileRequest
): Promise<OfflineSyncReconcileResponse> {
  if (isDemoWorkspace(req.workspaceId)) {
    return {
      status: 'clear_to_upload',
      existingByRequestId: null,
      duplicateBySha256: [],
      missingTransactionIds: [],
      archivedTransactionIds: [],
      message: 'Ready to sync in isolated VITTORE demo session.',
    };
  }
  const [token, appCheckHeaders] = await Promise.all([
    getActiveBearerToken(),
    getOptionalAppCheckHeaders(),
  ]);
  const response = await fetch('/api/evidence/sync-reconcile', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...appCheckHeaders,
    },
    body: JSON.stringify(req),
  });

  const payload = (await response.json().catch(() => ({}))) as Partial<OfflineSyncReconcileResponse> & {
    error?: string;
    code?: string;
  };

  if (!response.ok || !payload.status) {
    throw new EvidenceUploadHttpError(
      payload.error || `Unable to reconcile offline item with server (HTTP ${response.status}).`,
      response.status,
      payload.code
    );
  }

  return {
    status: payload.status,
    existingByRequestId: payload.existingByRequestId ?? null,
    duplicateBySha256: payload.duplicateBySha256 ?? [],
    conflictReason: payload.conflictReason,
    missingTransactionIds: payload.missingTransactionIds ?? [],
    archivedTransactionIds: payload.archivedTransactionIds ?? [],
    message: payload.message ?? 'Reconciliation completed.',
  };
}
export async function uploadEvidenceFile(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  input: EvidenceUploadInput;
  onProgress?: (percent: number, stage: 'hashing' | 'uploading' | 'saving') => void;
  onTaskCreated?: (cancelFn: () => void) => void;
}): Promise<EvidenceRecord> {
  const { workspaceId, actorUid, actorName, input, onProgress, onTaskCreated } = params;

  if (input.file.size > MAX_EVIDENCE_FILE_BYTES) {
    throw new Error(
      `Maximum evidence file size is ${MAX_EVIDENCE_FILE_LABEL}. Selected file is ${formatFileSize(
        input.file.size
      )} (${input.file.size.toLocaleString('en-US')} bytes).`
    );
  }

  const fileCheck = validateEvidenceFile({
    name: input.file.name,
    size: input.file.size,
    type: input.file.type,
    maxBytes: MAX_EVIDENCE_FILE_BYTES,
  });
  if (!fileCheck.valid) {
    throw new Error(fileCheck.error ?? 'Selected file is invalid.');
  }

  const uniqueTxIds = Array.from(new Set((input.transactionIds ?? []).filter(Boolean)));
  const cleanRefs = sanitizeReferenceIdentifiers(input.referenceIdentifiers);
  const metaCheck = validateEvidenceMetadataInput({
    category: input.category,
    description: input.description,
    documentDate: input.documentDate,
    transactionIds: uniqueTxIds,
    referenceIdentifiers: cleanRefs,
  });
  if (!metaCheck.valid) {
    const firstMsg = Object.values(metaCheck.errors)[0] ?? 'Invalid evidence metadata.';
    throw new Error(firstMsg);
  }

  onProgress?.(5, 'hashing');
  if (isDemoWorkspace(workspaceId)) {
    onProgress?.(40, 'uploading');
    const created = await demoRepository.uploadEvidence(input, actorUid, actorName);
    onProgress?.(100, 'saving');
    return created;
  }
  const fileBuffer = await input.file.arrayBuffer();

  const saveLocally = async (): Promise<EvidenceRecord> => {
    onProgress?.(60, 'saving');
    const localRecord = await saveLocalEvidenceUpload({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      actorName,
      originalFileName: fileCheck.originalFileName,
      safeFileName: fileCheck.safeFileName,
      canonicalContentType: fileCheck.canonicalContentType,
      fileExtension: fileCheck.fileExtension,
      fileBuffer,
      category: input.category,
      description: input.description,
      documentDate: input.documentDate || undefined,
      transactionIds: uniqueTxIds,
      referenceIdentifiers: cleanRefs,
    });
    onProgress?.(100, 'saving');
    return localRecord;
  };

  if (!isStorageConfigured || isAdminApiUnavailableCached()) {
    return saveLocally();
  }

  const [token, appCheckHeaders] = await Promise.all([
    getActiveBearerToken(),
    getOptionalAppCheckHeaders(),
  ]);
  const fileBase64 = arrayBufferToBase64(fileBuffer);

  const payload = JSON.stringify({
    workspaceId,
    actorName,
    fileName: fileCheck.originalFileName,
    contentType: fileCheck.canonicalContentType,
    fileBase64,
    category: input.category,
    description: input.description,
    documentDate: input.documentDate || '',
    transactionIds: uniqueTxIds,
    ...(cleanRefs ? { referenceIdentifiers: cleanRefs } : {}),
    ...(input.clientRequestId ? { clientRequestId: input.clientRequestId } : {}),
    ...(input.localSha256 ? { localSha256: input.localSha256 } : {}),
    ...(input.capturedOfflineAt ? { capturedOfflineAt: input.capturedOfflineAt } : {}),
  });

  onProgress?.(12, 'uploading');

  let responseData: {
    evidence?: EvidenceRecord;
    error?: string;
    idempotentReplay?: boolean;
  };
  try {
    responseData = await new Promise<{
      evidence?: EvidenceRecord;
      error?: string;
      idempotentReplay?: boolean;
    }>((resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open('POST', '/api/evidence/upload', true);
      xhr.setRequestHeader('Content-Type', 'application/json');
      xhr.setRequestHeader('Authorization', `Bearer ${token}`);
      for (const [headerName, headerValue] of Object.entries(appCheckHeaders)) {
        xhr.setRequestHeader(headerName, headerValue);
      }

      onTaskCreated?.(() => {
        xhr.abort();
      });

      xhr.upload.onprogress = (evt) => {
        if (evt.lengthComputable && evt.total > 0) {
          const pct = Math.min(
            90,
            Math.max(12, Math.round((evt.loaded / evt.total) * 78) + 12)
          );
          onProgress?.(pct, 'uploading');
        }
      };

      xhr.upload.onload = () => {
        onProgress?.(94, 'saving');
      };

      xhr.onabort = () => {
        reject(
          new EvidenceUploadHttpError(
            'Upload was canceled before completion. No file record was saved.',
            0,
            'UPLOAD_CANCELED'
          )
        );
      };

      xhr.onerror = () => {
        reject(
          new EvidenceUploadHttpError(
            'Unable to reach the server evidence gateway. Check your connection and retry.',
            0,
            'NETWORK_ERROR'
          )
        );
      };

      xhr.onload = () => {
        let parsed: {
          evidence?: EvidenceRecord;
          error?: string;
          code?: string;
          idempotentReplay?: boolean;
        } = {};
        try {
          parsed = JSON.parse(xhr.responseText || '{}') as {
            evidence?: EvidenceRecord;
            error?: string;
            code?: string;
            idempotentReplay?: boolean;
          };
        } catch {
          parsed = { error: xhr.responseText?.trim() || undefined };
        }

        if (xhr.status >= 200 && xhr.status < 300 && parsed.evidence) {
          resolve(parsed);
          return;
        }
        const errDetail =
          parsed.error ||
          (xhr.responseText && xhr.responseText.length < 200 ? xhr.responseText : null) ||
          `Evidence upload failed with status ${xhr.status} (${xhr.statusText || 'OK'}). Please verify file format and size and retry.`;
        reject(new EvidenceUploadHttpError(errDetail, xhr.status, parsed.code));
      };

      xhr.send(payload);
    });
  } catch (err) {
    if (
      err instanceof EvidenceUploadHttpError &&
      isServerGatewayUnavailable(err.status, err.code)
    ) {
      markAdminApiUnavailable();
      return saveLocally();
    }
    throw err;
  }

  onProgress?.(100, 'saving');
  if (!responseData.evidence) {
    throw new Error('Evidence upload completed without returning a valid record.');
  }
  return responseData.evidence;
}

export async function getEvidenceById(
  workspaceId: string,
  evidenceId: string
): Promise<EvidenceRecord | null> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.getEvidenceById(evidenceId);
  }
  if (evidenceId.startsWith('ev_loc_')) {
    return getLocalEvidenceById(workspaceId, currentOwnerUid(), evidenceId);
  }
  const path = `workspaces/${workspaceId}/evidence/${evidenceId}`;
  try {
    const snap = await getDoc(doc(db, 'workspaces', workspaceId, 'evidence', evidenceId));
    if (!snap.exists()) return null;
    return mapEvidenceDoc(workspaceId, snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

export interface EvidencePageResult {
  items: EvidenceRecord[];
  lastDocSnapshot: QueryDocumentSnapshot<DocumentData> | null;
  hasMore: boolean;
}

export async function queryEvidencePage(params: {
  workspaceId: string;
  filters: EvidenceQueryFilters;
  pageSize?: number;
  cursor?: QueryDocumentSnapshot<DocumentData> | null;
}): Promise<EvidencePageResult> {
  const { workspaceId, filters, pageSize = 18, cursor = null } = params;
  if (isDemoWorkspace(workspaceId)) {
    const res = demoRepository.queryEvidence(filters);
    return {
      items: res.items,
      lastDocSnapshot: null,
      hasMore: false,
    };
  }
  const path = `workspaces/${workspaceId}/evidence`;
  const boundedLimit = Math.max(1, Math.min(pageSize, 50));

  const constraints: QueryConstraint[] = [];
  if (filters.archivedScope === 'active') {
    constraints.push(where('isArchived', '==', false));
  } else if (filters.archivedScope === 'archived') {
    constraints.push(where('isArchived', '==', true));
  }

  if (filters.category !== 'all') {
    constraints.push(where('category', '==', filters.category));
  } else if (filters.reviewStatus !== 'all') {
    constraints.push(where('reviewStatus', '==', filters.reviewStatus));
  } else if (filters.integrityStatus !== 'all') {
    constraints.push(where('integrityStatus', '==', filters.integrityStatus));
  }

  if (filters.transactionId.trim()) {
    constraints.push(where('transactionIds', 'array-contains', filters.transactionId.trim()));
  } else if (filters.linkedScope === 'unlinked') {
    constraints.push(where('primaryTransactionId', '==', null));
  }

  const sortField =
    filters.category !== 'all' ||
    filters.reviewStatus !== 'all' ||
    filters.integrityStatus !== 'all' ||
    filters.transactionId.trim()
      ? 'uploadedAt'
      : filters.sortField;

  constraints.push(orderBy(sortField, filters.sortDirection));
  if (cursor) {
    constraints.push(startAfter(cursor));
  }
  constraints.push(limit(boundedLimit + 1));

  try {
    const snap = await getDocs(
      query(collection(db, 'workspaces', workspaceId, 'evidence'), ...constraints)
    );
    const hasMore = snap.docs.length > boundedLimit;
    const pageDocs = hasMore ? snap.docs.slice(0, boundedLimit) : snap.docs;
    let items = pageDocs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));

    // Apply secondary client-side filter refinements on the bounded page
    if (filters.reviewStatus !== 'all') {
      items = items.filter((item) => item.reviewStatus === filters.reviewStatus);
    }
    if (filters.integrityStatus !== 'all') {
      items = items.filter((item) => item.integrityStatus === filters.integrityStatus);
    }
    if (filters.linkedScope === 'linked') {
      items = items.filter((item) => item.transactionIds.length > 0);
    } else if (filters.linkedScope === 'unlinked') {
      items = items.filter((item) => item.transactionIds.length === 0);
    }

    const qText = filters.search.trim().toLowerCase();
    if (qText) {
      items = items.filter(
        (item) =>
          item.originalFileName.toLowerCase().includes(qText) ||
          item.description.toLowerCase().includes(qText) ||
          item.sha256.toLowerCase().includes(qText) ||
          item.uploadedByName.toLowerCase().includes(qText)
      );
    }

    if (!cursor) {
      const localItems = await listLocalEvidenceForWorkspace(workspaceId, currentOwnerUid());
      if (localItems.length > 0) {
        const filteredLocal = filterAndSortEvidenceRecords(localItems, filters);
        if (filteredLocal.length > 0) {
          const seen = new Set(items.map((item) => item.id));
          items = filterAndSortEvidenceRecords(
            [...filteredLocal.filter((item) => !seen.has(item.id)), ...items],
            filters
          );
        }
      }
    }

    return {
      items,
      lastDocSnapshot: pageDocs.length > 0 ? pageDocs[pageDocs.length - 1] : null,
      hasMore,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchEvidenceForTransaction(
  workspaceId: string,
  transactionId: string
): Promise<EvidenceRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.queryEvidence({ archivedScope: 'active', transactionId }).items;
  }
  const path = `workspaces/${workspaceId}/evidence`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'evidence'),
      where('isArchived', '==', false),
      where('transactionIds', 'array-contains', transactionId),
      orderBy('uploadedAt', 'desc'),
      limit(50)
    );
    const snap = await getDocs(q);
    const remote = snap.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));
    const localItems = (await listLocalEvidenceForWorkspace(workspaceId, currentOwnerUid())).filter(
      (item) => !item.isArchived && item.transactionIds.includes(transactionId)
    );
    return [...localItems, ...remote];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchLinkableWorkspaceEvidence(
  workspaceId: string
): Promise<EvidenceRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.queryEvidence({ archivedScope: 'active' }).items;
  }
  const path = `workspaces/${workspaceId}/evidence`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'evidence'),
      where('isArchived', '==', false),
      orderBy('uploadedAt', 'desc'),
      limit(40)
    );
    const snap = await getDocs(q);
    const remote = snap.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));
    const localItems = (await listLocalEvidenceForWorkspace(workspaceId, currentOwnerUid())).filter(
      (item) => !item.isArchived
    );
    return [...localItems, ...remote];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function updateEvidenceMetadata(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  existing: EvidenceRecord;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  reviewStatus: Exclude<EvidenceReviewStatus, 'archived'>;
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
}): Promise<EvidenceRecord> {
  const {
    workspaceId,
    actorUid,
    existing,
    category,
    description,
    documentDate,
    reviewStatus,
    referenceIdentifiers,
  } = params;

  if (existing.isArchived) {
    throw new Error('Restore archived evidence before modifying metadata or review status.');
  }

  const cleanRefs = sanitizeReferenceIdentifiers(referenceIdentifiers);
  const check = validateEvidenceMetadataInput({
    category,
    description,
    documentDate,
    referenceIdentifiers: cleanRefs,
  });
  if (!check.valid) {
    throw new Error(Object.values(check.errors)[0] ?? 'Invalid evidence metadata.');
  }

  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.updateEvidence({
      evidenceId: existing.id,
      category,
      description,
      documentDate,
      reviewStatus,
      actorUid,
      actorName: params.actorName,
    });
  }

  if (isLocalEvidenceRecord(existing)) {
    return updateLocalEvidenceMetadata({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      evidenceId: existing.id,
      category,
      description,
      documentDate,
      reviewStatus,
      referenceIdentifiers,
    });
  }

  const evidenceRef = doc(db, 'workspaces', workspaceId, 'evidence', existing.id);
  const batch = writeBatch(db);
  const patch: Record<string, unknown> = {
    category,
    description: description.trim().slice(0, EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX),
    documentDate: documentDate?.trim() || '',
    reviewStatus,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  };
  if (referenceIdentifiers !== undefined) {
    patch.referenceIdentifiers = cleanRefs ?? {};
  }
  batch.update(evidenceRef, patch);

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/evidence/${existing.id}`
    );
  }

  const reloaded = await getEvidenceById(workspaceId, existing.id);
  if (!reloaded) throw new Error('Evidence updated but could not be reloaded.');
  return reloaded;
}

export async function linkEvidenceToTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
  transaction: Pick<TransactionRecord, 'id' | 'transactionReference' | 'evidenceCount'>;
}): Promise<EvidenceRecord> {
  const { workspaceId, actorUid, actorName, evidence, transaction } = params;
  if (evidence.isArchived) {
    throw new Error('Restore archived evidence before linking to transactions.');
  }
  if (evidence.transactionIds.includes(transaction.id)) {
    return evidence;
  }
  if (evidence.transactionIds.length >= EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS) {
    throw new Error(
      `Cannot link more than ${EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS} transactions to one file.`
    );
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.linkEvidenceToTransaction(evidence.id, transaction.id, actorUid, actorName);
    return demoRepository.getEvidenceById(evidence.id) ?? evidence;
  }

  if (isLocalEvidenceRecord(evidence)) {
    return linkLocalEvidenceToTransaction({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      evidenceId: evidence.id,
      transactionId: transaction.id,
    });
  }

  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', transaction.id);
  const linkRef = doc(
    db,
    'workspaces',
    workspaceId,
    'transactions',
    transaction.id,
    'evidenceLinks',
    evidence.id
  );
  const [txSnap, existingLinkSnap] = await Promise.all([getDoc(txRef), getDoc(linkRef)]);
  if (!txSnap.exists()) {
    throw new Error('Target transaction was not found in this workspace.');
  }

  const nextTxIds = [...evidence.transactionIds, transaction.id];
  const currentCount = Number(txSnap.data().evidenceCount ?? transaction.evidenceCount ?? 0);
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');

  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'evidence', evidence.id), {
    transactionIds: nextTxIds,
    primaryTransactionId: evidence.primaryTransactionId ?? transaction.id,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });

  if (!existingLinkSnap.exists()) {
    batch.set(linkRef, {
      id: evidence.id,
      workspaceId,
      transactionId: transaction.id,
      evidenceId: evidence.id,
      linkedBy: actorUid,
      linkedAt: serverTimestamp(),
    });
    batch.update(txRef, {
      evidenceCount: currentCount + 1,
      lastEvidenceLinkId: evidence.id,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  }

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId: transaction.id,
    transactionReference: transaction.transactionReference,
    entityType: 'evidence',
    entityId: evidence.id,
    eventType: 'evidence_linked',
    summary: `Linked ${evidence.originalFileName} to ${transaction.transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/evidence/${evidence.id}`
    );
  }

  const reloaded = await getEvidenceById(workspaceId, evidence.id);
  if (!reloaded) throw new Error('Evidence linked but could not be reloaded.');
  return reloaded;
}

export async function unlinkEvidenceFromTransaction(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
  transaction: Pick<TransactionRecord, 'id' | 'transactionReference' | 'evidenceCount'>;
}): Promise<EvidenceRecord> {
  const { workspaceId, actorUid, actorName, evidence, transaction } = params;
  if (!evidence.transactionIds.includes(transaction.id)) {
    return evidence;
  }

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.unlinkEvidenceFromTransaction(evidence.id, transaction.id, actorUid, actorName);
    return demoRepository.getEvidenceById(evidence.id) ?? evidence;
  }

  if (isLocalEvidenceRecord(evidence)) {
    return unlinkLocalEvidenceFromTransaction({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      evidenceId: evidence.id,
      transactionId: transaction.id,
    });
  }

  const txRef = doc(db, 'workspaces', workspaceId, 'transactions', transaction.id);
  const linkRef = doc(
    db,
    'workspaces',
    workspaceId,
    'transactions',
    transaction.id,
    'evidenceLinks',
    evidence.id
  );
  const [txSnap, existingLinkSnap] = await Promise.all([getDoc(txRef), getDoc(linkRef)]);

  const nextTxIds = evidence.transactionIds.filter((id) => id !== transaction.id);
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const evtId = generateId('evt');

  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'evidence', evidence.id), {
    transactionIds: nextTxIds,
    primaryTransactionId: nextTxIds[0] ?? null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });

  if (existingLinkSnap.exists()) {
    batch.delete(linkRef);
    if (txSnap.exists()) {
      const currentCount = Number(txSnap.data().evidenceCount ?? transaction.evidenceCount ?? 0);
      if (currentCount > 0) {
        batch.update(txRef, {
          evidenceCount: Math.max(0, currentCount - 1),
          lastEvidenceLinkId: evidence.id,
          updatedBy: actorUid,
          updatedAt: serverTimestamp(),
        });
      }
    }
  }

  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId: transaction.id,
    transactionReference: transaction.transactionReference,
    entityType: 'evidence',
    entityId: evidence.id,
    eventType: 'evidence_unlinked',
    summary: `Unlinked ${evidence.originalFileName} from ${transaction.transactionReference}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/evidence/${evidence.id}`
    );
  }

  const reloaded = await getEvidenceById(workspaceId, evidence.id);
  if (!reloaded) throw new Error('Evidence unlinked but could not be reloaded.');
  return reloaded;
}

export async function archiveEvidence(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
}): Promise<EvidenceRecord> {
  const { workspaceId, actorUid, actorName, evidence } = params;
  if (evidence.isArchived) return evidence;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.setEvidenceArchived(evidence.id, true, actorUid, actorName);
    return demoRepository.getEvidenceById(evidence.id) ?? { ...evidence, isArchived: true };
  }

  if (isLocalEvidenceRecord(evidence)) {
    return archiveLocalEvidence({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      evidenceId: evidence.id,
    });
  }

  const evtId = generateId('evt');
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'evidence', evidence.id), {
    isArchived: true,
    reviewStatus: 'archived',
    archivedAt: serverTimestamp(),
    archivedBy: actorUid,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(evidence.primaryTransactionId ? { transactionId: evidence.primaryTransactionId } : {}),
    entityType: 'evidence',
    entityId: evidence.id,
    eventType: 'evidence_archived',
    summary: `Soft-archived evidence file ${evidence.originalFileName}.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/evidence/${evidence.id}`
    );
  }

  const reloaded = await getEvidenceById(workspaceId, evidence.id);
  if (!reloaded) throw new Error('Evidence archived but could not be reloaded.');
  return reloaded;
}

export async function restoreEvidence(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
}): Promise<EvidenceRecord> {
  const { workspaceId, actorUid, actorName, evidence } = params;
  if (!evidence.isArchived) return evidence;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.setEvidenceArchived(evidence.id, false, actorUid, actorName);
    return demoRepository.getEvidenceById(evidence.id) ?? { ...evidence, isArchived: false };
  }

  if (isLocalEvidenceRecord(evidence)) {
    return restoreLocalEvidence({
      workspaceId,
      actorUid: currentOwnerUid(actorUid),
      evidenceId: evidence.id,
    });
  }

  const evtId = generateId('evt');
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const batch = writeBatch(db);
  batch.update(doc(db, 'workspaces', workspaceId, 'evidence', evidence.id), {
    isArchived: false,
    reviewStatus: 'pending_review',
    archivedAt: null,
    archivedBy: null,
    updatedBy: actorUid,
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    ...(evidence.primaryTransactionId ? { transactionId: evidence.primaryTransactionId } : {}),
    entityType: 'evidence',
    entityId: evidence.id,
    eventType: 'evidence_restored',
    summary: `Restored evidence file ${evidence.originalFileName} from archive.`,
    actorUid,
    actorName: safeActorName,
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.UPDATE,
      `workspaces/${workspaceId}/evidence/${evidence.id}`
    );
  }

  const reloaded = await getEvidenceById(workspaceId, evidence.id);
  if (!reloaded) throw new Error('Evidence restored but could not be reloaded.');
  return reloaded;
}

export async function fetchEvidenceBlob(
  evidence: EvidenceRecord,
  disposition: 'inline' | 'attachment' = 'inline'
): Promise<Blob> {
  if (isDemoWorkspace(evidence.workspaceId)) {
    const blob = await demoAssetRepository.getBlobForPreviewOrDownload(
      evidence.id,
      evidence.storagePath
    );
    if (!blob) {
      throw new Error('File bytes are unavailable in cold storage for this demo item.');
    }
    return blob;
  }
  if (isLocalEvidenceRecord(evidence)) {
    return getLocalEvidenceBlob(evidence.workspaceId, currentOwnerUid(), evidence.id);
  }
  const [token, appCheckHeaders] = await Promise.all([
    getActiveBearerToken(),
    getOptionalAppCheckHeaders(),
  ]);
  const url = `/api/evidence/file?workspaceId=${encodeURIComponent(
    evidence.workspaceId
  )}&evidenceId=${encodeURIComponent(evidence.id)}&disposition=${disposition}`;

  const response = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${token}`,
      ...appCheckHeaders,
    },
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      payload.error || `Unable to retrieve authorized evidence file (HTTP ${response.status}).`
    );
  }

  const ab = await response.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const validation = validateBinaryAssetResponse({
    contentType: response.headers.get('content-type'),
    bytes,
    expectedExtension: evidence.fileExtension,
    expectedContentType: evidence.contentType,
    fileName: evidence.safeFileName || evidence.originalFileName,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Returned evidence file failed integrity format validation.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: validation.canonicalContentType });
}

export async function fetchSharedEvidenceBlob(params: {
  workspaceId: string;
  shareId: string;
  token: string;
  evidenceId: string;
  disposition: 'inline' | 'attachment';
  password?: string;
  sessionGrant?: string;
  authToken?: string | null;
}): Promise<Blob> {
  const { workspaceId, shareId, token, evidenceId, disposition, password, sessionGrant, authToken } =
    params;
  if (isDemoWorkspace(workspaceId)) {
    const ev = demoRepository.getEvidenceById(evidenceId);
    if (!ev) {
      throw new Error('Shared demo file not found.');
    }
    const blob = await demoAssetRepository.getBlobForPreviewOrDownload(ev.id, ev.storagePath);
    if (!blob) {
      throw new Error('Shared demo file bytes are unavailable.');
    }
    return blob;
  }
  const appCheckHeaders = await getOptionalAppCheckHeaders();
  const response = await fetch('/api/public/share-file', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...appCheckHeaders,
      ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}),
    },
    body: JSON.stringify({
      workspaceId,
      shareId,
      token,
      evidenceId,
      disposition,
      ...(password ? { password } : {}),
      ...(sessionGrant ? { sessionGrant } : {}),
    }),
  });

  if (!response.ok) {
    const payload = (await response.json().catch(() => ({}))) as { error?: string };
    throw new Error(
      payload.error || `Unable to retrieve shared evidence file (HTTP ${response.status}).`
    );
  }

  const ab = await response.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const validation = validateBinaryAssetResponse({
    contentType: response.headers.get('content-type'),
    bytes,
  });
  if (!validation.valid) {
    throw new Error(validation.error || 'Shared evidence file failed format validation.');
  }
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  return new Blob([copy.buffer], { type: validation.canonicalContentType });
}

export class IntegrityRecheckRequestError extends Error {
  code?: string;
  evidence?: EvidenceRecord;
  integrityCheck?: IntegrityCheckRecord;

  constructor(
    message: string,
    options?: {
      code?: string;
      evidence?: EvidenceRecord;
      integrityCheck?: IntegrityCheckRecord;
    }
  ) {
    super(message);
    this.name = 'IntegrityRecheckRequestError';
    this.code = options?.code;
    this.evidence = options?.evidence;
    this.integrityCheck = options?.integrityCheck;
  }
}

export async function recheckEvidenceIntegrityDetailed(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
}): Promise<{
  evidence: EvidenceRecord;
  integrityCheck: IntegrityCheckRecord;
  status: IntegrityComparisonState;
}> {
  const { workspaceId, actorName, evidence } = params;
  if (!evidence.sha256) {
    throw new Error('No baseline SHA-256 digest was recorded when this file was uploaded.');
  }

  if (isDemoWorkspace(workspaceId)) {
    const res = await demoRepository.recheckEvidenceIntegrity(
      evidence.id,
      params.actorUid,
      actorName
    );
    return {
      evidence: res.evidence,
      integrityCheck: res.checkRecord,
      status: res.comparisonStatus,
    };
  }

  if (isLocalEvidenceRecord(evidence)) {
    return recheckLocalEvidenceIntegrity({
      workspaceId,
      actorUid: currentOwnerUid(params.actorUid),
      actorName,
      evidence,
    });
  }

  const [token, appCheckHeaders] = await Promise.all([
    getActiveBearerToken(),
    getOptionalAppCheckHeaders(),
  ]);
  const response = await fetch('/api/evidence/recheck-integrity', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
      ...appCheckHeaders,
    },
    body: JSON.stringify({
      workspaceId,
      evidenceId: evidence.id,
      actorName,
    }),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    evidence?: EvidenceRecord;
    integrityCheck?: IntegrityCheckRecord;
    status?: IntegrityComparisonState;
    code?: string;
    error?: string;
  };

  if (!response.ok || !payload.evidence || !payload.integrityCheck) {
    throw new IntegrityRecheckRequestError(
      payload.error || `Unable to re-check file integrity (HTTP ${response.status}).`,
      {
        code: payload.code,
        evidence: payload.evidence,
        integrityCheck: payload.integrityCheck,
      }
    );
  }

  return {
    evidence: payload.evidence,
    integrityCheck: payload.integrityCheck,
    status: payload.status ?? payload.integrityCheck.status,
  };
}

export async function recheckEvidenceIntegrity(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
}): Promise<EvidenceRecord> {
  const result = await recheckEvidenceIntegrityDetailed(params);
  return result.evidence;
}

export interface EvidenceOverviewSummary {
  totalActiveEvidence: number;
  pendingReviewEvidence: number;
  unlinkedEvidence: number;
  mismatchEvidence: number;
  recentUploads: EvidenceRecord[];
}

export async function fetchEvidenceOverviewCounts(
  workspaceId: string
): Promise<EvidenceOverviewSummary> {
  if (isDemoWorkspace(workspaceId)) {
    const active = demoRepository.queryEvidence({
      archivedScope: 'active',
      sortField: 'uploadedAt',
      sortDirection: 'desc',
    }).items;
    return {
      totalActiveEvidence: active.length,
      pendingReviewEvidence: active.filter((e) => e.reviewStatus === 'pending_review').length,
      unlinkedEvidence: active.filter((e) => e.primaryTransactionId === null).length,
      mismatchEvidence: active.filter((e) => e.integrityStatus === 'hash_mismatch').length,
      recentUploads: active.slice(0, 5),
    };
  }
  const evCol = collection(db, 'workspaces', workspaceId, 'evidence');
  try {
    const [activeSnap, pendingSnap, unlinkedSnap, mismatchSnap, recentSnap] = await Promise.all([
      getCountFromServer(query(evCol, where('isArchived', '==', false))),
      getCountFromServer(
        query(evCol, where('isArchived', '==', false), where('reviewStatus', '==', 'pending_review'))
      ),
      getCountFromServer(
        query(evCol, where('isArchived', '==', false), where('primaryTransactionId', '==', null))
      ),
      getCountFromServer(
        query(
          evCol,
          where('isArchived', '==', false),
          where('integrityStatus', '==', 'hash_mismatch')
        )
      ),
      getDocs(
        query(evCol, where('isArchived', '==', false), orderBy('uploadedAt', 'desc'), limit(5))
      ),
    ]);

    const localActive = (await listLocalEvidenceForWorkspace(workspaceId, currentOwnerUid())).filter(
      (item) => !item.isArchived
    );
    const localPending = localActive.filter((item) => item.reviewStatus === 'pending_review').length;
    const localUnlinked = localActive.filter((item) => item.primaryTransactionId === null).length;
    const localMismatch = localActive.filter(
      (item) => item.integrityStatus === 'hash_mismatch'
    ).length;
    const remoteRecent = recentSnap.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));
    const mergedRecent = [...localActive, ...remoteRecent]
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0))
      .slice(0, 5);

    return {
      totalActiveEvidence: activeSnap.data().count + localActive.length,
      pendingReviewEvidence: pendingSnap.data().count + localPending,
      unlinkedEvidence: unlinkedSnap.data().count + localUnlinked,
      mismatchEvidence: mismatchSnap.data().count + localMismatch,
      recentUploads: mergedRecent,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/evidence`);
  }
}

export async function fetchUnlinkedWorkspaceEvidence(
  workspaceId: string,
  maxItems = 20
): Promise<EvidenceRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository
      .queryEvidence({ archivedScope: 'active', linkedScope: 'unlinked' })
      .items.slice(0, maxItems);
  }
  const path = `workspaces/${workspaceId}/evidence`;
  try {
    const q = query(
      collection(db, 'workspaces', workspaceId, 'evidence'),
      where('isArchived', '==', false),
      where('primaryTransactionId', '==', null),
      orderBy('uploadedAt', 'desc'),
      limit(Math.max(1, Math.min(maxItems, 30)))
    );
    const snap = await getDocs(q);
    const remote = snap.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));
    const localUnlinked = (await listLocalEvidenceForWorkspace(workspaceId, currentOwnerUid())).filter(
      (item) => !item.isArchived && item.primaryTransactionId === null
    );
    return [...localUnlinked, ...remote];
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}
