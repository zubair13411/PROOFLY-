import test from 'node:test';
import assert from 'node:assert/strict';
import { buildWorkspaceNotifications } from './notifications.ts';
import type { TransactionRecord } from '../types/transaction.ts';
import type { EvidenceRecord } from '../types/evidence.ts';
import type { ComplaintRecord } from '../types/intelligence.ts';
import type { InvitationRecord } from '../types/admin.ts';

const baseTx = (overrides: Partial<TransactionRecord> = {}): TransactionRecord => ({
  id: 'tx_1',
  workspaceId: 'ws_1',
  transactionReference: 'TX-2026-001',
  transactionCategory: 'physical_goods',
  customerName: 'Apex Supply Co',
  productOrService: 'Industrial Valves',
  quantity: 1,
  unitPriceMinor: 50000,
  totalAmountMinor: 50000,
  currency: 'USD',
  orderDate: '2026-06-01',
  paymentStatus: 'paid',
  deliveryStatus: 'shipped',
  transactionStatus: 'disputed',
  evidenceCount: 1,
  unresolvedComplaintCount: 1,
  isArchived: false,
  createdAt: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-06-02T10:00:00.000Z',
  archivedAt: null,
  archivedBy: null,
  createdBy: 'uid_1',
  updatedBy: 'uid_1',
  ...overrides,
});

const baseEv = (overrides: Partial<EvidenceRecord> = {}): EvidenceRecord => ({
  id: 'ev_1',
  workspaceId: 'ws_1',
  originalFileName: 'waybill_signed.pdf',
  safeFileName: 'waybill_signed.pdf',
  storagePath: 'workspaces/ws_1/evidence/ev_1/waybill_signed.pdf',
  fileSizeBytes: 12000,
  contentType: 'application/pdf',
  fileExtension: 'pdf',
  category: 'waybill',
  description: '',
  uploadedBy: 'uid_1',
  uploadedByName: 'Alice',
  uploadedAt: '2026-06-01T11:00:00.000Z',
  updatedAt: '2026-06-01T11:00:00.000Z',
  updatedBy: 'uid_1',
  transactionIds: ['tx_1'],
  primaryTransactionId: 'tx_1',
  reviewStatus: 'pending_review',
  extractionStatus: 'not_requested',
  integrityStatus: 'hash_mismatch',
  sha256: 'abc123',
  hashAlgorithm: 'SHA-256',
  hashCalculatedAt: '2026-06-01T11:00:00.000Z',
  lastIntegrityCheckAt: '2026-06-03T12:00:00.000Z',
  isArchived: false,
  archivedAt: null,
  archivedBy: null,
  ...overrides,
});

const baseComplaint = (overrides: Partial<ComplaintRecord> = {}): ComplaintRecord => ({
  id: 'cmp_1',
  workspaceId: 'ws_1',
  complaintId: 'CMP-1001',
  transactionId: 'tx_1',
  transactionReference: 'TX-2026-001',
  category: 'delivery_issue',
  priority: 'high',
  status: 'open',
  title: 'Late shipment notice',
  description: 'Carrier delayed',
  linkedEvidenceIds: [],
  assignedTo: null,
  reportedAt: '2026-06-02T09:00:00.000Z',
  recordedAt: '2026-06-02T09:00:00.000Z',
  createdBy: 'uid_1',
  updatedBy: 'uid_1',
  createdAt: '2026-06-02T09:00:00.000Z',
  updatedAt: '2026-06-02T09:00:00.000Z',
  resolvedAt: null,
  ...overrides,
});

const baseInvite = (overrides: Partial<InvitationRecord> = {}): InvitationRecord => ({
  id: 'inv_1',
  workspaceId: 'ws_1',
  workspaceName: 'Apex',
  workspaceSlug: 'apex',
  email: 'bob@apex.test',
  role: 'analyst',
  tokenHash: 'hash',
  status: 'pending',
  invitedBy: 'uid_1',
  invitedByName: 'Alice',
  expiresAt: '2026-06-10T10:00:00.000Z',
  createdAt: '2026-06-01T10:00:00.000Z',
  updatedAt: '2026-06-01T10:00:00.000Z',
  ...overrides,
});

test('buildWorkspaceNotifications prioritizes critical alerts above medium and info alerts', () => {
  const notifications = buildWorkspaceNotifications({
    transactions: [baseTx()],
    evidence: [
      baseEv(),
      baseEv({
        id: 'ev_2',
        originalFileName: 'invoice_draft.pdf',
        integrityStatus: 'hash_matches',
        reviewStatus: 'pending_review',
      }),
    ],
    complaints: [baseComplaint(), baseComplaint({ id: 'cmp_closed', status: 'resolved' })],
    checklistGaps: [{ transaction: baseTx(), missingRequiredCount: 2, uninitialized: false }],
    invitations: [baseInvite()],
    nowMs: Date.parse('2026-06-03T12:00:00.000Z'),
  });

  // Closed complaint must not emit an alert
  assert.equal(notifications.some((n) => n.id === 'cmp_open_cmp_closed'), false);

  // Critical alerts come first
  assert.equal(notifications[0].severity, 'critical');
  assert.equal(notifications[notifications.length - 1].category, 'team');
  assert.equal(notifications[notifications.length - 1].severity, 'info');
});

test('buildWorkspaceNotifications ignores archived transactions and evidence', () => {
  const notifications = buildWorkspaceNotifications({
    transactions: [baseTx({ isArchived: true })],
    evidence: [baseEv({ isArchived: true })],
    complaints: [],
    checklistGaps: [{ transaction: baseTx({ isArchived: true }), missingRequiredCount: 3, uninitialized: false }],
    invitations: [],
  });

  assert.equal(notifications.length, 0);
});

test('buildWorkspaceNotifications emits warning (7-13d) and overdue (14+d) operational aging alerts and excludes completed/cancelled transactions', () => {
  const nowMs = Date.parse('2026-06-20T12:00:00.000Z');
  const notifications = buildWorkspaceNotifications({
    transactions: [
      baseTx({
        id: 'tx_warn',
        transactionReference: 'TX-WARN',
        transactionStatus: 'open',
        orderDate: '2026-06-11', // 9 days old -> warning
      }),
      baseTx({
        id: 'tx_overdue',
        transactionReference: 'TX-OVERDUE',
        transactionStatus: 'disputed',
        orderDate: '2026-06-01', // 19 days old -> overdue
      }),
      baseTx({
        id: 'tx_completed',
        transactionReference: 'TX-DONE',
        transactionStatus: 'completed',
        orderDate: '2026-05-01',
      }),
      baseTx({
        id: 'tx_cancelled',
        transactionReference: 'TX-CANCEL',
        transactionStatus: 'cancelled',
        orderDate: '2026-05-01',
      }),
    ],
    evidence: [],
    complaints: [],
    checklistGaps: [],
    invitations: [],
    nowMs,
  });

  const warningItem = notifications.find((n) => n.id === 'tx_warning_tx_warn');
  assert.ok(warningItem, 'Expected warning aging notification for 9-day active transaction');
  assert.equal(warningItem.severity, 'high');
  assert.equal(warningItem.actionTo, '/app/transactions/tx_warn');

  const overdueItem = notifications.find((n) => n.id === 'tx_overdue_tx_overdue');
  assert.ok(overdueItem, 'Expected overdue aging notification for 19-day disputed transaction');
  assert.equal(overdueItem.severity, 'critical');
  assert.equal(overdueItem.actionTo, '/app/transactions/tx_overdue');

  assert.equal(notifications.some((n) => n.recordRef === 'TX-DONE'), false);
  assert.equal(notifications.some((n) => n.recordRef === 'TX-CANCEL'), false);
});

