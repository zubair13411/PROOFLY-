import {
  collection,
  getDocs,
  orderBy,
  query,
  where,
  limit as firestoreLimit,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { handleFirestoreError, OperationType, timestampToIso } from '../firebase/firestore';
import type {
  IntegrityCheckRecord,
  IntegrityComparisonState,
  IntegrityLedgerItem,
} from '../../types/integrity';
import type { EvidenceRecord } from '../../types/evidence';
import {
  mapEvidenceDoc,
  recheckEvidenceIntegrityDetailed,
} from '../evidence/evidenceService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export function mapIntegrityStatusToState(
  status: EvidenceRecord['integrityStatus'] | string | undefined,
  sha256?: string
): IntegrityComparisonState {
  if (!sha256) return 'UNAVAILABLE';
  switch (status) {
    case 'hash_matches':
    case 'verified':
      return 'MATCH';
    case 'hash_mismatch':
    case 'unverified':
      return 'MISMATCH';
    case 'unavailable':
      return 'UNAVAILABLE';
    case 'hash_recorded':
    case 'pending':
    default:
      return 'NOT_YET_CHECKED';
  }
}

export function mapIntegrityCheckDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): IntegrityCheckRecord {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    evidenceId: String(data.evidenceId ?? ''),
    evidenceName: String(data.evidenceName ?? ''),
    category: String(data.category ?? 'other'),
    storagePath: String(data.storagePath ?? ''),
    recordedSha256: String(data.recordedSha256 ?? ''),
    recomputedSha256: String(data.recomputedSha256 ?? ''),
    status: (data.status as IntegrityComparisonState) ?? 'NOT_YET_CHECKED',
    checkedBy: String(data.checkedBy ?? ''),
    checkedByName: String(data.checkedByName ?? 'Member'),
    checkedAt: timestampToIso(data.checkedAt),
    createdAt: timestampToIso(data.createdAt),
    notes: typeof data.notes === 'string' ? data.notes : undefined,
    priorStatus: typeof data.priorStatus === 'string' ? data.priorStatus : undefined,
  };
}

export async function fetchIntegrityCheckHistory(
  workspaceId: string,
  evidenceId?: string,
  deps?: {
    runQuery?: (workspaceId: string, evidenceId?: string) => Promise<IntegrityCheckRecord[]>;
  }
): Promise<IntegrityCheckRecord[]> {
  const path = `workspaces/${workspaceId}/integrityChecks`;
  if (isDemoWorkspace(workspaceId)) {
    const checks = demoRepository.getSnapshot().integrityChecks;
    return evidenceId ? checks.filter((c) => c.evidenceId === evidenceId) : [...checks];
  }
  try {
    if (deps?.runQuery) {
      return await deps.runQuery(workspaceId, evidenceId);
    }
    const checksCol = collection(db, 'workspaces', workspaceId, 'integrityChecks');
    let q = query(checksCol, orderBy('createdAt', 'desc'), firestoreLimit(100));
    if (evidenceId) {
      q = query(
        checksCol,
        where('evidenceId', '==', evidenceId),
        orderBy('createdAt', 'desc'),
        firestoreLimit(50)
      );
    }
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapIntegrityCheckDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function fetchIntegrityLedger(
  workspaceId: string
): Promise<IntegrityLedgerItem[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.fetchIntegrityLedger();
  }
  try {
    const evCol = collection(db, 'workspaces', workspaceId, 'evidence');
    const evQuery = query(evCol, orderBy('uploadedAt', 'desc'), firestoreLimit(500));
    const evSnap = await getDocs(evQuery);
    const evidenceList = evSnap.docs.map((d) => mapEvidenceDoc(workspaceId, d.id, d.data()));

    const checkHistory = await fetchIntegrityCheckHistory(workspaceId);
    const checksByEvidence = new Map<string, IntegrityCheckRecord[]>();
    for (const chk of checkHistory) {
      const list = checksByEvidence.get(chk.evidenceId) ?? [];
      list.push(chk);
      checksByEvidence.set(chk.evidenceId, list);
    }

    return evidenceList.map((ev) => {
      const history = checksByEvidence.get(ev.id) ?? [];
      const currentStatus = mapIntegrityStatusToState(ev.integrityStatus, ev.sha256);

      return {
        evidenceId: ev.id,
        fileName: ev.originalFileName,
        category: ev.category,
        storagePath: ev.storagePath,
        fileSizeBytes: ev.fileSizeBytes,
        uploadedAt: ev.uploadedAt,
        uploadedByName: ev.uploadedByName,
        recordedSha256: ev.sha256,
        hashAlgorithm: ev.hashAlgorithm || 'SHA-256',
        hashCalculatedAt: ev.hashCalculatedAt,
        lastIntegrityCheckAt: ev.lastIntegrityCheckAt,
        currentStatus,
        linkedTransactionIds: ev.transactionIds,
        primaryTransactionId: ev.primaryTransactionId,
        recheckHistory: history,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/evidence`);
  }
}

export async function performEvidenceIntegrityRecheck(
  params: {
    workspaceId: string;
    actorUid: string;
    actorName: string;
    evidence: EvidenceRecord;
  },
  deps?: {
    recheckDetailed?: typeof recheckEvidenceIntegrityDetailed;
  }
): Promise<{
  evidence: EvidenceRecord;
  integrityCheck: IntegrityCheckRecord;
  status: IntegrityComparisonState;
}> {
  const recheckFn = deps?.recheckDetailed ?? recheckEvidenceIntegrityDetailed;
  const result = await recheckFn(params);

  return {
    evidence: result.evidence,
    integrityCheck: result.integrityCheck,
    status:
      result.status ??
      mapIntegrityStatusToState(result.evidence.integrityStatus, result.evidence.sha256),
  };
}
