import {
  collection,
  documentId,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { handleFirestoreError, OperationType } from '../firebase/firestore';
import {
  DEFAULT_CHECKLIST_CONCURRENCY,
  fetchAllFirestoreCollectionDocs,
  mapWithConcurrency,
  type PaginateCursorResult,
} from '../firebase/pagination';
import type {
  DatePreset,
  ReportComplaintItem,
  ReportDataPayload,
  ReportEvidenceItem,
  ReportFilterCriteria,
  ReportIntegrityItem,
  ReportTransactionSummary,
  ReportType,
} from '../../types/reports';
import type { TransactionRecord } from '../../types/transaction';
import type { EvidenceRecord } from '../../types/evidence';
import type { ComplaintRecord } from '../../types/intelligence';
import { mapTransactionDoc } from '../transactions/transactionService';
import { mapEvidenceDoc } from '../evidence/evidenceService';
import { mapComplaintDoc } from '../intelligence/complaintService';
import { mapChecklistDoc } from '../checklists/checklistService';
import { minorToMajorString } from '../../utils/money';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export function normalizeDateKey(value: string | null | undefined): string | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const parsed = new Date(trimmed);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString().slice(0, 10);
}

export function isDateKeyInRange(
  dateKey: string | null,
  range: { startDate?: string; endDate?: string }
): boolean {
  if (!range.startDate && !range.endDate) return true;
  if (!dateKey) return false;
  if (range.startDate && dateKey < range.startDate) return false;
  if (range.endDate && dateKey > range.endDate) return false;
  return true;
}

export function calculateDateRange(
  preset: DatePreset,
  customStart?: string,
  customEnd?: string,
  now: Date = new Date()
): { startDate?: string; endDate?: string; label: string } {
  if (preset === 'custom') {
    const start = customStart?.trim() || undefined;
    const end = customEnd?.trim() || undefined;
    return {
      startDate: start,
      endDate: end,
      label:
        start && end
          ? `${start} to ${end}`
          : start
          ? `From ${start}`
          : end
          ? `Until ${end}`
          : 'Custom Range (All Available)',
    };
  }

  if (preset === 'all') {
    return { label: 'All Recorded Time' };
  }

  const start = new Date(now.getTime());
  let label = '';
  switch (preset) {
    case '7d':
      start.setUTCDate(start.getUTCDate() - 7);
      label = 'Last 7 Days';
      break;
    case '30d':
      start.setUTCDate(start.getUTCDate() - 30);
      label = 'Last 30 Days';
      break;
    case '90d':
      start.setUTCDate(start.getUTCDate() - 90);
      label = 'Last 90 Days';
      break;
    case '1y':
      start.setUTCFullYear(start.getUTCFullYear() - 1);
      label = 'Last 12 Months';
      break;
  }

  return {
    startDate: start.toISOString().slice(0, 10),
    endDate: now.toISOString().slice(0, 10),
    label,
  };
}

export function generateReportNumber(prefix = 'REP'): string {
  const year = new Date().getFullYear();
  const rand = Math.floor(1000 + Math.random() * 9000);
  return `${prefix}-${year}-${rand}`;
}

export function getDefaultReportTitle(reportType: ReportType): string {
  switch (reportType) {
    case 'transaction_dossier':
      return 'Transaction Evidence Dossier';
    case 'evidence_inventory':
      return 'Comprehensive Evidence Vault Inventory';
    case 'dispute_packet':
      return 'Dispute & Complaint Evidence Packet';
    case 'complaints_summary':
      return 'Customer Complaints & Claims Summary';
    case 'integrity_audit':
      return 'File Cryptographic Integrity Ledger';
    case 'analytics_summary':
      return 'Operational Intelligence & Evidence Coverage Summary';
    default:
      return 'Transaction Intelligence Report';
  }
}

export interface ReportChecklistEntry {
  id?: string;
  title: string;
  status: string;
  required: boolean;
  workspaceId?: string;
  transactionId?: string;
}

export interface CompileReportPayloadParams {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  currency: string;
  actorUid: string;
  actorName: string;
  reportType: ReportType;
  filterCriteria: ReportFilterCriteria;
  customTitle?: string;
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  complaints: ComplaintRecord[];
  checklistsByTransactionId?:
    | Map<string, ReportChecklistEntry[]>
    | Record<string, ReportChecklistEntry[]>;
  now?: Date;
  reportId?: string;
  reportNumber?: string;
  isPartial?: boolean;
  completenessWarnings?: string[];
}

export interface ReportDataLoaders {
  fetchTransactions?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<TransactionRecord>>;
  fetchEvidence?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<EvidenceRecord>>;
  fetchComplaints?: (
    workspaceId: string
  ) => Promise<PaginateCursorResult<ComplaintRecord>>;
  fetchTransactionChecklists?: (
    workspaceId: string,
    transactionId: string
  ) => Promise<ReportChecklistEntry[]>;
}

export function normalizeTransactionIdsScope(transactionIds?: string[]): {
  isScoped: boolean;
  selectedIds: Set<string>;
} {
  if (transactionIds === undefined) {
    return { isScoped: false, selectedIds: new Set<string>() };
  }

  const normalized = transactionIds
    .filter((id): id is string => typeof id === 'string')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);

  if (normalized.length === 0) {
    throw new Error(
      'At least one valid transaction ID is required when transactionIds scope is provided.'
    );
  }

  return {
    isScoped: true,
    selectedIds: new Set(normalized),
  };
}

export function selectScopedTransactions(
  transactions: TransactionRecord[],
  workspaceId: string,
  filterCriteria: ReportFilterCriteria,
  now: Date = new Date()
): {
  transactions: TransactionRecord[];
  isScoped: boolean;
  selectedIds: Set<string>;
  dateRange: { startDate?: string; endDate?: string; label: string };
} {
  const { isScoped, selectedIds } = normalizeTransactionIdsScope(
    filterCriteria.transactionIds
  );

  const dateRange = calculateDateRange(
    filterCriteria.datePreset,
    filterCriteria.startDate,
    filterCriteria.endDate,
    now
  );

  // Defense-in-depth: never include records belonging to another workspace
  let filteredTransactions = transactions.filter(
    (tx) => tx.workspaceId === workspaceId
  );

  if (isScoped) {
    filteredTransactions = filteredTransactions.filter((tx) =>
      selectedIds.has(tx.id)
    );
  } else {
    if (dateRange.startDate || dateRange.endDate) {
      filteredTransactions = filteredTransactions.filter((tx) => {
        const txDate =
          normalizeDateKey(tx.orderDate) ?? normalizeDateKey(tx.createdAt);
        return isDateKeyInRange(txDate, dateRange);
      });
    }
    if (filterCriteria.counterpartyName && filterCriteria.counterpartyName.trim()) {
      const q = filterCriteria.counterpartyName.trim().toLowerCase();
      filteredTransactions = filteredTransactions.filter(
        (tx) =>
          tx.customerName.toLowerCase().includes(q) ||
          tx.customerEmail?.toLowerCase().includes(q) ||
          tx.customerPhone?.includes(q)
      );
    }
    if (
      filterCriteria.transactionStatus &&
      filterCriteria.transactionStatus !== 'all'
    ) {
      filteredTransactions = filteredTransactions.filter(
        (tx) => tx.transactionStatus === filterCriteria.transactionStatus
      );
    }
    if (filterCriteria.paymentStatus && filterCriteria.paymentStatus !== 'all') {
      filteredTransactions = filteredTransactions.filter(
        (tx) => tx.paymentStatus === filterCriteria.paymentStatus
      );
    }
    if (filterCriteria.deliveryStatus && filterCriteria.deliveryStatus !== 'all') {
      filteredTransactions = filteredTransactions.filter(
        (tx) => tx.deliveryStatus === filterCriteria.deliveryStatus
      );
    }
  }

  return {
    transactions: filteredTransactions,
    isScoped,
    selectedIds,
    dateRange,
  };
}

export function compileReportPayload(
  params: CompileReportPayloadParams
): ReportDataPayload {
  const {
    workspaceId,
    workspaceName,
    workspaceSlug,
    currency,
    actorUid,
    actorName,
    reportType,
    filterCriteria,
    customTitle,
    transactions,
    evidence,
    complaints,
    checklistsByTransactionId,
    now = new Date(),
  } = params;

  const {
    transactions: scopedTransactions,
    isScoped,
    selectedIds,
    dateRange,
  } = selectScopedTransactions(transactions, workspaceId, filterCriteria, now);

  const includedTxIds = new Set(scopedTransactions.map((tx) => tx.id));
  const scopedTxById = new Map(scopedTransactions.map((tx) => [tx.id, tx]));

  // Defense-in-depth: enforce workspace ownership on evidence and complaints
  let scopedEvidence = evidence.filter((ev) => ev.workspaceId === workspaceId);
  let scopedComplaints = complaints.filter(
    (comp) => comp.workspaceId === workspaceId
  );

  // Authoritative transaction-level resource isolation when transactionIds scope is active
  if (isScoped) {
    scopedEvidence = scopedEvidence.filter(
      (ev) =>
        Array.isArray(ev.transactionIds) &&
        ev.transactionIds.some((txId) => includedTxIds.has(txId))
    );
    scopedComplaints = scopedComplaints.filter(
      (comp) =>
        typeof comp.transactionId === 'string' &&
        comp.transactionId.length > 0 &&
        includedTxIds.has(comp.transactionId)
    );
  } else if (dateRange.startDate || dateRange.endDate) {
    // Workspace-wide period report: apply date range consistently across evidence & complaints using each resource's real timestamp
    scopedEvidence = scopedEvidence.filter((ev) =>
      isDateKeyInRange(normalizeDateKey(ev.uploadedAt), dateRange)
    );
    scopedComplaints = scopedComplaints.filter((comp) => {
      const compDate =
        normalizeDateKey(comp.reportedAt) ?? normalizeDateKey(comp.createdAt);
      return isDateKeyInRange(compDate, dateRange);
    });
  }

  // Apply explicit evidence filters
  if (
    filterCriteria.evidenceCategory &&
    filterCriteria.evidenceCategory !== 'all'
  ) {
    scopedEvidence = scopedEvidence.filter(
      (ev) => ev.category === filterCriteria.evidenceCategory
    );
  }
  if (filterCriteria.reviewStatus && filterCriteria.reviewStatus !== 'all') {
    scopedEvidence = scopedEvidence.filter(
      (ev) => ev.reviewStatus === filterCriteria.reviewStatus
    );
  }
  if (filterCriteria.artifactOriginFilter === 'redacted_only') {
    scopedEvidence = scopedEvidence.filter((ev) => Boolean(ev.isRedactedDerivative));
  } else if (filterCriteria.artifactOriginFilter === 'originals_only') {
    scopedEvidence = scopedEvidence.filter((ev) => !ev.isRedactedDerivative);
  }

  // Build evidence lookup by transaction ID (only for included transactions, deduplicated per tx)
  const evidenceByTx = new Map<string, EvidenceRecord[]>();
  const seenEvPerTx = new Map<string, Set<string>>();
  for (const ev of scopedEvidence) {
    for (const txId of ev.transactionIds) {
      if (!includedTxIds.has(txId)) continue;
      let seen = seenEvPerTx.get(txId);
      if (!seen) {
        seen = new Set<string>();
        seenEvPerTx.set(txId, seen);
      }
      if (seen.has(ev.id)) continue;
      seen.add(ev.id);

      const list = evidenceByTx.get(txId) ?? [];
      list.push(ev);
      evidenceByTx.set(txId, list);
    }
  }

  // Build complaint lookup by transaction ID (only for included transactions)
  const complaintsByTx = new Map<string, ComplaintRecord[]>();
  for (const comp of scopedComplaints) {
    if (comp.transactionId && includedTxIds.has(comp.transactionId)) {
      const list = complaintsByTx.get(comp.transactionId) ?? [];
      list.push(comp);
      complaintsByTx.set(comp.transactionId, list);
    }
  }

  // Financial totals
  let totalVolumeMinor = 0;
  let paidVolumeMinor = 0;
  let disputedVolumeMinor = 0;
  let refundedVolumeMinor = 0;

  for (const tx of scopedTransactions) {
    totalVolumeMinor += tx.totalAmountMinor;
    if (
      tx.paymentStatus === 'paid' ||
      tx.paymentStatus === 'partially_refunded'
    ) {
      paidVolumeMinor += tx.totalAmountMinor;
    }
    if (tx.transactionStatus === 'disputed') {
      disputedVolumeMinor += tx.totalAmountMinor;
    }
    if (tx.paymentStatus === 'refunded') {
      refundedVolumeMinor += tx.totalAmountMinor;
    }
  }

  const getChecklistEntries = (txId: string): ReportChecklistEntry[] => {
    if (!checklistsByTransactionId) return [];
    const raw =
      checklistsByTransactionId instanceof Map
        ? checklistsByTransactionId.get(txId)
        : checklistsByTransactionId[txId];
    if (!Array.isArray(raw)) return [];
    return raw.filter(
      (item) =>
        (item.workspaceId === undefined || item.workspaceId === workspaceId) &&
        (item.transactionId === undefined || item.transactionId === txId)
    );
  };

  // Map Transaction summaries
  const reportTransactions: ReportTransactionSummary[] = scopedTransactions.map(
    (tx) => {
      const linkedEv = evidenceByTx.get(tx.id) ?? [];
      const linkedComp = complaintsByTx.get(tx.id) ?? [];
      const chkItems = getChecklistEntries(tx.id);

      const missing = chkItems
        .filter((c) => c.status === 'missing' && c.required)
        .map((c) => c.title);

      const aiSuggestions: string[] = [];
      for (const ev of linkedEv) {
        if (
          ev.description &&
          ev.description.includes('[AI Document Understanding]')
        ) {
          aiSuggestions.push(ev.description);
        }
      }

      return {
        id: tx.id,
        reference: tx.transactionReference,
        category: tx.transactionCategory,
        customerName: tx.customerName,
        customerEmail: tx.customerEmail,
        customerPhone: tx.customerPhone,
        productOrService: tx.productOrService,
        totalAmountMinor: tx.totalAmountMinor,
        currency: tx.currency,
        orderDate: tx.orderDate,
        paymentStatus: tx.paymentStatus,
        deliveryStatus: tx.deliveryStatus,
        transactionStatus: tx.transactionStatus,
        evidenceCount: linkedEv.length,
        complaintCount: linkedComp.length,
        evidenceItems: linkedEv.map((ev) => ({
          id: ev.id,
          fileName: ev.originalFileName,
          category: ev.category,
          reviewStatus: ev.reviewStatus,
          integrityStatus: ev.integrityStatus,
          sha256: ev.sha256,
          uploadedAt: ev.uploadedAt,
          ...(ev.isRedactedDerivative ? { isRedactedDerivative: true } : {}),
          ...(ev.originalEvidenceId ? { originalEvidenceId: ev.originalEvidenceId } : {}),
          ...(typeof ev.redactionVersion === 'number'
            ? { redactionVersion: ev.redactionVersion }
            : {}),
          ...(ev.redactionVerificationStatus
            ? { redactionVerificationStatus: ev.redactionVerificationStatus }
            : {}),
        })),
        complaints: linkedComp.map((c) => ({
          id: c.id,
          reference: c.complaintId,
          reason: c.title,
          status: c.status,
          severity: c.priority,
          disputedAmountMinor: tx.totalAmountMinor,
        })),
        missingProof: missing,
        aiSuggestions: filterCriteria.includeAiSuggestions ? aiSuggestions : [],
      };
    }
  );

  // Map Evidence inventory (linkedTransactionRefs strictly limited to scoped transactions)
  const reportEvidence: ReportEvidenceItem[] = scopedEvidence.map((ev) => {
    const linkedRefs: string[] = [];
    for (const tid of ev.transactionIds) {
      const found = scopedTxById.get(tid);
      if (found && !linkedRefs.includes(found.transactionReference)) {
        linkedRefs.push(found.transactionReference);
      }
    }

    return {
      id: ev.id,
      fileName: ev.originalFileName,
      category: ev.category,
      fileSizeBytes: ev.fileSizeBytes,
      reviewStatus: ev.reviewStatus,
      extractionStatus: ev.extractionStatus,
      integrityStatus: ev.integrityStatus,
      sha256: ev.sha256,
      uploadedAt: ev.uploadedAt,
      uploadedByName: ev.uploadedByName,
      linkedTransactionRefs: linkedRefs,
      ...(ev.isRedactedDerivative ? { isRedactedDerivative: true } : {}),
      ...(ev.originalEvidenceId ? { originalEvidenceId: ev.originalEvidenceId } : {}),
      ...(typeof ev.redactionVersion === 'number'
        ? { redactionVersion: ev.redactionVersion }
        : {}),
      ...(ev.redactionVerificationStatus
        ? { redactionVerificationStatus: ev.redactionVerificationStatus }
        : {}),
    };
  });

  // Map Complaints
  const reportComplaints: ReportComplaintItem[] = scopedComplaints.map((c) => {
    const linkedTx = c.transactionId ? scopedTxById.get(c.transactionId) : undefined;
    return {
      id: c.id,
      reference: c.complaintId,
      transactionRef:
        linkedTx?.transactionReference ?? c.transactionReference ?? 'None',
      customerName: linkedTx?.customerName ?? 'Unknown',
      reason: `${c.title}${c.description ? ` - ${c.description}` : ''}`,
      severity: c.priority,
      status: c.status,
      disputedAmountMinor: linkedTx?.totalAmountMinor ?? 0,
      filedDate:
        normalizeDateKey(c.reportedAt) ??
        normalizeDateKey(c.createdAt) ??
        c.createdAt.slice(0, 10),
      resolutionNotes: c.resolutionSummary,
    };
  });

  // Map Integrity Records
  let integrityMatches = 0;
  let integrityMismatches = 0;
  const reportIntegrity: ReportIntegrityItem[] = scopedEvidence.map((ev) => {
    let status: ReportIntegrityItem['status'] = 'NOT_YET_CHECKED';
    if (ev.integrityStatus === 'hash_matches') {
      status = 'MATCH';
      integrityMatches++;
    } else if (ev.integrityStatus === 'hash_mismatch') {
      status = 'MISMATCH';
      integrityMismatches++;
    } else if (!ev.sha256 || ev.integrityStatus === 'unavailable') {
      status = 'UNAVAILABLE';
    }

    return {
      evidenceId: ev.id,
      fileName: ev.originalFileName,
      category: ev.category,
      storagePath: ev.storagePath,
      recordedSha256: ev.sha256,
      status,
      lastCheckedAt: ev.lastIntegrityCheckAt ?? undefined,
      hashCalculatedAt: ev.hashCalculatedAt ?? undefined,
    };
  });

  // Filter summary description
  const filterParts: string[] = isScoped
    ? [
        `Selected Transactions: ${selectedIds.size} requested (${reportTransactions.length} matched)`,
      ]
    : [`Timeframe: ${dateRange.label}`];

  if (!isScoped) {
    if (filterCriteria.counterpartyName) {
      filterParts.push(`Counterparty: "${filterCriteria.counterpartyName}"`);
    }
    if (
      filterCriteria.transactionStatus &&
      filterCriteria.transactionStatus !== 'all'
    ) {
      filterParts.push(`Status: ${filterCriteria.transactionStatus}`);
    }
    if (filterCriteria.paymentStatus && filterCriteria.paymentStatus !== 'all') {
      filterParts.push(`Payment: ${filterCriteria.paymentStatus}`);
    }
    if (
      filterCriteria.deliveryStatus &&
      filterCriteria.deliveryStatus !== 'all'
    ) {
      filterParts.push(`Delivery: ${filterCriteria.deliveryStatus}`);
    }
  }
  if (
    filterCriteria.evidenceCategory &&
    filterCriteria.evidenceCategory !== 'all'
  ) {
    filterParts.push(`Evidence Category: ${filterCriteria.evidenceCategory}`);
  }
  if (filterCriteria.reviewStatus && filterCriteria.reviewStatus !== 'all') {
    filterParts.push(`Review Status: ${filterCriteria.reviewStatus}`);
  }
  if (filterCriteria.artifactOriginFilter && filterCriteria.artifactOriginFilter !== 'all') {
    filterParts.push(
      `Artifacts: ${
        filterCriteria.artifactOriginFilter === 'redacted_only'
          ? 'Redacted Derivatives Only'
          : 'Original Evidence Only'
      }`
    );
  }
  const filterSummary = filterParts.join(' | ');

  // Executive summary text
  const totalCount = reportTransactions.length;
  const volumeFormatted = `${currency} ${minorToMajorString(
    totalVolumeMinor,
    currency
  )}`;
  const evidenceLocationNote = isScoped
    ? 'are associated with the selected transaction scope'
    : 'are logged in the workspace vault';
  const executiveSummary =
    `This report covers ${totalCount} recorded transaction(s) representing a cumulative volume of ${volumeFormatted}. ` +
    `A total of ${reportEvidence.length} evidence file(s) ${evidenceLocationNote}, ` +
    `with ${integrityMatches} verified byte-consistent hash record(s) and ${integrityMismatches} flagged mismatch(es). ` +
    `${reportComplaints.length} complaint/dispute record(s) were identified across the selected scope.`;

  // Missing items count
  let missingCount = 0;
  for (const t of reportTransactions) {
    missingCount += t.missingProof.length;
  }

  const reportId =
    params.reportId ??
    `rep_${now.getTime().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  const reportNumber = params.reportNumber ?? generateReportNumber();
  const title = customTitle?.trim() || getDefaultReportTitle(reportType);

  const warnings = (params.completenessWarnings ?? []).filter(
    (w) => typeof w === 'string' && w.trim().length > 0
  );
  const isPartial = Boolean(params.isPartial) || warnings.length > 0;

  const limitations: string[] = [
    'Point-in-Time Snapshot: This document represents transaction, evidence, and integrity state recorded in PROOFLY at the exact generation timestamp. Subsequent modifications in Firestore are not dynamically reflected.',
    'Cryptographic Hash Disclaimer: SHA-256 verification confirms byte-level consistency against the recorded digest in the workspace vault. It does not certify third-party authorship, physical possession, or external legal validity.',
    'AI Intelligence Labeling: Machine-extracted invoice details and suggested relationships are provided as decision support and require human verification. Confirmed relationships are marked accordingly.',
    'Confidentiality & Access: This document contains proprietary business intelligence for authorized workspace members and permitted counterparties.',
  ];
  if (isPartial) {
    limitations.unshift(
      `Incomplete Dataset Warning: ${warnings.join(' ') || 'One or more collections reached safety pagination ceilings before full retrieval completed.'}`
    );
  }

  return {
    reportId,
    reportNumber,
    title,
    reportType,
    workspaceId,
    workspaceName,
    workspaceSlug,
    currency,
    generatedAt: now.toISOString(),
    generatedByUid: actorUid,
    generatedByName: actorName,
    filterSummary,
    executiveSummary,
    counts: {
      transactions: reportTransactions.length,
      evidenceFiles: reportEvidence.length,
      complaints: reportComplaints.length,
      missingChecklistItems: missingCount,
      aiFindings: reportTransactions.reduce(
        (acc, t) => acc + t.aiSuggestions.length,
        0
      ),
      integrityMatches,
      integrityMismatches,
    },
    financials: {
      totalVolumeMinor,
      paidVolumeMinor,
      disputedVolumeMinor,
      refundedVolumeMinor,
    },
    transactions: reportTransactions,
    evidenceInventory: reportEvidence,
    complaints: reportComplaints,
    integrityRecords: reportIntegrity,
    limitations,
    completeness: {
      isComplete: !isPartial,
      isPartial,
      warnings,
    },
  };
}

export async function generateReportPayload(params: {
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  currency: string;
  actorUid: string;
  actorName: string;
  reportType: ReportType;
  filterCriteria: ReportFilterCriteria;
  customTitle?: string;
  loaders?: ReportDataLoaders;
  now?: Date;
}): Promise<ReportDataPayload> {
  const {
    workspaceId,
    workspaceName,
    workspaceSlug,
    currency,
    actorUid,
    actorName,
    reportType,
    filterCriteria,
    customTitle,
    loaders,
    now = new Date(),
  } = params;

  // Validate transactionIds scope before any Firestore reads or error wrapping
  normalizeTransactionIdsScope(filterCriteria.transactionIds);

  if (isDemoWorkspace(workspaceId)) {
    const transactions = demoRepository.queryTransactions({ archivedScope: 'all' }).items;
    const evidence = demoRepository.queryEvidence({ archivedScope: 'all' }).items;
    const complaints = demoRepository.listComplaints();
    const { transactions: scopedTransactions } = selectScopedTransactions(
      transactions,
      workspaceId,
      filterCriteria,
      now
    );
    const checklistMap = new Map<string, ReportChecklistEntry[]>();
    for (const tx of scopedTransactions) {
      checklistMap.set(
        tx.id,
        demoRepository.listTransactionChecklists(tx.id).map((item) => ({
          id: item.id,
          title: item.title,
          status: item.status,
          required: item.required,
          workspaceId: item.workspaceId,
          transactionId: item.transactionId,
        }))
      );
    }

    return compileReportPayload({
      workspaceId,
      workspaceName,
      workspaceSlug,
      currency,
      actorUid,
      actorName,
      reportType,
      filterCriteria,
      customTitle,
      transactions,
      evidence,
      complaints,
      checklistsByTransactionId: checklistMap,
      now,
      isPartial: false,
      completenessWarnings: [],
    });
  }

  try {
    // 1. Fetch ALL Transactions via cursor pagination
    const txResult = loaders?.fetchTransactions
      ? await loaders.fetchTransactions(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'transactions'),
          orderByField: 'orderDate',
          direction: 'desc',
          mapDoc: (id, data) => mapTransactionDoc(workspaceId, id, data),
          getId: (t) => t.id,
          resourceLabel: 'transactions',
        });

    // 2. Fetch ALL Evidence via cursor pagination
    const evResult = loaders?.fetchEvidence
      ? await loaders.fetchEvidence(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'evidence'),
          orderByField: 'uploadedAt',
          direction: 'desc',
          mapDoc: (id, data) => mapEvidenceDoc(workspaceId, id, data),
          getId: (e) => e.id,
          resourceLabel: 'evidence',
        });

    // 3. Fetch ALL Complaints via cursor pagination
    const compResult = loaders?.fetchComplaints
      ? await loaders.fetchComplaints(workspaceId)
      : await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(db, 'workspaces', workspaceId, 'complaints'),
          orderByField: 'createdAt',
          direction: 'desc',
          mapDoc: (id, data) => mapComplaintDoc(workspaceId, id, data),
          getId: (c) => c.id,
          resourceLabel: 'complaints',
        });

    const completenessWarnings: string[] = [];
    if (txResult.isPartial && txResult.warning) {
      completenessWarnings.push(txResult.warning);
    }
    if (evResult.isPartial && evResult.warning) {
      completenessWarnings.push(evResult.warning);
    }
    if (compResult.isPartial && compResult.warning) {
      completenessWarnings.push(compResult.warning);
    }

    // 4. Determine scoped transactions BEFORE fetching checklists (no arbitrary 50-transaction cap)
    const { transactions: scopedTransactions } = selectScopedTransactions(
      txResult.items,
      workspaceId,
      filterCriteria,
      now
    );

    // 5. Fetch Checklists for ALL scoped transactions with controlled concurrency; never swallow failures
    const checklistMap = new Map<string, ReportChecklistEntry[]>();
    const fetchChecklistsForTx =
      loaders?.fetchTransactionChecklists ??
      (async (wsId: string, txId: string): Promise<ReportChecklistEntry[]> => {
        const chkResult = await fetchAllFirestoreCollectionDocs({
          collectionRef: collection(
            db,
            'workspaces',
            wsId,
            'transactions',
            txId,
            'checklists'
          ),
          orderByField: documentId(),
          direction: 'asc',
          pageSize: 100,
          mapDoc: (id, data) => {
            const item = mapChecklistDoc(wsId, txId, id, data);
            return {
              id: item.id,
              title: item.title,
              status: item.status,
              required: item.required,
              workspaceId: item.workspaceId,
              transactionId: item.transactionId,
            };
          },
          getId: (entry) =>
            entry.id ?? `${entry.transactionId ?? txId}:${entry.title}`,
          resourceLabel: `checklists(${txId})`,
        });
        if (chkResult.isPartial && chkResult.warning) {
          completenessWarnings.push(chkResult.warning);
        }
        return chkResult.items;
      });

    const checklistEntries = await mapWithConcurrency(
      scopedTransactions,
      DEFAULT_CHECKLIST_CONCURRENCY,
      async (tx) => {
        const items = await fetchChecklistsForTx(workspaceId, tx.id);
        return [tx.id, items] as const;
      }
    );

    for (const [txId, items] of checklistEntries) {
      checklistMap.set(txId, items);
    }

    return compileReportPayload({
      workspaceId,
      workspaceName,
      workspaceSlug,
      currency,
      actorUid,
      actorName,
      reportType,
      filterCriteria,
      customTitle,
      transactions: txResult.items,
      evidence: evResult.items,
      complaints: compResult.items,
      checklistsByTransactionId: checklistMap,
      now,
      isPartial: completenessWarnings.length > 0,
      completenessWarnings,
    });
  } catch (error) {
    handleFirestoreError(
      error,
      OperationType.LIST,
      `workspaces/${workspaceId}/reports`
    );
    throw error;
  }
}
