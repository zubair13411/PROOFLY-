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
  where,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import {
  OperationType,
  handleFirestoreError,
  nullableTimestampToIso,
  timestampToIso,
} from '../firebase/firestore';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  EvidenceMatchResult,
  EvidenceRelationshipType,
  MatchingStatus,
} from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import {
  buildMatchingSuggestionId,
  extractExplicitEvidenceIdentifiers,
  generateDeterministicMatches,
} from '../../utils/evidenceMatching';
import { buildRelationshipId } from '../../utils/relationshipValidation';
import { fetchUnlinkedWorkspaceEvidence, getEvidenceById } from '../evidence/evidenceService';
import { mapTransactionDoc } from '../transactions/transactionService';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

function generateId(prefix: string): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
  return `${prefix}_${rand}`;
}

function mapMatchingDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): EvidenceMatchResult {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    evidenceId: String(data.evidenceId ?? ''),
    candidateTransactionId: String(data.candidateTransactionId ?? ''),
    candidateTransactionReference:
      typeof data.candidateTransactionReference === 'string' && data.candidateTransactionReference
        ? data.candidateTransactionReference
        : undefined,
    matchingStatus: (data.matchingStatus as MatchingStatus) ?? 'needs_review',
    deterministicScore: Number(data.deterministicScore ?? 0),
    matchingSignals: Array.isArray(data.matchingSignals)
      ? data.matchingSignals.map((x) => String(x))
      : [],
    conflictingSignals: Array.isArray(data.conflictingSignals)
      ? data.conflictingSignals.map((x) => String(x))
      : [],
    explanation: String(data.explanation ?? ''),
    evidenceUpdatedAtSnapshot: String(data.evidenceUpdatedAtSnapshot ?? ''),
    reviewedBy: typeof data.reviewedBy === 'string' && data.reviewedBy ? data.reviewedBy : null,
    reviewedAt: nullableTimestampToIso(data.reviewedAt),
    createdBy: String(data.createdBy ?? ''),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function defaultRelationshipTypeForCategory(
  category: EvidenceRecord['category']
): EvidenceRelationshipType {
  if (category === 'payment_proof' || category === 'receipt' || category === 'refund_proof') {
    return 'payment_for';
  }
  if (category === 'waybill' || category === 'delivery_confirmation') {
    return 'delivery_for';
  }
  if (category === 'invoice') return 'invoice_for';
  if (category === 'customer_message') return 'communication_about';
  return 'supports';
}

export async function fetchMatchingSuggestions(params: {
  workspaceId: string;
  evidenceId?: string;
  transactionId?: string;
  statusFilter?: MatchingStatus | 'pending' | 'all';
  maxItems?: number;
}): Promise<EvidenceMatchResult[]> {
  const { workspaceId, evidenceId, transactionId, statusFilter = 'all', maxItems = 40 } = params;
  if (isDemoWorkspace(workspaceId)) {
    let items = demoRepository.listMatches();
    if (evidenceId) items = items.filter((m) => m.evidenceId === evidenceId);
    if (transactionId) items = items.filter((m) => m.candidateTransactionId === transactionId);
    if (statusFilter === 'pending') {
      items = items.filter((m) =>
        ['suggested', 'needs_review', 'conflict'].includes(m.matchingStatus)
      );
    } else if (statusFilter !== 'all') {
      items = items.filter((m) => m.matchingStatus === statusFilter);
    }
    return items.sort((a, b) => b.deterministicScore - a.deterministicScore).slice(0, maxItems);
  }
  const col = collection(db, 'workspaces', workspaceId, 'matchingSuggestions');
  const boundedLimit = Math.max(1, Math.min(maxItems, 50));

  try {
    let q;
    if (evidenceId) {
      q = query(
        col,
        where('evidenceId', '==', evidenceId),
        orderBy('deterministicScore', 'desc'),
        limit(boundedLimit)
      );
    } else if (transactionId) {
      q = query(
        col,
        where('candidateTransactionId', '==', transactionId),
        limit(boundedLimit)
      );
    } else if (statusFilter === 'pending') {
      q = query(
        col,
        where('matchingStatus', 'in', ['suggested', 'needs_review', 'conflict']),
        limit(boundedLimit)
      );
    } else if (statusFilter !== 'all') {
      q = query(
        col,
        where('matchingStatus', '==', statusFilter),
        orderBy('deterministicScore', 'desc'),
        limit(boundedLimit)
      );
    } else {
      q = query(col, limit(boundedLimit));
    }

    const snap = await getDocs(q);
    return snap.docs
      .map((d) => mapMatchingDoc(workspaceId, d.id, d.data()))
      .sort((a, b) => b.deterministicScore - a.deterministicScore);
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/matchingSuggestions`
    );
  }
}

export async function fetchPendingMatchingCounts(workspaceId: string): Promise<{
  pendingCount: number;
  conflictCount: number;
}> {
  if (isDemoWorkspace(workspaceId)) {
    const items = demoRepository.listMatches();
    return {
      pendingCount: items.filter((m) =>
        ['suggested', 'needs_review', 'conflict'].includes(m.matchingStatus)
      ).length,
      conflictCount: items.filter((m) => m.matchingStatus === 'conflict').length,
    };
  }
  const col = collection(db, 'workspaces', workspaceId, 'matchingSuggestions');
  try {
    const [pendingSnap, conflictSnap] = await Promise.all([
      getCountFromServer(
        query(col, where('matchingStatus', 'in', ['suggested', 'needs_review', 'conflict']))
      ),
      getCountFromServer(query(col, where('matchingStatus', '==', 'conflict'))),
    ]);
    return {
      pendingCount: pendingSnap.data().count,
      conflictCount: conflictSnap.data().count,
    };
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/matchingSuggestions`
    );
  }
}

async function fetchBoundedCandidateTransactionsForEvidence(
  workspaceId: string,
  evidence: EvidenceRecord
): Promise<TransactionRecord[]> {
  const ids = extractExplicitEvidenceIdentifiers(evidence);
  const txCol = collection(db, 'workspaces', workspaceId, 'transactions');
  const candidateMap = new Map<string, TransactionRecord>();

  const exactPromises: Array<Promise<void>> = [];

  if (ids.transactionId && /^[a-zA-Z0-9_-]{4,128}$/.test(ids.transactionId.trim())) {
    exactPromises.push(
      getDoc(doc(db, 'workspaces', workspaceId, 'transactions', ids.transactionId.trim()))
        .then((snap) => {
          if (snap.exists()) {
            const tx = mapTransactionDoc(workspaceId, snap.id, snap.data());
            if (!tx.isArchived) candidateMap.set(tx.id, tx);
          }
        })
        .catch(() => undefined)
    );
  }

  const exactFields: Array<[string, string | undefined]> = [
    ['transactionReference', ids.transactionReference?.trim().toUpperCase()],
    ['invoiceNumber', ids.invoiceNumber?.trim()],
    ['paymentReference', ids.paymentReference?.trim()],
    ['courierTrackingNumber', ids.courierTrackingNumber?.trim()],
  ];

  for (const [field, value] of exactFields) {
    if (!value) continue;
    exactPromises.push(
      getDocs(query(txCol, where('isArchived', '==', false), where(field, '==', value), limit(5)))
        .then((snap) => {
          for (const d of snap.docs) {
            const tx = mapTransactionDoc(workspaceId, d.id, d.data());
            candidateMap.set(tx.id, tx);
          }
        })
        .catch(() => undefined)
    );
  }

  // Always include a bounded recent window of 25 active transactions for customer+amount+date checks
  exactPromises.push(
    getDocs(
      query(txCol, where('isArchived', '==', false), orderBy('orderDate', 'desc'), limit(25))
    ).then((snap) => {
      for (const d of snap.docs) {
        const tx = mapTransactionDoc(workspaceId, d.id, d.data());
        candidateMap.set(tx.id, tx);
      }
    })
  );

  await Promise.all(exactPromises);
  return Array.from(candidateMap.values());
}

export async function runMatchingForEvidence(params: {
  workspaceId: string;
  evidence: EvidenceRecord;
  actorUid: string;
  actorName: string;
}): Promise<EvidenceMatchResult[]> {
  const { workspaceId, evidence, actorUid, actorName } = params;
  if (evidence.isArchived) return [];

  if (isDemoWorkspace(workspaceId)) {
    const existingSuggestions = await fetchMatchingSuggestions({
      workspaceId,
      evidenceId: evidence.id,
      maxItems: 25,
    });
    if (existingSuggestions.length > 0) return existingSuggestions;
    const candidates = demoRepository.queryTransactions({ archivedScope: 'active' }).items;
    const evaluated = generateDeterministicMatches({
      evidence,
      candidateTransactions: candidates,
      existingSuggestionsByTxId: new Map(),
    });
    const now = new Date().toISOString();
    const snap = demoRepository.getSnapshot();
    for (const cand of evaluated.slice(0, 5)) {
      const sugId = buildMatchingSuggestionId(evidence.id, cand.candidateTransactionId);
      if (!snap.matches.some((m) => m.id === sugId)) {
        snap.matches.unshift({
          id: sugId,
          workspaceId,
          evidenceId: evidence.id,
          candidateTransactionId: cand.candidateTransactionId,
          candidateTransactionReference: cand.candidateTransactionReference,
          matchingStatus: cand.matchingStatus,
          deterministicScore: Math.round(cand.deterministicScore),
          matchingSignals: cand.matchingSignals,
          conflictingSignals: cand.conflictingSignals,
          explanation: `DEMO SAMPLE ANALYSIS — ${cand.explanation}`,
          evidenceUpdatedAtSnapshot: evidence.updatedAt,
          reviewedBy: null,
          reviewedAt: null,
          createdBy: actorUid,
          createdAt: now,
          updatedAt: now,
        });
      }
    }
    return fetchMatchingSuggestions({ workspaceId, evidenceId: evidence.id, maxItems: 25 });
  }

  const [candidates, existingSuggestions] = await Promise.all([
    fetchBoundedCandidateTransactionsForEvidence(workspaceId, evidence),
    fetchMatchingSuggestions({ workspaceId, evidenceId: evidence.id, maxItems: 25 }),
  ]);

  const existingByTxId = new Map<string, EvidenceMatchResult>();
  for (const sug of existingSuggestions) {
    existingByTxId.set(sug.candidateTransactionId, sug);
  }

  const evaluated = generateDeterministicMatches({
    evidence,
    candidateTransactions: candidates,
    existingSuggestionsByTxId: existingByTxId,
  });

  if (evaluated.length === 0) {
    return existingSuggestions;
  }

  const batch = writeBatch(db);
  let writes = 0;

  for (const cand of evaluated.slice(0, 10)) {
    const sugId = buildMatchingSuggestionId(evidence.id, cand.candidateTransactionId);
    const existing = existingByTxId.get(cand.candidateTransactionId);
    if (existing && (existing.matchingStatus === 'confirmed' || existing.matchingStatus === 'rejected')) {
      continue;
    }

    const sugRef = doc(db, 'workspaces', workspaceId, 'matchingSuggestions', sugId);
    if (!existing) {
      batch.set(sugRef, {
        id: sugId,
        workspaceId,
        evidenceId: evidence.id,
        candidateTransactionId: cand.candidateTransactionId,
        candidateTransactionReference: cand.candidateTransactionReference.slice(0, 40),
        matchingStatus: cand.matchingStatus,
        deterministicScore: Math.round(cand.deterministicScore),
        matchingSignals: cand.matchingSignals.slice(0, 15),
        conflictingSignals: cand.conflictingSignals.slice(0, 15),
        explanation: cand.explanation.slice(0, 600),
        evidenceUpdatedAtSnapshot: evidence.updatedAt.slice(0, 64),
        reviewedBy: null,
        reviewedAt: null,
        createdBy: actorUid,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
      writes += 1;
    } else if (
      existing.deterministicScore !== Math.round(cand.deterministicScore) ||
      existing.matchingStatus !== cand.matchingStatus ||
      existing.evidenceUpdatedAtSnapshot !== evidence.updatedAt
    ) {
      batch.update(sugRef, {
        candidateTransactionReference: cand.candidateTransactionReference.slice(0, 40),
        matchingStatus: cand.matchingStatus,
        deterministicScore: Math.round(cand.deterministicScore),
        matchingSignals: cand.matchingSignals.slice(0, 15),
        conflictingSignals: cand.conflictingSignals.slice(0, 15),
        explanation: cand.explanation.slice(0, 600),
        evidenceUpdatedAtSnapshot: evidence.updatedAt.slice(0, 64),
        reviewedBy: null,
        reviewedAt: null,
        updatedAt: serverTimestamp(),
      });
      writes += 1;
    }
  }

  if (writes > 0) {
    const evtId = generateId('evt');
    batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
      id: evtId,
      workspaceId,
      entityType: 'matching',
      entityId: evidence.id,
      eventType: 'matching_suggested',
      summary: `Generated ${writes} deterministic match candidate(s) for ${evidence.originalFileName}.`,
      actorUid,
      actorName: actorName.trim().slice(0, 80) || 'Member',
      createdAt: serverTimestamp(),
    });
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(
        error,
        OperationType.WRITE,
        `workspaces/${workspaceId}/matchingSuggestions`
      );
    }
  }

  return fetchMatchingSuggestions({ workspaceId, evidenceId: evidence.id, maxItems: 25 });
}

export async function runWorkspaceUnlinkedMatchingScan(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
}): Promise<{ scannedEvidenceCount: number; suggestionsFound: EvidenceMatchResult[] }> {
  const { workspaceId, actorUid, actorName } = params;
  const unlinked = await fetchUnlinkedWorkspaceEvidence(workspaceId, 10);
  const allSuggestions: EvidenceMatchResult[] = [];

  for (const ev of unlinked) {
    const res = await runMatchingForEvidence({
      workspaceId,
      evidence: ev,
      actorUid,
      actorName,
    });
    for (const s of res) {
      if (s.matchingStatus !== 'rejected' && s.matchingStatus !== 'confirmed') {
        allSuggestions.push(s);
      }
    }
  }

  return {
    scannedEvidenceCount: unlinked.length,
    suggestionsFound: allSuggestions.sort((a, b) => b.deterministicScore - a.deterministicScore),
  };
}

export async function confirmMatchingSuggestion(params: {
  workspaceId: string;
  suggestion: EvidenceMatchResult;
  actorUid: string;
  actorName: string;
}): Promise<EvidenceMatchResult> {
  const { workspaceId, suggestion, actorUid, actorName } = params;
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.decideMatch({
      matchId: suggestion.id,
      decision: 'confirmed',
      actorUid,
    });
  }
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';

  const evidence = await getEvidenceById(workspaceId, suggestion.evidenceId);
  if (!evidence) throw new Error('Associated evidence file no longer exists.');
  if (evidence.isArchived) throw new Error('Restore archived evidence before confirming a match.');

  const txRef = doc(
    db,
    'workspaces',
    workspaceId,
    'transactions',
    suggestion.candidateTransactionId
  );
  const linkRef = doc(
    db,
    'workspaces',
    workspaceId,
    'transactions',
    suggestion.candidateTransactionId,
    'evidenceLinks',
    evidence.id
  );
  const sugRef = doc(db, 'workspaces', workspaceId, 'matchingSuggestions', suggestion.id);

  const [txSnap, existingLinkSnap] = await Promise.all([getDoc(txRef), getDoc(linkRef)]);
  if (!txSnap.exists()) {
    throw new Error('Candidate transaction no longer exists in this workspace.');
  }

  const txData = txSnap.data();
  const txReference = String(
    txData.transactionReference ?? suggestion.candidateTransactionReference ?? suggestion.candidateTransactionId
  );
  const currentEvidenceCount = Number(txData.evidenceCount ?? 0);

  const batch = writeBatch(db);
  batch.update(sugRef, {
    matchingStatus: 'confirmed',
    reviewedBy: actorUid,
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  if (!evidence.transactionIds.includes(suggestion.candidateTransactionId)) {
    const nextTxIds = [...evidence.transactionIds, suggestion.candidateTransactionId];
    batch.update(doc(db, 'workspaces', workspaceId, 'evidence', evidence.id), {
      transactionIds: nextTxIds,
      primaryTransactionId: evidence.primaryTransactionId ?? suggestion.candidateTransactionId,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  }

  if (!existingLinkSnap.exists()) {
    batch.set(linkRef, {
      id: evidence.id,
      workspaceId,
      transactionId: suggestion.candidateTransactionId,
      evidenceId: evidence.id,
      linkedBy: actorUid,
      linkedAt: serverTimestamp(),
    });
    batch.update(txRef, {
      evidenceCount: currentEvidenceCount + 1,
      lastEvidenceLinkId: evidence.id,
      updatedBy: actorUid,
      updatedAt: serverTimestamp(),
    });
  }

  // Record corresponding confirmed typed relationship if it does not already exist
  const relType = defaultRelationshipTypeForCategory(evidence.category);
  const relId = buildRelationshipId({
    sourceEvidenceId: evidence.id,
    targetType: 'transaction',
    targetId: suggestion.candidateTransactionId,
    relationshipType: relType,
  });
  const relRef = doc(db, 'workspaces', workspaceId, 'evidenceRelationships', relId);
  const existingRelSnap = await getDoc(relRef);
  if (!existingRelSnap.exists()) {
    batch.set(relRef, {
      id: relId,
      relationshipId: relId,
      workspaceId,
      sourceEvidenceId: evidence.id,
      targetType: 'transaction',
      targetId: suggestion.candidateTransactionId,
      relationshipType: relType,
      relationshipStatus: 'confirmed',
      notes: `Confirmed from deterministic match suggestion (score ${suggestion.deterministicScore}).`,
      createdBy: actorUid,
      updatedBy: actorUid,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });
  }

  const evtId = generateId('evt');
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId: suggestion.candidateTransactionId,
    transactionReference: txReference,
    entityType: 'matching',
    entityId: suggestion.id,
    eventType: 'matching_confirmed',
    summary: `Confirmed match linking ${evidence.originalFileName} to ${txReference}.`,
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
      `workspaces/${workspaceId}/matchingSuggestions/${suggestion.id}`
    );
  }

  const reloadedSnap = await getDoc(sugRef);
  return reloadedSnap.exists()
    ? mapMatchingDoc(workspaceId, reloadedSnap.id, reloadedSnap.data())
    : { ...suggestion, matchingStatus: 'confirmed', reviewedBy: actorUid };
}

export async function rejectMatchingSuggestion(params: {
  workspaceId: string;
  suggestion: EvidenceMatchResult;
  actorUid: string;
  actorName: string;
}): Promise<EvidenceMatchResult> {
  const { workspaceId, suggestion, actorUid, actorName } = params;
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.decideMatch({
      matchId: suggestion.id,
      decision: 'rejected',
      actorUid,
    });
  }
  const safeActorName = actorName.trim().slice(0, 80) || 'Member';
  const sugRef = doc(db, 'workspaces', workspaceId, 'matchingSuggestions', suggestion.id);
  const evtId = generateId('evt');

  const batch = writeBatch(db);
  batch.update(sugRef, {
    matchingStatus: 'rejected',
    reviewedBy: actorUid,
    reviewedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(doc(db, 'workspaces', workspaceId, 'activityEvents', evtId), {
    id: evtId,
    workspaceId,
    transactionId: suggestion.candidateTransactionId,
    ...(suggestion.candidateTransactionReference
      ? { transactionReference: suggestion.candidateTransactionReference }
      : {}),
    entityType: 'matching',
    entityId: suggestion.id,
    eventType: 'matching_rejected',
    summary: `Rejected match suggestion between evidence ${suggestion.evidenceId} and ${suggestion.candidateTransactionReference ?? suggestion.candidateTransactionId}.`,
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
      `workspaces/${workspaceId}/matchingSuggestions/${suggestion.id}`
    );
  }

  const reloadedSnap = await getDoc(sugRef);
  return reloadedSnap.exists()
    ? mapMatchingDoc(workspaceId, reloadedSnap.id, reloadedSnap.data())
    : { ...suggestion, matchingStatus: 'rejected', reviewedBy: actorUid };
}
