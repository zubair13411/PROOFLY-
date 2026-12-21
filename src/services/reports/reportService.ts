import {
  collection,
  doc,
  getDoc,
  getDocs,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  limit as firestoreLimit,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { handleFirestoreError, OperationType, timestampToIso } from '../firebase/firestore';
import type {
  GeneratedReportRecord,
  ReportDataPayload,
  ReportFilterCriteria,
  ReportFormat,
  ReportType,
} from '../../types/reports';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export function mapReportDoc(
  workspaceId: string,
  id: string,
  data: Record<string, unknown>
): GeneratedReportRecord {
  return {
    id: String(data.id ?? id),
    workspaceId: String(data.workspaceId ?? workspaceId),
    reportNumber: String(data.reportNumber ?? 'REP-UNASSIGNED'),
    title: String(data.title ?? 'Untitled Report'),
    reportType: (data.reportType as ReportType) ?? 'transaction_dossier',
    description: String(data.description ?? ''),
    format: (data.format as ReportFormat) ?? 'both',
    summary: String(data.summary ?? ''),
    status: (data.status as GeneratedReportRecord['status']) ?? 'completed',
    isArchived: Boolean(data.isArchived),
    filterCriteria: (data.filterCriteria as Partial<ReportFilterCriteria>) ?? {},
    recordCounts: {
      transactions: Number((data.recordCounts as Record<string, unknown>)?.transactions ?? 0),
      evidence: Number((data.recordCounts as Record<string, unknown>)?.evidence ?? 0),
      complaints: Number((data.recordCounts as Record<string, unknown>)?.complaints ?? 0),
      missingItems: Number((data.recordCounts as Record<string, unknown>)?.missingItems ?? 0),
    },
    createdBy: String(data.createdBy ?? ''),
    createdByName: String(data.createdByName ?? 'System User'),
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

function sanitizeFilterCriteria(
  criteria?: Partial<ReportFilterCriteria>
): Partial<ReportFilterCriteria> {
  if (!criteria) return {};
  const cleaned: Partial<ReportFilterCriteria> = {};
  if (criteria.datePreset) cleaned.datePreset = criteria.datePreset;
  if (criteria.startDate) cleaned.startDate = criteria.startDate;
  if (criteria.endDate) cleaned.endDate = criteria.endDate;
  if (Array.isArray(criteria.transactionIds) && criteria.transactionIds.length > 0) {
    cleaned.transactionIds = criteria.transactionIds;
  }
  if (criteria.counterpartyName) cleaned.counterpartyName = criteria.counterpartyName;
  if (criteria.transactionStatus) cleaned.transactionStatus = criteria.transactionStatus;
  if (criteria.paymentStatus) cleaned.paymentStatus = criteria.paymentStatus;
  if (criteria.deliveryStatus) cleaned.deliveryStatus = criteria.deliveryStatus;
  if (criteria.evidenceCategory) cleaned.evidenceCategory = criteria.evidenceCategory;
  if (criteria.reviewStatus) cleaned.reviewStatus = criteria.reviewStatus;
  if (typeof criteria.includeAiSuggestions === 'boolean') {
    cleaned.includeAiSuggestions = criteria.includeAiSuggestions;
  }
  if (typeof criteria.includeTimeline === 'boolean') {
    cleaned.includeTimeline = criteria.includeTimeline;
  }
  if (typeof criteria.includeChecklists === 'boolean') {
    cleaned.includeChecklists = criteria.includeChecklists;
  }
  if (typeof criteria.includeComplaints === 'boolean') {
    cleaned.includeComplaints = criteria.includeComplaints;
  }
  if (typeof criteria.includeIntegrityHistory === 'boolean') {
    cleaned.includeIntegrityHistory = criteria.includeIntegrityHistory;
  }
  return cleaned;
}

export async function saveGeneratedReportSnapshot(params: {
  workspaceId: string;
  payload: ReportDataPayload;
  format: ReportFormat;
  filterCriteria?: Partial<ReportFilterCriteria>;
  actorUid: string;
  actorName: string;
}): Promise<GeneratedReportRecord> {
  const { workspaceId, payload, format, filterCriteria, actorUid, actorName } = params;

  if (
    payload.completeness &&
    (payload.completeness.isPartial || payload.completeness.isComplete === false)
  ) {
    throw new Error(
      'Cannot archive an incomplete or partial report snapshot as completed.'
    );
  }

  if (isDemoWorkspace(workspaceId)) {
    const cleanCriteria = sanitizeFilterCriteria(filterCriteria);
    return demoRepository.createReportRecord({
      reportNumber: payload.reportNumber,
      title: payload.title,
      reportType: payload.reportType,
      description: payload.filterSummary,
      format,
      summary: payload.executiveSummary,
      status: 'completed',
      isArchived: false,
      filterCriteria: cleanCriteria,
      recordCounts: {
        transactions: payload.counts.transactions,
        evidence: payload.counts.evidenceFiles,
        complaints: payload.counts.complaints,
        missingItems: payload.counts.missingChecklistItems,
      },
      createdBy: actorUid,
      createdByName: actorName,
    });
  }

  try {
    const reportRef = doc(db, 'workspaces', workspaceId, 'reports', payload.reportId);
    const cleanCriteria = sanitizeFilterCriteria(filterCriteria);

    const docData = {
      id: payload.reportId,
      workspaceId,
      reportNumber: payload.reportNumber,
      title: payload.title,
      reportType: payload.reportType,
      description: payload.filterSummary,
      format,
      summary: payload.executiveSummary,
      status: 'completed',
      isArchived: false,
      filterCriteria: cleanCriteria,
      recordCounts: {
        transactions: payload.counts.transactions,
        evidence: payload.counts.evidenceFiles,
        complaints: payload.counts.complaints,
        missingItems: payload.counts.missingChecklistItems,
      },
      createdBy: actorUid,
      createdByName: actorName,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };

    await setDoc(reportRef, docData);

    return {
      id: payload.reportId,
      workspaceId,
      reportNumber: payload.reportNumber,
      title: payload.title,
      reportType: payload.reportType,
      description: payload.filterSummary,
      format,
      summary: payload.executiveSummary,
      status: 'completed',
      isArchived: false,
      filterCriteria: cleanCriteria,
      recordCounts: docData.recordCounts,
      createdBy: actorUid,
      createdByName: actorName,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/reports/${payload.reportId}`);
    throw error;
  }
}

export async function listWorkspaceReports(
  workspaceId: string,
  limitCount = 100
): Promise<GeneratedReportRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listReports(false).slice(0, limitCount);
  }
  try {
    const reportsCol = collection(db, 'workspaces', workspaceId, 'reports');
    const q = query(
      reportsCol,
      where('isArchived', '==', false),
      orderBy('createdAt', 'desc'),
      firestoreLimit(limitCount)
    );
    const snap = await getDocs(q);
    return snap.docs.map((d) => mapReportDoc(workspaceId, d.id, d.data()));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, `workspaces/${workspaceId}/reports`);
    throw error;
  }
}

export async function getWorkspaceReport(
  workspaceId: string,
  reportId: string
): Promise<GeneratedReportRecord | null> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listReports(true).find((r) => r.id === reportId) ?? null;
  }
  try {
    const reportRef = doc(db, 'workspaces', workspaceId, 'reports', reportId);
    const snap = await getDoc(reportRef);
    if (!snap.exists()) {
      return null;
    }
    return mapReportDoc(workspaceId, snap.id, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, `workspaces/${workspaceId}/reports/${reportId}`);
    throw error;
  }
}

export async function archiveWorkspaceReport(
  workspaceId: string,
  reportId: string
): Promise<void> {
  if (isDemoWorkspace(workspaceId)) {
    demoRepository.toggleArchiveReport(reportId, true);
    return;
  }
  try {
    const reportRef = doc(db, 'workspaces', workspaceId, 'reports', reportId);
    await updateDoc(reportRef, {
      isArchived: true,
      updatedAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}/reports/${reportId}`);
    throw error;
  }
}
