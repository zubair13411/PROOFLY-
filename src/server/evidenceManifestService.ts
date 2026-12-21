import crypto from 'node:crypto';
import { FieldPath, Timestamp, type Firestore } from 'firebase-admin/firestore';
import type { WorkspaceRole } from '../types/auth';
import type { EvidenceCategory, EvidenceRecord, EvidenceReferenceIdentifiers } from '../types/evidence';
import {
  CANONICALIZATION_VERSION,
  MERKLE_FORMAT_VERSION,
  type EvidenceChainHeadState,
  type EvidenceManifestChainPayloadV1,
  type EvidenceManifestLeafRecord,
  type EvidenceManifestRecord,
  type EvidenceManifestVerificationResult,
  type EvidenceMerkleProof,
  type EvidenceVaultComparisonResult,
  type ManifestOverallStatus,
  type ManifestStatus,
  type ManifestVerificationFinding,
  type PortableVerificationPackageV1,
  type Sha256HexFn,
} from '../types/evidenceManifest';
import type { WorkspaceMemberStatus, WorkspaceStatus } from '../types/workspace';
import {
  buildMerkleTreeLevels,
  buildOrderedEvidenceLeaves,
  buildPortableVerificationPackage,
  compareCanonicalLeavesForVaultDiff,
  compareCodeUnitAsc,
  computeEvidenceLeafHash,
  computeManifestHash,
  generateMerkleInclusionProof,
} from '../utils/evidenceMerkleTree';
import { sanitizeReferenceIdentifiers } from '../utils/evidenceValidation';
import { getNamedAdminFirestore } from './firebaseTokenVerifier';

export const MANIFEST_LEDGER_ROOT_COLLECTION = '_evidenceManifestLedgers';
export const EVIDENCE_SCAN_PAGE_SIZE = 200;
export const MAX_EVIDENCE_SCAN_PAGES = 200;
export const LEAF_BATCH_CHUNK_SIZE = 400;
export const LEAF_READ_PAGE_SIZE = 400;
export const MAX_LEAF_READ_PAGES = 200;

export function serverSha256Hex(utf8Input: string): string {
  return crypto.createHash('sha256').update(utf8Input, 'utf8').digest('hex');
}

export interface ManifestWorkspaceDoc {
  id: string;
  name?: string;
  status: WorkspaceStatus;
}

export interface ManifestMemberDoc {
  uid: string;
  role: WorkspaceRole;
  status: WorkspaceMemberStatus;
  displayName?: string;
}

export interface PaginatedEvidenceScanResult {
  records: EvidenceRecord[];
  pageCount: number;
  truncated: boolean;
  warning: string | null;
}

export interface ManifestLeafReadResult {
  leaves: EvidenceManifestLeafRecord[];
  truncated: boolean;
}

export interface CreateManifestCommitResult {
  committed: boolean;
  conflict?: {
    reason: string;
    observedSequenceNumber: number;
    observedHeadHash: string | null;
  };
  manifest?: EvidenceManifestRecord;
  head?: EvidenceChainHeadState;
}

export interface EvidenceManifestStore {
  getWorkspace(workspaceId: string): Promise<ManifestWorkspaceDoc | null>;
  getMember(workspaceId: string, uid: string): Promise<ManifestMemberDoc | null>;
  getChainHead(workspaceId: string): Promise<EvidenceChainHeadState | null>;
  listManifests(workspaceId: string, maxResults: number): Promise<EvidenceManifestRecord[]>;
  getManifest(workspaceId: string, manifestId: string): Promise<EvidenceManifestRecord | null>;
  findManifestByClientRequestId(
    workspaceId: string,
    clientRequestId: string
  ): Promise<EvidenceManifestRecord | null>;
  scanWorkspaceEvidence(params: {
    workspaceId: string;
    includesArchived: boolean;
    pageSize?: number;
    maxPages?: number;
  }): Promise<PaginatedEvidenceScanResult>;
  createBuildingManifest(manifest: EvidenceManifestRecord): Promise<void>;
  writeManifestLeafBatch(
    workspaceId: string,
    manifestId: string,
    leaves: readonly EvidenceManifestLeafRecord[]
  ): Promise<void>;
  countManifestLeaves(workspaceId: string, manifestId: string): Promise<number>;
  readManifestLeaves(
    workspaceId: string,
    manifestId: string,
    maxPages?: number
  ): Promise<ManifestLeafReadResult>;
  commitManifestAndAdvanceHead(params: {
    workspaceId: string;
    manifest: EvidenceManifestRecord;
    expectedPreviousSequenceNumber: number;
    expectedPreviousManifestHash: string | null;
    actorUid: string;
    actorName: string;
  }): Promise<CreateManifestCommitResult>;
  markManifestFailedOrAbandoned(params: {
    workspaceId: string;
    manifestId: string;
    status: Extract<ManifestStatus, 'failed' | 'abandoned'>;
    failureReason: string;
    staleCleanupAttempted: boolean;
    staleCleanupSucceeded: boolean;
  }): Promise<void>;
  cleanupStagedManifestLeaves(workspaceId: string, manifestId: string): Promise<number>;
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
  if (val === null || val === undefined || val === '') return null;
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

function mapAdminEvidenceDoc(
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
    uploadedAt: adminTsToIso(data.uploadedAt),
    updatedAt: adminTsToIso(data.updatedAt),
    updatedBy: String(data.updatedBy ?? ''),
    transactionIds: txIds,
    primaryTransactionId: primaryTx,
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
    archivedBy: typeof data.archivedBy === 'string' && data.archivedBy ? data.archivedBy : null,
  };
}

export function formatManifestLeafDocId(leafIndex: number): string {
  return `leaf_${String(leafIndex).padStart(6, '0')}`;
}

export function createAdminEvidenceManifestStore(
  firestoreOverride?: Firestore
): EvidenceManifestStore {
  const db = firestoreOverride ?? getNamedAdminFirestore();

  const ledgerDoc = (workspaceId: string) =>
    db.collection(MANIFEST_LEDGER_ROOT_COLLECTION).doc(workspaceId);
  const headDoc = (workspaceId: string) => ledgerDoc(workspaceId).collection('state').doc('head');
  const manifestsCol = (workspaceId: string) => ledgerDoc(workspaceId).collection('manifests');
  const manifestDoc = (workspaceId: string, manifestId: string) =>
    manifestsCol(workspaceId).doc(manifestId);
  const leavesCol = (workspaceId: string, manifestId: string) =>
    manifestDoc(workspaceId, manifestId).collection('leaves');

  return {
    async getWorkspace(workspaceId) {
      const snap = await db.collection('workspaces').doc(workspaceId).get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        id: String(data.id ?? snap.id),
        name: typeof data.name === 'string' ? data.name : undefined,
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

    async getChainHead(workspaceId) {
      const snap = await headDoc(workspaceId).get();
      if (!snap.exists) return null;
      const data = snap.data() ?? {};
      return {
        workspaceId: String(data.workspaceId ?? workspaceId),
        latestManifestId:
          typeof data.latestManifestId === 'string' && data.latestManifestId
            ? data.latestManifestId
            : null,
        latestSequenceNumber: Number(data.latestSequenceNumber ?? 0),
        latestManifestHash:
          typeof data.latestManifestHash === 'string' && data.latestManifestHash
            ? data.latestManifestHash
            : null,
        latestMerkleRoot:
          typeof data.latestMerkleRoot === 'string' && data.latestMerkleRoot
            ? data.latestMerkleRoot
            : null,
        updatedAt: adminTsToIso(data.updatedAt),
        updatedBy: String(data.updatedBy ?? ''),
      };
    },

    async listManifests(workspaceId, maxResults) {
      const bounded = Math.max(1, Math.min(maxResults, 100));
      const snap = await manifestsCol(workspaceId)
        .orderBy('sequenceNumber', 'desc')
        .limit(bounded)
        .get();
      return snap.docs.map((d) => d.data() as EvidenceManifestRecord);
    },

    async getManifest(workspaceId, manifestId) {
      const snap = await manifestDoc(workspaceId, manifestId).get();
      if (!snap.exists) return null;
      return snap.data() as EvidenceManifestRecord;
    },

    async findManifestByClientRequestId(workspaceId, clientRequestId) {
      const snap = await manifestsCol(workspaceId)
        .where('clientRequestId', '==', clientRequestId)
        .limit(10)
        .get();
      if (snap.empty) return null;
      const docs = snap.docs.map((d) => d.data() as EvidenceManifestRecord);
      return docs.find((m) => m.status === 'complete') ?? docs[0] ?? null;
    },

    async scanWorkspaceEvidence({
      workspaceId,
      includesArchived,
      pageSize = EVIDENCE_SCAN_PAGE_SIZE,
      maxPages = MAX_EVIDENCE_SCAN_PAGES,
    }) {
      const safePageSize = Math.max(1, Math.min(pageSize, 500));
      const safeMaxPages = Math.max(1, maxPages);
      const records: EvidenceRecord[] = [];
      const seenIds = new Set<string>();
      let lastCursorId: string | null = null;
      let pageCount = 0;

      const evCol = db.collection('workspaces').doc(workspaceId).collection('evidence');

      while (pageCount < safeMaxPages) {
        let q = evCol.orderBy(FieldPath.documentId()).limit(safePageSize);
        if (lastCursorId) {
          q = evCol.orderBy(FieldPath.documentId()).startAfter(lastCursorId).limit(safePageSize);
        }
        const snap = await q.get();
        pageCount += 1;

        for (const d of snap.docs) {
          if (seenIds.has(d.id)) continue;
          seenIds.add(d.id);
          const mapped = mapAdminEvidenceDoc(workspaceId, d.id, d.data());
          if (!includesArchived && mapped.isArchived) {
            continue;
          }
          records.push(mapped);
        }

        if (snap.docs.length < safePageSize) {
          return { records, pageCount, truncated: false, warning: null };
        }

        const nextLastId = snap.docs[snap.docs.length - 1].id;
        if (lastCursorId !== null && nextLastId === lastCursorId) {
          return {
            records,
            pageCount,
            truncated: true,
            warning: 'Pagination cursor stalled while scanning workspace evidence.',
          };
        }
        lastCursorId = nextLastId;
      }

      return {
        records,
        pageCount,
        truncated: true,
        warning: `Evidence scan exceeded maximum page cap (${safeMaxPages} pages).`,
      };
    },

    async createBuildingManifest(manifest) {
      await manifestDoc(manifest.workspaceId, manifest.manifestId).create(manifest);
    },

    async writeManifestLeafBatch(workspaceId, manifestId, leaves) {
      if (leaves.length === 0) return;
      const batch = db.batch();
      const col = leavesCol(workspaceId, manifestId);
      for (const leaf of leaves) {
        batch.set(col.doc(formatManifestLeafDocId(leaf.leafIndex)), leaf);
      }
      await batch.commit();
    },

    async countManifestLeaves(workspaceId, manifestId) {
      const agg = await leavesCol(workspaceId, manifestId).count().get();
      return agg.data().count;
    },

    async readManifestLeaves(workspaceId, manifestId, maxPages = MAX_LEAF_READ_PAGES) {
      const leaves: EvidenceManifestLeafRecord[] = [];
      const seenIndices = new Set<number>();
      let lastCursorId: string | null = null;
      let page = 0;

      const col = leavesCol(workspaceId, manifestId);
      while (page < maxPages) {
        let q = col.orderBy(FieldPath.documentId()).limit(LEAF_READ_PAGE_SIZE);
        if (lastCursorId) {
          q = col.orderBy(FieldPath.documentId()).startAfter(lastCursorId).limit(LEAF_READ_PAGE_SIZE);
        }
        const snap = await q.get();
        page += 1;

        for (const d of snap.docs) {
          const leaf = d.data() as EvidenceManifestLeafRecord;
          if (typeof leaf.leafIndex === 'number' && !seenIndices.has(leaf.leafIndex)) {
            seenIndices.add(leaf.leafIndex);
          }
          leaves.push(leaf);
        }

        if (snap.docs.length < LEAF_READ_PAGE_SIZE) {
          return { leaves, truncated: false };
        }

        const nextLast = snap.docs[snap.docs.length - 1].id;
        if (lastCursorId !== null && nextLast === lastCursorId) {
          return { leaves, truncated: true };
        }
        lastCursorId = nextLast;
      }

      return { leaves, truncated: true };
    },

    async commitManifestAndAdvanceHead({
      workspaceId,
      manifest,
      expectedPreviousSequenceNumber,
      expectedPreviousManifestHash,
      actorUid,
      actorName,
    }) {
      return db.runTransaction(async (txn) => {
        const hRef = headDoc(workspaceId);
        const mRef = manifestDoc(workspaceId, manifest.manifestId);
        const hSnap = await txn.get(hRef);

        const currentHead = hSnap.exists
          ? (hSnap.data() as Partial<EvidenceChainHeadState>)
          : null;
        const observedSeq = Number(currentHead?.latestSequenceNumber ?? 0);
        const observedHash =
          typeof currentHead?.latestManifestHash === 'string' && currentHead.latestManifestHash
            ? currentHead.latestManifestHash
            : null;

        if (
          observedSeq !== expectedPreviousSequenceNumber ||
          observedHash !== expectedPreviousManifestHash
        ) {
          return {
            committed: false,
            conflict: {
              reason: `Concurrent manifest published (expected head seq ${expectedPreviousSequenceNumber}, observed ${observedSeq}).`,
              observedSequenceNumber: observedSeq,
              observedHeadHash: observedHash,
            },
          };
        }

        const nextHead: EvidenceChainHeadState = {
          workspaceId,
          latestManifestId: manifest.manifestId,
          latestSequenceNumber: manifest.sequenceNumber,
          latestManifestHash: manifest.manifestHash,
          latestMerkleRoot: manifest.merkleRoot,
          updatedAt: manifest.createdAt,
          updatedBy: actorUid,
        };

        const evtId = `evt_${crypto.randomBytes(10).toString('hex')}`;
        const evtRef = db
          .collection('workspaces')
          .doc(workspaceId)
          .collection('activityEvents')
          .doc(evtId);

        txn.set(mRef, {
          ...manifest,
          status: 'complete',
        });
        txn.set(hRef, nextHead);
        txn.set(evtRef, {
          id: evtId,
          workspaceId,
          entityType: 'evidence_manifest',
          entityId: manifest.manifestId,
          eventType: 'evidence_manifest_created',
          summary: `Sealed tamper-evident Merkle snapshot #${manifest.sequenceNumber} (${manifest.leafCount} evidence files).`,
          actorUid,
          actorName: actorName.trim().slice(0, 80) || 'Member',
          createdAt: manifest.createdAt,
        });

        return {
          committed: true,
          manifest: {
            ...manifest,
            status: 'complete',
          },
          head: nextHead,
        };
      });
    },

    async markManifestFailedOrAbandoned({
      workspaceId,
      manifestId,
      status,
      failureReason,
      staleCleanupAttempted,
      staleCleanupSucceeded,
    }) {
      await manifestDoc(workspaceId, manifestId).set(
        {
          status,
          failureReason,
          staleCleanupAttempted,
          staleCleanupSucceeded,
        },
        { merge: true }
      );
    },

    async cleanupStagedManifestLeaves(workspaceId, manifestId) {
      let deletedTotal = 0;
      const col = leavesCol(workspaceId, manifestId);
      while (true) {
        const snap = await col.limit(LEAF_BATCH_CHUNK_SIZE).get();
        if (snap.empty) break;
        const batch = db.batch();
        for (const docSnap of snap.docs) {
          batch.delete(docSnap.ref);
        }
        await batch.commit();
        deletedTotal += snap.docs.length;
        if (snap.docs.length < LEAF_BATCH_CHUNK_SIZE) break;
      }
      return deletedTotal;
    },
  };
}

export class ManifestServiceError extends Error {
  readonly statusCode: number;
  readonly code: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    statusCode: number,
    code: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'ManifestServiceError';
    this.statusCode = statusCode;
    this.code = code;
    this.details = details;
  }
}

export interface CreateManifestSnapshotResult {
  manifest: EvidenceManifestRecord;
  head: EvidenceChainHeadState;
  idempotentReplay: boolean;
}

export async function createWorkspaceEvidenceManifest(params: {
  store: EvidenceManifestStore;
  workspaceId: string;
  actorUid: string;
  actorName: string;
  includesArchived: boolean;
  clientRequestId?: string;
  label?: string;
  notes?: string;
  now?: () => Date;
  generateId?: (prefix: string) => string;
  sha256Fn?: Sha256HexFn;
}): Promise<CreateManifestSnapshotResult> {
  const {
    store,
    workspaceId,
    actorUid,
    actorName,
    includesArchived,
    clientRequestId,
    label,
    notes,
  } = params;
  const nowFn = params.now ?? (() => new Date());
  const genId = params.generateId ?? ((p: string) => `${p}_${crypto.randomBytes(10).toString('hex')}`);
  const sha256Fn = params.sha256Fn ?? serverSha256Hex;

  if (clientRequestId) {
    const existing = await store.findManifestByClientRequestId(workspaceId, clientRequestId);
    if (existing && existing.status === 'complete') {
      const currentHead = await store.getChainHead(workspaceId);
      return {
        manifest: existing,
        head: currentHead ?? {
          workspaceId,
          latestManifestId: existing.manifestId,
          latestSequenceNumber: existing.sequenceNumber,
          latestManifestHash: existing.manifestHash,
          latestMerkleRoot: existing.merkleRoot,
          updatedAt: existing.createdAt,
          updatedBy: existing.createdBy,
        },
        idempotentReplay: true,
      };
    }
  }

  const head = await store.getChainHead(workspaceId);
  const expectedPrevSeq = head?.latestSequenceNumber ?? 0;
  const expectedPrevId = head?.latestManifestId ?? null;
  const expectedPrevHash = head?.latestManifestHash ?? null;

  const scan = await store.scanWorkspaceEvidence({
    workspaceId,
    includesArchived,
  });

  if (scan.truncated) {
    throw new ManifestServiceError(
      scan.warning ||
        'Workspace evidence scan could not complete cleanly; refusing to publish an incomplete manifest.',
      409,
      'EVIDENCE_SCAN_TRUNCATED',
      { pageCount: scan.pageCount, scannedRecords: scan.records.length }
    );
  }

  const manifestId = genId('man');
  const createdAt = nowFn().toISOString();
  const leaves = buildOrderedEvidenceLeaves(scan.records, sha256Fn);
  const tree = buildMerkleTreeLevels(
    leaves.map((l) => l.leafHash),
    sha256Fn
  );

  let activeEvidenceCount = 0;
  let archivedEvidenceCount = 0;
  let validDigestLeafCount = 0;
  let missingDigestLeafCount = 0;
  let invalidDigestLeafCount = 0;
  let recordedByteMatchCount = 0;
  let recordedByteMismatchCount = 0;

  for (const leaf of leaves) {
    if (leaf.canonicalPayload.isArchived) {
      archivedEvidenceCount += 1;
    } else {
      activeEvidenceCount += 1;
    }

    if (leaf.digestState === 'valid_sha256') validDigestLeafCount += 1;
    else if (leaf.digestState === 'missing_sha256') missingDigestLeafCount += 1;
    else invalidDigestLeafCount += 1;

    if (
      leaf.canonicalPayload.integrityStatus === 'hash_matches' ||
      leaf.canonicalPayload.integrityStatus === 'hash_recorded'
    ) {
      recordedByteMatchCount += 1;
    } else if (leaf.canonicalPayload.integrityStatus === 'hash_mismatch') {
      recordedByteMismatchCount += 1;
    }
  }

  const chainPayload: EvidenceManifestChainPayloadV1 = {
    manifestId,
    workspaceId,
    sequenceNumber: expectedPrevSeq + 1,
    previousManifestId: expectedPrevId,
    previousManifestHash: expectedPrevHash,
    createdAt,
    createdBy: actorUid,
    canonicalizationVersion: CANONICALIZATION_VERSION,
    merkleFormatVersion: MERKLE_FORMAT_VERSION,
    snapshotConsistency: 'paged_scan_non_atomic',
    includesArchived,
    leafCount: leaves.length,
    activeEvidenceCount,
    archivedEvidenceCount,
    validDigestLeafCount,
    missingDigestLeafCount,
    invalidDigestLeafCount,
    recordedByteMatchCount,
    recordedByteMismatchCount,
    merkleRoot: tree.merkleRoot,
  };

  const { manifestHash } = computeManifestHash(chainPayload, sha256Fn);

  const buildingManifest: EvidenceManifestRecord = {
    ...chainPayload,
    createdByName: actorName.trim().slice(0, 80) || 'Member',
    manifestHash,
    status: 'building',
    ...(clientRequestId ? { clientRequestId } : {}),
    ...(label ? { label: label.trim().slice(0, 100) } : {}),
    ...(notes ? { notes: notes.trim().slice(0, 500) } : {}),
    scanPageCount: scan.pageCount,
    scanTruncated: false,
    scanWarning: null,
  };

  await store.createBuildingManifest(buildingManifest);

  const safeFailCleanup = async (
    terminalStatus: 'failed' | 'abandoned',
    reason: string
  ): Promise<{ cleanupAttempted: boolean; cleanupSucceeded: boolean }> => {
    let cleanupSucceeded = false;
    try {
      await store.cleanupStagedManifestLeaves(workspaceId, manifestId);
      cleanupSucceeded = true;
    } catch {
      cleanupSucceeded = false;
    }
    try {
      await store.markManifestFailedOrAbandoned({
        workspaceId,
        manifestId,
        status: terminalStatus,
        failureReason: reason,
        staleCleanupAttempted: true,
        staleCleanupSucceeded: cleanupSucceeded,
      });
    } catch {
      // Preserve primary failure if status update also fails
    }
    return { cleanupAttempted: true, cleanupSucceeded };
  };

  try {
    for (let offset = 0; offset < leaves.length; offset += LEAF_BATCH_CHUNK_SIZE) {
      const chunk = leaves.slice(offset, offset + LEAF_BATCH_CHUNK_SIZE);
      await store.writeManifestLeafBatch(workspaceId, manifestId, chunk);
    }

    const persistedLeafCount = await store.countManifestLeaves(workspaceId, manifestId);
    if (persistedLeafCount !== leaves.length) {
      const reason = `Staged leaf count mismatch: expected ${leaves.length}, counted ${persistedLeafCount}.`;
      const cleanup = await safeFailCleanup('failed', reason);
      throw new ManifestServiceError(
        `${reason} Manifest publication aborted.`,
        500,
        'MANIFEST_LEAF_STAGING_INCOMPLETE',
        { manifestId, expected: leaves.length, observed: persistedLeafCount, ...cleanup }
      );
    }

    const commitRes = await store.commitManifestAndAdvanceHead({
      workspaceId,
      manifest: buildingManifest,
      expectedPreviousSequenceNumber: expectedPrevSeq,
      expectedPreviousManifestHash: expectedPrevHash,
      actorUid,
      actorName,
    });

    if (!commitRes.committed) {
      if (clientRequestId) {
        const racedWinner = await store.findManifestByClientRequestId(workspaceId, clientRequestId);
        if (racedWinner && racedWinner.status === 'complete' && racedWinner.manifestId !== manifestId) {
          await safeFailCleanup(
            'abandoned',
            `Duplicate clientRequestId "${clientRequestId}" superseded by manifest ${racedWinner.manifestId}.`
          );
          const refreshedHead = await store.getChainHead(workspaceId);
          return {
            manifest: racedWinner,
            head: refreshedHead ?? {
              workspaceId,
              latestManifestId: racedWinner.manifestId,
              latestSequenceNumber: racedWinner.sequenceNumber,
              latestManifestHash: racedWinner.manifestHash,
              latestMerkleRoot: racedWinner.merkleRoot,
              updatedAt: racedWinner.createdAt,
              updatedBy: racedWinner.createdBy,
            },
            idempotentReplay: true,
          };
        }
      }

      const reason =
        commitRes.conflict?.reason ??
        'Another manifest snapshot updated the workspace chain head first.';
      const cleanup = await safeFailCleanup('abandoned', reason);
      throw new ManifestServiceError(
        `${reason} Reload chain state and retry.`,
        409,
        'MANIFEST_CHAIN_HEAD_CONFLICT',
        { manifestId, conflict: commitRes.conflict, ...cleanup }
      );
    }

    return {
      manifest: commitRes.manifest!,
      head: commitRes.head!,
      idempotentReplay: false,
    };
  } catch (err) {
    if (err instanceof ManifestServiceError) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'Unexpected failure staging or finalizing manifest.';
    const cleanup = await safeFailCleanup('failed', reason);
    throw new ManifestServiceError(
      'Failed to finalize evidence manifest snapshot cleanly.',
      500,
      'MANIFEST_PUBLICATION_FAILED',
      { manifestId, reason, ...cleanup }
    );
  }
}

export async function verifyWorkspaceEvidenceManifest(params: {
  store: EvidenceManifestStore;
  workspaceId: string;
  manifestId: string;
  now?: () => Date;
  sha256Fn?: Sha256HexFn;
}): Promise<EvidenceManifestVerificationResult> {
  const sha256Fn = params.sha256Fn ?? serverSha256Hex;
  const verifiedAt = (params.now ?? (() => new Date()))().toISOString();

  const manifest = await params.store.getManifest(params.workspaceId, params.manifestId);
  if (!manifest || manifest.workspaceId !== params.workspaceId) {
    throw new ManifestServiceError(
      'Evidence manifest not found in this workspace.',
      404,
      'MANIFEST_NOT_FOUND'
    );
  }

  const [leafRead, head, prevManifest] = await Promise.all([
    params.store.readManifestLeaves(params.workspaceId, params.manifestId),
    params.store.getChainHead(params.workspaceId),
    manifest.previousManifestId
      ? params.store.getManifest(params.workspaceId, manifest.previousManifestId)
      : Promise.resolve(null),
  ]);

  const findings: ManifestVerificationFinding[] = [];
  const limitations: string[] = [
    'Manifest verification checks canonical metadata digests, Merkle inclusion structure, and chain linkage inside PROOFLY.',
    'Snapshot capture uses non-atomic paginated Firestore scans (snapshotConsistency = "paged_scan_non_atomic"); concurrent vault writes during snapshot creation may appear in the next snapshot.',
    'Manifest verification does not automatically re-download Firebase Storage files; use Re-check Bytes in File Integrity to inspect live bytes.',
  ];

  if (
    manifest.canonicalizationVersion !== CANONICALIZATION_VERSION ||
    manifest.merkleFormatVersion !== MERKLE_FORMAT_VERSION
  ) {
    findings.push({
      code: 'unsupported_version',
      severity: 'error',
      title: 'Unsupported canonicalization or Merkle version',
      detail: `Found canonicalizationVersion="${manifest.canonicalizationVersion}" and merkleFormatVersion="${manifest.merkleFormatVersion}".`,
    });
  }

  if (manifest.status !== 'complete') {
    findings.push({
      code: 'non_complete_status',
      severity: 'error',
      title: 'Manifest status is not complete',
      detail: `Manifest status is "${manifest.status}".${manifest.failureReason ? ` Reason: ${manifest.failureReason}` : ''}`,
    });
  }

  if (manifest.scanTruncated || leafRead.truncated) {
    findings.push({
      code: 'incomplete_snapshot',
      severity: 'error',
      title: 'Incomplete snapshot or leaf pagination',
      detail: manifest.scanWarning || 'Leaf read or evidence scan did not reach full completion.',
    });
  }

  const leaves = [...leafRead.leaves].sort((a, b) => a.leafIndex - b.leafIndex);
  let leafSequenceValid = leaves.length === manifest.leafCount && !leafRead.truncated;

  if (leaves.length !== manifest.leafCount) {
    findings.push({
      code: leaves.length < manifest.leafCount ? 'missing_leaf' : 'unexpected_leaf',
      severity: 'error',
      title: 'Stored leaf count does not match manifest header',
      detail: `Manifest expects ${manifest.leafCount} leaf entries, but ${leaves.length} were found in ledger storage.`,
    });
  }

  const seenIndices = new Set<number>();
  const seenIds = new Set<string>();

  for (let expectedIndex = 0; expectedIndex < leaves.length; expectedIndex += 1) {
    const leaf = leaves[expectedIndex];
    if (seenIndices.has(leaf.leafIndex)) {
      leafSequenceValid = false;
      findings.push({
        code: 'duplicate_leaf_index',
        severity: 'error',
        title: `Duplicate leaf index ${leaf.leafIndex}`,
        detail: `Multiple leaves occupy index ${leaf.leafIndex}.`,
        leafIndex: leaf.leafIndex,
        evidenceId: leaf.evidenceId,
      });
    }
    seenIndices.add(leaf.leafIndex);

    if (leaf.leafIndex !== expectedIndex) {
      leafSequenceValid = false;
      findings.push({
        code: 'missing_leaf',
        severity: 'error',
        title: `Gap in leaf sequence before index ${leaf.leafIndex}`,
        detail: `Expected leafIndex ${expectedIndex}, observed ${leaf.leafIndex}.`,
        leafIndex: leaf.leafIndex,
        evidenceId: leaf.evidenceId,
      });
    }

    if (seenIds.has(leaf.evidenceId)) {
      leafSequenceValid = false;
      findings.push({
        code: 'duplicate_evidence_id',
        severity: 'error',
        title: `Duplicate evidenceId ${leaf.evidenceId}`,
        detail: `Evidence ID "${leaf.evidenceId}" appears more than once in this manifest.`,
        evidenceId: leaf.evidenceId,
      });
    }
    seenIds.add(leaf.evidenceId);

    if (
      expectedIndex > 0 &&
      compareCodeUnitAsc(leaves[expectedIndex - 1].evidenceId, leaf.evidenceId) >= 0
    ) {
      leafSequenceValid = false;
      findings.push({
        code: 'leaf_order_mismatch',
        severity: 'error',
        title: `Out-of-order leaf "${leaf.evidenceId}"`,
        detail: `Leaf order violated deterministic ascending evidenceId ordering at index ${expectedIndex}.`,
        leafIndex: leaf.leafIndex,
        evidenceId: leaf.evidenceId,
      });
    }

    const { leafHash: expectedHash, canonicalJson: expectedCanonical } =
      computeEvidenceLeafHash(leaf.canonicalPayload, sha256Fn);

    const payloadWorkspaceOk = leaf.canonicalPayload.workspaceId === params.workspaceId;
    const payloadIdOk = leaf.canonicalPayload.evidenceId === leaf.evidenceId;
    const canonicalJsonOk = !leaf.canonicalJson || leaf.canonicalJson === expectedCanonical;

    if (!payloadWorkspaceOk || !payloadIdOk || !canonicalJsonOk) {
      leafSequenceValid = false;
      findings.push({
        code: 'leaf_canonical_mismatch',
        severity: 'error',
        title: `Canonical payload binding error for ${leaf.evidenceId}`,
        detail: 'Canonical payload workspaceId, evidenceId, or serialized canonicalJson failed consistency check.',
        leafIndex: leaf.leafIndex,
        evidenceId: leaf.evidenceId,
      });
    }

    if (expectedHash !== String(leaf.leafHash ?? '').trim().toLowerCase()) {
      leafSequenceValid = false;
      findings.push({
        code: 'invalid_leaf_hash',
        severity: 'error',
        title: `Leaf hash mismatch on ${leaf.evidenceId}`,
        detail: `Recomputed leafHash (${expectedHash.slice(0, 12)}...) differs from persisted leafHash (${String(leaf.leafHash).slice(0, 12)}...).`,
        leafIndex: leaf.leafIndex,
        evidenceId: leaf.evidenceId,
      });
    }
  }

  let recomputedMerkleRoot = '';
  let merkleRootValid = false;
  try {
    const built = buildMerkleTreeLevels(
      leaves.map((l) => l.leafHash),
      sha256Fn
    );
    recomputedMerkleRoot = built.merkleRoot;
    merkleRootValid =
      leafSequenceValid &&
      recomputedMerkleRoot === String(manifest.merkleRoot ?? '').trim().toLowerCase();
  } catch (err) {
    merkleRootValid = false;
    findings.push({
      code: 'invalid_merkle_root',
      severity: 'error',
      title: 'Failed to recompute Merkle root',
      detail: err instanceof Error ? err.message : 'Invalid leaf hash encountered.',
    });
  }

  if (!merkleRootValid && leafSequenceValid) {
    findings.push({
      code: 'invalid_merkle_root',
      severity: 'error',
      title: 'Merkle root mismatch',
      detail: `Recomputed Merkle root (${recomputedMerkleRoot.slice(0, 16)}...) differs from manifest merkleRoot (${String(manifest.merkleRoot).slice(0, 16)}...).`,
    });
  }

  const { manifestHash: recomputedManifestHash } = computeManifestHash(manifest, sha256Fn);
  const manifestHashValid =
    recomputedManifestHash === String(manifest.manifestHash ?? '').trim().toLowerCase();
  if (!manifestHashValid) {
    findings.push({
      code: 'invalid_manifest_hash',
      severity: 'error',
      title: 'Manifest hash mismatch',
      detail: `Recomputed manifestHash (${recomputedManifestHash.slice(0, 16)}...) differs from stored manifestHash (${String(manifest.manifestHash).slice(0, 16)}...).`,
    });
  }

  // Chain link verification
  let previousChainLinkValid = true;
  if (manifest.sequenceNumber === 1) {
    if (manifest.previousManifestId !== null || manifest.previousManifestHash !== null) {
      previousChainLinkValid = false;
      findings.push({
        code: 'broken_previous_hash',
        severity: 'error',
        title: 'Genesis manifest has non-null predecessor link',
        detail: 'Sequence #1 must have previousManifestId = null and previousManifestHash = null.',
      });
    }
  } else {
    if (!manifest.previousManifestId || !manifest.previousManifestHash) {
      previousChainLinkValid = false;
      findings.push({
        code: 'broken_previous_hash',
        severity: 'error',
        title: 'Missing predecessor link',
        detail: `Sequence #${manifest.sequenceNumber} is missing previousManifestId or previousManifestHash.`,
      });
    } else if (!prevManifest) {
      previousChainLinkValid = false;
      findings.push({
        code: 'broken_previous_hash',
        severity: 'error',
        title: 'Referenced predecessor manifest does not exist',
        detail: `Predecessor "${manifest.previousManifestId}" could not be located in this workspace ledger.`,
      });
    } else {
      if (prevManifest.sequenceNumber !== manifest.sequenceNumber - 1) {
        previousChainLinkValid = false;
        findings.push({
          code: 'sequence_gap',
          severity: 'error',
          title: 'Sequence gap with predecessor manifest',
          detail: `Expected predecessor sequence ${manifest.sequenceNumber - 1}, observed ${prevManifest.sequenceNumber}.`,
        });
      }
      if (
        prevManifest.manifestHash !== manifest.previousManifestHash ||
        prevManifest.status !== 'complete'
      ) {
        previousChainLinkValid = false;
        findings.push({
          code: 'broken_previous_hash',
          severity: 'error',
          title: 'Broken predecessor hash chain',
          detail: `Manifest previousManifestHash (${String(manifest.previousManifestHash).slice(0, 16)}...) does not match complete predecessor hash (${String(prevManifest.manifestHash).slice(0, 16)}...).`,
        });
      }
    }
  }

  // Chain head alignment check
  let chainHeadAligned = true;
  if (manifest.status === 'complete') {
    if (!head) {
      chainHeadAligned = false;
      findings.push({
        code: 'chain_head_mismatch',
        severity: 'error',
        title: 'Workspace chain head document missing',
        detail: 'Completed manifest exists, but _evidenceManifestLedgers/state/head is missing.',
      });
    } else if (head.latestManifestId === manifest.manifestId) {
      if (
        head.latestManifestHash !== manifest.manifestHash ||
        head.latestMerkleRoot !== manifest.merkleRoot ||
        head.latestSequenceNumber !== manifest.sequenceNumber
      ) {
        chainHeadAligned = false;
        findings.push({
          code: 'chain_head_mismatch',
          severity: 'error',
          title: 'Chain head state mismatch',
          detail: 'state/head points to this manifestId but carries conflicting hash, root, or sequence.',
        });
      }
    } else if (manifest.sequenceNumber >= head.latestSequenceNumber) {
      chainHeadAligned = false;
      findings.push({
        code: 'chain_head_mismatch',
        severity: 'error',
        title: 'Sequence conflicts with recorded chain head',
        detail: `Manifest claims sequence #${manifest.sequenceNumber} while chain head is at #${head.latestSequenceNumber} (${head.latestManifestId}).`,
      });
    }
  }

  // Honest coverage & historical byte check disclosures
  if (manifest.missingDigestLeafCount > 0 || manifest.invalidDigestLeafCount > 0) {
    findings.push({
      code: 'recorded_digest_coverage_partial',
      severity: 'warning',
      title: 'Partial SHA-256 baseline coverage in snapshot',
      detail: `${manifest.missingDigestLeafCount} missing and ${manifest.invalidDigestLeafCount} malformed file SHA-256 digests were recorded.`,
    });
  }

  if (manifest.recordedByteMismatchCount > 0) {
    findings.push({
      code: 'historical_byte_check_only',
      severity: 'warning',
      title: 'Snapshot captures prior byte mismatches',
      detail: `${manifest.recordedByteMismatchCount} file(s) had recorded integrityStatus = "hash_mismatch" when this snapshot was created.`,
    });
  }

  findings.push({
    code: 'no_fresh_byte_verification',
    severity: 'info',
    title: 'Manifest verification did not inspect live Storage bytes',
    detail:
      'Verification checked stored canonical metadata, Merkle tree, and chain linkage. Run live byte re-checks on individual files if fresh byte verification is needed.',
  });

  const hasError = findings.some((f) => f.severity === 'error');
  const hasWarning = findings.some((f) => f.severity === 'warning');

  const overallStatus: ManifestOverallStatus =
    manifest.status !== 'complete' || manifest.scanTruncated || leafRead.truncated
      ? 'INCOMPLETE_OR_FAILED'
      : hasError ||
          !manifestHashValid ||
          !merkleRootValid ||
          !leafSequenceValid ||
          !previousChainLinkValid ||
          !chainHeadAligned
        ? 'INVALID_TAMPERED'
        : hasWarning
          ? 'VERIFIED_WITH_WARNINGS'
          : 'VERIFIED_COMPLETE';

  if (!hasError && !hasWarning) {
    findings.unshift({
      code: 'manifest_valid',
      severity: 'pass',
      title: 'Manifest cryptographic verification passed',
      detail: `All ${leaves.length} canonical leaves, Merkle root, manifest hash, predecessor link, and chain head verified.`,
    });
  }

  return {
    manifestId: manifest.manifestId,
    workspaceId: params.workspaceId,
    sequenceNumber: manifest.sequenceNumber,
    verifiedAt,
    overallStatus,
    manifestHashValid,
    merkleRootValid,
    leafSequenceValid,
    previousChainLinkValid,
    chainHeadAligned,
    recomputedMerkleRoot,
    recomputedManifestHash,
    expectedLeafCount: manifest.leafCount,
    observedLeafCount: leaves.length,
    validDigestLeafCount: manifest.validDigestLeafCount,
    missingDigestLeafCount: manifest.missingDigestLeafCount,
    invalidDigestLeafCount: manifest.invalidDigestLeafCount,
    recordedByteMismatchCount: manifest.recordedByteMismatchCount,
    findings,
    limitations,
  };
}

export async function compareVaultToWorkspaceManifest(params: {
  store: EvidenceManifestStore;
  workspaceId: string;
  manifestId: string;
  now?: () => Date;
  sha256Fn?: Sha256HexFn;
}): Promise<EvidenceVaultComparisonResult> {
  const sha256Fn = params.sha256Fn ?? serverSha256Hex;
  const manifest = await params.store.getManifest(params.workspaceId, params.manifestId);
  if (!manifest || manifest.workspaceId !== params.workspaceId) {
    throw new ManifestServiceError(
      'Evidence manifest not found in this workspace.',
      404,
      'MANIFEST_NOT_FOUND'
    );
  }
  if (manifest.status !== 'complete') {
    throw new ManifestServiceError(
      `Cannot compare vault against non-complete manifest (status "${manifest.status}").`,
      409,
      'MANIFEST_NOT_COMPLETE'
    );
  }

  const [leafRead, currentScan] = await Promise.all([
    params.store.readManifestLeaves(params.workspaceId, params.manifestId),
    params.store.scanWorkspaceEvidence({
      workspaceId: params.workspaceId,
      includesArchived: manifest.includesArchived,
    }),
  ]);

  if (leafRead.truncated) {
    throw new ManifestServiceError(
      'Unable to load complete snapshot leaves for comparison.',
      500,
      'MANIFEST_LEAVES_TRUNCATED'
    );
  }

  const diff = compareCanonicalLeavesForVaultDiff({
    snapshotLeaves: leafRead.leaves,
    currentRecords: currentScan.records,
    sha256Fn,
  });

  return {
    manifestId: manifest.manifestId,
    workspaceId: params.workspaceId,
    sequenceNumber: manifest.sequenceNumber,
    comparedAt: (params.now ?? (() => new Date()))().toISOString(),
    currentVaultScanTruncated: currentScan.truncated,
    currentVaultScanWarning: currentScan.warning,
    ...diff,
  };
}

export async function getWorkspaceManifestProof(params: {
  store: EvidenceManifestStore;
  workspaceId: string;
  manifestId: string;
  evidenceId: string;
  sha256Fn?: Sha256HexFn;
}): Promise<EvidenceMerkleProof> {
  const sha256Fn = params.sha256Fn ?? serverSha256Hex;
  const manifest = await params.store.getManifest(params.workspaceId, params.manifestId);
  if (!manifest || manifest.workspaceId !== params.workspaceId) {
    throw new ManifestServiceError(
      'Evidence manifest not found in this workspace.',
      404,
      'MANIFEST_NOT_FOUND'
    );
  }
  if (manifest.status !== 'complete') {
    throw new ManifestServiceError(
      `Cannot issue Merkle inclusion proof for non-complete manifest (status "${manifest.status}").`,
      409,
      'MANIFEST_NOT_COMPLETE'
    );
  }

  const leafRead = await params.store.readManifestLeaves(params.workspaceId, params.manifestId);
  if (leafRead.truncated) {
    throw new ManifestServiceError(
      'Unable to read full leaf set for Merkle inclusion proof.',
      500,
      'MANIFEST_LEAVES_TRUNCATED'
    );
  }

  try {
    return generateMerkleInclusionProof({
      manifest,
      leaves: leafRead.leaves,
      evidenceId: params.evidenceId,
      sha256Fn,
    });
  } catch (err) {
    throw new ManifestServiceError(
      err instanceof Error ? err.message : 'Evidence item not found in manifest.',
      404,
      'EVIDENCE_NOT_IN_MANIFEST'
    );
  }
}

export async function exportWorkspaceManifestPackage(params: {
  store: EvidenceManifestStore;
  workspaceId: string;
  manifestId: string;
  exportedBy: string;
  now?: () => Date;
}): Promise<PortableVerificationPackageV1> {
  const manifest = await params.store.getManifest(params.workspaceId, params.manifestId);
  if (!manifest || manifest.workspaceId !== params.workspaceId) {
    throw new ManifestServiceError(
      'Evidence manifest not found in this workspace.',
      404,
      'MANIFEST_NOT_FOUND'
    );
  }
  if (manifest.status !== 'complete') {
    throw new ManifestServiceError(
      `Only finalized complete manifests can be exported (status "${manifest.status}").`,
      409,
      'MANIFEST_NOT_COMPLETE'
    );
  }

  const [leafRead, prevManifest] = await Promise.all([
    params.store.readManifestLeaves(params.workspaceId, params.manifestId),
    manifest.previousManifestId
      ? params.store.getManifest(params.workspaceId, manifest.previousManifestId)
      : Promise.resolve(null),
  ]);

  if (leafRead.truncated) {
    throw new ManifestServiceError(
      'Unable to export portable package because manifest leaf pagination was truncated.',
      500,
      'MANIFEST_LEAVES_TRUNCATED'
    );
  }

  return buildPortableVerificationPackage({
    manifest,
    previousManifest: prevManifest,
    leaves: leafRead.leaves,
    exportedBy: params.exportedBy,
    exportedAt: (params.now ?? (() => new Date()))().toISOString(),
  });
}
