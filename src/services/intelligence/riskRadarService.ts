import {
  collection,
  doc,
  documentId,
  getDocs,
  limit,
  orderBy,
  query,
  runTransaction,
  serverTimestamp,
  startAfter,
  writeBatch
} from 'firebase/firestore';
import { db, auth } from '../firebase/firebase';
import { nullableTimestampToIso, timestampToIso, toFriendlyFirestoreMessage } from '../firebase/firestore';
import { hasPermission } from '../../utils/permissions';
import type { WorkspaceRole } from '../../types/auth';
import type { TransactionRecord } from '../../types/transaction';
import type { EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord } from '../../types/intelligence';
import type {
  RiskRadarFinding,
  RiskRadarScanResult,
  RiskRadarFilterState,
  RiskRadarCursorState,
  RiskFindingReviewAction,
  RiskFindingStatus,
  RiskSeverity,
  RiskConfidence
} from '../../types/riskRadar';
import { runAllRiskDetectionRules } from '../../utils/riskRadarRules';
import {
  CACHE_TTL_MS,
  buildRiskRadarCacheKey,
  clearRiskRadarCache,
  findingsMemoryCache,
  getOrCreateRiskRadarCacheEntry,
  lastScanMemoryCache,
  setLastScanRiskRadarCache,
} from './riskRadarCache';

export { clearRiskRadarCache };

const DEFAULT_PAGE_SIZE = 100;
const MAX_PAGE_SIZE = 250;
const DEFAULT_MAX_PAGES = 50; // Up to 5,000 records per collection per run before pausing as resumable partial scan

export const ALL_RISK_FINDING_STATUSES: ReadonlyArray<RiskFindingStatus> = [
  'open',
  'acknowledged',
  'under_review',
  'confirmed_anomaly',
  'false_positive',
  'resolved'
];

/**
 * Strict finite-state transition map for Risk Radar human review decisions.
 * Synchronized 1-to-1 with `isValidRiskStatusTransition` in firestore.rules.
 */
export const ALLOWED_REVIEW_TRANSITIONS: Record<
  RiskFindingStatus,
  ReadonlyArray<RiskFindingReviewAction['action']>
> = {
  open: ['acknowledge', 'mark_under_review', 'confirm_anomaly', 'mark_false_positive', 'resolve'],
  acknowledged: ['mark_under_review', 'confirm_anomaly', 'mark_false_positive', 'resolve'],
  under_review: ['confirm_anomaly', 'mark_false_positive', 'resolve'],
  confirmed_anomaly: ['mark_under_review', 'resolve', 'mark_false_positive'],
  resolved: ['reopen'],
  false_positive: ['reopen']
};

export function actionToTargetStatus(action: RiskFindingReviewAction['action']): RiskFindingStatus {
  switch (action) {
    case 'acknowledge':
      return 'acknowledged';
    case 'mark_under_review':
      return 'under_review';
    case 'confirm_anomaly':
      return 'confirmed_anomaly';
    case 'mark_false_positive':
      return 'false_positive';
    case 'resolve':
      return 'resolved';
    case 'reopen':
      return 'open';
  }
}

export const ALLOWED_STATUS_TRANSITIONS: Record<
  RiskFindingStatus,
  ReadonlyArray<RiskFindingStatus>
> = {
  open: ALLOWED_REVIEW_TRANSITIONS.open.map(actionToTargetStatus),
  acknowledged: ALLOWED_REVIEW_TRANSITIONS.acknowledged.map(actionToTargetStatus),
  under_review: ALLOWED_REVIEW_TRANSITIONS.under_review.map(actionToTargetStatus),
  confirmed_anomaly: ALLOWED_REVIEW_TRANSITIONS.confirmed_anomaly.map(actionToTargetStatus),
  resolved: ALLOWED_REVIEW_TRANSITIONS.resolved.map(actionToTargetStatus),
  false_positive: ALLOWED_REVIEW_TRANSITIONS.false_positive.map(actionToTargetStatus)
};

export function isValidRiskStatusTransition(
  fromStatus: RiskFindingStatus,
  toStatus: RiskFindingStatus
): boolean {
  const allowed = ALLOWED_STATUS_TRANSITIONS[fromStatus];
  return Boolean(allowed && allowed.includes(toStatus));
}

export function getAllowedActionsForStatus(
  status: RiskFindingStatus
): ReadonlyArray<RiskFindingReviewAction['action']> {
  return ALLOWED_REVIEW_TRANSITIONS[status] || [];
}

export function resolveNextReviewStatus(
  currentStatus: RiskFindingStatus,
  action: RiskFindingReviewAction['action']
): RiskFindingStatus {
  const allowed = ALLOWED_REVIEW_TRANSITIONS[currentStatus];
  if (!allowed || !allowed.includes(action)) {
    throw new Error(
      `Invalid review transition: Action "${action}" is not allowed when finding status is "${currentStatus}".`
    );
  }
  return actionToTargetStatus(action);
}

/**
 * Merges frozen legacy `finding.reviewHistory` entries with immutable `reviewEvents` subcollection documents,
 * deduplicating migrated entries and preserving deterministic chronological order.
 */
export function mergeReviewHistory(
  legacyHistory: ReadonlyArray<RiskFindingReviewAction> = [],
  reviewEvents: ReadonlyArray<RiskFindingReviewAction> = []
): RiskFindingReviewAction[] {
  const migratedLegacyIds = new Set<string>();
  const byId = new Map<string, RiskFindingReviewAction>();

  for (const event of reviewEvents) {
    if (!event?.id) continue;
    byId.set(event.id, event);
    if (event.legacyEntryId) {
      migratedLegacyIds.add(event.legacyEntryId);
    }
  }

  for (const legacy of legacyHistory) {
    if (!legacy?.id) continue;
    if (migratedLegacyIds.has(legacy.id) || byId.has(legacy.id)) {
      continue;
    }
    byId.set(legacy.id, legacy);
  }

  return Array.from(byId.values()).sort((a, b) => {
    if (typeof a.findingVersion === 'number' && typeof b.findingVersion === 'number') {
      if (a.findingVersion !== b.findingVersion) {
        return a.findingVersion - b.findingVersion;
      }
    }
    const timeA = Date.parse(a.timestamp || '') || 0;
    const timeB = Date.parse(b.timestamp || '') || 0;
    if (timeA !== timeB) {
      return timeA - timeB;
    }
    return a.id.localeCompare(b.id);
  });
}

export interface PaginatedDocsResult<T> {
  items: T[];
  nextCursor: string | null;
  hasMore: boolean;
}

export interface RiskRadarPersistenceAdapter {
  isAuthenticated: () => boolean;
  fetchCollectionPage: <T extends { id: string }>(params: {
    workspaceId: string;
    collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
    cursor: string | null;
    pageSize: number;
  }) => Promise<PaginatedDocsResult<T>>;
  fetchFindingReviewEvents?: (params: {
    workspaceId: string;
    findingId: string;
  }) => Promise<RiskFindingReviewAction[]>;
  fetchLastScan?: (workspaceId: string) => Promise<RiskRadarScanResult | null>;
  saveScanFindings: (params: {
    workspaceId: string;
    findings: RiskRadarFinding[];
    existingIds: Set<string>;
    actorUid: string;
  }) => Promise<void>;
  saveScanRecord: (params: {
    workspaceId: string;
    scanResult: RiskRadarScanResult;
    actorUid: string;
  }) => Promise<void>;
  applyReviewTransaction: (params: {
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
  }) => Promise<RiskRadarFinding>;
}

function resolveSessionUid(explicitUid?: string): string {
  const uid = explicitUid || auth?.currentUser?.uid;
  return uid && uid.trim().length > 0 ? uid.trim() : 'anonymous';
}

function buildCacheKey(workspaceId: string, userUid?: string): string {
  return buildRiskRadarCacheKey(workspaceId, resolveSessionUid(userUid));
}

function getOrCreateCacheEntry(workspaceId: string, userUid?: string) {
  return getOrCreateRiskRadarCacheEntry(workspaceId, resolveSessionUid(userUid));
}

function setLastScanCache(workspaceId: string, scan: RiskRadarScanResult, userUid?: string): void {
  setLastScanRiskRadarCache(workspaceId, scan, resolveSessionUid(userUid));
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (value === null || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

export function stripUndefined<T>(value: T): T {
  if (Array.isArray(value)) {
    return value.map((item) => stripUndefined(item)) as unknown as T;
  }
  if (isPlainObject(value)) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      if (v !== undefined) {
        out[k] = stripUndefined(v);
      }
    }
    return out as T;
  }
  return value;
}

function mapFirestoreReviewEvent(id: string, raw: Record<string, unknown>): RiskFindingReviewAction {
  return {
    id: String(raw.id ?? id),
    action: (raw.action as RiskFindingReviewAction['action']) ?? 'acknowledge',
    reviewerUid: String(raw.reviewerUid ?? ''),
    reviewerName: String(raw.reviewerName ?? 'Reviewer'),
    ...(typeof raw.previousStatus === 'string' ? { previousStatus: raw.previousStatus as RiskFindingStatus } : {}),
    ...(typeof raw.nextStatus === 'string' ? { nextStatus: raw.nextStatus as RiskFindingStatus } : {}),
    ...(typeof raw.notes === 'string' && raw.notes ? { notes: raw.notes } : {}),
    ...(typeof raw.findingVersion === 'number' ? { findingVersion: raw.findingVersion } : {}),
    ...(typeof raw.legacyEntryId === 'string' && raw.legacyEntryId ? { legacyEntryId: raw.legacyEntryId } : {}),
    ...(typeof raw.migratedFromLegacy === 'boolean' ? { migratedFromLegacy: raw.migratedFromLegacy } : {}),
    timestamp: typeof raw.timestamp === 'string' ? raw.timestamp : timestampToIso(raw.createdAt ?? raw.timestamp)
  };
}

function mapFirestoreFinding(id: string, workspaceId: string, raw: Record<string, unknown>): RiskRadarFinding {
  const reviewHistoryRaw = Array.isArray(raw.reviewHistory) ? raw.reviewHistory : [];
  const reviewHistory: RiskFindingReviewAction[] = reviewHistoryRaw.map((entry) => {
    const e = (entry || {}) as Record<string, unknown>;
    return mapFirestoreReviewEvent(String(e.id ?? ''), e);
  });

  return {
    id: String(raw.id ?? id),
    workspaceId: String(raw.workspaceId ?? workspaceId),
    fingerprint: String(raw.fingerprint ?? ''),
    category: raw.category as RiskRadarFinding['category'],
    ruleId: String(raw.ruleId ?? ''),
    ruleVersion: String(raw.ruleVersion ?? '1.0.0'),
    severity: (raw.severity as RiskSeverity) ?? 'medium',
    confidence: (raw.confidence as RiskConfidence) ?? 'moderate_evidence',
    status: (raw.status as RiskFindingStatus) ?? 'open',
    title: String(raw.title ?? ''),
    explanation: String(raw.explanation ?? ''),
    triggerCondition: String(raw.triggerCondition ?? ''),
    investigationGuidance: String(raw.investigationGuidance ?? ''),
    supportingRecords: Array.isArray(raw.supportingRecords)
      ? (raw.supportingRecords as RiskRadarFinding['supportingRecords'])
      : [],
    transactionIds: Array.isArray(raw.transactionIds) ? raw.transactionIds.map(String) : [],
    evidenceIds: Array.isArray(raw.evidenceIds) ? raw.evidenceIds.map(String) : [],
    complaintIds: Array.isArray(raw.complaintIds) ? raw.complaintIds.map(String) : [],
    detectedAt: typeof raw.detectedAt === 'string' ? raw.detectedAt : timestampToIso(raw.detectedAt),
    firstObservedAt:
      typeof raw.firstObservedAt === 'string' ? raw.firstObservedAt : timestampToIso(raw.firstObservedAt),
    lastObservedAt:
      typeof raw.lastObservedAt === 'string' ? raw.lastObservedAt : timestampToIso(raw.lastObservedAt),
    ...(raw.baselineInfo && typeof raw.baselineInfo === 'object'
      ? { baselineInfo: raw.baselineInfo as RiskRadarFinding['baselineInfo'] }
      : {}),
    ...(raw.featureBAttribution && typeof raw.featureBAttribution === 'object'
      ? { featureBAttribution: raw.featureBAttribution as RiskRadarFinding['featureBAttribution'] }
      : {}),
    version: typeof raw.version === 'number' ? raw.version : 0,
    reviewedBy: typeof raw.reviewedBy === 'string' && raw.reviewedBy ? raw.reviewedBy : null,
    reviewerName: typeof raw.reviewerName === 'string' && raw.reviewerName ? raw.reviewerName : null,
    reviewedAt:
      typeof raw.reviewedAt === 'string'
        ? raw.reviewedAt
        : nullableTimestampToIso(raw.reviewedAt),
    reviewNotes: typeof raw.reviewNotes === 'string' && raw.reviewNotes ? raw.reviewNotes : null,
    lastReviewEventId:
      typeof raw.lastReviewEventId === 'string' && raw.lastReviewEventId ? raw.lastReviewEventId : null,
    reviewHistory
  };
}

function createDefaultFirestoreAdapter(): RiskRadarPersistenceAdapter {
  return {
    isAuthenticated: () => Boolean(auth?.currentUser),
    fetchCollectionPage: async <T extends { id: string }>({
      workspaceId,
      collectionName,
      cursor,
      pageSize
    }: {
      workspaceId: string;
      collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
      cursor: string | null;
      pageSize: number;
    }): Promise<PaginatedDocsResult<T>> => {
      const col = collection(db, 'workspaces', workspaceId, collectionName);
      const bounded = Math.max(1, Math.min(pageSize, MAX_PAGE_SIZE));
      const constraints = cursor
        ? [orderBy(documentId()), startAfter(cursor), limit(bounded + 1)]
        : [orderBy(documentId()), limit(bounded + 1)];
      const snap = await getDocs(query(col, ...constraints));
      const hasMore = snap.docs.length > bounded;
      const pageDocs = hasMore ? snap.docs.slice(0, bounded) : snap.docs;
      const items = pageDocs.map((d) => {
        const data = d.data() as Record<string, unknown>;
        if (collectionName === 'riskFindings') {
          return mapFirestoreFinding(d.id, workspaceId, data) as unknown as T;
        }
        return { id: d.id, ...data } as T;
      });
      return {
        items,
        nextCursor: hasMore && pageDocs.length > 0 ? pageDocs[pageDocs.length - 1].id : null,
        hasMore
      };
    },
    fetchFindingReviewEvents: async ({ workspaceId, findingId }) => {
      const eventsCol = collection(
        db,
        'workspaces',
        workspaceId,
        'riskFindings',
        findingId,
        'reviewEvents'
      );
      const snap = await getDocs(query(eventsCol, orderBy('findingVersion', 'asc'), limit(500)));
      return snap.docs.map((d) => mapFirestoreReviewEvent(d.id, d.data() as Record<string, unknown>));
    },
    fetchLastScan: async (workspaceId: string): Promise<RiskRadarScanResult | null> => {
      const scanCol = collection(db, 'workspaces', workspaceId, 'riskRadarScans');
      const snap = await getDocs(query(scanCol, orderBy('scannedAt', 'desc'), limit(1)));
      if (snap.empty) return null;
      const data = snap.docs[0].data() as Record<string, unknown>;
      return {
        scanId: String(data.scanId ?? snap.docs[0].id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        scannedAt: typeof data.scannedAt === 'string' ? data.scannedAt : timestampToIso(data.scannedAt),
        transactionsScanned: Number(data.transactionsScanned ?? 0),
        evidenceScanned: Number(data.evidenceScanned ?? 0),
        complaintsScanned: Number(data.complaintsScanned ?? 0),
        findingsDetected: Number(data.findingsDetected ?? 0),
        activeFindingsCount: Number(data.activeFindingsCount ?? 0),
        criticalHighCount: Number(data.criticalHighCount ?? 0),
        underReviewCount: Number(data.underReviewCount ?? 0),
        resolvedCount: Number(data.resolvedCount ?? 0),
        scanDurationMs: Number(data.scanDurationMs ?? 0),
        status: (data.status as RiskRadarScanResult['status']) ?? 'complete',
        ...(typeof data.partialReason === 'string' ? { partialReason: data.partialReason } : {}),
        ...(typeof data.errorMessage === 'string' ? { errorMessage: data.errorMessage } : {}),
        ...(typeof data.pagesFetched === 'number' ? { pagesFetched: data.pagesFetched } : {}),
        findings: []
      };
    },
    saveScanFindings: async ({ workspaceId, findings, existingIds, actorUid }) => {
      if (!auth?.currentUser || findings.length === 0) return;

      const CHUNK_SIZE = 400;
      for (let i = 0; i < findings.length; i += CHUNK_SIZE) {
        const chunk = findings.slice(i, i + CHUNK_SIZE);
        const batch = writeBatch(db);
        for (const finding of chunk) {
          const findingRef = doc(db, 'workspaces', workspaceId, 'riskFindings', finding.id);
          if (existingIds.has(finding.id)) {
            // Preserve existing review state & frozen legacy reviewHistory; update only observation fields
            const observationPatch = stripUndefined({
              severity: finding.severity,
              confidence: finding.confidence,
              title: finding.title,
              explanation: finding.explanation,
              triggerCondition: finding.triggerCondition,
              investigationGuidance: finding.investigationGuidance,
              supportingRecords: finding.supportingRecords,
              transactionIds: finding.transactionIds,
              evidenceIds: finding.evidenceIds,
              complaintIds: finding.complaintIds,
              detectedAt: finding.detectedAt,
              lastObservedAt: finding.lastObservedAt,
              baselineInfo: finding.baselineInfo ?? null,
              updatedBy: actorUid,
              updatedAt: serverTimestamp()
            });
            batch.update(findingRef, observationPatch);
          } else {
            const newPayload = stripUndefined({
              ...finding,
              version: finding.version ?? 0,
              reviewedBy: finding.reviewedBy ?? null,
              reviewerName: finding.reviewerName ?? null,
              reviewedAt: null,
              reviewNotes: finding.reviewNotes ?? null,
              lastReviewEventId: finding.lastReviewEventId ?? null,
              reviewHistory: [],
              createdBy: actorUid,
              updatedBy: actorUid,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp()
            });
            batch.set(findingRef, newPayload);
          }
        }
        await batch.commit();
      }
    },
    saveScanRecord: async ({ workspaceId, scanResult, actorUid }) => {
      if (!auth?.currentUser) return;
      const scanDocRef = doc(db, 'workspaces', workspaceId, 'riskRadarScans', scanResult.scanId);
      const batch = writeBatch(db);
      batch.set(
        scanDocRef,
        stripUndefined({
          scanId: scanResult.scanId,
          workspaceId: scanResult.workspaceId,
          scannedAt: scanResult.scannedAt,
          transactionsScanned: scanResult.transactionsScanned,
          evidenceScanned: scanResult.evidenceScanned,
          complaintsScanned: scanResult.complaintsScanned,
          findingsDetected: scanResult.findingsDetected,
          activeFindingsCount: scanResult.activeFindingsCount,
          criticalHighCount: scanResult.criticalHighCount,
          underReviewCount: scanResult.underReviewCount,
          resolvedCount: scanResult.resolvedCount,
          scanDurationMs: scanResult.scanDurationMs,
          status: scanResult.status,
          partialReason: scanResult.partialReason ?? null,
          errorMessage: scanResult.errorMessage ?? null,
          pagesFetched: scanResult.pagesFetched ?? 1,
          findingIds: scanResult.findings.map((f) => f.id).slice(0, 500),
          createdBy: actorUid,
          createdAt: serverTimestamp()
        })
      );
      await batch.commit();
    },
    applyReviewTransaction: async ({
      workspaceId,
      findingId,
      user,
      action,
      notes,
      expectedStatus,
      expectedVersion,
      validateTransition,
      buildReviewEntry
    }) => {
      if (!auth?.currentUser) {
        throw new Error('Authentication required: Sign in to record Risk Radar review decisions.');
      }
      const findingRef = doc(db, 'workspaces', workspaceId, 'riskFindings', findingId);
      return runTransaction(db, async (tx) => {
        const snap = await tx.get(findingRef);
        if (!snap.exists()) {
          throw new Error(`Finding with ID "${findingId}" was not found in workspace.`);
        }
        const current = mapFirestoreFinding(snap.id, workspaceId, snap.data() as Record<string, unknown>);
        if (expectedStatus && current.status !== expectedStatus) {
          throw new Error(
            `Concurrent modification detected: Finding status changed to "${current.status}". Refresh and retry.`
          );
        }
        if (typeof expectedVersion === 'number' && (current.version ?? 0) !== expectedVersion) {
          throw new Error(
            'Concurrent modification detected: Finding was modified by another reviewer. Refresh and retry.'
          );
        }

        const nextStatus = validateTransition(current.status, action);
        const nextVersion = (current.version ?? 0) + 1;
        const reviewEntry = buildReviewEntry(current.status, nextStatus, nextVersion);
        const cleanNotes = notes?.trim();
        const eventRef = doc(
          db,
          'workspaces',
          workspaceId,
          'riskFindings',
          findingId,
          'reviewEvents',
          reviewEntry.id
        );

        const eventPayload = stripUndefined({
          id: reviewEntry.id,
          workspaceId,
          findingId,
          action: reviewEntry.action,
          previousStatus: current.status,
          nextStatus,
          reviewerUid: user.uid,
          reviewerName: user.displayName || 'Reviewer',
          notes: cleanNotes || null,
          findingVersion: nextVersion,
          timestamp: reviewEntry.timestamp,
          createdAt: serverTimestamp()
        });

        const updatePayload = stripUndefined({
          status: nextStatus,
          reviewedBy: user.uid,
          reviewerName: user.displayName || 'Reviewer',
          reviewedAt: serverTimestamp(),
          reviewNotes: cleanNotes || current.reviewNotes || null,
          lastReviewEventId: reviewEntry.id,
          version: nextVersion,
          updatedBy: user.uid,
          updatedAt: serverTimestamp()
        });

        tx.set(eventRef, eventPayload);
        tx.update(findingRef, updatePayload);

        return {
          ...current,
          status: nextStatus,
          version: nextVersion,
          reviewedBy: user.uid,
          reviewerName: user.displayName || 'Reviewer',
          reviewedAt: reviewEntry.timestamp,
          reviewNotes: cleanNotes || current.reviewNotes || null,
          lastReviewEventId: reviewEntry.id,
          reviewHistory: mergeReviewHistory(current.reviewHistory, [reviewEntry])
        };
      });
    }
  };
}

interface PaginateCollectionOutput<T extends { id: string }> {
  items: T[];
  pagesFetched: number;
  truncated: boolean;
  nextCursor: string | null;
}

async function paginateCollection<T extends { id: string }>(params: {
  adapter: RiskRadarPersistenceAdapter;
  workspaceId: string;
  collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
  pageSize: number;
  maxPages: number;
  initialItems?: T[];
  initialCursor?: string | null;
  skipIfCursorCompleted?: boolean;
}): Promise<PaginateCollectionOutput<T>> {
  const {
    adapter,
    workspaceId,
    collectionName,
    pageSize,
    maxPages,
    initialItems = [],
    initialCursor = null,
    skipIfCursorCompleted = false
  } = params;

  const deduped = new Map<string, T>();
  for (const item of initialItems) {
    deduped.set(item.id, item);
  }

  if (skipIfCursorCompleted && initialCursor === null) {
    return {
      items: Array.from(deduped.values()),
      pagesFetched: 0,
      truncated: false,
      nextCursor: null
    };
  }

  let cursor: string | null = initialCursor;
  let pagesFetched = 0;
  let hasMore = true;

  while (hasMore && pagesFetched < maxPages) {
    const page = await adapter.fetchCollectionPage<T>({
      workspaceId,
      collectionName,
      cursor,
      pageSize
    });
    pagesFetched += 1;
    for (const item of page.items) {
      deduped.set(item.id, item);
    }
    hasMore = page.hasMore;
    cursor = page.nextCursor;
    if (!hasMore || !cursor) {
      hasMore = false;
      cursor = null;
      break;
    }
  }

  return {
    items: Array.from(deduped.values()),
    pagesFetched,
    truncated: hasMore,
    nextCursor: hasMore ? cursor : null
  };
}

export interface ExecuteRiskRadarScanOptions {
  pageSize?: number;
  maxPagesPerCollection?: number;
  resumeFrom?: {
    transactions?: TransactionRecord[];
    evidence?: EvidenceRecord[];
    complaints?: ComplaintRecord[];
    existingFindings?: RiskRadarFinding[];
    cursorState?: RiskRadarCursorState;
  };
  persistence?: RiskRadarPersistenceAdapter;
}

/**
 * Executes a deterministic Risk Radar anomaly scan across authorized workspace records
 * using cursor-based Firestore pagination (`orderBy(documentId())` + `startAfter`).
 * Honors scan budgets (`status: 'partial'` with cursors) and fails honestly on read/write errors.
 */
export async function executeRiskRadarScan(
  workspaceId: string,
  user?: { uid: string; displayName: string; role?: WorkspaceRole },
  options?: ExecuteRiskRadarScanOptions
): Promise<RiskRadarScanResult> {
  const startTime = Date.now();
  const scanId = `scan_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  if (!workspaceId || workspaceId === 'default-workspace' || typeof workspaceId !== 'string') {
    const failedResult: RiskRadarScanResult = {
      scanId,
      workspaceId: workspaceId || '',
      scannedAt: nowIso,
      transactionsScanned: 0,
      evidenceScanned: 0,
      complaintsScanned: 0,
      findingsDetected: 0,
      activeFindingsCount: 0,
      criticalHighCount: 0,
      underReviewCount: 0,
      resolvedCount: 0,
      scanDurationMs: 0,
      status: 'failed',
      errorMessage: 'A valid authorized workspace ID is required to execute Risk Radar scans.',
      findings: []
    };
    return failedResult;
  }

  // RBAC permission check if user is supplied
  if (user?.role && !hasPermission(user.role, 'intelligence:run')) {
    throw new Error('Access denied: You do not have permission to execute risk radar scans.');
  }

  const adapter = options?.persistence ?? createDefaultFirestoreAdapter();
  const pageSize = Math.max(1, Math.min(options?.pageSize ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE));
  const maxPages = Math.max(1, options?.maxPagesPerCollection ?? DEFAULT_MAX_PAGES);
  const resume = options?.resumeFrom;
  const isResuming = Boolean(resume?.cursorState?.hasMore);

  let transactions: TransactionRecord[] = [];
  let evidenceList: EvidenceRecord[] = [];
  let complaints: ComplaintRecord[] = [];
  let persistedFindings: RiskRadarFinding[] = [];
  let totalPagesFetched = 0;
  let cursorState: RiskRadarCursorState = {
    transactionsCursor: null,
    evidenceCursor: null,
    complaintsCursor: null,
    findingsCursor: null,
    hasMore: false
  };

  try {
    const [txRes, evRes, cmpRes, existingRes] = await Promise.all([
      paginateCollection<TransactionRecord>({
        adapter,
        workspaceId,
        collectionName: 'transactions',
        pageSize,
        maxPages,
        initialItems: resume?.transactions,
        initialCursor: resume?.cursorState?.transactionsCursor ?? null,
        skipIfCursorCompleted: isResuming
      }),
      paginateCollection<EvidenceRecord>({
        adapter,
        workspaceId,
        collectionName: 'evidence',
        pageSize,
        maxPages,
        initialItems: resume?.evidence,
        initialCursor: resume?.cursorState?.evidenceCursor ?? null,
        skipIfCursorCompleted: isResuming
      }),
      paginateCollection<ComplaintRecord>({
        adapter,
        workspaceId,
        collectionName: 'complaints',
        pageSize,
        maxPages,
        initialItems: resume?.complaints,
        initialCursor: resume?.cursorState?.complaintsCursor ?? null,
        skipIfCursorCompleted: isResuming
      }),
      paginateCollection<RiskRadarFinding>({
        adapter,
        workspaceId,
        collectionName: 'riskFindings',
        pageSize,
        maxPages,
        initialItems: resume?.existingFindings,
        initialCursor: resume?.cursorState?.findingsCursor ?? null,
        skipIfCursorCompleted: isResuming
      })
    ]);

    transactions = txRes.items;
    evidenceList = evRes.items;
    complaints = cmpRes.items;
    persistedFindings = existingRes.items;
    totalPagesFetched =
      txRes.pagesFetched + evRes.pagesFetched + cmpRes.pagesFetched + existingRes.pagesFetched;

    const truncatedCollections: string[] = [];
    if (txRes.truncated) truncatedCollections.push('transactions');
    if (evRes.truncated) truncatedCollections.push('evidence');
    if (cmpRes.truncated) truncatedCollections.push('complaints');
    if (existingRes.truncated) truncatedCollections.push('riskFindings');

    cursorState = {
      transactionsCursor: txRes.nextCursor,
      evidenceCursor: evRes.nextCursor,
      complaintsCursor: cmpRes.nextCursor,
      findingsCursor: existingRes.nextCursor,
      hasMore: truncatedCollections.length > 0
    };
  } catch (err) {
    const failedMessage = toFriendlyFirestoreMessage(err);
    const failedResult: RiskRadarScanResult = {
      scanId,
      workspaceId,
      scannedAt: nowIso,
      transactionsScanned: transactions.length,
      evidenceScanned: evidenceList.length,
      complaintsScanned: complaints.length,
      findingsDetected: 0,
      activeFindingsCount: 0,
      criticalHighCount: 0,
      underReviewCount: 0,
      resolvedCount: 0,
      scanDurationMs: Math.max(1, Date.now() - startTime),
      status: 'failed',
      errorMessage: `Scan failed while reading workspace records: ${failedMessage}`,
      findings: []
    };
    setLastScanCache(workspaceId, failedResult, user?.uid);
    return failedResult;
  }

  const cacheEntry = getOrCreateCacheEntry(workspaceId, user?.uid);
  const existingByFingerprint = new Map<string, RiskRadarFinding>();
  const existingPersistedIds = new Set<string>();

  for (const pf of persistedFindings) {
    existingByFingerprint.set(pf.fingerprint, pf);
    existingPersistedIds.add(pf.id);
  }
  for (const [fp, cached] of cacheEntry.findings.entries()) {
    if (!existingByFingerprint.has(fp)) {
      existingByFingerprint.set(fp, cached);
    }
  }

  // Run deterministic detection rules
  const detectedFindings = runAllRiskDetectionRules({
    transactions,
    evidenceList,
    complaints
  });

  const mergedFindings: RiskRadarFinding[] = [];
  const mergedFingerprints = new Set<string>();

  for (const fresh of detectedFindings) {
    mergedFingerprints.add(fresh.fingerprint);
    const existing = existingByFingerprint.get(fresh.fingerprint);
    if (existing) {
      const preserved: RiskRadarFinding = {
        ...fresh,
        id: existing.id,
        status: existing.status,
        firstObservedAt: existing.firstObservedAt,
        lastObservedAt: nowIso,
        version: existing.version ?? 0,
        reviewedBy: existing.reviewedBy ?? null,
        reviewerName: existing.reviewerName ?? null,
        reviewedAt: existing.reviewedAt ?? null,
        reviewNotes: existing.reviewNotes ?? null,
        lastReviewEventId: existing.lastReviewEventId ?? null,
        reviewHistory: existing.reviewHistory || []
      };
      cacheEntry.findings.set(fresh.fingerprint, preserved);
      mergedFindings.push(preserved);
    } else {
      const created: RiskRadarFinding = {
        ...fresh,
        firstObservedAt: nowIso,
        lastObservedAt: nowIso,
        version: 0,
        reviewedBy: null,
        reviewerName: null,
        reviewedAt: null,
        reviewNotes: null,
        lastReviewEventId: null,
        reviewHistory: []
      };
      cacheEntry.findings.set(created.fingerprint, created);
      mergedFindings.push(created);
    }
  }

  // Retain previously persisted or reviewed findings so audit history is never dropped
  for (const [fingerprint, existing] of existingByFingerprint.entries()) {
    if (!mergedFingerprints.has(fingerprint)) {
      if (existingPersistedIds.has(existing.id) || existing.reviewHistory.length > 0 || existing.status !== 'open') {
        cacheEntry.findings.set(fingerprint, existing);
        mergedFindings.push(existing);
      }
    }
  }

  cacheEntry.cachedAtMs = Date.now();

  const activeFindings = mergedFindings.filter(
    (f) =>
      f.status === 'open' ||
      f.status === 'acknowledged' ||
      f.status === 'under_review' ||
      f.status === 'confirmed_anomaly'
  );
  const criticalHighCount = activeFindings.filter(
    (f) => f.severity === 'critical' || f.severity === 'high'
  ).length;
  const underReviewCount = mergedFindings.filter((f) => f.status === 'under_review').length;
  const resolvedCount = mergedFindings.filter(
    (f) => f.status === 'resolved' || f.status === 'false_positive'
  ).length;

  const isPartial = cursorState.hasMore;
  const result: RiskRadarScanResult = {
    scanId,
    workspaceId,
    scannedAt: nowIso,
    transactionsScanned: transactions.length,
    evidenceScanned: evidenceList.length,
    complaintsScanned: complaints.length,
    findingsDetected: detectedFindings.length,
    activeFindingsCount: activeFindings.length,
    criticalHighCount,
    underReviewCount,
    resolvedCount,
    scanDurationMs: Math.max(1, Date.now() - startTime),
    status: isPartial ? 'partial' : 'complete',
    ...(isPartial
      ? {
          partialReason: `Scan reached page budget (${maxPages} pages/collection, ${pageSize}/page). Evaluated ${transactions.length} transactions, ${evidenceList.length} evidence items, and ${complaints.length} complaints; additional pages remain.`
        }
      : {}),
    pagesFetched: totalPagesFetched,
    cursorState,
    findings: mergedFindings
  };

  // Persist findings and scan audit record synchronously when authenticated / adapter enabled
  const actorUid = user?.uid || auth?.currentUser?.uid || '';
  try {
    await adapter.saveScanFindings({
      workspaceId,
      findings: mergedFindings,
      existingIds: existingPersistedIds,
      actorUid
    });
    await adapter.saveScanRecord({
      workspaceId,
      scanResult: result,
      actorUid
    });
  } catch (persistErr) {
    result.status = 'failed';
    result.errorMessage = `Scan completed in memory but failed to persist to Firestore: ${toFriendlyFirestoreMessage(persistErr)}`;
  }

  setLastScanCache(workspaceId, result, user?.uid);
  return result;
}

export interface GetRiskRadarFindingsOptions {
  userUid?: string;
  forceRefresh?: boolean;
  pageSize?: number;
  maxPages?: number;
  persistence?: RiskRadarPersistenceAdapter;
}

/**
 * Retrieves findings for a workspace across all paginated pages, with session-scoped caching,
 * filtering, and sorting. Never seeds synthetic demo records.
 */
export async function getRiskRadarFindings(
  workspaceId: string,
  filter?: RiskRadarFilterState,
  options?: GetRiskRadarFindingsOptions
): Promise<{ findings: RiskRadarFinding[]; lastScan: RiskRadarScanResult | null; truncated?: boolean }> {
  if (!workspaceId || workspaceId === 'default-workspace') {
    return { findings: [], lastScan: null };
  }

  const adapter = options?.persistence ?? createDefaultFirestoreAdapter();
  const cacheKey = buildCacheKey(workspaceId, options?.userUid);
  const existingEntry = findingsMemoryCache.get(cacheKey);
  const isCacheFresh =
    Boolean(existingEntry) &&
    Date.now() - (existingEntry?.cachedAtMs ?? 0) < CACHE_TTL_MS &&
    !options?.forceRefresh;

  let findings: RiskRadarFinding[] = [];
  let truncated = false;

  if (isCacheFresh && existingEntry && existingEntry.findings.size > 0) {
    findings = Array.from(existingEntry.findings.values());
  } else {
    const pageSize = Math.max(1, Math.min(options?.pageSize ?? DEFAULT_PAGE_SIZE, MAX_PAGE_SIZE));
    const maxPages = Math.max(1, options?.maxPages ?? DEFAULT_MAX_PAGES);

    const paged = await paginateCollection<RiskRadarFinding>({
      adapter,
      workspaceId,
      collectionName: 'riskFindings',
      pageSize,
      maxPages
    });

    findings = paged.items;
    truncated = paged.truncated;

    const cacheEntry = getOrCreateCacheEntry(workspaceId, options?.userUid);
    cacheEntry.findings.clear();
    for (const f of findings) {
      cacheEntry.findings.set(f.fingerprint, f);
    }
    cacheEntry.cachedAtMs = Date.now();
  }

  let lastScan = lastScanMemoryCache.get(cacheKey) || null;
  if ((!lastScan || options?.forceRefresh) && adapter.fetchLastScan) {
    try {
      const persistedScan = await adapter.fetchLastScan(workspaceId);
      if (persistedScan) {
        lastScan = persistedScan;
        setLastScanCache(workspaceId, persistedScan, options?.userUid);
      }
    } catch {
      // Non-fatal if scan log metadata unavailable
    }
  }

  // Apply filters
  if (filter) {
    if (filter.searchQuery && filter.searchQuery.trim().length > 0) {
      const q = filter.searchQuery.toLowerCase().trim();
      findings = findings.filter((f) => {
        return (
          f.title.toLowerCase().includes(q) ||
          f.explanation.toLowerCase().includes(q) ||
          f.ruleId.toLowerCase().includes(q) ||
          f.category.toLowerCase().includes(q) ||
          f.supportingRecords.some(
            (r) => r.reference.toLowerCase().includes(q) || r.label.toLowerCase().includes(q)
          )
        );
      });
    }

    if (filter.selectedCategories && filter.selectedCategories.length > 0) {
      const catSet = new Set(filter.selectedCategories);
      findings = findings.filter((f) => catSet.has(f.category));
    }

    if (filter.selectedSeverities && filter.selectedSeverities.length > 0) {
      const sevSet = new Set(filter.selectedSeverities);
      findings = findings.filter((f) => sevSet.has(f.severity));
    }

    if (filter.selectedStatuses && filter.selectedStatuses.length > 0) {
      const statSet = new Set(filter.selectedStatuses);
      findings = findings.filter((f) => statSet.has(f.status));
    }

    const sortMultiplier = filter.sortDirection === 'asc' ? 1 : -1;
    const severityRank: Record<RiskSeverity, number> = { critical: 4, high: 3, medium: 2, low: 1 };
    const confidenceRank: Record<RiskConfidence, number> = {
      strong_evidence: 4,
      moderate_evidence: 3,
      weak_evidence: 2,
      insufficient_information: 1
    };

    findings.sort((a, b) => {
      if (filter.sortBy === 'severity') {
        return (severityRank[a.severity] - severityRank[b.severity]) * sortMultiplier;
      }
      if (filter.sortBy === 'confidence') {
        return (confidenceRank[a.confidence] - confidenceRank[b.confidence]) * sortMultiplier;
      }
      return (new Date(a.detectedAt).getTime() - new Date(b.detectedAt).getTime()) * sortMultiplier;
    });
  }

  return { findings, lastScan, truncated };
}

export interface GetFindingReviewHistoryOptions {
  persistence?: RiskRadarPersistenceAdapter;
}

/**
 * Loads the complete audit trail for a finding by combining any frozen legacy
 * `finding.reviewHistory` entries with immutable `reviewEvents` subcollection records.
 */
export async function getFindingReviewHistory(
  workspaceId: string,
  finding: RiskRadarFinding,
  options?: GetFindingReviewHistoryOptions
): Promise<RiskFindingReviewAction[]> {
  if (!workspaceId || workspaceId === 'default-workspace' || !finding?.id) {
    return finding?.reviewHistory || [];
  }
  const adapter = options?.persistence ?? createDefaultFirestoreAdapter();
  if (!adapter.fetchFindingReviewEvents) {
    return mergeReviewHistory(finding.reviewHistory, []);
  }
  try {
    const subEvents = await adapter.fetchFindingReviewEvents({
      workspaceId,
      findingId: finding.id
    });
    return mergeReviewHistory(finding.reviewHistory, subEvents);
  } catch {
    return mergeReviewHistory(finding.reviewHistory, []);
  }
}

export interface ApplyReviewActionOptions {
  expectedStatus?: RiskFindingStatus;
  expectedVersion?: number;
  persistence?: RiskRadarPersistenceAdapter;
}

/**
 * Applies human review actions to a risk finding with strict RBAC (`intelligence:review`),
 * finite-state transition validation, atomic transactional persistence of both the finding
 * and its immutable `reviewEvents/{eventId}` document, and optimistic concurrency control.
 */
export async function applyRiskFindingReviewAction(
  workspaceId: string,
  findingId: string,
  action: RiskFindingReviewAction['action'],
  user: { uid: string; displayName: string; role: WorkspaceRole },
  notes?: string,
  options?: ApplyReviewActionOptions
): Promise<RiskRadarFinding> {
  if (!workspaceId || workspaceId === 'default-workspace') {
    throw new Error('A valid workspace ID is required.');
  }
  if (!findingId) {
    throw new Error('Finding ID is required.');
  }

  // Strict RBAC check
  if (!hasPermission(user.role, 'intelligence:review')) {
    throw new Error('Access denied: You do not have permission to review risk findings.');
  }

  const adapter = options?.persistence ?? createDefaultFirestoreAdapter();
  const nowIso = new Date().toISOString();
  const cleanNotes = notes?.trim();

  const updatedFinding = await adapter.applyReviewTransaction({
    workspaceId,
    findingId,
    user,
    action,
    notes: cleanNotes,
    expectedStatus: options?.expectedStatus,
    expectedVersion: options?.expectedVersion,
    validateTransition: resolveNextReviewStatus,
    buildReviewEntry: (currentStatus, nextStatus, nextVersion) => ({
      id: `rev_v${nextVersion}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      action,
      reviewerUid: user.uid,
      reviewerName: user.displayName || 'Reviewer',
      previousStatus: currentStatus,
      nextStatus,
      ...(cleanNotes ? { notes: cleanNotes } : {}),
      findingVersion: nextVersion,
      timestamp: nowIso
    })
  });

  // Hydrate full merged history (frozen legacy + all immutable subcollection events)
  let mergedHistory = updatedFinding.reviewHistory;
  if (adapter.fetchFindingReviewEvents) {
    try {
      const subEvents = await adapter.fetchFindingReviewEvents({ workspaceId, findingId });
      mergedHistory = mergeReviewHistory(updatedFinding.reviewHistory, subEvents);
    } catch {
      // Keep transactional result if follow-up subcollection hydrate fails
    }
  }

  const hydratedFinding: RiskRadarFinding = {
    ...updatedFinding,
    reviewHistory: mergedHistory
  };

  // Update session cache strictly AFTER transactional persistence succeeds
  const cacheEntry = getOrCreateCacheEntry(workspaceId, user.uid);
  cacheEntry.findings.set(hydratedFinding.fingerprint, hydratedFinding);
  cacheEntry.cachedAtMs = Date.now();

  return hydratedFinding;
}
