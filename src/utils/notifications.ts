import type { EvidenceRecord } from '../types/evidence';
import type { ComplaintRecord } from '../types/intelligence';
import type { TransactionRecord } from '../types/transaction';
import type { InvitationRecord } from '../types/admin';
import { computeTransactionAging } from './transactionLifecycle';

export type NotificationSeverity = 'critical' | 'high' | 'medium' | 'info';
export type NotificationCategory =
  | 'disputes'
  | 'integrity'
  | 'checklists'
  | 'evidence'
  | 'team';

export interface WorkspaceNotificationItem {
  id: string;
  category: NotificationCategory;
  severity: NotificationSeverity;
  title: string;
  description: string;
  timestamp: string;
  actionLabel: string;
  actionTo: string;
  recordRef?: string;
}

const SEVERITY_WEIGHT: Record<NotificationSeverity, number> = {
  critical: 4,
  high: 3,
  medium: 2,
  info: 1,
};

export interface MissingChecklistInput {
  transaction: TransactionRecord;
  missingRequiredCount: number;
  uninitialized: boolean;
}

export function buildWorkspaceNotifications(params: {
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  complaints: ComplaintRecord[];
  checklistGaps: MissingChecklistInput[];
  invitations: InvitationRecord[];
  nowMs?: number;
}): WorkspaceNotificationItem[] {
  const {
    transactions,
    evidence,
    complaints,
    checklistGaps,
    invitations,
    nowMs = Date.now(),
  } = params;

  const items: WorkspaceNotificationItem[] = [];

  // 1. SHA-256 hash mismatches (Critical)
  for (const ev of evidence) {
    if (ev.isArchived) continue;
    if (ev.integrityStatus === 'hash_mismatch') {
      items.push({
        id: `int_mismatch_${ev.id}`,
        category: 'integrity',
        severity: 'critical',
        title: `SHA-256 byte mismatch: ${ev.originalFileName}`,
        description:
          'Stored evidence bytes no longer match the SHA-256 baseline digest captured on upload. Inspect immediately before relying on this record.',
        timestamp: ev.lastIntegrityCheckAt || ev.updatedAt || ev.uploadedAt,
        actionLabel: 'Inspect Ledger',
        actionTo: '/app/integrity',
        recordRef: ev.originalFileName,
      });
    } else if (ev.reviewStatus === 'pending_review') {
      items.push({
        id: `ev_pending_${ev.id}`,
        category: 'evidence',
        severity: 'medium',
        title: `Evidence awaiting review: ${ev.originalFileName}`,
        description: `Uploaded by ${ev.uploadedByName} (${ev.category.replace(/_/g, ' ')}). Verify metadata and mark review status.`,
        timestamp: ev.uploadedAt,
        actionLabel: 'Review in Vault',
        actionTo: '/app/evidence',
        recordRef: ev.originalFileName,
      });
    }
  }

  // 2. Disputed transactions (Critical)
  for (const tx of transactions) {
    if (tx.isArchived) continue;
    if (tx.transactionStatus === 'disputed') {
      items.push({
        id: `tx_disputed_${tx.id}`,
        category: 'disputes',
        severity: 'critical',
        title: `Disputed transaction: ${tx.transactionReference}`,
        description: `${tx.customerName} · ${tx.productOrService}. Ensure required delivery, payment, and communication proofs are compiled.`,
        timestamp: tx.updatedAt || tx.createdAt,
        actionLabel: 'Open Transaction',
        actionTo: `/app/transactions/${tx.id}`,
        recordRef: tx.transactionReference,
      });
    }
  }

  // 2b. Operational aging deadlines (Warning / Overdue)
  for (const tx of transactions) {
    if (tx.isArchived) continue;
    const aging = computeTransactionAging(tx, nowMs);
    if (aging.status === 'overdue') {
      items.push({
        id: `tx_overdue_${tx.id}`,
        category: 'disputes',
        severity: 'critical',
        title: `Overdue transaction aging (${aging.ageDays}d): ${tx.transactionReference}`,
        description: `${tx.customerName} · ${tx.productOrService}. Active aging has exceeded 14 days without completion or resolution.`,
        timestamp: tx.updatedAt || tx.createdAt,
        actionLabel: 'Inspect Transaction',
        actionTo: `/app/transactions/${tx.id}`,
        recordRef: tx.transactionReference,
      });
    } else if (aging.status === 'warning') {
      items.push({
        id: `tx_warning_${tx.id}`,
        category: 'disputes',
        severity: 'high',
        title: `Transaction operational attention (${aging.ageDays}d): ${tx.transactionReference}`,
        description: `${tx.customerName} · ${tx.productOrService}. Active aging is between 7 and 13 days.`,
        timestamp: tx.updatedAt || tx.createdAt,
        actionLabel: 'Inspect Transaction',
        actionTo: `/app/transactions/${tx.id}`,
        recordRef: tx.transactionReference,
      });
    }
  }

  // 3. Unresolved complaints (High / Critical)
  for (const cmp of complaints) {
    if (cmp.status === 'resolved' || cmp.status === 'closed') continue;
    const severity: NotificationSeverity =
      cmp.priority === 'critical' || cmp.priority === 'high' ? 'critical' : 'high';
    items.push({
      id: `cmp_open_${cmp.id}`,
      category: 'disputes',
      severity,
      title: `Open complaint ${cmp.complaintId}: ${cmp.title}`,
      description: `${
        cmp.transactionReference ? `Linked to ${cmp.transactionReference}` : 'Unlinked complaint'
      } · Priority ${cmp.priority}.`,
      timestamp: cmp.updatedAt || cmp.createdAt,
      actionLabel: 'Review Complaint',
      actionTo: `/app/complaints?id=${encodeURIComponent(cmp.id)}`,
      recordRef: cmp.complaintId,
    });
  }

  // 4. Missing required checklist items (High / Critical)
  for (const gap of checklistGaps) {
    if (gap.transaction.isArchived || gap.transaction.transactionStatus === 'cancelled') continue;
    if (gap.missingRequiredCount > 0) {
      items.push({
        id: `chk_missing_${gap.transaction.id}`,
        category: 'checklists',
        severity: gap.transaction.transactionStatus === 'disputed' ? 'critical' : 'high',
        title: `${gap.missingRequiredCount} missing required proof(s): ${gap.transaction.transactionReference}`,
        description: `${gap.transaction.customerName} requires additional checklist documentation to reach audit completeness.`,
        timestamp: gap.transaction.updatedAt || gap.transaction.createdAt,
        actionLabel: 'Complete Checklist',
        actionTo: `/app/transactions/${gap.transaction.id}`,
        recordRef: gap.transaction.transactionReference,
      });
    }
  }

  // 5. Pending or expiring team invitations (Info / Medium)
  for (const inv of invitations) {
    if (inv.status !== 'pending') continue;
    const expiresMs = new Date(inv.expiresAt).getTime();
    const hoursLeft = Math.round((expiresMs - nowMs) / (1000 * 60 * 60));
    if (hoursLeft <= 0) {
      items.push({
        id: `inv_expired_${inv.id}`,
        category: 'team',
        severity: 'medium',
        title: `Invitation expired for ${inv.email}`,
        description: `Pending ${inv.role} invite has passed its expiration timestamp. Rotate or revoke the token in Team settings.`,
        timestamp: inv.expiresAt,
        actionLabel: 'Manage Team',
        actionTo: '/app/team',
        recordRef: inv.email,
      });
    } else {
      items.push({
        id: `inv_pending_${inv.id}`,
        category: 'team',
        severity: hoursLeft <= 48 ? 'medium' : 'info',
        title: `Pending team invitation: ${inv.email}`,
        description: `Assigned role: ${inv.role}. Expires in ${
          hoursLeft < 24 ? `${hoursLeft}h` : `${Math.ceil(hoursLeft / 24)}d`
        }.`,
        timestamp: inv.createdAt,
        actionLabel: 'Open Team Directory',
        actionTo: '/app/team',
        recordRef: inv.email,
      });
    }
  }

  return items.sort((a, b) => {
    const sevDiff = SEVERITY_WEIGHT[b.severity] - SEVERITY_WEIGHT[a.severity];
    if (sevDiff !== 0) return sevDiff;
    return b.timestamp.localeCompare(a.timestamp);
  });
}
