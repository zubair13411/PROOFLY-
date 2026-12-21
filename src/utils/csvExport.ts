import type { ReportDataPayload } from '../types/reports';
import type { TransactionRecord } from '../types/transaction';
import type { EvidenceRecord } from '../types/evidence';
import type { ComplaintRecord } from '../types/intelligence';
import type { WorkspaceAnalyticsData } from '../types/analytics';
import type { IntegrityLedgerItem } from '../types/integrity';
import { DEMO_WORKSPACE_ID } from '../demo/demoRuntimeGuard';
import { minorToMajorString } from './money';
import { sanitizeCsvField } from './csvSanitizer';

/**
 * Sanitizes a cell string against CSV / Formula Injection (CWE-1236).
 * Prepends a single quote if the value begins with a formula trigger character
 * unless it is a valid numeric literal.
 */
export function sanitizeCsvCell(value: unknown): string {
  if (value === null || value === undefined) {
    return '';
  }
  return sanitizeCsvField(String(value), { preserveNumbers: true });
}

/**
 * Formats a single value according to RFC 4180 escaping rules.
 */
export function formatCsvValue(value: unknown): string {
  const sanitized = sanitizeCsvCell(value);
  if (
    sanitized.includes('"') ||
    sanitized.includes(',') ||
    sanitized.includes('\n') ||
    sanitized.includes('\r')
  ) {
    return `"${sanitized.replace(/"/g, '""')}"`;
  }
  return sanitized;
}

/**
 * Converts a 2D array of rows into an RFC 4180 compliant CSV string with UTF-8 BOM.
 */
export function rowsToCsvString(headers: string[], rows: unknown[][]): string {
  const headerLine = headers.map(formatCsvValue).join(',');
  const rowLines = rows.map((row) => row.map(formatCsvValue).join(','));
  const body = [headerLine, ...rowLines].join('\r\n');
  return `\uFEFF${body}`;
}

/**
 * Triggers a client-side download of a generated CSV string.
 */
export function triggerCsvDownload(fileName: string, csvContent: string): void {
  const safeName = fileName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.setAttribute('download', safeName.endsWith('.csv') ? safeName : `${safeName}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

export function exportTransactionsToCsv(
  transactions: TransactionRecord[],
  currency = 'USD'
): string {
  const headers = [
    'Transaction Reference',
    'Category',
    'Customer Name',
    'Customer Email',
    'Customer Phone',
    'Product / Service',
    'Quantity',
    'Amount',
    'Currency',
    'Order Date',
    'Payment Status',
    'Delivery Status',
    'Transaction Status',
    'Evidence Count',
    'Complaints Count',
    'Order Reference',
    'Invoice Number',
    'Tracking Number',
    'Created At',
  ];

  const rows = transactions.map((t) => [
    t.transactionReference,
    t.transactionCategory,
    t.customerName,
    t.customerEmail || '',
    t.customerPhone || '',
    t.productOrService,
    t.quantity,
    minorToMajorString(t.totalAmountMinor, t.currency || currency),
    t.currency || currency,
    t.orderDate,
    t.paymentStatus,
    t.deliveryStatus,
    t.transactionStatus,
    t.evidenceCount,
    t.unresolvedComplaintCount,
    t.orderReference || '',
    t.invoiceNumber || '',
    t.courierTrackingNumber || '',
    t.createdAt,
  ]);

  return rowsToCsvString(headers, rows);
}

export function exportEvidenceInventoryToCsv(
  evidence: EvidenceRecord[],
  txMap?: Map<string, TransactionRecord>
): string {
  const headers = [
    'Evidence ID',
    'Artifact Origin',
    'Original Evidence ID',
    'File Name',
    'Category',
    'File Size (Bytes)',
    'Review Status',
    'Extraction Status',
    'Integrity Status',
    'SHA-256 Digest',
    'Linked Transaction References',
    'Description',
    'Uploaded By',
    'Uploaded At',
    'Document Date',
  ];

  const rows = evidence.map((e) => {
    const linkedRefs = e.transactionIds
      .map((id) => txMap?.get(id)?.transactionReference || id)
      .join('; ');

    return [
      e.id,
      e.isRedactedDerivative ? `REDACTED DERIVATIVE v${e.redactionVersion ?? 1}` : 'ORIGINAL EVIDENCE',
      e.originalEvidenceId || '',
      e.originalFileName,
      e.category,
      e.fileSizeBytes,
      e.reviewStatus,
      e.extractionStatus,
      e.integrityStatus,
      e.sha256 || '',
      linkedRefs,
      e.description,
      e.uploadedByName || e.uploadedBy,
      e.uploadedAt,
      e.documentDate || '',
    ];
  });

  return rowsToCsvString(headers, rows);
}

export function exportComplaintsToCsv(
  complaints: ComplaintRecord[],
  txMap?: Map<string, TransactionRecord>
): string {
  const headers = [
    'Complaint Reference',
    'Transaction Reference',
    'Customer Name',
    'Reason Category',
    'Priority',
    'Status',
    'Title & Description',
    'Filed Date',
    'Assigned To',
    'Resolution Summary',
    'Created At',
  ];

  const rows = complaints.map((c) => {
    const txRef = c.transactionId ? (txMap?.get(c.transactionId)?.transactionReference || c.transactionId) : 'None';
    return [
      c.complaintId,
      txRef,
      c.customerReference || 'Customer',
      c.category,
      c.priority,
      c.status,
      `${c.title} - ${c.description}`,
      c.reportedAt,
      c.assignedToName || c.assignedTo || 'Unassigned',
      c.resolutionSummary || '',
      c.createdAt,
    ];
  });

  return rowsToCsvString(headers, rows);
}

export function exportIntegrityLedgerToCsv(items: IntegrityLedgerItem[]): string {
  const headers = [
    'Evidence ID',
    'File Name',
    'Category',
    'Storage Path',
    'File Size (Bytes)',
    'Current Status',
    'Recorded SHA-256',
    'Hash Algorithm',
    'Calculated At',
    'Last Verified At',
    'Re-checks Count',
  ];

  const rows = items.map((item) => [
    item.evidenceId,
    item.fileName,
    item.category,
    item.storagePath,
    item.fileSizeBytes,
    item.currentStatus,
    item.recordedSha256,
    item.hashAlgorithm,
    item.hashCalculatedAt || '',
    item.lastIntegrityCheckAt || '',
    item.recheckHistory.length,
  ]);

  return rowsToCsvString(headers, rows);
}

export function exportAnalyticsSummaryToCsv(analytics: WorkspaceAnalyticsData): string {
  const headers = ['Metric Category', 'Key', 'Label', 'Count', 'Volume / Value', 'Percentage'];
  const rows: unknown[][] = [];

  if (analytics.workspaceId === DEMO_WORKSPACE_ID) {
    rows.push([
      'DEMO_NOTICE',
      'vittore_demo',
      'VITTORE DEMO — DEMONSTRATION DATA — NOT REAL COMMERCIAL TRANSACTIONS',
      0,
      'VITTORE-DEMO',
      '',
    ]);
  }

  rows.push([
    'Overview',
    'total_transactions',
    'Total Transactions',
    analytics.overview.totalTransactions,
    minorToMajorString(analytics.overview.totalVolumeMinor, analytics.currency),
    '100%',
  ]);
  rows.push([
    'Overview',
    'completed_transactions',
    'Completed Transactions',
    analytics.overview.completedTransactions,
    '',
    analytics.overview.totalTransactions > 0
      ? `${Math.round((analytics.overview.completedTransactions / analytics.overview.totalTransactions) * 100)}%`
      : '0%',
  ]);
  rows.push([
    'Overview',
    'disputed_transactions',
    'Disputed Transactions',
    analytics.overview.disputedTransactions,
    '',
    analytics.overview.totalTransactions > 0
      ? `${Math.round((analytics.overview.disputedTransactions / analytics.overview.totalTransactions) * 100)}%`
      : '0%',
  ]);

  analytics.distributions.payment.forEach((p) => {
    rows.push([
      'Payment Status',
      p.key,
      p.label,
      p.count,
      p.volumeMinor ? minorToMajorString(p.volumeMinor, analytics.currency) : '',
      `${p.percentage}%`,
    ]);
  });

  analytics.distributions.delivery.forEach((d) => {
    rows.push(['Delivery Status', d.key, d.label, d.count, '', `${d.percentage}%`]);
  });

  rows.push([
    'Evidence Coverage',
    'coverage_pct',
    'Coverage Rate',
    analytics.evidenceCoverage.transactionsWithEvidence,
    `${analytics.evidenceCoverage.totalEvidenceFiles} files`,
    `${analytics.evidenceCoverage.coveragePercentage}%`,
  ]);

  rows.push(['Missing Evidence', 'critical', 'Critical Missing Proof', analytics.missingEvidence.criticalCount, '', '']);
  rows.push(['Missing Evidence', 'high', 'High Missing Proof', analytics.missingEvidence.highCount, '', '']);
  rows.push(['Missing Evidence', 'medium', 'Medium Missing Proof', analytics.missingEvidence.mediumCount, '', '']);

  rows.push(['Complaints', 'total', 'Total Complaints', analytics.complaints.totalComplaints, '', '']);
  rows.push(['Complaints', 'open', 'Open Complaints', analytics.complaints.openCount, '', '']);
  rows.push([
    'Complaints',
    'resolved',
    'Resolved Complaints',
    analytics.complaints.resolvedCount,
    '',
    `${analytics.complaints.resolutionRate}%`,
  ]);

  rows.push(['File Integrity', 'MATCH', 'Hash Matches', analytics.integrity.matches, '', '']);
  rows.push(['File Integrity', 'MISMATCH', 'Hash Mismatches', analytics.integrity.mismatches, '', '']);
  rows.push(['File Integrity', 'NOT_YET_CHECKED', 'Not Yet Checked', analytics.integrity.notYetChecked, '', '']);

  if (
    analytics.completeness &&
    (analytics.completeness.isPartial || analytics.completeness.isComplete === false)
  ) {
    rows.push([
      'Completeness',
      'partial_data',
      'Incomplete / Partial Dataset Warning',
      0,
      analytics.completeness.warnings.join('; ') ||
        'Pagination safety limit reached before full dataset retrieval completed.',
      '',
    ]);
  }

  return rowsToCsvString(headers, rows);
}

/**
 * Exports a full generated ReportDataPayload into a unified CSV packet.
 */
export function exportReportToCsv(report: ReportDataPayload): string {
  const headers = [
    'Section',
    'Record ID / Ref',
    'Category / Type',
    'Title / Description',
    'Counterparty / Actor',
    'Amount',
    'Status',
    'Date / Timestamp',
    'Audit Digest / Notes',
  ];

  const rows: unknown[][] = [];

  if (report.workspaceId === DEMO_WORKSPACE_ID) {
    rows.push([
      'DEMO_NOTICE',
      'VITTORE-DEMO',
      'demonstration_watermark',
      'VITTORE DEMO — DEMONSTRATION DATA — NOT REAL COMMERCIAL TRANSACTIONS',
      'Zubair (Demo Owner)',
      '',
      'DEMO_ONLY',
      report.generatedAt,
      'Fictional demonstration dataset bundled inside PROOFLY.',
    ]);
  }

  const isIncomplete =
    Boolean(report.completeness?.isPartial) ||
    report.completeness?.isComplete === false;

  rows.push([
    'REPORT_METADATA',
    report.reportNumber,
    report.reportType,
    report.title,
    report.generatedByName,
    minorToMajorString(report.financials.totalVolumeMinor, report.currency),
    isIncomplete ? 'INCOMPLETE_PARTIAL' : 'COMPLETED',
    report.generatedAt,
    `Workspace: ${report.workspaceName} (${report.workspaceSlug})`,
  ]);

  if (isIncomplete) {
    const warnings =
      report.completeness?.warnings && report.completeness.warnings.length > 0
        ? report.completeness.warnings
        : ['Dataset reached pagination safety limits before full retrieval completed.'];
    warnings.forEach((warning, idx) => {
      rows.push([
        'COMPLETENESS_WARNING',
        `WARNING-${idx + 1}`,
        'incomplete_dataset',
        warning,
        'PROOFLY Platform',
        '',
        'INCOMPLETE_PARTIAL',
        report.generatedAt,
        'Partial report output - do not treat as exhaustive workspace totals.',
      ]);
    });
  }

  report.transactions.forEach((tx) => {
    rows.push([
      'TRANSACTION',
      tx.reference,
      tx.category,
      tx.productOrService,
      tx.customerName,
      minorToMajorString(tx.totalAmountMinor, report.currency),
      `${tx.transactionStatus} / ${tx.paymentStatus}`,
      tx.orderDate,
      `Evidence: ${tx.evidenceCount}; Complaints: ${tx.complaintCount}; Missing: ${tx.missingProof.join(', ') || 'None'}`,
    ]);

    tx.evidenceItems.forEach((ev) => {
      const originLabel = ev.isRedactedDerivative
        ? `REDACTED DERIVATIVE v${ev.redactionVersion ?? 1}`
        : 'ORIGINAL EVIDENCE';
      rows.push([
        'TX_EVIDENCE',
        ev.id,
        ev.category,
        `[${originLabel}] ${ev.fileName}`,
        '',
        '',
        `Review: ${ev.reviewStatus}; Integrity: ${ev.integrityStatus}`,
        ev.uploadedAt,
        `SHA-256: ${ev.sha256}${ev.originalEvidenceId ? `; Original: ${ev.originalEvidenceId}` : ''}`,
      ]);
    });

    tx.missingProof.forEach((item) => {
      rows.push([
        'TX_MISSING_PROOF',
        tx.reference,
        'missing_checklist_item',
        item,
        '',
        '',
        'MISSING_REQUIRED',
        '',
        'Action required before payment processor deadline closes',
      ]);
    });

    tx.aiSuggestions.forEach((ai) => {
      rows.push([
        'TX_AI_FINDING',
        tx.reference,
        'ai_suggested_correlation',
        ai,
        'Gemini Intelligence',
        '',
        'HUMAN_REVIEW_REQUIRED',
        '',
        'Algorithmic proposal - human review required before official ledger binding',
      ]);
    });
  });

  report.evidenceInventory.forEach((ev) => {
    const originLabel = ev.isRedactedDerivative
      ? `REDACTED DERIVATIVE v${ev.redactionVersion ?? 1}`
      : 'ORIGINAL EVIDENCE';
    rows.push([
      'EVIDENCE_INVENTORY',
      ev.id,
      ev.category,
      `[${originLabel}] ${ev.fileName}`,
      ev.uploadedByName,
      `${ev.fileSizeBytes} B`,
      `Review: ${ev.reviewStatus}; Integrity: ${ev.integrityStatus}`,
      ev.uploadedAt,
      `SHA-256: ${ev.sha256}; Linked: ${ev.linkedTransactionRefs.join(', ') || 'None'}${ev.originalEvidenceId ? `; Original: ${ev.originalEvidenceId}` : ''}`,
    ]);
  });

  report.complaints.forEach((comp) => {
    rows.push([
      'COMPLAINT',
      comp.reference,
      comp.reason,
      comp.resolutionNotes || 'Open complaint dispute',
      comp.customerName,
      '0.00',
      comp.status,
      comp.filedDate,
      `Transaction: ${comp.transactionRef}; Severity: ${comp.severity}`,
    ]);
  });

  report.integrityRecords.forEach((integ) => {
    rows.push([
      'INTEGRITY_CHECK',
      integ.evidenceId,
      integ.category,
      integ.fileName,
      '',
      '',
      integ.status,
      integ.lastCheckedAt || integ.hashCalculatedAt || '',
      `Recorded: ${integ.recordedSha256}; Recomputed: ${integ.recomputedSha256 || 'N/A'}`,
    ]);
  });

  report.limitations.forEach((lim, idx) => {
    rows.push([
      'DISCLAIMER',
      `DISCLAIMER-${idx + 1}`,
      'legal_operational_limitation',
      lim,
      'PROOFLY Platform',
      '',
      'POINT_IN_TIME_SNAPSHOT',
      report.generatedAt,
      'Point-in-time snapshot. Does not update automatically. SHA-256 confirms byte consistency only.',
    ]);
  });

  return rowsToCsvString(headers, rows);
}

export function downloadReportCsv(report: ReportDataPayload): void {
  const csv = exportReportToCsv(report);
  const filename = `${report.reportNumber.toLowerCase()}_${report.reportType}_${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;
  triggerCsvDownload(filename, csv);
}

export function downloadAnalyticsSummaryCsv(analytics: WorkspaceAnalyticsData): void {
  const csv = exportAnalyticsSummaryToCsv(analytics);
  const filename = `workspace_analytics_${analytics.workspaceId}_${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;
  triggerCsvDownload(filename, csv);
}

export function downloadIntegrityLedgerCsv(items: IntegrityLedgerItem[], workspaceName: string): void {
  const csv = exportIntegrityLedgerToCsv(items);
  const filename = `integrity_audit_ledger_${workspaceName.toLowerCase().replace(/[^a-z0-9]/g, '_')}_${new Date()
    .toISOString()
    .slice(0, 10)}.csv`;
  triggerCsvDownload(filename, csv);
}
