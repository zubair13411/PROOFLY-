import type { AuditLogRecord, InvitationRecord, ShareLinkRecord } from '../types/admin';
import type { WorkspaceRole } from '../types/auth';
import type {
  ChecklistItemRecord,
  ChecklistItemStatus,
  ChecklistProgressSummary,
  EvidenceCategory,
  EvidenceQueryFilters,
  EvidenceRecord,
  EvidenceReviewStatus,
  EvidenceUploadInput,
} from '../types/evidence';
import type { GraphEdge, GraphNode, GraphStats } from '../types/graph';
import type { IntegrityCheckRecord, IntegrityComparisonState, IntegrityLedgerItem } from '../types/integrity';
import type {
  ComplaintCategory,
  ComplaintFormInput,
  ComplaintPriority,
  ComplaintRecord,
  ComplaintStatus,
  EvidenceMatchResult,
  EvidenceRelationshipRecord,
  EvidenceRelationshipType,
  IntelligenceOverviewMetrics,
  RelationshipStatus,
  RelationshipTargetType,
} from '../types/intelligence';
import type { OfflineEvidenceDraft, OfflineTransactionSnapshot } from '../types/offline';
import type {
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
} from '../types/redaction';
import type { GeneratedReportRecord } from '../types/reports';
import type {
  RiskFindingReviewAction,
  RiskFindingStatus,
  RiskRadarFinding,
  RiskRadarScanResult,
} from '../types/riskRadar';
import type {
  DeliveryStatus,
  DuplicateWarningSignal,
  PaymentStatus,
  TransactionFormInput,
  TransactionQueryFilters,
  TransactionRecord,
  TransactionStatus,
  WorkspaceActivityEvent,
} from '../types/transaction';
import type { UpdateWorkspaceInput, WorkspaceMemberRecord, WorkspaceRecord } from '../types/workspace';
import { computeBytesSha256Hex, demoAssetRepository } from './DemoAssetRepository';
import {
  DEMO_STORAGE_KEY,
  DEMO_WORKSPACE_ID,
  DEMO_WORKSPACE_SLUG,
  getDemoBridgeState,
} from './demoRuntimeGuard';
import { VITTORE_CHECKLIST_ITEMS } from './fixtures/checklists';
import { VITTORE_INITIAL_WORKSPACE } from './fixtures/company';
import { VITTORE_COMPLAINTS } from './fixtures/complaints';
import { VITTORE_EVIDENCE } from './fixtures/evidence';
import { buildVittoreEvidenceGraph } from './fixtures/graph';
import { VITTORE_MATCH_RESULTS, VITTORE_RELATIONSHIPS } from './fixtures/intelligence';
import { VITTORE_INTEGRITY_CHECKS } from './fixtures/integrity';
import { VITTORE_OFFLINE_DRAFTS, VITTORE_OFFLINE_TX_SNAPSHOTS } from './fixtures/offlineSync';
import {
  VITTORE_REDACTION_AUDITS,
  VITTORE_REDACTION_DETECTIONS,
  VITTORE_REDACTION_JOBS,
} from './fixtures/redaction';
import { VITTORE_SAVED_REPORTS } from './fixtures/reports';
import { VITTORE_INITIAL_SCAN_RESULT, VITTORE_RISK_FINDINGS } from './fixtures/riskRadar';
import { VITTORE_AUDIT_LOGS, VITTORE_DEMO_SHARE_TOKENS, VITTORE_SHARES } from './fixtures/shares';
import { getDemoActorForRole, VITTORE_INVITATIONS, VITTORE_TEAM_MEMBERS } from './fixtures/team';
import { VITTORE_TIMELINE_EVENTS } from './fixtures/timeline';
import { VITTORE_SETTLEMENT_META, VITTORE_TRANSACTIONS } from './fixtures/transactions';
import {
  assertRolePermission,
  canManageTargetRole,
  hasPermission,
} from '../utils/permissions';
import { buildWorkspaceNotifications, type WorkspaceNotificationItem } from '../utils/notifications';

function deepClone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

export interface VittoreDemoState {
  version: 1;
  workspace: WorkspaceRecord;
  members: WorkspaceMemberRecord[];
  invitations: InvitationRecord[];
  transactions: TransactionRecord[];
  evidence: EvidenceRecord[];
  checklists: ChecklistItemRecord[];
  complaints: ComplaintRecord[];
  relationships: EvidenceRelationshipRecord[];
  matches: EvidenceMatchResult[];
  activity: WorkspaceActivityEvent[];
  riskFindings: RiskRadarFinding[];
  riskScans: RiskRadarScanResult[];
  integrityChecks: IntegrityCheckRecord[];
  reports: GeneratedReportRecord[];
  shares: ShareLinkRecord[];
  shareTokens: Record<string, string>;
  auditLogs: AuditLogRecord[];
  offlineDrafts: OfflineEvidenceDraft[];
  offlineTxSnapshots: OfflineTransactionSnapshot[];
  offlineSimulatedOnline: boolean;
  redactionJobs: RedactionJobRecord[];
  redactionDetections: RedactionDetectionRecord[];
  redactionAudits: RedactionAuditRecord[];
  nextIdCounter: number;
}

function createSeedState(): VittoreDemoState {
  return {
    version: 1,
    workspace: deepClone(VITTORE_INITIAL_WORKSPACE),
    members: deepClone(VITTORE_TEAM_MEMBERS),
    invitations: deepClone(VITTORE_INVITATIONS),
    transactions: deepClone(VITTORE_TRANSACTIONS),
    evidence: deepClone(VITTORE_EVIDENCE),
    checklists: deepClone(VITTORE_CHECKLIST_ITEMS),
    complaints: deepClone(VITTORE_COMPLAINTS),
    relationships: deepClone(VITTORE_RELATIONSHIPS),
    matches: deepClone(VITTORE_MATCH_RESULTS),
    activity: deepClone(VITTORE_TIMELINE_EVENTS),
    riskFindings: deepClone(VITTORE_RISK_FINDINGS),
    riskScans: [deepClone(VITTORE_INITIAL_SCAN_RESULT)],
    integrityChecks: deepClone(VITTORE_INTEGRITY_CHECKS),
    reports: deepClone(VITTORE_SAVED_REPORTS),
    shares: deepClone(VITTORE_SHARES),
    shareTokens: deepClone(VITTORE_DEMO_SHARE_TOKENS),
    auditLogs: deepClone(VITTORE_AUDIT_LOGS),
    offlineDrafts: deepClone(VITTORE_OFFLINE_DRAFTS),
    offlineTxSnapshots: deepClone(VITTORE_OFFLINE_TX_SNAPSHOTS),
    offlineSimulatedOnline: true,
    redactionJobs: deepClone(VITTORE_REDACTION_JOBS),
    redactionDetections: deepClone(VITTORE_REDACTION_DETECTIONS),
    redactionAudits: deepClone(VITTORE_REDACTION_AUDITS),
    nextIdCounter: 100,
  };
}

function computeChecklistProgress(items: ChecklistItemRecord[]): ChecklistProgressSummary {
  const required = items.filter((i) => i.required && i.status !== 'not_applicable');
  const completedRequired = required.filter((i) => i.status === 'completed').length;
  const missingRequiredCount = required.filter((i) => i.status === 'missing').length;
  const linkedPendingReviewCount = items.filter((i) => i.status === 'linked_pending_review').length;
  const notApplicableCount = items.filter((i) => i.status === 'not_applicable').length;
  const completenessPercent =
    required.length === 0
      ? 100
      : Math.round((completedRequired / required.length) * 100);
  return {
    totalItems: items.length,
    totalRequired: required.length,
    completedRequired,
    missingRequiredCount,
    linkedPendingReviewCount,
    notApplicableCount,
    completenessPercent,
  };
}

export class DemoRepositoryImpl {
  private state: VittoreDemoState;
  private listeners = new Set<() => void>();

  constructor() {
    this.state = this.loadFromStorage() ?? createSeedState();
  }

  private loadFromStorage(): VittoreDemoState | null {
    try {
      if (typeof window === 'undefined' || !window.sessionStorage) return null;
      const raw = window.sessionStorage.getItem(DEMO_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as Partial<VittoreDemoState>;
      if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.transactions)) {
        return null;
      }
      return parsed as VittoreDemoState;
    } catch {
      return null;
    }
  }

  private persist(): void {
    try {
      if (typeof window !== 'undefined' && window.sessionStorage) {
        window.sessionStorage.setItem(DEMO_STORAGE_KEY, JSON.stringify(this.state));
      }
    } catch {
      // Ignore quota / unavailable sessionStorage
    }
    this.listeners.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore listener failure
      }
    });
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private nextId(prefix: string): string {
    this.state.nextIdCounter += 1;
    return `${prefix}-${String(this.state.nextIdCounter).padStart(3, '0')}`;
  }

  private getActiveRole(): WorkspaceRole {
    return getDemoBridgeState().activeRole ?? 'owner';
  }

  private getActor(overrideUid?: string, overrideName?: string) {
    const actor = getDemoActorForRole(this.getActiveRole());
    return {
      uid: overrideUid || actor.uid,
      name: overrideName || actor.displayName,
      email: actor.email,
      role: actor.role,
    };
  }

  resetSession(): void {
    demoAssetRepository.reset();
    this.state = createSeedState();
    this.persist();
  }

  getSnapshot(): VittoreDemoState {
    return this.state;
  }

  // ---- Workspace & Team ----
  getWorkspace(): WorkspaceRecord {
    return deepClone(this.state.workspace);
  }

  updateWorkspace(input: UpdateWorkspaceInput): WorkspaceRecord {
    assertRolePermission(this.getActiveRole(), 'workspace:update');
    const now = new Date().toISOString();
    this.state.workspace = {
      ...this.state.workspace,
      ...input,
      updatedAt: now,
    };
    this.appendActivity({
      entityType: 'workspace',
      entityId: DEMO_WORKSPACE_ID,
      eventType: 'workspace.updated',
      summary: `Updated workspace settings (${Object.keys(input).join(', ')}).`,
    });
    this.persist();
    return deepClone(this.state.workspace);
  }

  listMembers(): WorkspaceMemberRecord[] {
    return deepClone(this.state.members);
  }

  listInvitations(): InvitationRecord[] {
    return deepClone(this.state.invitations);
  }

  createInvitation(params: {
    email: string;
    role: Exclude<WorkspaceRole, 'owner'>;
    actorUid: string;
    actorName: string;
  }): InvitationRecord {
    assertRolePermission(this.getActiveRole(), 'members:invite');
    const now = new Date().toISOString();
    const id = this.nextId('inv_vittore');
    const inv: InvitationRecord = {
      id,
      workspaceId: DEMO_WORKSPACE_ID,
      workspaceName: this.state.workspace.name,
      workspaceSlug: DEMO_WORKSPACE_SLUG,
      email: params.email.trim().toLowerCase(),
      role: params.role,
      tokenHash: `demo_hash_${id}`,
      status: 'pending',
      invitedBy: params.actorUid,
      invitedByName: params.actorName,
      expiresAt: '2027-01-15T23:59:59.000Z',
      createdAt: now,
      updatedAt: now,
    };
    this.state.invitations.unshift(inv);
    this.appendAudit({
      action: 'team.invitation_created',
      category: 'invitation',
      targetType: 'invitation',
      targetId: inv.id,
      targetLabel: inv.email,
      outcome: 'success',
      summary: `Issued demo invitation for ${inv.email} as ${inv.role}.`,
    });
    this.persist();
    return deepClone(inv);
  }

  revokeInvitation(invitationId: string, actorUid: string): void {
    assertRolePermission(this.getActiveRole(), 'members:invite');
    const inv = this.state.invitations.find((i) => i.id === invitationId);
    if (!inv) throw new Error('Invitation not found.');
    const now = new Date().toISOString();
    inv.status = 'revoked';
    inv.revokedBy = actorUid;
    inv.revokedAt = now;
    inv.updatedAt = now;
    this.persist();
  }

  updateMemberRole(params: {
    targetUid: string;
    newRole: Exclude<WorkspaceRole, 'owner'>;
    actorUid: string;
  }): WorkspaceMemberRecord {
    assertRolePermission(this.getActiveRole(), 'members:update_role');
    const target = this.state.members.find((m) => m.uid === params.targetUid);
    if (!target) throw new Error('Member not found.');
    const check = canManageTargetRole({
      actorRole: this.getActiveRole(),
      actorUid: params.actorUid,
      targetCurrentRole: target.role,
      targetNewRole: params.newRole,
      targetUid: target.uid,
      ownerUid: this.state.workspace.ownerUid,
    });
    if (!check.allowed) throw new Error(check.reason || 'Role update not allowed.');
    target.role = params.newRole;
    target.updatedAt = new Date().toISOString();
    this.appendAudit({
      action: 'team.role_updated',
      category: 'team',
      targetType: 'member',
      targetId: target.uid,
      targetLabel: target.displayName,
      outcome: 'success',
      summary: `Changed role for ${target.displayName} to ${params.newRole}.`,
    });
    this.persist();
    return deepClone(target);
  }

  removeMember(targetUid: string): void {
    assertRolePermission(this.getActiveRole(), 'members:remove');
    const target = this.state.members.find((m) => m.uid === targetUid);
    if (!target) throw new Error('Member not found.');
    if (target.role === 'owner' || target.uid === this.state.workspace.ownerUid) {
      throw new Error('Cannot remove workspace owner.');
    }
    target.status = 'removed';
    target.updatedAt = new Date().toISOString();
    this.persist();
  }

  // ---- Transactions ----
  private recomputeTransactionCounters(txId: string): void {
    const tx = this.state.transactions.find((t) => t.id === txId);
    if (!tx) return;
    tx.evidenceCount = this.state.evidence.filter(
      (e) => !e.isArchived && e.transactionIds.includes(txId)
    ).length;
    tx.unresolvedComplaintCount = this.state.complaints.filter(
      (c) =>
        c.transactionId === txId &&
        c.status !== 'resolved' &&
        c.status !== 'closed'
    ).length;
  }

  queryTransactions(filters?: Partial<TransactionQueryFilters>): {
    items: TransactionRecord[];
    totalMatchedCount: number;
    hasMore: boolean;
  } {
    let items = [...this.state.transactions];
    const f = filters ?? {};
    const scope = f.archivedScope ?? 'active';
    if (scope === 'active') items = items.filter((t) => !t.isArchived);
    else if (scope === 'archived') items = items.filter((t) => t.isArchived);

    if (f.transactionStatus && f.transactionStatus !== 'all') {
      items = items.filter((t) => t.transactionStatus === f.transactionStatus);
    }
    if (f.paymentStatus && f.paymentStatus !== 'all') {
      items = items.filter((t) => t.paymentStatus === f.paymentStatus);
    }
    if (f.deliveryStatus && f.deliveryStatus !== 'all') {
      items = items.filter((t) => t.deliveryStatus === f.deliveryStatus);
    }
    if (f.dateFrom) {
      items = items.filter((t) => t.orderDate >= f.dateFrom!);
    }
    if (f.dateTo) {
      items = items.filter((t) => t.orderDate <= f.dateTo!);
    }
    if (f.search?.trim()) {
      const q = f.search.trim().toLowerCase();
      items = items.filter((t) =>
        [
          t.transactionReference,
          t.customerName,
          t.customerEmail,
          t.productOrService,
          t.orderReference,
          t.invoiceNumber,
        ]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }

    const dir = f.sortDirection === 'asc' ? 1 : -1;
    const field = f.sortField ?? 'orderDate';
    items.sort((a, b) => {
      if (field === 'totalAmountMinor') return (a.totalAmountMinor - b.totalAmountMinor) * dir;
      return String(a[field] ?? '').localeCompare(String(b[field] ?? '')) * dir;
    });

    return {
      items: deepClone(items),
      totalMatchedCount: items.length,
      hasMore: false,
    };
  }

  getTransactionById(transactionId: string): TransactionRecord | null {
    const found = this.state.transactions.find((t) => t.id === transactionId);
    return found ? deepClone(found) : null;
  }

  findDuplicateSignals(input: {
    customerName: string;
    totalAmountMinor: number;
    orderDate: string;
    transactionReference?: string;
  }): DuplicateWarningSignal[] {
    const matches = this.state.transactions.filter(
      (t) =>
        !t.isArchived &&
        ((input.transactionReference &&
          t.transactionReference.toLowerCase() === input.transactionReference.toLowerCase()) ||
          (t.customerName.toLowerCase() === input.customerName.trim().toLowerCase() &&
            t.totalAmountMinor === input.totalAmountMinor))
    );
    return matches.map((m) => ({
      transactionId: m.id,
      transactionReference: m.transactionReference,
      customerName: m.customerName,
      orderDate: m.orderDate,
      totalAmountMinor: m.totalAmountMinor,
      currency: m.currency,
      reason: 'Matches existing VITTORE customer/reference entry in demo session.',
    }));
  }

  createTransaction(
    input: TransactionFormInput,
    actorUid?: string,
    actorName?: string
  ): TransactionRecord {
    assertRolePermission(this.getActiveRole(), 'transactions:create');
    const actor = this.getActor(actorUid, actorName);
    const id = input.transactionReference?.trim() || this.nextId('VIT-TXN');
    const qty = Math.max(1, Number.parseInt(input.quantity || '1', 10) || 1);
    const unitMajor = Number.parseFloat(input.unitPriceMajor || '0') || 0;
    const unitPriceMinor = Math.round(unitMajor * 100);
    const totalAmountMinor = unitPriceMinor * qty;
    const now = new Date().toISOString();

    const record: TransactionRecord = {
      id,
      workspaceId: DEMO_WORKSPACE_ID,
      transactionReference: id,
      transactionCategory: input.transactionCategory || 'physical_goods',
      customerName: input.customerName.trim(),
      customerEmail: input.customerEmail?.trim() || undefined,
      customerPhone: input.customerPhone?.trim() || undefined,
      orderReference: input.orderReference?.trim() || undefined,
      invoiceNumber: input.invoiceNumber?.trim() || undefined,
      paymentReference: input.paymentReference?.trim() || undefined,
      courierTrackingNumber: input.courierTrackingNumber?.trim() || undefined,
      customerReference: input.customerReference?.trim() || undefined,
      sellerReference: input.sellerReference?.trim() || 'VITTORE-MAIN',
      productOrService: input.productOrService.trim(),
      description: input.description?.trim() || undefined,
      quantity: qty,
      unitPriceMinor,
      totalAmountMinor,
      currency: input.currency || 'BDT',
      orderDate: input.orderDate || now.slice(0, 10),
      paymentMethod: input.paymentMethod?.trim() || undefined,
      paymentStatus: input.paymentStatus,
      deliveryStatus: input.deliveryStatus,
      transactionStatus: input.transactionStatus,
      notes: input.notes?.trim() || undefined,
      isArchived: false,
      evidenceCount: 0,
      unresolvedComplaintCount: 0,
      createdBy: actor.uid,
      updatedBy: actor.uid,
      createdAt: now,
      updatedAt: now,
      archivedAt: null,
      archivedBy: null,
    };

    this.state.transactions.unshift(record);
    this.state.offlineTxSnapshots.unshift({
      id: record.id,
      workspaceId: DEMO_WORKSPACE_ID,
      transactionReference: record.transactionReference,
      customerName: record.customerName,
      productOrService: record.productOrService,
      totalAmountMinor: record.totalAmountMinor,
      currency: record.currency,
      transactionStatus: record.transactionStatus,
      orderDate: record.orderDate,
      isArchived: false,
      cachedAt: now,
    });
    this.appendActivity({
      transactionId: record.id,
      transactionReference: record.transactionReference,
      entityType: 'transaction',
      entityId: record.id,
      eventType: 'transaction.created',
      summary: `Created demo transaction ${record.transactionReference} for ${record.customerName}.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
    return deepClone(record);
  }

  updateTransaction(
    transactionId: string,
    input: TransactionFormInput,
    actorUid?: string,
    actorName?: string
  ): TransactionRecord {
    assertRolePermission(this.getActiveRole(), 'transactions:update');
    const actor = this.getActor(actorUid, actorName);
    const tx = this.state.transactions.find((t) => t.id === transactionId);
    if (!tx) throw new Error('Transaction not found.');
    const qty = Math.max(1, Number.parseInt(input.quantity || '1', 10) || 1);
    const unitPriceMinor = Math.round((Number.parseFloat(input.unitPriceMajor || '0') || 0) * 100);
    const now = new Date().toISOString();
    Object.assign(tx, {
      transactionCategory: input.transactionCategory,
      customerName: input.customerName.trim(),
      customerEmail: input.customerEmail?.trim() || undefined,
      customerPhone: input.customerPhone?.trim() || undefined,
      orderReference: input.orderReference?.trim() || undefined,
      invoiceNumber: input.invoiceNumber?.trim() || undefined,
      paymentReference: input.paymentReference?.trim() || undefined,
      courierTrackingNumber: input.courierTrackingNumber?.trim() || undefined,
      productOrService: input.productOrService.trim(),
      description: input.description?.trim() || undefined,
      quantity: qty,
      unitPriceMinor,
      totalAmountMinor: unitPriceMinor * qty,
      currency: input.currency || tx.currency,
      orderDate: input.orderDate || tx.orderDate,
      paymentMethod: input.paymentMethod?.trim() || undefined,
      paymentStatus: input.paymentStatus,
      deliveryStatus: input.deliveryStatus,
      transactionStatus: input.transactionStatus,
      notes: input.notes?.trim() || undefined,
      updatedBy: actor.uid,
      updatedAt: now,
    });
    this.appendActivity({
      transactionId: tx.id,
      transactionReference: tx.transactionReference,
      entityType: 'transaction',
      entityId: tx.id,
      eventType: 'transaction.updated',
      summary: `Updated transaction ${tx.transactionReference} inside demo session.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
    return deepClone(tx);
  }

  changeTransactionStatuses(params: {
    transactionId: string;
    transactionStatus?: TransactionStatus;
    paymentStatus?: PaymentStatus;
    deliveryStatus?: DeliveryStatus;
    actorUid?: string;
    actorName?: string;
  }): TransactionRecord {
    assertRolePermission(this.getActiveRole(), 'transactions:change_status');
    const actor = this.getActor(params.actorUid, params.actorName);
    const tx = this.state.transactions.find((t) => t.id === params.transactionId);
    if (!tx) throw new Error('Transaction not found.');
    if (params.transactionStatus) tx.transactionStatus = params.transactionStatus;
    if (params.paymentStatus) tx.paymentStatus = params.paymentStatus;
    if (params.deliveryStatus) tx.deliveryStatus = params.deliveryStatus;
    tx.updatedBy = actor.uid;
    tx.updatedAt = new Date().toISOString();
    this.appendActivity({
      transactionId: tx.id,
      transactionReference: tx.transactionReference,
      entityType: 'transaction',
      entityId: tx.id,
      eventType: 'transaction.status_changed',
      summary: `Updated status on ${tx.transactionReference} (${tx.transactionStatus} / ${tx.paymentStatus} / ${tx.deliveryStatus}).`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
    return deepClone(tx);
  }

  setTransactionArchived(
    transactionId: string,
    archive: boolean,
    actorUid?: string,
    actorName?: string
  ): void {
    assertRolePermission(
      this.getActiveRole(),
      archive ? 'transactions:archive' : 'transactions:restore'
    );
    const actor = this.getActor(actorUid, actorName);
    const tx = this.state.transactions.find((t) => t.id === transactionId);
    if (!tx) throw new Error('Transaction not found.');
    const now = new Date().toISOString();
    tx.isArchived = archive;
    tx.archivedAt = archive ? now : null;
    tx.archivedBy = archive ? actor.uid : null;
    tx.updatedBy = actor.uid;
    tx.updatedAt = now;
    this.appendActivity({
      transactionId: tx.id,
      transactionReference: tx.transactionReference,
      entityType: 'transaction',
      entityId: tx.id,
      eventType: archive ? 'transaction.archived' : 'transaction.restored',
      summary: `${archive ? 'Archived' : 'Restored'} ${tx.transactionReference} inside demo session.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
  }

  // ---- Evidence ----
  queryEvidence(filters?: Partial<EvidenceQueryFilters>): {
    items: EvidenceRecord[];
    totalCount: number;
    hasMore: boolean;
  } {
    let items = [...this.state.evidence];
    const f = filters ?? {};
    const scope = f.archivedScope ?? 'active';
    if (scope === 'active') items = items.filter((e) => !e.isArchived);
    else if (scope === 'archived') items = items.filter((e) => e.isArchived);

    if (f.category && f.category !== 'all') {
      items = items.filter((e) => e.category === f.category);
    }
    if (f.reviewStatus && f.reviewStatus !== 'all') {
      items = items.filter((e) => e.reviewStatus === f.reviewStatus);
    }
    if (f.integrityStatus && f.integrityStatus !== 'all') {
      items = items.filter((e) => e.integrityStatus === f.integrityStatus);
    }
    if (f.linkedScope === 'linked') {
      items = items.filter((e) => e.transactionIds.length > 0);
    } else if (f.linkedScope === 'unlinked') {
      items = items.filter((e) => e.transactionIds.length === 0);
    }
    if (f.transactionId) {
      items = items.filter((e) => e.transactionIds.includes(f.transactionId!));
    }
    if (f.search?.trim()) {
      const q = f.search.trim().toLowerCase();
      items = items.filter((e) =>
        [e.id, e.originalFileName, e.description, e.sha256, ...(e.transactionIds || [])]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }

    const dir = f.sortDirection === 'asc' ? 1 : -1;
    const sortField = f.sortField ?? 'uploadedAt';
    items.sort((a, b) => {
      if (sortField === 'fileSizeBytes') return (a.fileSizeBytes - b.fileSizeBytes) * dir;
      return String(a[sortField] ?? '').localeCompare(String(b[sortField] ?? '')) * dir;
    });

    return {
      items: deepClone(items),
      totalCount: items.length,
      hasMore: false,
    };
  }

  getEvidenceById(evidenceId: string): EvidenceRecord | null {
    const found = this.state.evidence.find((e) => e.id === evidenceId);
    return found ? deepClone(found) : null;
  }

  async uploadEvidence(
    input: EvidenceUploadInput,
    actorUid?: string,
    actorName?: string
  ): Promise<EvidenceRecord> {
    assertRolePermission(this.getActiveRole(), 'evidence:upload');
    const actor = this.getActor(actorUid, actorName);
    const id = this.nextId('EVD');
    const bytes = new Uint8Array(await input.file.arrayBuffer());
    const sha256 = input.localSha256 || (await computeBytesSha256Hex(bytes));
    const now = new Date().toISOString();
    const ext = input.file.name.includes('.')
      ? input.file.name.split('.').pop()!.toLowerCase()
      : 'bin';

    demoAssetRepository.registerSessionAsset({
      evidenceId: id,
      fileName: input.file.name,
      contentType: input.file.type || 'application/octet-stream',
      bytes,
      sha256,
      fileSizeBytes: bytes.byteLength,
    });

    const txIds = [...new Set(input.transactionIds ?? [])];
    const record: EvidenceRecord = {
      id,
      workspaceId: DEMO_WORKSPACE_ID,
      originalFileName: input.file.name,
      safeFileName: input.file.name.replace(/[^a-zA-Z0-9._-]/g, '_'),
      storagePath: `demo-session://${id}/${input.file.name}`,
      fileSizeBytes: bytes.byteLength,
      contentType: input.file.type || 'application/octet-stream',
      fileExtension: ext,
      category: input.category,
      description: input.description || 'Session-uploaded demonstration evidence.',
      documentDate: input.documentDate || now.slice(0, 10),
      referenceIdentifiers: input.referenceIdentifiers,
      uploadedBy: actor.uid,
      uploadedByName: actor.name,
      uploadedAt: now,
      updatedAt: now,
      updatedBy: actor.uid,
      transactionIds: txIds,
      primaryTransactionId: txIds[0] ?? null,
      reviewStatus: 'pending_review',
      extractionStatus: 'not_requested',
      integrityStatus: 'hash_matches',
      sha256,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: now,
      lastIntegrityCheckAt: now,
      isArchived: false,
      archivedAt: null,
      archivedBy: null,
    };

    this.state.evidence.unshift(record);
    txIds.forEach((txId) => this.recomputeTransactionCounters(txId));
    this.appendActivity({
      transactionId: record.primaryTransactionId ?? undefined,
      entityType: 'evidence',
      entityId: record.id,
      eventType: 'evidence_uploaded',
      summary: `Uploaded demo file ${record.originalFileName} (${record.id}) in isolated visitor session.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
    return deepClone(record);
  }

  registerRedactedDerivative(params: {
    record: EvidenceRecord;
    bytes: Uint8Array;
    actorUid?: string;
    actorName?: string;
  }): EvidenceRecord {
    demoAssetRepository.registerSessionAsset({
      evidenceId: params.record.id,
      fileName: params.record.originalFileName,
      contentType: params.record.contentType,
      bytes: params.bytes,
      sha256: params.record.sha256,
      fileSizeBytes: params.bytes.byteLength,
    });
    this.state.evidence.unshift(deepClone(params.record));
    params.record.transactionIds.forEach((txId) => this.recomputeTransactionCounters(txId));
    this.appendActivity({
      transactionId: params.record.primaryTransactionId ?? undefined,
      entityType: 'redaction',
      entityId: params.record.id,
      eventType: 'redaction_generated',
      summary: `Generated redacted derivative ${params.record.originalFileName} (${params.record.id}).`,
      actorUid: params.actorUid,
      actorName: params.actorName,
    });
    this.persist();
    return deepClone(params.record);
  }

  updateEvidence(params: {
    evidenceId: string;
    category?: EvidenceCategory;
    description?: string;
    reviewStatus?: EvidenceReviewStatus;
    documentDate?: string;
    actorUid?: string;
    actorName?: string;
  }): EvidenceRecord {
    assertRolePermission(this.getActiveRole(), 'evidence:update');
    const actor = this.getActor(params.actorUid, params.actorName);
    const ev = this.state.evidence.find((e) => e.id === params.evidenceId);
    if (!ev) throw new Error('Evidence not found.');
    if (params.category) ev.category = params.category;
    if (typeof params.description === 'string') ev.description = params.description;
    if (params.reviewStatus) ev.reviewStatus = params.reviewStatus;
    if (typeof params.documentDate === 'string') ev.documentDate = params.documentDate;
    ev.updatedBy = actor.uid;
    ev.updatedAt = new Date().toISOString();
    this.persist();
    return deepClone(ev);
  }

  linkEvidenceToTransaction(
    evidenceId: string,
    transactionId: string,
    actorUid?: string,
    actorName?: string
  ): void {
    assertRolePermission(this.getActiveRole(), 'evidence:link');
    const actor = this.getActor(actorUid, actorName);
    const ev = this.state.evidence.find((e) => e.id === evidenceId);
    if (!ev) throw new Error('Evidence not found.');
    if (!ev.transactionIds.includes(transactionId)) {
      ev.transactionIds.push(transactionId);
      if (!ev.primaryTransactionId) ev.primaryTransactionId = transactionId;
    }
    ev.updatedAt = new Date().toISOString();
    ev.updatedBy = actor.uid;
    this.recomputeTransactionCounters(transactionId);
    this.appendActivity({
      transactionId,
      entityType: 'evidence',
      entityId: evidenceId,
      eventType: 'evidence_linked',
      summary: `Linked ${evidenceId} to ${transactionId}.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
  }

  unlinkEvidenceFromTransaction(
    evidenceId: string,
    transactionId: string,
    actorUid?: string,
    actorName?: string
  ): void {
    assertRolePermission(this.getActiveRole(), 'evidence:link');
    const actor = this.getActor(actorUid, actorName);
    const ev = this.state.evidence.find((e) => e.id === evidenceId);
    if (!ev) throw new Error('Evidence not found.');
    ev.transactionIds = ev.transactionIds.filter((id) => id !== transactionId);
    if (ev.primaryTransactionId === transactionId) {
      ev.primaryTransactionId = ev.transactionIds[0] ?? null;
    }
    ev.updatedAt = new Date().toISOString();
    ev.updatedBy = actor.uid;
    this.recomputeTransactionCounters(transactionId);
    this.appendActivity({
      transactionId,
      entityType: 'evidence',
      entityId: evidenceId,
      eventType: 'evidence_unlinked',
      summary: `Unlinked ${evidenceId} from ${transactionId}.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
  }

  setEvidenceArchived(
    evidenceId: string,
    archive: boolean,
    actorUid?: string,
    actorName?: string
  ): void {
    assertRolePermission(
      this.getActiveRole(),
      archive ? 'evidence:archive' : 'evidence:restore'
    );
    const actor = this.getActor(actorUid, actorName);
    const ev = this.state.evidence.find((e) => e.id === evidenceId);
    if (!ev) throw new Error('Evidence not found.');
    const now = new Date().toISOString();
    ev.isArchived = archive;
    ev.archivedAt = archive ? now : null;
    ev.archivedBy = archive ? actor.uid : null;
    ev.updatedAt = now;
    ev.updatedBy = actor.uid;
    ev.transactionIds.forEach((txId) => this.recomputeTransactionCounters(txId));
    this.appendActivity({
      transactionId: ev.primaryTransactionId ?? undefined,
      entityType: 'evidence',
      entityId: ev.id,
      eventType: archive ? 'evidence_archived' : 'evidence_restored',
      summary: `${archive ? 'Archived' : 'Restored'} ${ev.originalFileName}.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
  }

  // ---- Integrity ----
  fetchIntegrityLedger(): IntegrityLedgerItem[] {
    const checksByEv = new Map<string, IntegrityCheckRecord[]>();
    for (const chk of this.state.integrityChecks) {
      const list = checksByEv.get(chk.evidenceId) ?? [];
      list.push(chk);
      checksByEv.set(chk.evidenceId, list);
    }
    return this.state.evidence.map((ev) => {
      const status: IntegrityComparisonState = !ev.sha256
        ? 'UNAVAILABLE'
        : ev.integrityStatus === 'hash_matches'
        ? 'MATCH'
        : ev.integrityStatus === 'hash_mismatch'
        ? 'MISMATCH'
        : ev.integrityStatus === 'unavailable'
        ? 'UNAVAILABLE'
        : 'NOT_YET_CHECKED';
      return {
        evidenceId: ev.id,
        fileName: ev.originalFileName,
        category: ev.category,
        storagePath: ev.storagePath,
        fileSizeBytes: ev.fileSizeBytes,
        uploadedAt: ev.uploadedAt,
        uploadedByName: ev.uploadedByName,
        recordedSha256: ev.sha256,
        hashAlgorithm: ev.hashAlgorithm || 'SHA-256',
        hashCalculatedAt: ev.hashCalculatedAt,
        lastIntegrityCheckAt: ev.lastIntegrityCheckAt,
        currentStatus: status,
        linkedTransactionIds: ev.transactionIds,
        primaryTransactionId: ev.primaryTransactionId,
        recheckHistory: deepClone(checksByEv.get(ev.id) ?? []),
      };
    });
  }

  async recheckEvidenceIntegrity(
    evidenceId: string,
    actorUid?: string,
    actorName?: string
  ): Promise<{
    evidence: EvidenceRecord;
    checkRecord: IntegrityCheckRecord;
    matched: boolean;
    computedSha256: string;
    comparisonStatus: IntegrityComparisonState;
    reason?: string;
  }> {
    assertRolePermission(this.getActiveRole(), 'integrity:recheck');
    const actor = this.getActor(actorUid, actorName);
    const ev = this.state.evidence.find((e) => e.id === evidenceId);
    if (!ev) throw new Error('Evidence not found.');

    const priorStatus = ev.integrityStatus;
    const now = new Date().toISOString();
    const assetData = await demoAssetRepository.readEvidenceBytes(ev.id, ev.storagePath);

    let comparisonStatus: IntegrityComparisonState = 'UNAVAILABLE';
    let computedSha256 = '';
    let matched = false;
    let reason: string | undefined;

    if (!assetData) {
      ev.integrityStatus = 'unavailable';
      reason = 'Cold-storage live bytes unavailable during browser re-check.';
    } else {
      computedSha256 = await computeBytesSha256Hex(assetData.bytes);
      matched = Boolean(ev.sha256 && computedSha256 === ev.sha256);
      comparisonStatus = matched ? 'MATCH' : 'MISMATCH';
      ev.integrityStatus = matched ? 'hash_matches' : 'hash_mismatch';
      if (!matched) {
        reason = 'Recomputed SHA-256 differs from sealed upload digest (altered copy detected).';
      }
    }

    ev.lastIntegrityCheckAt = now;
    ev.updatedAt = now;

    const checkRecord: IntegrityCheckRecord = {
      id: this.nextId('INTCHK-VIT'),
      workspaceId: DEMO_WORKSPACE_ID,
      evidenceId: ev.id,
      evidenceName: ev.originalFileName,
      category: ev.category,
      storagePath: ev.storagePath,
      recordedSha256: ev.sha256,
      recomputedSha256: computedSha256,
      status: comparisonStatus,
      checkedBy: actor.uid,
      checkedByName: actor.name,
      checkedAt: now,
      createdAt: now,
      priorStatus,
      notes: reason || 'SHA-256 byte verification matched stored digest.',
    };

    this.state.integrityChecks.unshift(checkRecord);
    this.appendAudit({
      action: matched ? 'integrity.recheck_match' : 'integrity.recheck_alert',
      category: 'integrity',
      targetType: 'evidence',
      targetId: ev.id,
      targetLabel: ev.originalFileName,
      outcome: matched ? 'success' : 'failed',
      summary: `SHA-256 verification for ${ev.id}: ${comparisonStatus}.`,
    });
    this.persist();

    return {
      evidence: deepClone(ev),
      checkRecord: deepClone(checkRecord),
      matched,
      computedSha256,
      comparisonStatus,
      reason,
    };
  }

  // ---- Checklists ----
  listTransactionChecklists(transactionId: string): ChecklistItemRecord[] {
    return deepClone(this.state.checklists.filter((c) => c.transactionId === transactionId));
  }

  fetchWorkspaceChecklistOverview(): {
    averageCompletenessPercent: number | null;
    totalTransactionsChecked: number;
    missingRequiredTotalCount: number;
    transactionsWithMissingRequired: Array<{
      transaction: TransactionRecord;
      progress: ChecklistProgressSummary;
      items: ChecklistItemRecord[];
    }>;
    allByTransactionId: Record<string, ChecklistProgressSummary>;
  } {
    const activeTxs = this.state.transactions.filter((t) => !t.isArchived);
    const allByTransactionId: Record<string, ChecklistProgressSummary> = {};
    const transactionsWithMissingRequired: Array<{
      transaction: TransactionRecord;
      progress: ChecklistProgressSummary;
      items: ChecklistItemRecord[];
    }> = [];
    let pctSum = 0;
    let pctCount = 0;
    let missingRequiredTotalCount = 0;

    for (const tx of activeTxs) {
      const items = this.state.checklists.filter((c) => c.transactionId === tx.id);
      const progress = computeChecklistProgress(items);
      allByTransactionId[tx.id] = progress;
      if (progress.completenessPercent !== null) {
        pctSum += progress.completenessPercent;
        pctCount += 1;
      }
      if (progress.missingRequiredCount > 0 || items.length === 0) {
        missingRequiredTotalCount += progress.missingRequiredCount;
        transactionsWithMissingRequired.push({
          transaction: deepClone(tx),
          progress,
          items: deepClone(items),
        });
      }
    }

    return {
      averageCompletenessPercent: pctCount === 0 ? null : Math.round(pctSum / pctCount),
      totalTransactionsChecked: activeTxs.length,
      missingRequiredTotalCount,
      transactionsWithMissingRequired,
      allByTransactionId,
    };
  }

  createChecklistItem(params: {
    transactionId: string;
    title: string;
    description: string;
    required: boolean;
    category: EvidenceCategory;
    actorUid?: string;
  }): ChecklistItemRecord {
    assertRolePermission(this.getActiveRole(), 'checklists:manage');
    const actor = this.getActor(params.actorUid);
    const now = new Date().toISOString();
    const item: ChecklistItemRecord = {
      id: this.nextId(`CHK-${params.transactionId}`),
      workspaceId: DEMO_WORKSPACE_ID,
      transactionId: params.transactionId,
      title: params.title.trim(),
      description: params.description.trim(),
      required: params.required,
      category: params.category,
      status: 'missing',
      linkedEvidenceIds: [],
      createdAt: now,
      updatedAt: now,
      createdBy: actor.uid,
      completedAt: null,
      completedBy: null,
    };
    this.state.checklists.push(item);
    this.persist();
    return deepClone(item);
  }

  updateChecklistItemStatus(params: {
    itemId: string;
    status: ChecklistItemStatus;
    actorUid?: string;
  }): void {
    assertRolePermission(this.getActiveRole(), 'checklists:manage');
    const item = this.state.checklists.find((c) => c.id === params.itemId);
    if (!item) throw new Error('Checklist item not found.');
    const now = new Date().toISOString();
    item.status = params.status;
    item.updatedAt = now;
    if (params.status === 'completed') {
      item.completedAt = now;
      item.completedBy = this.getActor(params.actorUid).uid;
    } else {
      item.completedAt = null;
      item.completedBy = null;
    }
    this.persist();
  }

  linkEvidenceToChecklistItem(itemId: string, evidenceId: string): void {
    assertRolePermission(this.getActiveRole(), 'checklists:manage');
    const item = this.state.checklists.find((c) => c.id === itemId);
    if (!item) throw new Error('Checklist item not found.');
    if (!item.linkedEvidenceIds.includes(evidenceId)) {
      item.linkedEvidenceIds.push(evidenceId);
    }
    if (item.status === 'missing') item.status = 'linked_pending_review';
    item.updatedAt = new Date().toISOString();
    this.persist();
  }

  unlinkEvidenceFromChecklistItem(itemId: string, evidenceId: string): void {
    assertRolePermission(this.getActiveRole(), 'checklists:manage');
    const item = this.state.checklists.find((c) => c.id === itemId);
    if (!item) throw new Error('Checklist item not found.');
    item.linkedEvidenceIds = item.linkedEvidenceIds.filter((id) => id !== evidenceId);
    if (item.linkedEvidenceIds.length === 0 && item.status === 'linked_pending_review') {
      item.status = 'missing';
    }
    item.updatedAt = new Date().toISOString();
    this.persist();
  }

  // ---- Complaints ----
  listComplaints(filters?: {
    transactionId?: string;
    status?: ComplaintStatus | 'all';
    priority?: ComplaintPriority | 'all';
    category?: ComplaintCategory | 'all';
    search?: string;
  }): ComplaintRecord[] {
    let items = [...this.state.complaints];
    if (filters?.transactionId) {
      items = items.filter((c) => c.transactionId === filters.transactionId);
    }
    if (filters?.status && filters.status !== 'all') {
      items = items.filter((c) => c.status === filters.status);
    }
    if (filters?.priority && filters.priority !== 'all') {
      items = items.filter((c) => c.priority === filters.priority);
    }
    if (filters?.category && filters.category !== 'all') {
      items = items.filter((c) => c.category === filters.category);
    }
    if (filters?.search?.trim()) {
      const q = filters.search.trim().toLowerCase();
      items = items.filter((c) =>
        [c.complaintId, c.title, c.description, c.transactionReference, c.customerReference]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q))
      );
    }
    items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
    return deepClone(items);
  }

  getComplaintById(complaintId: string): ComplaintRecord | null {
    const found = this.state.complaints.find((c) => c.id === complaintId);
    return found ? deepClone(found) : null;
  }

  createComplaint(
    input: ComplaintFormInput,
    actorUid?: string,
    actorName?: string
  ): ComplaintRecord {
    assertRolePermission(this.getActiveRole(), 'complaints:create');
    const actor = this.getActor(actorUid, actorName);
    const id = this.nextId('C');
    const now = new Date().toISOString();
    const tx = input.transactionId
      ? this.state.transactions.find((t) => t.id === input.transactionId)
      : null;
    const assignee = input.assignedTo
      ? this.state.members.find((m) => m.uid === input.assignedTo)
      : null;

    const record: ComplaintRecord = {
      id,
      complaintId: id,
      workspaceId: DEMO_WORKSPACE_ID,
      transactionId: tx?.id ?? (input.transactionId || null),
      transactionReference: tx?.transactionReference,
      title: input.title.trim(),
      description: input.description.trim(),
      category: input.category,
      status: input.status,
      priority: input.priority,
      reportedAt: input.reportedAt || now,
      recordedAt: now,
      customerReference: input.customerReference?.trim() || undefined,
      assignedTo: assignee?.uid ?? (input.assignedTo || null),
      assignedToName: assignee?.displayName ?? null,
      linkedEvidenceIds: [],
      resolutionSummary: input.resolutionSummary?.trim() || '',
      createdBy: actor.uid,
      updatedBy: actor.uid,
      createdAt: now,
      updatedAt: now,
      resolvedAt: input.status === 'resolved' || input.status === 'closed' ? now : null,
    };

    this.state.complaints.unshift(record);
    if (record.transactionId) this.recomputeTransactionCounters(record.transactionId);
    this.appendActivity({
      transactionId: record.transactionId ?? undefined,
      transactionReference: record.transactionReference,
      entityType: 'complaint',
      entityId: record.id,
      eventType: 'complaint_created',
      summary: `Logged complaint ${record.complaintId}: ${record.title}.`,
      actorUid: actor.uid,
      actorName: actor.name,
    });
    this.persist();
    return deepClone(record);
  }

  updateComplaint(params: {
    complaintId: string;
    patch: Partial<ComplaintFormInput>;
    actorUid?: string;
    actorName?: string;
  }): ComplaintRecord {
    assertRolePermission(this.getActiveRole(), 'complaints:update');
    const actor = this.getActor(params.actorUid, params.actorName);
    const cmp = this.state.complaints.find((c) => c.id === params.complaintId);
    if (!cmp) throw new Error('Complaint not found.');
    const now = new Date().toISOString();
    Object.assign(cmp, {
      ...params.patch,
      updatedBy: actor.uid,
      updatedAt: now,
    });
    if (params.patch.status === 'resolved' || params.patch.status === 'closed') {
      cmp.resolvedAt = cmp.resolvedAt || now;
    }
    if (cmp.transactionId) this.recomputeTransactionCounters(cmp.transactionId);
    this.persist();
    return deepClone(cmp);
  }

  linkComplaintEvidence(
    complaintId: string,
    evidenceId: string,
    link: boolean
  ): ComplaintRecord {
    assertRolePermission(this.getActiveRole(), 'complaints:update');
    const cmp = this.state.complaints.find((c) => c.id === complaintId);
    if (!cmp) throw new Error('Complaint not found.');
    if (link) {
      if (!cmp.linkedEvidenceIds.includes(evidenceId)) cmp.linkedEvidenceIds.push(evidenceId);
    } else {
      cmp.linkedEvidenceIds = cmp.linkedEvidenceIds.filter((id) => id !== evidenceId);
    }
    cmp.updatedAt = new Date().toISOString();
    this.persist();
    return deepClone(cmp);
  }

  // ---- Relationships & Deterministic Matching ----
  listRelationships(filter?: {
    evidenceId?: string;
    targetId?: string;
    status?: RelationshipStatus | 'all';
  }): EvidenceRelationshipRecord[] {
    let list = [...this.state.relationships];
    if (filter?.evidenceId) list = list.filter((r) => r.sourceEvidenceId === filter.evidenceId);
    if (filter?.targetId) list = list.filter((r) => r.targetId === filter.targetId);
    if (filter?.status && filter.status !== 'all') {
      list = list.filter((r) => r.relationshipStatus === filter.status);
    }
    return deepClone(list);
  }

  createRelationship(params: {
    sourceEvidenceId: string;
    targetType: RelationshipTargetType;
    targetId: string;
    relationshipType: EvidenceRelationshipType;
    status: RelationshipStatus;
    notes?: string;
    actorUid?: string;
  }): EvidenceRelationshipRecord {
    assertRolePermission(this.getActiveRole(), 'intelligence:suggest');
    const actor = this.getActor(params.actorUid);
    const id = this.nextId('REL');
    const now = new Date().toISOString();
    const record: EvidenceRelationshipRecord = {
      id,
      relationshipId: id,
      workspaceId: DEMO_WORKSPACE_ID,
      sourceEvidenceId: params.sourceEvidenceId,
      targetType: params.targetType,
      targetId: params.targetId,
      relationshipType: params.relationshipType,
      relationshipStatus: params.status,
      notes: params.notes,
      createdBy: actor.uid,
      updatedBy: actor.uid,
      createdAt: now,
      updatedAt: now,
    };
    this.state.relationships.unshift(record);
    this.persist();
    return deepClone(record);
  }

  updateRelationshipStatus(
    relationshipId: string,
    status: RelationshipStatus,
    actorUid?: string
  ): void {
    assertRolePermission(this.getActiveRole(), 'relationships:confirm');
    const rel = this.state.relationships.find((r) => r.id === relationshipId);
    if (!rel) throw new Error('Relationship not found.');
    rel.relationshipStatus = status;
    rel.updatedBy = this.getActor(actorUid).uid;
    rel.updatedAt = new Date().toISOString();
    this.persist();
  }

  listMatches(): EvidenceMatchResult[] {
    return deepClone(this.state.matches);
  }

  decideMatch(params: {
    matchId: string;
    decision: 'confirmed' | 'rejected';
    actorUid?: string;
  }): EvidenceMatchResult {
    assertRolePermission(this.getActiveRole(), 'intelligence:review');
    const actor = this.getActor(params.actorUid);
    const match = this.state.matches.find((m) => m.id === params.matchId);
    if (!match) throw new Error('Match suggestion not found.');
    const now = new Date().toISOString();
    match.matchingStatus = params.decision;
    match.reviewedBy = actor.uid;
    match.reviewedAt = now;
    match.updatedAt = now;
    if (params.decision === 'confirmed') {
      const ev = this.state.evidence.find((e) => e.id === match.evidenceId);
      if (ev && !ev.transactionIds.includes(match.candidateTransactionId)) {
        ev.transactionIds.push(match.candidateTransactionId);
        this.recomputeTransactionCounters(match.candidateTransactionId);
      }
    }
    this.persist();
    return deepClone(match);
  }

  getIntelligenceOverview(): IntelligenceOverviewMetrics {
    const activeTxs = this.state.transactions.filter((t) => !t.isArchived);
    const activeEvs = this.state.evidence.filter((e) => !e.isArchived);
    const openComplaintsCount = this.state.complaints.filter(
      (c) => c.status !== 'resolved' && c.status !== 'closed'
    ).length;
    const overview = this.fetchWorkspaceChecklistOverview();
    return {
      pendingMatchingSuggestionsCount: this.state.matches.filter(
        (m) => m.matchingStatus === 'suggested' || m.matchingStatus === 'needs_review'
      ).length,
      conflictSuggestionsCount: this.state.matches.filter((m) => m.matchingStatus === 'conflict')
        .length,
      confirmedRelationshipsCount: this.state.relationships.filter(
        (r) => r.relationshipStatus === 'confirmed'
      ).length,
      evidenceAwaitingReviewCount: activeEvs.filter((e) => e.reviewStatus === 'pending_review')
        .length,
      evidenceHashMismatchCount: activeEvs.filter((e) => e.integrityStatus === 'hash_mismatch')
        .length,
      openComplaintsCount,
      inspectedTransactionsCount: activeTxs.length,
      transactionsWithIncompleteEvidenceCount: overview.transactionsWithMissingRequired.length,
    };
  }

  // ---- Timeline & Activity ----
  listActivity(limitCount = 100): WorkspaceActivityEvent[] {
    return deepClone(
      [...this.state.activity]
        .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
        .slice(0, limitCount)
    );
  }

  appendActivity(params: {
    transactionId?: string;
    transactionReference?: string;
    entityType?: WorkspaceActivityEvent['entityType'];
    entityId?: string;
    eventType: WorkspaceActivityEvent['eventType'];
    summary: string;
    actorUid?: string;
    actorName?: string;
  }): void {
    const actor = this.getActor(params.actorUid, params.actorName);
    this.state.activity.unshift({
      id: this.nextId('ACT'),
      workspaceId: DEMO_WORKSPACE_ID,
      transactionId: params.transactionId,
      transactionReference: params.transactionReference,
      entityType: params.entityType,
      entityId: params.entityId,
      eventType: params.eventType,
      summary: params.summary,
      actorUid: actor.uid,
      actorName: actor.name,
      createdAt: new Date().toISOString(),
    });
  }

  // ---- Evidence Graph ----
  getEvidenceGraphData(): { nodes: GraphNode[]; edges: GraphEdge[]; stats: GraphStats } {
    const { nodes, edges } = buildVittoreEvidenceGraph({
      transactions: this.state.transactions.filter((t) => !t.isArchived),
      evidence: this.state.evidence.filter((e) => !e.isArchived),
      complaints: this.state.complaints,
      relationships: this.state.relationships,
      matches: this.state.matches,
    });
    const degreeMap = new Map<string, number>();
    nodes.forEach((n) => degreeMap.set(n.id, 0));
    edges.forEach((e) => {
      degreeMap.set(e.source, (degreeMap.get(e.source) ?? 0) + 1);
      degreeMap.set(e.target, (degreeMap.get(e.target) ?? 0) + 1);
    });
    const breakdown: GraphStats['nodeTypeBreakdown'] = {
      transaction: 0,
      evidence: 0,
      complaint: 0,
      payment: 0,
      courier: 0,
      agreement: 0,
      refund: 0,
    };
    nodes.forEach((n) => {
      breakdown[n.type] += 1;
    });
    const stats: GraphStats = {
      totalNodes: nodes.length,
      totalEdges: edges.length,
      highRiskCount: nodes.filter((n) => n.riskLevel === 'high').length,
      verifiedCount: nodes.filter((n) => n.status === 'verified').length,
      unassessedCount: nodes.filter((n) => n.riskLevel === 'unassessed').length,
      isolatedCount: Array.from(degreeMap.values()).filter((d) => d === 0).length,
      nodeTypeBreakdown: breakdown,
    };
    return { nodes, edges, stats };
  }

  // ---- Risk Radar ----
  listRiskFindings(): RiskRadarFinding[] {
    return deepClone(this.state.riskFindings);
  }

  getLatestRiskScan(): RiskRadarScanResult | null {
    return this.state.riskScans[0] ? deepClone(this.state.riskScans[0]) : null;
  }

  runRiskRadarScan(): RiskRadarScanResult {
    assertRolePermission(this.getActiveRole(), 'intelligence:run');
    const now = new Date().toISOString();
    const active = this.state.riskFindings.filter(
      (f) => f.status !== 'resolved' && f.status !== 'false_positive'
    );
    const scan: RiskRadarScanResult = {
      scanId: this.nextId('SCAN-VIT'),
      workspaceId: DEMO_WORKSPACE_ID,
      scannedAt: now,
      transactionsScanned: this.state.transactions.length,
      evidenceScanned: this.state.evidence.length,
      complaintsScanned: this.state.complaints.length,
      findingsDetected: this.state.riskFindings.length,
      activeFindingsCount: active.length,
      criticalHighCount: active.filter(
        (f) => f.severity === 'critical' || f.severity === 'high'
      ).length,
      underReviewCount: this.state.riskFindings.filter((f) => f.status === 'under_review').length,
      resolvedCount: this.state.riskFindings.filter(
        (f) => f.status === 'resolved' || f.status === 'false_positive'
      ).length,
      scanDurationMs: 95,
      status: 'complete',
      findings: deepClone(this.state.riskFindings),
    };
    this.state.riskScans.unshift(scan);
    this.persist();
    return deepClone(scan);
  }

  reviewRiskFinding(params: {
    findingId: string;
    action: RiskFindingReviewAction['action'];
    notes?: string;
    expectedVersion?: number;
  }): RiskRadarFinding {
    assertRolePermission(this.getActiveRole(), 'intelligence:review');
    const actor = this.getActor();
    const finding = this.state.riskFindings.find((f) => f.id === params.findingId);
    if (!finding) throw new Error('Risk finding not found.');

    const actionToStatus: Record<RiskFindingReviewAction['action'], RiskFindingStatus> = {
      acknowledge: 'acknowledged',
      mark_under_review: 'under_review',
      confirm_anomaly: 'confirmed_anomaly',
      mark_false_positive: 'false_positive',
      resolve: 'resolved',
      reopen: 'open',
    };
    const nextStatus = actionToStatus[params.action];
    const now = new Date().toISOString();
    const prevStatus = finding.status;
    finding.version = (finding.version ?? 1) + 1;
    finding.status = nextStatus;
    finding.reviewedBy = actor.uid;
    finding.reviewerName = actor.name;
    finding.reviewedAt = now;
    finding.reviewNotes = params.notes || finding.reviewNotes || null;
    finding.lastObservedAt = now;

    const reviewAction: RiskFindingReviewAction = {
      id: this.nextId('RRREV'),
      action: params.action,
      reviewerUid: actor.uid,
      reviewerName: actor.name,
      previousStatus: prevStatus,
      nextStatus,
      notes: params.notes,
      findingVersion: finding.version,
      timestamp: now,
    };
    finding.reviewHistory = [reviewAction, ...(finding.reviewHistory ?? [])];
    this.appendAudit({
      action: `risk_radar.${params.action}`,
      category: 'security',
      targetType: 'risk_finding',
      targetId: finding.id,
      targetLabel: finding.title,
      outcome: 'success',
      summary: `Risk finding ${finding.id} moved ${prevStatus} -> ${nextStatus}.`,
    });
    this.persist();
    return deepClone(finding);
  }

  // ---- Reports ----
  listReports(includeArchived = false): GeneratedReportRecord[] {
    return deepClone(
      this.state.reports.filter((r) => (includeArchived ? true : !r.isArchived))
    );
  }

  createReportRecord(
    input: Omit<GeneratedReportRecord, 'id' | 'workspaceId' | 'createdAt' | 'updatedAt'>
  ): GeneratedReportRecord {
    assertRolePermission(this.getActiveRole(), 'reports:create');
    const now = new Date().toISOString();
    const record: GeneratedReportRecord = {
      ...input,
      id: this.nextId('RPT-VIT'),
      workspaceId: DEMO_WORKSPACE_ID,
      createdAt: now,
      updatedAt: now,
    };
    this.state.reports.unshift(record);
    this.appendAudit({
      action: 'report.generated',
      category: 'report',
      targetType: 'report',
      targetId: record.id,
      targetLabel: record.title,
      outcome: 'success',
      summary: `Generated demo report ${record.reportNumber} (${record.title}).`,
    });
    this.persist();
    return deepClone(record);
  }

  toggleArchiveReport(reportId: string, archive: boolean): void {
    assertRolePermission(this.getActiveRole(), 'reports:create');
    const report = this.state.reports.find((r) => r.id === reportId);
    if (!report) throw new Error('Report not found.');
    report.isArchived = archive;
    report.updatedAt = new Date().toISOString();
    this.persist();
  }

  // ---- Sharing & Public Share Verification ----
  listShares(): ShareLinkRecord[] {
    return deepClone(this.state.shares);
  }

  createShare(params: {
    resourceType: ShareLinkRecord['resourceType'];
    resourceIds: string[];
    title: string;
    description?: string;
    expiresInDays?: number;
    maxUses?: number;
    allowDownload?: boolean;
    redactedOnly?: boolean;
    recipientEmail?: string;
  }): { share: ShareLinkRecord; rawToken: string } {
    assertRolePermission(this.getActiveRole(), 'shares:create');
    const actor = this.getActor();
    const id = this.nextId('SHARE');
    const rawToken = `vittore-demo-token-${id.toLowerCase()}`;
    const now = new Date();
    const expires = new Date(
      now.getTime() + (params.expiresInDays ?? 14) * 24 * 60 * 60 * 1000
    ).toISOString();
    const share: ShareLinkRecord = {
      id,
      workspaceId: DEMO_WORKSPACE_ID,
      resourceType: params.resourceType,
      resourceIds: params.resourceIds,
      title: params.title.trim(),
      description: params.description?.trim() || undefined,
      tokenHash: `demo_hash_${id}`,
      expiresAt: expires,
      maxUses: params.maxUses ?? 25,
      useCount: 0,
      isRevoked: false,
      allowDownload: Boolean(params.allowDownload),
      redactedOnly: Boolean(params.redactedOnly),
      recipientEmail: params.recipientEmail || null,
      requiresPassword: false,
      createdBy: actor.uid,
      createdByName: actor.name,
      createdAt: now.toISOString(),
      updatedAt: now.toISOString(),
    };
    this.state.shares.unshift(share);
    this.state.shareTokens[id] = rawToken;
    this.appendAudit({
      action: 'sharing.link_created',
      category: 'sharing',
      targetType: 'share_link',
      targetId: share.id,
      targetLabel: share.title,
      outcome: 'success',
      summary: `Created demo external share ${share.id} (${share.title}).`,
    });
    this.persist();
    return { share: deepClone(share), rawToken };
  }

  revokeShare(shareId: string): void {
    assertRolePermission(this.getActiveRole(), 'shares:revoke');
    const actor = this.getActor();
    const share = this.state.shares.find((s) => s.id === shareId);
    if (!share) throw new Error('Share link not found.');
    const now = new Date().toISOString();
    share.isRevoked = true;
    share.revokedAt = now;
    share.revokedBy = actor.uid;
    share.updatedAt = now;
    this.appendAudit({
      action: 'sharing.link_revoked',
      category: 'sharing',
      targetType: 'share_link',
      targetId: share.id,
      targetLabel: share.title,
      outcome: 'success',
      summary: `Revoked demo external share ${share.id}.`,
    });
    this.persist();
  }

  verifyPublicShare(params: {
    shareId: string;
    token: string;
  }):
    | {
        ok: true;
        workspaceName: string;
        currency: string;
        share: ShareLinkRecord;
        transactions: TransactionRecord[];
        evidence: EvidenceRecord[];
      }
    | { ok: false; code: string; message: string } {
    const share = this.state.shares.find((s) => s.id === params.shareId);
    if (!share) {
      return { ok: false, code: 'SHARE_NOT_FOUND', message: 'Demo share link not found.' };
    }
    const expectedToken = this.state.shareTokens[params.shareId];
    if (!expectedToken || params.token !== expectedToken) {
      return { ok: false, code: 'INVALID_SHARE_TOKEN', message: 'Invalid share token.' };
    }
    if (share.isRevoked) {
      return { ok: false, code: 'SHARE_REVOKED', message: 'This demo share link has been revoked.' };
    }
    if (new Date(share.expiresAt).getTime() < Date.now()) {
      return { ok: false, code: 'SHARE_EXPIRED', message: 'This demo share link has expired.' };
    }
    if (share.useCount >= share.maxUses) {
      return { ok: false, code: 'SHARE_LIMIT_REACHED', message: 'Maximum demo share views reached.' };
    }

    share.useCount += 1;
    share.lastAccessedAt = new Date().toISOString();
    this.persist();

    const resourceSet = new Set(share.resourceIds);
    const transactions = this.state.transactions.filter((t) => resourceSet.has(t.id));
    let evidence = this.state.evidence.filter(
      (e) =>
        resourceSet.has(e.id) ||
        e.transactionIds.some((txId) => resourceSet.has(txId))
    );
    if (share.redactedOnly) {
      evidence = evidence.filter((e) => e.isRedactedDerivative || e.category !== 'invoice');
    }

    return {
      ok: true,
      workspaceName: `${this.state.workspace.name} (DEMO)`,
      currency: this.state.workspace.currency,
      share: deepClone(share),
      transactions: deepClone(transactions),
      evidence: deepClone(evidence),
    };
  }

  // ---- Audit & Notifications ----
  listAuditLogs(): AuditLogRecord[] {
    return deepClone(this.state.auditLogs);
  }

  appendAudit(params: Omit<AuditLogRecord, 'id' | 'workspaceId' | 'actorUid' | 'actorName' | 'actorRole' | 'createdAt'>): void {
    const actor = this.getActor();
    this.state.auditLogs.unshift({
      id: this.nextId('AUD-VIT'),
      workspaceId: DEMO_WORKSPACE_ID,
      actorUid: actor.uid,
      actorEmail: actor.email,
      actorName: actor.name,
      actorRole: actor.role,
      ...params,
      createdAt: new Date().toISOString(),
    });
  }

  getNotifications(): WorkspaceNotificationItem[] {
    const overview = this.fetchWorkspaceChecklistOverview();
    const canInvite = hasPermission(this.getActiveRole(), 'members:invite');
    return buildWorkspaceNotifications({
      transactions: this.state.transactions.filter((t) => !t.isArchived),
      evidence: this.state.evidence.filter((e) => !e.isArchived),
      complaints: this.state.complaints,
      checklistGaps: overview.transactionsWithMissingRequired.map((entry) => ({
        transaction: entry.transaction,
        missingRequiredCount: entry.progress.missingRequiredCount,
        uninitialized: entry.items.length === 0,
      })),
      invitations: canInvite ? this.state.invitations : [],
    });
  }

  // ---- Analytics Helper (BDT Recognized vs Invoiced vs Partial Settlement) ----
  getVittoreRevenueBreakdown(): {
    grossOrderInvoicedMinor: number;
    excludedFailedPaymentsMinor: number;
    validInvoicedRevenueMinor: number;
    collectedCashMinor: number;
    refundedMinor: number;
    netCollectedMinor: number;
    uncollectedPartialMinor: number;
    partialSettlementCases: Array<{
      transactionId: string;
      customerName: string;
      invoicedMinor: number;
      receivedMinor: number;
      shortfallMinor: number;
    }>;
  } {
    const active = this.state.transactions.filter((t) => !t.isArchived);
    let gross = 0;
    let excludedFailed = 0;
    let validInvoiced = 0;
    let collected = 0;
    let refunded = 0;
    const partialSettlementCases: Array<{
      transactionId: string;
      customerName: string;
      invoicedMinor: number;
      receivedMinor: number;
      shortfallMinor: number;
    }> = [];

    for (const tx of active) {
      gross += tx.totalAmountMinor;
      const meta = VITTORE_SETTLEMENT_META[tx.id];
      if (tx.paymentStatus === 'failed') {
        excludedFailed += tx.totalAmountMinor;
        continue;
      }
      validInvoiced += tx.totalAmountMinor;
      const received =
        meta?.receivedAmountMinor ??
        (tx.paymentStatus === 'paid' || tx.paymentStatus === 'refunded'
          ? tx.totalAmountMinor
          : tx.paymentStatus === 'partially_paid'
          ? Math.max(0, tx.totalAmountMinor - 20000)
          : 0);
      collected += received;
      if (tx.paymentStatus === 'refunded') {
        refunded += tx.totalAmountMinor;
      }
      if (tx.paymentStatus === 'partially_paid' && received < tx.totalAmountMinor) {
        partialSettlementCases.push({
          transactionId: tx.id,
          customerName: tx.customerName,
          invoicedMinor: tx.totalAmountMinor,
          receivedMinor: received,
          shortfallMinor: tx.totalAmountMinor - received,
        });
      }
    }

    return {
      grossOrderInvoicedMinor: gross,
      excludedFailedPaymentsMinor: excludedFailed,
      validInvoicedRevenueMinor: validInvoiced,
      collectedCashMinor: collected,
      refundedMinor: refunded,
      netCollectedMinor: collected - refunded,
      uncollectedPartialMinor: validInvoiced - collected,
      partialSettlementCases,
    };
  }
}

export const demoRepository = new DemoRepositoryImpl();
