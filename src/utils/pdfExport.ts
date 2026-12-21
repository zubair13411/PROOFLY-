import type { jsPDF } from 'jspdf';
import type { ReportDataPayload } from '../types/reports';
import { DEMO_WORKSPACE_ID } from '../demo/demoRuntimeGuard';
import { minorToMajorString } from './money';

export async function generateReportPdf(payload: ReportDataPayload): Promise<jsPDF> {
  const { jsPDF: JsPdfCtor } = await import('jspdf');
  const doc = new JsPdfCtor({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const isDemo = payload.workspaceId === DEMO_WORKSPACE_ID;
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const margin = 14;
  const contentWidth = pageWidth - margin * 2;
  let y = margin;

  const checkPageBreak = (neededHeight: number) => {
    if (y + neededHeight > pageHeight - 18) {
      doc.addPage();
      y = margin;
      drawPageHeaderCompact();
    }
  };

  const drawPageHeaderCompact = () => {
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8);
    doc.setTextColor(100, 116, 139); // slate-500
    doc.text(
      `${isDemo ? 'VITTORE DEMO | ' : ''}PROOFLY | ${payload.title} | ${payload.reportNumber}`,
      margin,
      y
    );
    doc.text(
      new Date(payload.generatedAt).toISOString().slice(0, 10),
      pageWidth - margin,
      y,
      { align: 'right' }
    );
    y += 4;
    doc.setDrawColor(226, 232, 240); // slate-200
    doc.setLineWidth(0.3);
    doc.line(margin, y, pageWidth - margin, y);
    y += 6;
  };

  // --- COVER / FIRST PAGE HEADER ---
  // Top Banner
  doc.setFillColor(15, 23, 42); // slate-900
  doc.roundedRect(margin, y, contentWidth, 24, 2, 2, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(16);
  doc.setTextColor(255, 255, 255);
  doc.text('PROOFLY', margin + 6, y + 10);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184); // slate-400
  doc.text('TRANSACTION INTELLIGENCE & EVIDENCE SYSTEM', margin + 6, y + 16);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(255, 255, 255);
  doc.text(payload.reportNumber, pageWidth - margin - 6, y + 10, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(203, 213, 225); // slate-300
  doc.text(
    `Generated: ${new Date(payload.generatedAt).toLocaleString('en-US', { hour12: false })}`,
    pageWidth - margin - 6,
    y + 16,
    { align: 'right' }
  );

  y += 30;

  // Title & Metadata
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(15);
  doc.setTextColor(15, 23, 42);
  doc.text(payload.title, margin, y);
  y += 6;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105); // slate-600
  doc.text(
    `Workspace: ${payload.workspaceName} (${payload.workspaceSlug})  |  Operator: ${payload.generatedByName}  |  Currency: ${payload.currency}`,
    margin,
    y
  );
  y += 5;

  doc.text(`Scope: ${payload.filterSummary}`, margin, y);
  y += 8;

  if (isDemo) {
    doc.setFillColor(254, 243, 199); // amber-100
    doc.setDrawColor(217, 119, 6); // amber-600
    doc.setLineWidth(0.5);
    doc.roundedRect(margin, y, contentWidth, 12, 2, 2, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(146, 64, 14);
    doc.text(
      'VITTORE DEMO — DEMONSTRATION DATA — NOT REAL COMMERCIAL TRANSACTIONS',
      margin + 5,
      y + 7.5
    );
    y += 16;
  }

  const isIncomplete =
    Boolean(payload.completeness?.isPartial) ||
    payload.completeness?.isComplete === false;
  if (isIncomplete) {
    const warningText =
      payload.completeness?.warnings && payload.completeness.warnings.length > 0
        ? payload.completeness.warnings.join(' ')
        : 'One or more collections reached safety pagination limits before full retrieval completed.';
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    const warningLines = doc.splitTextToSize(warningText, contentWidth - 10);
    const boxHeight = Math.max(16, 10 + warningLines.length * 3.5);
    checkPageBreak(boxHeight + 4);
    doc.setFillColor(254, 242, 242); // red-50
    doc.setDrawColor(252, 165, 165); // red-300
    doc.setLineWidth(0.5);
    doc.roundedRect(margin, y, contentWidth, boxHeight, 2, 2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(153, 27, 27); // red-800
    doc.text('INCOMPLETE REPORT DATA WARNING (PARTIAL DATASET)', margin + 5, y + 6);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(127, 29, 29); // red-900
    doc.text(warningLines, margin + 5, y + 11);
    y += boxHeight + 6;
  }

  // --- EXECUTIVE SUMMARY CARD ---
  checkPageBreak(38);
  doc.setFillColor(248, 250, 252); // slate-50
  doc.setDrawColor(226, 232, 240); // slate-200
  doc.setLineWidth(0.4);
  doc.roundedRect(margin, y, contentWidth, 34, 2, 2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text('EXECUTIVE AUDIT SUMMARY', margin + 5, y + 7);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  const summaryLines = doc.splitTextToSize(payload.executiveSummary, contentWidth - 10);
  doc.text(summaryLines, margin + 5, y + 13);

  // Key KPI Pill Row inside summary
  const kpiY = y + 23;
  const colW = (contentWidth - 10) / 4;

  const kpis = [
    { label: 'Transactions', value: String(payload.counts.transactions) },
    {
      label: 'Total Volume',
      value: `${payload.currency} ${minorToMajorString(payload.financials.totalVolumeMinor, payload.currency)}`,
    },
    { label: 'Vault Files', value: String(payload.counts.evidenceFiles) },
    {
      label: 'Hash Health',
      value: `${payload.counts.integrityMatches} Match / ${payload.counts.integrityMismatches} Flagged`,
    },
  ];

  kpis.forEach((kpi, idx) => {
    const kpiX = margin + 5 + idx * colW;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(kpi.label, kpiX, kpiY);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(15, 23, 42);
    doc.text(kpi.value, kpiX, kpiY + 4.5);
  });

  y += 40;

  // --- SECTION: TRANSACTIONS INVENTORY ---
  if (payload.transactions.length > 0) {
    checkPageBreak(25);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`Transactions (${payload.transactions.length})`, margin, y);
    y += 5;

    // Table Header
    doc.setFillColor(241, 245, 249); // slate-100
    doc.rect(margin, y, contentWidth, 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('REFERENCE', margin + 2, y + 4.2);
    doc.text('DATE', margin + 28, y + 4.2);
    doc.text('COUNTERPARTY', margin + 48, y + 4.2);
    doc.text('PRODUCT / SERVICE', margin + 92, y + 4.2);
    doc.text('STATUS', margin + 135, y + 4.2);
    doc.text('AMOUNT', pageWidth - margin - 2, y + 4.2, { align: 'right' });
    y += 7;

    payload.transactions.slice(0, 40).forEach((tx, idx) => {
      checkPageBreak(12);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y - 1, contentWidth, 8, 'F');
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7.5);
      doc.setTextColor(15, 23, 42);
      doc.text(tx.reference, margin + 2, y + 3.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(71, 85, 105);
      doc.text(tx.orderDate, margin + 28, y + 3.5);

      const customer = doc.splitTextToSize(tx.customerName || 'N/A', 42);
      doc.text(customer[0] ?? 'N/A', margin + 48, y + 3.5);

      const prod = doc.splitTextToSize(tx.productOrService || 'N/A', 40);
      doc.text(prod[0] ?? 'N/A', margin + 92, y + 3.5);

      const statusDesc = `${tx.transactionStatus} | ${tx.paymentStatus}`;
      doc.text(statusDesc, margin + 135, y + 3.5);

      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        `${tx.currency} ${minorToMajorString(tx.totalAmountMinor, tx.currency)}`,
        pageWidth - margin - 2,
        y + 3.5,
        { align: 'right' }
      );

      // Sub-line details if missing evidence or complaints
      if (tx.missingProof.length > 0 || tx.complaints.length > 0) {
        y += 4;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(6.5);
        if (tx.missingProof.length > 0) {
          doc.setTextColor(194, 65, 12); // amber-700
          doc.text(`[Missing Proof: ${tx.missingProof.join(', ')}]`, margin + 4, y + 2.5);
        }
        if (tx.complaints.length > 0) {
          doc.setTextColor(185, 28, 28); // red-700
          doc.text(
            `[Complaints: ${tx.complaints.map((c) => `${c.reference} (${c.severity})`).join(', ')}]`,
            margin + 90,
            y + 2.5
          );
        }
      }

      y += 6.5;
    });

    if (payload.transactions.length > 40) {
      y += 2;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Showing 40 of ${payload.transactions.length} transactions. Export full CSV for complete itemization.`,
        margin + 2,
        y
      );
      y += 6;
    }

    y += 5;
  }

  // --- SECTION: EVIDENCE INVENTORY & SHA-256 HASHES ---
  if (payload.evidenceInventory.length > 0) {
    checkPageBreak(25);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`Evidence Vault Inventory (${payload.evidenceInventory.length})`, margin, y);
    y += 5;

    // Table Header
    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('FILE NAME', margin + 2, y + 4.2);
    doc.text('CATEGORY', margin + 50, y + 4.2);
    doc.text('REVIEW', margin + 80, y + 4.2);
    doc.text('SHA-256 DIGEST (FIRST 24 CHARS)', margin + 110, y + 4.2);
    doc.text('INTEGRITY', pageWidth - margin - 2, y + 4.2, { align: 'right' });
    y += 7;

    payload.evidenceInventory.slice(0, 35).forEach((ev, idx) => {
      checkPageBreak(9);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y - 1, contentWidth, 6.5, 'F');
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      const originTag = ev.isRedactedDerivative
        ? `[REDACTED v${ev.redactionVersion ?? 1}] `
        : '[ORIG] ';
      const nameParts = doc.splitTextToSize(`${originTag}${ev.fileName}`, 46);
      doc.text(nameParts[0] ?? `${originTag}${ev.fileName}`, margin + 2, y + 3.5);

      doc.setTextColor(71, 85, 105);
      doc.text(ev.category.replace(/_/g, ' '), margin + 50, y + 3.5);
      doc.text(ev.reviewStatus.replace(/_/g, ' '), margin + 80, y + 3.5);

      doc.setFont('courier', 'normal');
      doc.setFontSize(6.5);
      const hashShort = ev.sha256 ? `${ev.sha256.slice(0, 24)}...` : 'NONE_RECORDED';
      doc.text(hashShort, margin + 110, y + 3.5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(6.5);
      if (ev.integrityStatus === 'hash_matches' || ev.integrityStatus === 'verified') {
        doc.setTextColor(22, 101, 52); // green-800
        doc.text('MATCH', pageWidth - margin - 2, y + 3.5, { align: 'right' });
      } else if (ev.integrityStatus === 'hash_mismatch' || ev.integrityStatus === 'unverified') {
        doc.setTextColor(185, 28, 28); // red-700
        doc.text('MISMATCH', pageWidth - margin - 2, y + 3.5, { align: 'right' });
      } else {
        doc.setTextColor(100, 116, 139);
        doc.text('UNCHECKED', pageWidth - margin - 2, y + 3.5, { align: 'right' });
      }

      y += 6;
    });

    if (payload.evidenceInventory.length > 35) {
      y += 2;
      doc.setFont('helvetica', 'italic');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `Showing 35 of ${payload.evidenceInventory.length} evidence items. Full list and hashes available in CSV export.`,
        margin + 2,
        y
      );
      y += 6;
    }

    y += 5;
  }

  // --- SECTION: COMPLAINTS & DISPUTES ---
  if (payload.complaints.length > 0) {
    checkPageBreak(25);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(15, 23, 42);
    doc.text(`Customer Complaints & Claims (${payload.complaints.length})`, margin, y);
    y += 5;

    doc.setFillColor(241, 245, 249);
    doc.rect(margin, y, contentWidth, 6, 'F');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(51, 65, 85);
    doc.text('COMPLAINT ID', margin + 2, y + 4.2);
    doc.text('TX REF', margin + 30, y + 4.2);
    doc.text('CUSTOMER / REASON', margin + 60, y + 4.2);
    doc.text('SEVERITY', margin + 120, y + 4.2);
    doc.text('STATUS', margin + 145, y + 4.2);
    doc.text('DISPUTED', pageWidth - margin - 2, y + 4.2, { align: 'right' });
    y += 7;

    payload.complaints.slice(0, 20).forEach((c, idx) => {
      checkPageBreak(9);
      if (idx % 2 === 1) {
        doc.setFillColor(248, 250, 252);
        doc.rect(margin, y - 1, contentWidth, 6.5, 'F');
      }

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(15, 23, 42);
      doc.text(c.reference, margin + 2, y + 3.5);

      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      doc.text(c.transactionRef, margin + 30, y + 3.5);

      const reasonShort = doc.splitTextToSize(`${c.customerName}: ${c.reason}`, 58);
      doc.text(reasonShort[0] ?? c.reason, margin + 60, y + 3.5);

      doc.setFont('helvetica', 'bold');
      doc.text(c.severity.toUpperCase(), margin + 120, y + 3.5);

      doc.setFont('helvetica', 'normal');
      doc.text(c.status, margin + 145, y + 3.5);

      doc.setFont('helvetica', 'bold');
      doc.text(
        `${payload.currency} ${minorToMajorString(c.disputedAmountMinor, payload.currency)}`,
        pageWidth - margin - 2,
        y + 3.5,
        { align: 'right' }
      );

      y += 6;
    });

    y += 6;
  }

  // --- SECTION: LIMITATIONS & AUDIT DISCLAIMERS ---
  checkPageBreak(40);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9.5);
  doc.setTextColor(30, 41, 59);
  doc.text('AUDIT ASSURANCES, LIMITATIONS & LEGAL DISCLAIMERS', margin, y);
  y += 4;

  doc.setDrawColor(226, 232, 240);
  doc.line(margin, y, pageWidth - margin, y);
  y += 4;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7);
  doc.setTextColor(100, 116, 139);

  payload.limitations.forEach((item) => {
    checkPageBreak(10);
    const lines = doc.splitTextToSize(`• ${item}`, contentWidth - 4);
    doc.text(lines, margin + 2, y);
    y += lines.length * 3 + 2;
  });

  // --- FOOTERS ON ALL PAGES ---
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.3);
    doc.line(margin, pageHeight - 12, pageWidth - margin, pageHeight - 12);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(148, 163, 184);
    doc.text(
      `${isDemo ? 'VITTORE DEMO — NOT REAL COMMERCIAL DATA' : 'CONFIDENTIAL'}  |  ${payload.workspaceName}  |  Report ID: ${payload.reportNumber}`,
      margin,
      pageHeight - 7
    );
    doc.text(
      `Page ${i} of ${totalPages}`,
      pageWidth - margin,
      pageHeight - 7,
      { align: 'right' }
    );
  }

  return doc;
}

export async function downloadReportPdf(payload: ReportDataPayload): Promise<void> {
  const doc = await generateReportPdf(payload);
  const safeFilename = `${payload.reportNumber.toLowerCase()}_${payload.reportType}_${new Date()
    .toISOString()
    .slice(0, 10)}.pdf`;
  doc.save(safeFilename);
}
