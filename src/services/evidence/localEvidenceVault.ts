import type {
  EvidenceCategory,
  EvidenceQueryFilters,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
  EvidenceReviewStatus,
} from '../../types/evidence';
import type { IntegrityCheckRecord, IntegrityComparisonState } from '../../types/integrity';
import {
  EVIDENCE_BLUEPRINT_LIMITS,
  sanitizeReferenceIdentifiers,
} from '../../utils/evidenceValidation';
import { computeArrayBufferSha256Hex } from '../offline/offlineDb';

export const LOCAL_EVIDENCE_DB_NAME = 'proofly_local_evidence_vault_v1';
export const LOCAL_EVIDENCE_DB_VERSION = 1;
export const LOCAL_EVIDENCE_PATH_PREFIX = 'local://';

const STORE_RECORDS = 'records';
const STORE_BINARIES = 'binaries';

export interface StoredLocalEvidenceRecord {
  id: string;
  workspaceId: string;
  ownerUid: string;
  record: EvidenceRecord;
}

export interface StoredLocalEvidenceBinary {
  id: string;
  workspaceId: string;
  ownerUid: string;
  contentType: string;
  data: ArrayBuffer;
}

export interface LocalEvidenceVaultAdapter {
  putEvidence(
    meta: StoredLocalEvidenceRecord,
    binary: StoredLocalEvidenceBinary
  ): Promise<void>;
  updateRecord(meta: StoredLocalEvidenceRecord): Promise<void>;
  getRecord(
    workspaceId: string,
    ownerUid: string,
    evidenceId: string
  ): Promise<StoredLocalEvidenceRecord | null>;
  listRecords(
    workspaceId: string,
    ownerUid: string
  ): Promise<StoredLocalEvidenceRecord[]>;
  getBinary(
    workspaceId: string,
    ownerUid: string,
    evidenceId: string
  ): Promise<StoredLocalEvidenceBinary | null>;
}

export function isLocalEvidenceRecord(
  record: Pick<EvidenceRecord, 'storagePath'> | null | undefined
): boolean {
  return Boolean(record && record.storagePath.startsWith(LOCAL_EVIDENCE_PATH_PREFIX));
}

function recordKey(workspaceId: string, evidenceId: string): string {
  return `${workspaceId}::${evidenceId}`;
}

function openLocalEvidenceDb(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(
      new Error('Browser local storage (IndexedDB) is unavailable in this environment.')
    );
  }
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(LOCAL_EVIDENCE_DB_NAME, LOCAL_EVIDENCE_DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_RECORDS)) {
        db.createObjectStore(STORE_RECORDS, { keyPath: 'storageKey' });
      }
      if (!db.objectStoreNames.contains(STORE_BINARIES)) {
        db.createObjectStore(STORE_BINARIES, { keyPath: 'storageKey' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Unable to open browser local evidence vault.'));
  });
}

function createIndexedDbAdapter(): LocalEvidenceVaultAdapter {
  return {
    async putEvidence(meta, binary) {
      const db = await openLocalEvidenceDb();
      const storageKey = recordKey(meta.workspaceId, meta.id);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS, STORE_BINARIES], 'readwrite');
        tx.objectStore(STORE_RECORDS).put({ storageKey, ...meta });
        tx.objectStore(STORE_BINARIES).put({ storageKey, ...binary });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to store evidence file in browser vault.'));
        };
        tx.onabort = () => {
          db.close();
          reject(tx.error ?? new Error('Browser storage quota exceeded while saving evidence.'));
        };
      });
    },

    async updateRecord(meta) {
      const db = await openLocalEvidenceDb();
      const storageKey = recordKey(meta.workspaceId, meta.id);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS], 'readwrite');
        tx.objectStore(STORE_RECORDS).put({ storageKey, ...meta });
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error ?? new Error('Failed to update local evidence metadata.'));
        };
      });
    },

    async getRecord(workspaceId, ownerUid, evidenceId) {
      const db = await openLocalEvidenceDb();
      const storageKey = recordKey(workspaceId, evidenceId);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS], 'readonly');
        const req = tx.objectStore(STORE_RECORDS).get(storageKey);
        req.onsuccess = () => {
          const row = req.result as (StoredLocalEvidenceRecord & { storageKey?: string }) | undefined;
          db.close();
          if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
            resolve(null);
            return;
          }
          resolve({
            id: row.id,
            workspaceId: row.workspaceId,
            ownerUid: row.ownerUid,
            record: row.record,
          });
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to read local evidence metadata.'));
        };
      });
    },

    async listRecords(workspaceId, ownerUid) {
      const db = await openLocalEvidenceDb();
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_RECORDS], 'readonly');
        const req = tx.objectStore(STORE_RECORDS).getAll();
        req.onsuccess = () => {
          const rows = (req.result as StoredLocalEvidenceRecord[] | undefined) ?? [];
          db.close();
          resolve(
            rows
              .filter((r) => r.workspaceId === workspaceId && r.ownerUid === ownerUid)
              .map((r) => ({
                id: r.id,
                workspaceId: r.workspaceId,
                ownerUid: r.ownerUid,
                record: r.record,
              }))
          );
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to list local evidence records.'));
        };
      });
    },

    async getBinary(workspaceId, ownerUid, evidenceId) {
      const db = await openLocalEvidenceDb();
      const storageKey = recordKey(workspaceId, evidenceId);
      return new Promise((resolve, reject) => {
        const tx = db.transaction([STORE_BINARIES], 'readonly');
        const req = tx.objectStore(STORE_BINARIES).get(storageKey);
        req.onsuccess = () => {
          const row = req.result as (StoredLocalEvidenceBinary & { storageKey?: string }) | undefined;
          db.close();
          if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
            resolve(null);
            return;
          }
          resolve({
            id: row.id,
            workspaceId: row.workspaceId,
            ownerUid: row.ownerUid,
            contentType: row.contentType,
            data: row.data,
          });
        };
        req.onerror = () => {
          db.close();
          reject(req.error ?? new Error('Failed to read local evidence bytes.'));
        };
      });
    },
  };
}

export function createInMemoryLocalEvidenceVaultAdapter(): LocalEvidenceVaultAdapter {
  const records = new Map<string, StoredLocalEvidenceRecord>();
  const binaries = new Map<string, StoredLocalEvidenceBinary>();

  return {
    async putEvidence(meta, binary) {
      const key = recordKey(meta.workspaceId, meta.id);
      records.set(key, structuredClone(meta));
      binaries.set(key, {
        ...binary,
        data: binary.data.slice(0),
      });
    },
    async updateRecord(meta) {
      const key = recordKey(meta.workspaceId, meta.id);
      records.set(key, structuredClone(meta));
    },
    async getRecord(workspaceId, ownerUid, evidenceId) {
      const row = records.get(recordKey(workspaceId, evidenceId));
      if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
        return null;
      }
      return structuredClone(row);
    },
    async listRecords(workspaceId, ownerUid) {
      return Array.from(records.values())
        .filter((r) => r.workspaceId === workspaceId && r.ownerUid === ownerUid)
        .map((r) => structuredClone(r));
    },
    async getBinary(workspaceId, ownerUid, evidenceId) {
      const row = binaries.get(recordKey(workspaceId, evidenceId));
      if (!row || row.workspaceId !== workspaceId || row.ownerUid !== ownerUid) {
        return null;
      }
      return {
        ...row,
        data: row.data.slice(0),
      };
    },
  };
}

let activeAdapter: LocalEvidenceVaultAdapter = createIndexedDbAdapter();

export function setLocalEvidenceVaultAdapterForTests(
  adapter: LocalEvidenceVaultAdapter | null
): void {
  activeAdapter = adapter ?? createIndexedDbAdapter();
}

function generateLocalId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

export async function saveLocalEvidenceUpload(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  originalFileName: string;
  safeFileName: string;
  canonicalContentType: string;
  fileExtension: string;
  fileBuffer: ArrayBuffer;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  transactionIds: string[];
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  reviewStatus?: EvidenceReviewStatus;
  extractionStatus?: EvidenceRecord['extractionStatus'];
  isRedactedDerivative?: boolean;
  originalEvidenceId?: string;
  redactionJobId?: string;
  redactionVersion?: number;
  redactionVerificationStatus?: EvidenceRecord['redactionVerificationStatus'];
  approvedDetectionCount?: number;
  redactedAt?: string;
  redactedBy?: string;
}): Promise<EvidenceRecord> {
  const evidenceId = generateLocalId('ev_loc');
  const nowIso = new Date().toISOString();
  const sha256 = await computeArrayBufferSha256Hex(params.fileBuffer);
  const uniqueTxIds = Array.from(new Set(params.transactionIds.filter(Boolean)));
  const cleanRefs = sanitizeReferenceIdentifiers(params.referenceIdentifiers);
  const safeActorName = params.actorName.trim().slice(0, 80) || 'Member';
  const storagePath = `${LOCAL_EVIDENCE_PATH_PREFIX}workspaces/${params.workspaceId}/evidence/${evidenceId}/${params.safeFileName}`;

  const record: EvidenceRecord = {
    id: evidenceId,
    workspaceId: params.workspaceId,
    originalFileName: params.originalFileName,
    safeFileName: params.safeFileName,
    storagePath,
    fileSizeBytes: params.fileBuffer.byteLength,
    contentType: params.canonicalContentType,
    fileExtension: params.fileExtension,
    category: params.category,
    description: params.description.trim().slice(0, EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX),
    ...(params.documentDate?.trim() ? { documentDate: params.documentDate.trim() } : {}),
    ...(cleanRefs ? { referenceIdentifiers: cleanRefs } : {}),
    uploadedBy: params.actorUid,
    uploadedByName: safeActorName,
    uploadedAt: nowIso,
    updatedAt: nowIso,
    updatedBy: params.actorUid,
    transactionIds: uniqueTxIds,
    primaryTransactionId: uniqueTxIds[0] ?? null,
    reviewStatus: params.reviewStatus ?? 'pending_review',
    extractionStatus: params.extractionStatus ?? 'not_requested',
    integrityStatus: 'hash_recorded',
    sha256,
    hashAlgorithm: 'SHA-256',
    hashCalculatedAt: nowIso,
    lastIntegrityCheckAt: null,
    isArchived: false,
    archivedAt: null,
    archivedBy: null,
    ...(params.isRedactedDerivative
      ? {
          isRedactedDerivative: true,
          originalEvidenceId: params.originalEvidenceId ?? null,
          redactionJobId: params.redactionJobId ?? null,
          redactionVersion: params.redactionVersion ?? 1,
          redactionVerificationStatus: params.redactionVerificationStatus ?? 'verified_redacted',
          approvedDetectionCount: params.approvedDetectionCount ?? 0,
          redactedAt: params.redactedAt ?? nowIso,
          redactedBy: params.redactedBy ?? params.actorUid,
        }
      : {}),
  };

  await activeAdapter.putEvidence(
    {
      id: evidenceId,
      workspaceId: params.workspaceId,
      ownerUid: params.actorUid,
      record,
    },
    {
      id: evidenceId,
      workspaceId: params.workspaceId,
      ownerUid: params.actorUid,
      contentType: params.canonicalContentType,
      data: params.fileBuffer.slice(0),
    }
  );

  return record;
}

export async function getLocalEvidenceById(
  workspaceId: string,
  ownerUid: string,
  evidenceId: string
): Promise<EvidenceRecord | null> {
  if (!ownerUid) return null;
  try {
    const row = await activeAdapter.getRecord(workspaceId, ownerUid, evidenceId);
    return row?.record ?? null;
  } catch {
    return null;
  }
}

export async function listLocalEvidenceForWorkspace(
  workspaceId: string,
  ownerUid: string
): Promise<EvidenceRecord[]> {
  if (!ownerUid) return [];
  try {
    const rows = await activeAdapter.listRecords(workspaceId, ownerUid);
    return rows
      .map((r) => r.record)
      .sort((a, b) => (a.uploadedAt < b.uploadedAt ? 1 : a.uploadedAt > b.uploadedAt ? -1 : 0));
  } catch {
    return [];
  }
}

export function filterAndSortEvidenceRecords(
  records: EvidenceRecord[],
  filters: EvidenceQueryFilters
): EvidenceRecord[] {
  let result = records.slice();

  if (filters.archivedScope === 'active') {
    result = result.filter((r) => !r.isArchived);
  } else if (filters.archivedScope === 'archived') {
    result = result.filter((r) => r.isArchived);
  }

  if (filters.category !== 'all') {
    result = result.filter((r) => r.category === filters.category);
  }
  if (filters.reviewStatus !== 'all') {
    result = result.filter((r) => r.reviewStatus === filters.reviewStatus);
  }
  if (filters.integrityStatus !== 'all') {
    result = result.filter((r) => r.integrityStatus === filters.integrityStatus);
  }
  if (filters.transactionId.trim()) {
    const txId = filters.transactionId.trim();
    result = result.filter((r) => r.transactionIds.includes(txId));
  }
  if (filters.linkedScope === 'linked') {
    result = result.filter((r) => r.transactionIds.length > 0);
  } else if (filters.linkedScope === 'unlinked') {
    result = result.filter((r) => r.transactionIds.length === 0);
  }

  const qText = filters.search.trim().toLowerCase();
  if (qText) {
    result = result.filter(
      (item) =>
        item.originalFileName.toLowerCase().includes(qText) ||
        item.description.toLowerCase().includes(qText) ||
        item.sha256.toLowerCase().includes(qText) ||
        item.uploadedByName.toLowerCase().includes(qText)
    );
  }

  const dir = filters.sortDirection === 'asc' ? 1 : -1;
  result.sort((a, b) => {
    if (filters.sortField === 'fileSizeBytes') {
      return (a.fileSizeBytes - b.fileSizeBytes) * dir;
    }
    if (filters.sortField === 'originalFileName') {
      return a.originalFileName.localeCompare(b.originalFileName) * dir;
    }
    return a.uploadedAt.localeCompare(b.uploadedAt) * dir;
  });

  return result;
}

export async function getLocalEvidenceBlob(
  workspaceId: string,
  ownerUid: string,
  evidenceId: string
): Promise<Blob> {
  const binary = await activeAdapter.getBinary(workspaceId, ownerUid, evidenceId);
  if (!binary) {
    throw new Error(
      'This local evidence file is not stored in this browser. Open it on the device where it was uploaded.'
    );
  }
  return new Blob([binary.data], { type: binary.contentType || 'application/octet-stream' });
}

async function mutateLocalRecord(
  workspaceId: string,
  ownerUid: string,
  evidenceId: string,
  updater: (current: EvidenceRecord) => EvidenceRecord
): Promise<EvidenceRecord> {
  const existing = await activeAdapter.getRecord(workspaceId, ownerUid, evidenceId);
  if (!existing) {
    throw new Error('Local evidence file was not found in this browser for the active account.');
  }
  const next = updater(existing.record);
  await activeAdapter.updateRecord({
    id: existing.id,
    workspaceId: existing.workspaceId,
    ownerUid: existing.ownerUid,
    record: next,
  });
  return next;
}

export async function updateLocalEvidenceMetadata(params: {
  workspaceId: string;
  actorUid: string;
  evidenceId: string;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  reviewStatus: Exclude<EvidenceReviewStatus, 'archived'>;
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
}): Promise<EvidenceRecord> {
  const cleanRefs = sanitizeReferenceIdentifiers(params.referenceIdentifiers);
  return mutateLocalRecord(params.workspaceId, params.actorUid, params.evidenceId, (current) => ({
    ...current,
    category: params.category,
    description: params.description.trim().slice(0, EVIDENCE_BLUEPRINT_LIMITS.DESCRIPTION_MAX),
    documentDate: params.documentDate?.trim() || undefined,
    reviewStatus: params.reviewStatus,
    ...(params.referenceIdentifiers !== undefined ? { referenceIdentifiers: cleanRefs } : {}),
    updatedBy: params.actorUid,
    updatedAt: new Date().toISOString(),
  }));
}

export async function linkLocalEvidenceToTransaction(params: {
  workspaceId: string;
  actorUid: string;
  evidenceId: string;
  transactionId: string;
}): Promise<EvidenceRecord> {
  return mutateLocalRecord(params.workspaceId, params.actorUid, params.evidenceId, (current) => {
    if (current.transactionIds.includes(params.transactionId)) return current;
    const nextTxIds = [...current.transactionIds, params.transactionId];
    return {
      ...current,
      transactionIds: nextTxIds,
      primaryTransactionId: current.primaryTransactionId ?? params.transactionId,
      updatedBy: params.actorUid,
      updatedAt: new Date().toISOString(),
    };
  });
}

export async function unlinkLocalEvidenceFromTransaction(params: {
  workspaceId: string;
  actorUid: string;
  evidenceId: string;
  transactionId: string;
}): Promise<EvidenceRecord> {
  return mutateLocalRecord(params.workspaceId, params.actorUid, params.evidenceId, (current) => {
    const nextTxIds = current.transactionIds.filter((id) => id !== params.transactionId);
    return {
      ...current,
      transactionIds: nextTxIds,
      primaryTransactionId: nextTxIds[0] ?? null,
      updatedBy: params.actorUid,
      updatedAt: new Date().toISOString(),
    };
  });
}

export async function archiveLocalEvidence(params: {
  workspaceId: string;
  actorUid: string;
  evidenceId: string;
}): Promise<EvidenceRecord> {
  const nowIso = new Date().toISOString();
  return mutateLocalRecord(params.workspaceId, params.actorUid, params.evidenceId, (current) => ({
    ...current,
    isArchived: true,
    reviewStatus: 'archived',
    archivedAt: nowIso,
    archivedBy: params.actorUid,
    updatedBy: params.actorUid,
    updatedAt: nowIso,
  }));
}

export async function restoreLocalEvidence(params: {
  workspaceId: string;
  actorUid: string;
  evidenceId: string;
}): Promise<EvidenceRecord> {
  const nowIso = new Date().toISOString();
  return mutateLocalRecord(params.workspaceId, params.actorUid, params.evidenceId, (current) => ({
    ...current,
    isArchived: false,
    reviewStatus: 'pending_review',
    archivedAt: null,
    archivedBy: null,
    updatedBy: params.actorUid,
    updatedAt: nowIso,
  }));
}

export async function recheckLocalEvidenceIntegrity(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence: EvidenceRecord;
}): Promise<{
  evidence: EvidenceRecord;
  integrityCheck: IntegrityCheckRecord;
  status: IntegrityComparisonState;
}> {
  const { workspaceId, actorUid, actorName, evidence } = params;
  const nowIso = new Date().toISOString();
  const binary = await activeAdapter.getBinary(workspaceId, actorUid, evidence.id);

  let status: IntegrityComparisonState = 'UNAVAILABLE';
  let actualSha256: string | null = null;
  let errorDetail: string | undefined;

  if (!binary) {
    errorDetail = 'Local binary file bytes are missing from this browser vault.';
  } else {
    actualSha256 = await computeArrayBufferSha256Hex(binary.data);
    status = actualSha256 === evidence.sha256 ? 'MATCH' : 'MISMATCH';
  }

  const nextIntegrityStatus: EvidenceRecord['integrityStatus'] =
    status === 'MATCH'
      ? 'hash_matches'
      : status === 'MISMATCH'
        ? 'hash_mismatch'
        : 'unavailable';

  const priorStatus = evidence.integrityStatus;
  const updated = await mutateLocalRecord(workspaceId, actorUid, evidence.id, (current) => ({
    ...current,
    integrityStatus: nextIntegrityStatus,
    lastIntegrityCheckAt: nowIso,
    updatedBy: actorUid,
    updatedAt: nowIso,
  }));

  const integrityCheck: IntegrityCheckRecord = {
    id: generateLocalId('chk_loc'),
    workspaceId,
    evidenceId: evidence.id,
    evidenceName: evidence.originalFileName,
    category: evidence.category,
    storagePath: evidence.storagePath,
    recordedSha256: evidence.sha256,
    recomputedSha256: actualSha256 ?? '',
    status,
    checkedBy: actorUid,
    checkedByName: actorName.trim().slice(0, 80) || 'Member',
    checkedAt: nowIso,
    createdAt: nowIso,
    priorStatus,
    ...(errorDetail ? { notes: errorDetail } : {}),
  };

  return {
    evidence: updated,
    integrityCheck,
    status,
  };
}
