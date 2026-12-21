import type { ChecklistItemRecord, EvidenceRecord } from '../types/evidence';
import type {
  ComplaintRecord,
  EvidenceRelationshipRecord,
  TimelineCategory,
  TimelineEvent,
} from '../types/intelligence';
import type { TransactionRecord, WorkspaceActivityEvent } from '../types/transaction';

function toTimestampMs(iso: string | null | undefined): number {
  if (!iso) return 0;
  // Handle YYYY-MM-DD explicit date strings consistently in UTC
  const normalized = /^\d{4}-\d{2}-\d{2}$/.test(iso) ? `${iso}T00:00:00.000Z` : iso;
  const parsed = Date.parse(normalized);
  return Number.isNaN(parsed) ? 0 : parsed;
}

function classifyActivityCategory(eventType: string): TimelineCategory {
  if (eventType.startsWith('transaction.')) return 'transaction';
  if (eventType.startsWith('evidence_')) return 'evidence';
  if (eventType.startsWith('checklist_')) return 'checklist';
  if (eventType.startsWith('complaint_')) return 'complaint';
  return 'activity';
}

export function buildTransactionTimelineEvents(params: {
  transaction: TransactionRecord | null;
  activityEvents: WorkspaceActivityEvent[];
  linkedEvidence: EvidenceRecord[];
  checklistItems: ChecklistItemRecord[];
  complaints: ComplaintRecord[];
  relationships?: EvidenceRelationshipRecord[];
}): TimelineEvent[] {
  const {
    transaction,
    activityEvents,
    linkedEvidence,
    checklistItems,
    complaints,
    relationships = [],
  } = params;

  if (!transaction) return [];

  const events: TimelineEvent[] = [];

  // 1. Transaction commercial order date (explicitly recorded occurredAt) vs creation/update times
  events.push({
    eventId: `tx_record_${transaction.id}`,
    workspaceId: transaction.workspaceId,
    transactionId: transaction.id,
    eventType: 'transaction.recorded',
    category: 'transaction',
    title: `Transaction ${transaction.transactionReference} recorded`,
    description: `${transaction.customerName} · ${transaction.productOrService} (Payment: ${transaction.paymentStatus.replace('_', ' ')}, Delivery: ${transaction.deliveryStatus.replace('_', ' ')})`,
    occurredAt: transaction.orderDate || null,
    recordedAt: transaction.createdAt,
    modifiedAt: transaction.updatedAt !== transaction.createdAt ? transaction.updatedAt : null,
    actorId: transaction.createdBy,
    actorName: null,
    sourceType: 'transaction',
    sourceId: transaction.id,
    visibility: 'workspace',
    metadata: {
      paymentStatus: transaction.paymentStatus,
      deliveryStatus: transaction.deliveryStatus,
      transactionStatus: transaction.transactionStatus,
    },
  });

  // 2. Recorded immutable WorkspaceActivityEvents scoped to this transaction
  for (const act of activityEvents) {
    if (act.transactionId && act.transactionId !== transaction.id) continue;
    const lowerSummary = act.summary.toLowerCase();
    let category = classifyActivityCategory(act.eventType);
    if (act.eventType === 'transaction.status_changed') {
      if (lowerSummary.includes('paid') || lowerSummary.includes('refund')) {
        category = 'payment';
      } else if (lowerSummary.includes('shipped') || lowerSummary.includes('delivered')) {
        category = 'delivery';
      }
    }

    events.push({
      eventId: `act_${act.id}`,
      workspaceId: transaction.workspaceId,
      transactionId: transaction.id,
      eventType: act.eventType,
      category,
      title: act.summary,
      description: `Recorded workspace event (${act.eventType})`,
      occurredAt: null, // Activity events carry authoritative server recordedAt timestamp
      recordedAt: act.createdAt,
      modifiedAt: null,
      actorId: act.actorUid,
      actorName: act.actorName,
      sourceType: 'activity',
      sourceId: act.id,
      visibility: 'workspace',
    });
  }

  // 3. Linked Evidence records (never infer document occurredAt from upload date!)
  for (const ev of linkedEvidence) {
    const isPaymentDoc = ev.category === 'payment_proof' || ev.category === 'refund_proof';
    const isDeliveryDoc = ev.category === 'waybill' || ev.category === 'delivery_confirmation';
    const category: TimelineCategory = isPaymentDoc
      ? 'payment'
      : isDeliveryDoc
        ? 'delivery'
        : 'evidence';

    events.push({
      eventId: `ev_rec_${ev.id}`,
      workspaceId: transaction.workspaceId,
      transactionId: transaction.id,
      eventType: `evidence.state.${ev.category}`,
      category,
      title: `Evidence file: ${ev.originalFileName}`,
      description: `${ev.category.replace('_', ' ')} · Review: ${ev.reviewStatus.replace('_', ' ')} · SHA-256: ${ev.integrityStatus.replace('_', ' ')}`,
      occurredAt: ev.documentDate ?? null,
      recordedAt: ev.uploadedAt,
      modifiedAt: ev.updatedAt !== ev.uploadedAt ? ev.updatedAt : null,
      actorId: ev.uploadedBy,
      actorName: ev.uploadedByName,
      sourceType: 'evidence',
      sourceId: ev.id,
      visibility: 'workspace',
      metadata: {
        category: ev.category,
        integrityStatus: ev.integrityStatus,
        isArchived: ev.isArchived,
      },
    });
  }

  // 4. Checklist completions (explicit completedAt when completed)
  for (const chk of checklistItems) {
    if (chk.status === 'completed' && chk.completedAt) {
      events.push({
        eventId: `chk_done_${chk.id}`,
        workspaceId: transaction.workspaceId,
        transactionId: transaction.id,
        eventType: 'checklist.item_completed',
        category: 'checklist',
        title: `Checklist completed: ${chk.title}`,
        description: `${chk.linkedEvidenceIds.length} attached evidence file(s) · ${chk.required ? 'Required' : 'Optional'}`,
        occurredAt: null,
        recordedAt: chk.completedAt,
        modifiedAt: chk.updatedAt !== chk.completedAt ? chk.updatedAt : null,
        actorId: chk.completedBy,
        actorName: null,
        sourceType: 'checklist',
        sourceId: chk.id,
        visibility: 'workspace',
      });
    }
  }

  // 5. Complaints linked to this transaction
  for (const cmp of complaints) {
    if (cmp.transactionId !== transaction.id) continue;
    events.push({
      eventId: `cmp_rec_${cmp.id}`,
      workspaceId: transaction.workspaceId,
      transactionId: transaction.id,
      eventType: `complaint.${cmp.status}`,
      category: 'complaint',
      title: `Complaint (${cmp.priority}): ${cmp.title}`,
      description: `Status: ${cmp.status.replace('_', ' ')} · Category: ${cmp.category.replace('_', ' ')}`,
      occurredAt: cmp.reportedAt || null,
      recordedAt: cmp.recordedAt,
      modifiedAt: cmp.updatedAt !== cmp.recordedAt ? cmp.updatedAt : null,
      actorId: cmp.createdBy,
      actorName: cmp.assignedToName ?? null,
      sourceType: 'complaint',
      sourceId: cmp.id,
      visibility: 'workspace',
      metadata: {
        status: cmp.status,
        priority: cmp.priority,
      },
    });
  }

  // 6. Confirmed/Suggested evidence relationships targeting this transaction
  for (const rel of relationships) {
    if (rel.targetType !== 'transaction' || rel.targetId !== transaction.id) continue;
    events.push({
      eventId: `rel_rec_${rel.id}`,
      workspaceId: transaction.workspaceId,
      transactionId: transaction.id,
      eventType: `relationship.${rel.relationshipStatus}`,
      category: 'evidence',
      title: `Evidence relationship (${rel.relationshipType.replace('_', ' ')})`,
      description: `Status: ${rel.relationshipStatus}${rel.notes ? ` · ${rel.notes}` : ''}`,
      occurredAt: null,
      recordedAt: rel.createdAt,
      modifiedAt: rel.updatedAt !== rel.createdAt ? rel.updatedAt : null,
      actorId: rel.createdBy,
      actorName: null,
      sourceType: 'relationship',
      sourceId: rel.id,
      visibility: 'workspace',
    });
  }

  return events.sort((a, b) => {
    const tA = toTimestampMs(a.recordedAt);
    const tB = toTimestampMs(b.recordedAt);
    if (tB !== tA) return tB - tA;
    return a.eventId.localeCompare(b.eventId);
  });
}

export function filterAndPaginateTimeline(params: {
  events: TimelineEvent[];
  category: TimelineCategory | 'all';
  limitCount: number;
  sortDirection?: 'desc' | 'asc';
}): { visibleEvents: TimelineEvent[]; hasMore: boolean; totalFiltered: number } {
  const filtered =
    params.category === 'all'
      ? params.events
      : params.events.filter((e) => e.category === params.category);

  const ordered =
    params.sortDirection === 'asc' ? [...filtered].reverse() : filtered;

  const bounded = ordered.slice(0, Math.max(1, params.limitCount));
  return {
    visibleEvents: bounded,
    hasMore: ordered.length > bounded.length,
    totalFiltered: ordered.length,
  };
}
