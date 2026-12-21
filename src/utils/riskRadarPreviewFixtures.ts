import type { RiskFindingReviewAction, RiskRadarFinding, RiskRadarScanResult } from '../types/riskRadar';
import type { TransactionRecord } from '../types/transaction';
import type { EvidenceRecord } from '../types/evidence';
import type { ComplaintRecord } from '../types/intelligence';
import { mergeReviewHistory, type RiskRadarPersistenceAdapter } from '../services/intelligence/riskRadarService';
import { buildDeterministicFindingId } from './riskRadarRules';

/**
 * ISOLATED DEVELOPMENT / PREVIEW SYNTHETIC FIXTURES
 *
 * Strictly reserved for the isolated AI Studio dev preview route (/__dev/feature-i-preview)
 * and unit/integration tests. Never imported by production workspace services or /app/risk-radar.
 */
export function buildSyntheticRiskRadarPreviewFixtures(workspaceId = 'ws_dev_preview_feature_i'): {
  findings: RiskRadarFinding[];
  scanResult: RiskRadarScanResult;
  transactions: TransactionRecord[];
  evidenceList: EvidenceRecord[];
  complaints: ComplaintRecord[];
} {
  const now = new Date();
  const hoursAgo = (h: number) => new Date(now.getTime() - h * 3600000).toISOString();

  const syntheticFindings: RiskRadarFinding[] = [
    {
      id: buildDeterministicFindingId('RULE-DUP-PAY-01', 'RULE-DUP-PAY-01:tx_demo_01,tx_demo_02::'),
      workspaceId,
      fingerprint: 'RULE-DUP-PAY-01:tx_demo_01,tx_demo_02::',
      category: 'duplicate_payment',
      ruleId: 'RULE-DUP-PAY-01',
      ruleVersion: '1.1.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Reused Payment Reference across 2 Transactions',
      explanation:
        'Transactions TX-2026-0881 and TX-2026-0882 share identical authoritative payment gateway reference "ch_3N8eX92eZvKYlo2C1gP4bKqZ" (matching amounts and currency). Verify settlement logs to rule out double-billing.',
      triggerCondition: 'paymentReference "ch_3N8eX92eZvKYlo2C1gP4bKqZ" appears on 2 distinct transaction records.',
      investigationGuidance:
        'Cross-check Stripe settlement batch logs to confirm whether cardholder was charged twice. Void or refund the duplicate transaction if verified.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_01',
          reference: 'TX-2026-0881',
          label: 'Transaction TX-2026-0881 (Apex Industrial)',
          fieldMatches: {
            paymentReference: 'ch_3N8eX92eZvKYlo2C1gP4bKqZ',
            totalAmount: '$4,250.00 USD',
            orderDate: '2026-03-08'
          }
        },
        {
          type: 'transaction',
          id: 'tx_demo_02',
          reference: 'TX-2026-0882',
          label: 'Transaction TX-2026-0882 (Apex Industrial)',
          fieldMatches: {
            paymentReference: 'ch_3N8eX92eZvKYlo2C1gP4bKqZ',
            totalAmount: '$4,250.00 USD',
            orderDate: '2026-03-08'
          }
        }
      ],
      transactionIds: ['tx_demo_01', 'tx_demo_02'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: hoursAgo(2),
      firstObservedAt: hoursAgo(2),
      lastObservedAt: hoursAgo(2),
      version: 0,
      reviewHistory: []
    },
    {
      id: buildDeterministicFindingId('RULE-REF-02', 'RULE-REF-02:tx_demo_03:ev_demo_refund:'),
      workspaceId,
      fingerprint: 'RULE-REF-02:tx_demo_03:ev_demo_refund:',
      category: 'unusual_refund',
      ruleId: 'RULE-REF-02',
      ruleVersion: '1.1.0',
      severity: 'critical',
      confidence: 'strong_evidence',
      status: 'under_review',
      title: 'Refund Proof Amount Exceeds Order Total (TX-2026-0740)',
      explanation:
        'Evidence document "Credit_Note_CN902.pdf" specifies a refund amount of $1,850.00 USD, which exceeds the total original transaction order value ($1,200.00 USD) by $650.00 USD.',
      triggerCondition: 'refundEvidence.amountMinor (185000) > transaction.totalAmountMinor (120000) [USD]',
      investigationGuidance:
        'Review accounting ledger to determine if the credit note mistakenly aggregated multiple transactions or if an overpayment refund was processed.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_03',
          reference: 'TX-2026-0740',
          label: 'Transaction TX-2026-0740 (Vertex Logistics)',
          fieldMatches: {
            totalAmount: '$1,200.00 USD',
            currency: 'USD',
            paymentStatus: 'refunded'
          }
        },
        {
          type: 'evidence',
          id: 'ev_demo_refund',
          reference: 'Credit_Note_CN902.pdf',
          label: 'Credit Note #CN902',
          fieldMatches: {
            extractedAmount: '$1,850.00 USD',
            category: 'refund_proof'
          }
        }
      ],
      transactionIds: ['tx_demo_03'],
      evidenceIds: ['ev_demo_refund'],
      complaintIds: [],
      detectedAt: hoursAgo(6),
      firstObservedAt: hoursAgo(6),
      lastObservedAt: hoursAgo(1),
      version: 1,
      reviewedBy: 'usr_sarah_lead',
      reviewerName: 'Sarah Jenkins (Finance Lead)',
      reviewedAt: hoursAgo(1),
      reviewNotes: 'Flagged to billing team; credit note may combine shipping compensation.',
      reviewHistory: [
        {
          id: 'rev_demo_01',
          action: 'mark_under_review',
          reviewerUid: 'usr_sarah_lead',
          reviewerName: 'Sarah Jenkins (Finance Lead)',
          previousStatus: 'open',
          nextStatus: 'under_review',
          notes: 'Flagged to billing team; credit note may combine shipping compensation.',
          timestamp: hoursAgo(1)
        }
      ]
    },
    {
      id: buildDeterministicFindingId('RULE-DELIV-01', 'RULE-DELIV-01:tx_demo_04::'),
      workspaceId,
      fingerprint: 'RULE-DELIV-01:tx_demo_04::',
      category: 'delivery_failure',
      ruleId: 'RULE-DELIV-01',
      ruleVersion: '1.0.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Contradictory Delivery Failure on TX-2026-0612',
      explanation:
        'Transaction TX-2026-0612 is marked as completed in business records, but courier logistics status indicates "failed" with tracking number 1Z9999999999999999.',
      triggerCondition: 'deliveryStatus == "failed" && transactionStatus == "completed"',
      investigationGuidance:
        'Check whether parcel was re-dispatched under a new tracking identifier or if order should be marked undelivered/refunded.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_04',
          reference: 'TX-2026-0612',
          label: 'Transaction TX-2026-0612 (Solaris Medical)',
          fieldMatches: {
            transactionStatus: 'completed',
            deliveryStatus: 'failed',
            courierTrackingNumber: '1Z9999999999999999'
          }
        }
      ],
      transactionIds: ['tx_demo_04'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: hoursAgo(12),
      firstObservedAt: hoursAgo(12),
      lastObservedAt: hoursAgo(12),
      version: 0,
      reviewHistory: []
    },
    {
      id: buildDeterministicFindingId('RULE-AMT-01', 'RULE-AMT-01:tx_demo_05:ev_demo_inv:'),
      workspaceId,
      fingerprint: 'RULE-AMT-01:tx_demo_05:ev_demo_inv:',
      category: 'amount_inconsistency',
      ruleId: 'RULE-AMT-01',
      ruleVersion: '1.1.0',
      severity: 'medium',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Amount Mismatch between Order & invoice (TX-2026-0519)',
      explanation:
        'Transaction TX-2026-0519 is recorded at $890.00 USD, but uploaded verified invoice "Invoice_INV-8831.pdf" has a total of $1,450.00 USD (difference of $560.00 USD).',
      triggerCondition: 'evidence.amountMinor (145000) != transaction.totalAmountMinor (89000) [USD]',
      investigationGuidance:
        'Verify whether transaction represents a partial milestone payment or if the attached invoice belongs to an expanded statement of work.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_05',
          reference: 'TX-2026-0519',
          label: 'Transaction TX-2026-0519 (Beacon BioTech)',
          fieldMatches: {
            recordedAmount: '$890.00 USD',
            paymentStatus: 'paid'
          }
        },
        {
          type: 'evidence',
          id: 'ev_demo_inv',
          reference: 'Invoice_INV-8831.pdf',
          label: 'Invoice #INV-8831',
          fieldMatches: {
            extractedAmount: '$1,450.00 USD',
            category: 'invoice'
          }
        }
      ],
      transactionIds: ['tx_demo_05'],
      evidenceIds: ['ev_demo_inv'],
      complaintIds: [],
      detectedAt: hoursAgo(18),
      firstObservedAt: hoursAgo(18),
      lastObservedAt: hoursAgo(18),
      version: 0,
      reviewHistory: []
    },
    {
      id: buildDeterministicFindingId('RULE-LIFE-01', 'RULE-LIFE-01:tx_demo_06::'),
      workspaceId,
      fingerprint: 'RULE-LIFE-01:tx_demo_06::',
      category: 'lifecycle_anomaly',
      ruleId: 'RULE-LIFE-01',
      ruleVersion: '1.0.0',
      severity: 'critical',
      confidence: 'strong_evidence',
      status: 'confirmed_anomaly',
      title: 'Completed Transaction with Failed Payment (TX-2026-0410)',
      explanation:
        'Transaction TX-2026-0410 lifecycle is flagged "completed" and goods marked dispatched, yet payment gateway settlement status remains "failed". Products were released without confirmed payment.',
      triggerCondition: 'transactionStatus == "completed" && paymentStatus == "failed"',
      investigationGuidance:
        'Urgent: Contact customer to recover payment or notify logistics to intercept shipment if still in transit.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_06',
          reference: 'TX-2026-0410',
          label: 'Transaction TX-2026-0410 (Hyperion Systems)',
          fieldMatches: {
            transactionStatus: 'completed',
            paymentStatus: 'failed',
            totalAmount: '$6,800.00 USD'
          }
        }
      ],
      transactionIds: ['tx_demo_06'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: hoursAgo(24),
      firstObservedAt: hoursAgo(24),
      lastObservedAt: hoursAgo(5),
      version: 1,
      reviewedBy: 'usr_marcus_director',
      reviewerName: 'Marcus Vance (Operations Director)',
      reviewedAt: hoursAgo(5),
      reviewNotes: 'Confirmed anomaly. Warehouse dispatched on verbal override before webhook reconciled.',
      reviewHistory: [
        {
          id: 'rev_demo_02',
          action: 'confirm_anomaly',
          reviewerUid: 'usr_marcus_director',
          reviewerName: 'Marcus Vance (Operations Director)',
          previousStatus: 'open',
          nextStatus: 'confirmed_anomaly',
          notes: 'Confirmed anomaly. Warehouse dispatched on verbal override before webhook reconciled.',
          timestamp: hoursAgo(5)
        }
      ]
    },
    {
      id: buildDeterministicFindingId('RULE-CMP-02', 'RULE-CMP-02:tx_demo_07::cmp_demo_01'),
      workspaceId,
      fingerprint: 'RULE-CMP-02:tx_demo_07::cmp_demo_01',
      category: 'complaint_pattern',
      ruleId: 'RULE-CMP-02',
      ruleVersion: '1.0.0',
      severity: 'high',
      confidence: 'strong_evidence',
      status: 'open',
      title: 'Customer Non-Delivery Claim on Marked "Delivered" Order (TX-2026-0305)',
      explanation:
        'Transaction TX-2026-0305 has deliveryStatus "delivered", but open high-priority customer complaint #CMP-0199 reports parcel never arrived.',
      triggerCondition: 'transaction.deliveryStatus == "delivered" && openComplaint.category == "delivery_issue"',
      investigationGuidance:
        'Check delivery signature and GPS delivery snapshot from carrier portal to defend or resolve the dispute.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_07',
          reference: 'TX-2026-0305',
          label: 'Transaction TX-2026-0305 (Sterling & Croft)',
          fieldMatches: {
            deliveryStatus: 'delivered',
            customerName: 'Sterling & Croft'
          }
        },
        {
          type: 'complaint',
          id: 'cmp_demo_01',
          reference: 'CMP-0199',
          label: 'Complaint CMP-0199 (Missing Shipment)',
          fieldMatches: {
            category: 'delivery_issue',
            priority: 'high',
            status: 'open'
          }
        }
      ],
      transactionIds: ['tx_demo_07'],
      evidenceIds: [],
      complaintIds: ['cmp_demo_01'],
      detectedAt: hoursAgo(30),
      firstObservedAt: hoursAgo(30),
      lastObservedAt: hoursAgo(30),
      version: 0,
      reviewHistory: []
    },
    {
      id: buildDeterministicFindingId('RULE-BASE-01', 'RULE-BASE-01:tx_demo_08::'),
      workspaceId,
      fingerprint: 'RULE-BASE-01:tx_demo_08::',
      category: 'historical_baseline',
      ruleId: 'RULE-BASE-01',
      ruleVersion: '1.1.0',
      severity: 'medium',
      confidence: 'moderate_evidence',
      status: 'acknowledged',
      title: 'Unusual Order Value Spike (TX-2026-0210)',
      explanation:
        'Transaction TX-2026-0210 value of $14,800.00 USD substantially exceeds the leave-one-out USD baseline (peer mean: 450.00 USD, sample std dev: 310.00 USD across 27 other USD orders).',
      triggerCondition: 'amount ($14,800.00 USD) > max(leave-one-out mean + 2.5s = 1225.00 USD, 3x mean = 1350.00 USD)',
      investigationGuidance:
        'Confirm enterprise master service agreement and ensure signed work orders accompany this outsized transaction.',
      supportingRecords: [
        {
          type: 'transaction',
          id: 'tx_demo_08',
          reference: 'TX-2026-0210',
          label: 'Transaction TX-2026-0210 (Global Dynamics)',
          fieldMatches: {
            totalAmount: 14800,
            currency: 'USD',
            historicalPeerMean: 450,
            sampleStdDev: 310,
            peerSampleSize: 27
          }
        }
      ],
      transactionIds: ['tx_demo_08'],
      evidenceIds: [],
      complaintIds: [],
      detectedAt: hoursAgo(48),
      firstObservedAt: hoursAgo(48),
      lastObservedAt: hoursAgo(10),
      baselineInfo: {
        metricName: 'Average Order Value (Leave-One-Out)',
        currency: 'USD',
        sampleSize: 27,
        comparisonWindow: '27 peer USD orders (28 total)',
        baselineValue: 450,
        observedValue: 14800,
        standardDeviation: 310,
        thresholdValue: 1350,
        exclusionApplied: true,
        explanation: 'Observed 14800.00 USD is 32.9x the leave-one-out USD mean (450.00 USD, s=310.00 USD).'
      },
      version: 1,
      reviewedBy: 'usr_sarah_lead',
      reviewerName: 'Sarah Jenkins (Finance Lead)',
      reviewedAt: hoursAgo(10),
      reviewNotes: 'Customer signed quarterly enterprise volume agreement; verified legitimate spike.',
      reviewHistory: [
        {
          id: 'rev_demo_03',
          action: 'acknowledge',
          reviewerUid: 'usr_sarah_lead',
          reviewerName: 'Sarah Jenkins (Finance Lead)',
          previousStatus: 'open',
          nextStatus: 'acknowledged',
          notes: 'Customer signed quarterly enterprise volume agreement; verified legitimate spike.',
          timestamp: hoursAgo(10)
        }
      ]
    }
  ];

  const activeCount = syntheticFindings.filter(
    (f) =>
      f.status === 'open' ||
      f.status === 'acknowledged' ||
      f.status === 'under_review' ||
      f.status === 'confirmed_anomaly'
  ).length;

  const scanResult: RiskRadarScanResult = {
    scanId: `scan_preview_${Date.now()}`,
    workspaceId,
    scannedAt: now.toISOString(),
    transactionsScanned: 28,
    evidenceScanned: 42,
    complaintsScanned: 6,
    findingsDetected: syntheticFindings.length,
    activeFindingsCount: activeCount,
    criticalHighCount: 6,
    underReviewCount: 1,
    resolvedCount: 0,
    scanDurationMs: 42,
    status: 'complete',
    pagesFetched: 1,
    cursorState: {
      transactionsCursor: null,
      evidenceCursor: null,
      complaintsCursor: null,
      findingsCursor: null,
      hasMore: false
    },
    findings: syntheticFindings
  };

  return {
    findings: syntheticFindings,
    scanResult,
    transactions: [],
    evidenceList: [],
    complaints: []
  };
}

/**
 * In-memory persistence adapter scoped strictly to preview / test workspaces.
 * Never touches Firestore or production memory caches.
 */
export function createPreviewMemoryPersistenceAdapter(
  workspaceId: string
): RiskRadarPersistenceAdapter {
  const seeded = buildSyntheticRiskRadarPreviewFixtures(workspaceId);
  const findingsStore = new Map<string, RiskRadarFinding>(
    seeded.findings.map((f) => [
      f.id,
      structuredClone({
        ...f,
        lastReviewEventId: f.lastReviewEventId ?? null
      })
    ])
  );
  const reviewEventsStore = new Map<string, RiskFindingReviewAction[]>();
  for (const finding of seeded.findings) {
    if (finding.reviewHistory.length > 0) {
      reviewEventsStore.set(finding.id, structuredClone(finding.reviewHistory));
      const stored = findingsStore.get(finding.id);
      if (stored) {
        stored.reviewHistory = [];
      }
    }
  }
  let lastScan: RiskRadarScanResult | null = structuredClone(seeded.scanResult);

  return {
    isAuthenticated: () => false,
    fetchCollectionPage: async <T extends { id: string }>({
      collectionName,
      cursor,
      pageSize
    }: {
      workspaceId: string;
      collectionName: 'transactions' | 'evidence' | 'complaints' | 'riskFindings';
      cursor: string | null;
      pageSize: number;
    }) => {
      const source =
        collectionName === 'riskFindings'
          ? (Array.from(findingsStore.values()).map((f) => ({
              ...f,
              reviewHistory: mergeReviewHistory(f.reviewHistory, reviewEventsStore.get(f.id) || [])
            })) as unknown as T[])
          : ([] as T[]);
      const sorted = [...source].sort((a, b) => a.id.localeCompare(b.id));
      const startIdx = cursor ? sorted.findIndex((item) => item.id > cursor) : 0;
      const sliceStart = startIdx === -1 ? sorted.length : startIdx;
      const page = sorted.slice(sliceStart, sliceStart + pageSize);
      const hasMore = sliceStart + pageSize < sorted.length;
      return {
        items: page.map((item) => structuredClone(item)),
        nextCursor: hasMore && page.length > 0 ? page[page.length - 1].id : null,
        hasMore
      };
    },
    fetchFindingReviewEvents: async ({ findingId }) =>
      structuredClone(reviewEventsStore.get(findingId) || []),
    fetchLastScan: async () => (lastScan ? structuredClone(lastScan) : null),
    saveScanFindings: async ({ findings }) => {
      for (const f of findings) {
        if (!findingsStore.has(f.id)) {
          findingsStore.set(
            f.id,
            structuredClone({
              ...f,
              lastReviewEventId: f.lastReviewEventId ?? null,
              reviewHistory: []
            })
          );
        }
      }
    },
    saveScanRecord: async ({ scanResult }) => {
      lastScan = structuredClone(scanResult);
    },
    applyReviewTransaction: async ({
      findingId,
      user,
      action,
      notes,
      expectedStatus,
      expectedVersion,
      validateTransition,
      buildReviewEntry
    }) => {
      const existing = findingsStore.get(findingId);
      if (!existing) {
        throw new Error(`Finding with ID "${findingId}" was not found.`);
      }
      if (expectedStatus && existing.status !== expectedStatus) {
        throw new Error(
          `Concurrent modification detected: Finding status changed to "${existing.status}". Refresh and retry.`
        );
      }
      if (typeof expectedVersion === 'number' && (existing.version ?? 0) !== expectedVersion) {
        throw new Error(
          'Concurrent modification detected: Finding was updated by another reviewer. Refresh and retry.'
        );
      }
      const nextStatus = validateTransition(existing.status, action);
      const nextVersion = (existing.version ?? 0) + 1;
      const reviewEntry = buildReviewEntry(existing.status, nextStatus, nextVersion);
      const existingEvents = reviewEventsStore.get(findingId) || [];
      if (existingEvents.some((e) => e.id === reviewEntry.id)) {
        throw new Error(`Duplicate review event ID "${reviewEntry.id}" rejected.`);
      }
      reviewEventsStore.set(findingId, [...existingEvents, structuredClone(reviewEntry)]);

      const updated: RiskRadarFinding = {
        ...existing,
        status: nextStatus,
        version: nextVersion,
        reviewedBy: user.uid,
        reviewerName: user.displayName || 'Reviewer',
        reviewedAt: reviewEntry.timestamp,
        reviewNotes: notes?.trim() || existing.reviewNotes || null,
        lastReviewEventId: reviewEntry.id,
        // Keep legacy parent array untouched/frozen on stored doc
        reviewHistory: existing.reviewHistory
      };
      findingsStore.set(findingId, updated);
      return structuredClone({
        ...updated,
        reviewHistory: mergeReviewHistory(
          updated.reviewHistory,
          reviewEventsStore.get(findingId) || []
        )
      });
    }
  };
}
