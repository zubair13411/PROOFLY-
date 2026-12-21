import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import type { ChecklistItemRecord, EvidenceRecord } from '../types/evidence.ts';
import type { ComplaintRecord } from '../types/intelligence.ts';
import type { TransactionRecord, WorkspaceActivityEvent } from '../types/transaction.ts';
import {
  buildTransactionTimelineEvents,
  filterAndPaginateTimeline,
} from './transactionTimeline.ts';

function makeTx(): TransactionRecord {
  return {
    id: 'tx_timeline_1',
    workspaceId: 'ws_alpha',
    transactionReference: 'PRF-2026-888',
    transactionCategory: 'physical_goods',
    customerName: 'Liam Chen',
    productOrService: 'Desk Lamp',
    quantity: 1,
    unitPriceMinor: 8900,
    totalAmountMinor: 8900,
    currency: 'USD',
    orderDate: '2026-10-01',
    paymentStatus: 'paid',
    deliveryStatus: 'delivered',
    transactionStatus: 'completed',
    isArchived: false,
    evidenceCount: 1,
    unresolvedComplaintCount: 1,
    createdBy: 'uid_owner',
    updatedBy: 'uid_owner',
    createdAt: '2026-10-02T10:00:00.000Z',
    updatedAt: '2026-10-05T12:00:00.000Z',
    archivedAt: null,
    archivedBy: null,
  };
}

describe('Transaction Timeline Engine', () => {
  it('distinguishes explicit occurredAt from recordedAt and never fabricates missing documentDate', () => {
    const tx = makeTx();
    const evWithoutDate: EvidenceRecord = {
      id: 'ev_nodate',
      workspaceId: 'ws_alpha',
      originalFileName: 'courier_slip.jpg',
      safeFileName: 'courier_slip.jpg',
      storagePath: 'workspaces/ws_alpha/evidence/ev_nodate/courier_slip.jpg',
      fileSizeBytes: 42000,
      contentType: 'image/jpeg',
      fileExtension: 'jpg',
      category: 'waybill',
      description: 'Waybill image',
      uploadedBy: 'uid_owner',
      uploadedByName: 'Owner',
      uploadedAt: '2026-10-04T08:00:00.000Z',
      updatedAt: '2026-10-04T08:00:00.000Z',
      updatedBy: 'uid_owner',
      transactionIds: ['tx_timeline_1'],
      primaryTransactionId: 'tx_timeline_1',
      reviewStatus: 'verified',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_recorded',
      sha256: 'c'.repeat(64),
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: '2026-10-04T08:00:00.000Z',
      lastIntegrityCheckAt: null,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    };

    const checklistDone: ChecklistItemRecord = {
      id: 'chk_1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_timeline_1',
      title: 'Courier Waybill',
      description: 'Waybill uploaded',
      required: true,
      category: 'waybill',
      status: 'completed',
      linkedEvidenceIds: ['ev_nodate'],
      createdAt: '2026-10-02T10:05:00.000Z',
      updatedAt: '2026-10-04T09:00:00.000Z',
      createdBy: 'uid_owner',
      completedAt: '2026-10-04T09:00:00.000Z',
      completedBy: 'uid_owner',
    };

    const complaint: ComplaintRecord = {
      id: 'cmp_1',
      complaintId: 'cmp_1',
      workspaceId: 'ws_alpha',
      transactionId: 'tx_timeline_1',
      title: 'Parcel arrived dented',
      description: 'Outer packaging crushed on arrival',
      category: 'delivery_issue',
      status: 'open',
      priority: 'high',
      reportedAt: '2026-10-06',
      recordedAt: '2026-10-06T14:00:00.000Z',
      assignedTo: null,
      linkedEvidenceIds: [],
      createdBy: 'uid_owner',
      updatedBy: 'uid_owner',
      createdAt: '2026-10-06T14:00:00.000Z',
      updatedAt: '2026-10-06T14:00:00.000Z',
      resolvedAt: null,
    };

    const acts: WorkspaceActivityEvent[] = [
      {
        id: 'act_1',
        workspaceId: 'ws_alpha',
        transactionId: 'tx_timeline_1',
        eventType: 'transaction.status_changed',
        summary: 'Marked payment status Paid',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        createdAt: '2026-10-03T11:00:00.000Z',
      },
    ];

    const timeline = buildTransactionTimelineEvents({
      transaction: tx,
      activityEvents: acts,
      linkedEvidence: [evWithoutDate],
      checklistItems: [checklistDone],
      complaints: [complaint],
    });

    assert.equal(timeline.length, 5);
    assert.equal(timeline[0].sourceType, 'complaint');
    assert.equal(timeline[0].occurredAt, '2026-10-06');

    const evEvent = timeline.find((e) => e.sourceId === 'ev_nodate');
    assert.ok(evEvent);
    assert.equal(evEvent.occurredAt, null);
    assert.equal(evEvent.recordedAt, '2026-10-04T08:00:00.000Z');
    assert.equal(evEvent.category, 'delivery');

    const txEvent = timeline.find((e) => e.sourceType === 'transaction');
    assert.ok(txEvent);
    assert.equal(txEvent.occurredAt, '2026-10-01');
    assert.equal(txEvent.modifiedAt, '2026-10-05T12:00:00.000Z');
  });

  it('filters by category and paginates chronologically without fabricating events', () => {
    const tx = makeTx();
    const acts: WorkspaceActivityEvent[] = [
      {
        id: 'a1',
        workspaceId: 'ws_alpha',
        transactionId: 'tx_timeline_1',
        eventType: 'transaction.status_changed',
        summary: 'Payment marked paid',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        createdAt: '2026-10-03T10:00:00.000Z',
      },
      {
        id: 'a2',
        workspaceId: 'ws_alpha',
        transactionId: 'tx_timeline_1',
        eventType: 'transaction.status_changed',
        summary: 'Order shipped via DHL',
        actorUid: 'uid_owner',
        actorName: 'Owner',
        createdAt: '2026-10-04T10:00:00.000Z',
      },
    ];

    const all = buildTransactionTimelineEvents({
      transaction: tx,
      activityEvents: acts,
      linkedEvidence: [],
      checklistItems: [],
      complaints: [],
    });

    const page1 = filterAndPaginateTimeline({
      events: all,
      category: 'all',
      limitCount: 2,
      sortDirection: 'desc',
    });
    assert.equal(page1.visibleEvents.length, 2);
    assert.equal(page1.hasMore, true);
    assert.equal(page1.totalFiltered, 3);

    const paymentOnly = filterAndPaginateTimeline({
      events: all,
      category: 'payment',
      limitCount: 10,
    });
    assert.equal(paymentOnly.totalFiltered, 1);
    assert.equal(paymentOnly.visibleEvents[0].sourceId, 'a1');
  });
});
