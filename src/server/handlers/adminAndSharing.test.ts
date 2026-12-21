import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import type { AuditLogRecord, InvitationRecord } from '../../types/admin.ts';
import type { WorkspaceRole } from '../../types/auth.ts';
import type { WorkspaceMemberRecord, WorkspaceRecord } from '../../types/workspace.ts';
import type { VerifiedCaller } from '../firebaseTokenVerifier.ts';
import { hashSha256Hex } from '../sharePassword.ts';
import { buildAuditLogPayload, sanitizeAuditMetadata } from './auditLog.ts';
import type { AdminWorkspaceStore, StoredShareLinkInternal } from './adminStore.ts';
import {
  handleAdminAcceptInvitation,
  handleAdminCreateInvitation,
  handleAdminCreateShare,
  handleAdminLeaveWorkspace,
  handleAdminListAuditLogs,
  handleAdminResendInvitation,
  handleAdminRevokeInvitation,
  handleAdminRevokeShare,
  handleAdminTransferOwnership,
  handleAdminUpdateMemberRole,
  handleAdminUpdateMemberStatus,
  handleAdminUpdateWorkspace,
} from './adminHandlers.ts';
import { handleVerifyPublicShare, type PublicShareStore } from './shareHandler.ts';
import { handlePublicShareFileRetrieve, type EvidenceGatewayStore, type GatewayEvidenceDoc } from './evidenceGateway.ts';
import { resetTestMemoryStore } from '../rateLimiterService.ts';

const TEST_CLIENT_IP = '198.51.100.42';

function makeWorkspace(overrides: Partial<WorkspaceRecord> = {}): WorkspaceRecord {
  const now = '2026-12-08T10:00:00.000Z';
  return {
    id: 'ws_alpha_001',
    name: 'Alpha Trade Co',
    slug: 'alpha-trade-co',
    businessType: 'ecommerce',
    country: 'US',
    currency: 'USD',
    timezone: 'UTC',
    referencePrefix: 'AT',
    defaultTransactionCategory: 'physical_goods',
    aiHumanReviewRequired: true,
    aiAutoSuggestEnabled: false,
    onboardingCompleted: true,
    status: 'active',
    ownerUid: 'uid_owner',
    createdBy: 'uid_owner',
    createdAt: now,
    updatedAt: now,
    ...overrides,
  };
}

function makeMember(
  uid: string,
  role: WorkspaceRole,
  email: string,
  status: WorkspaceMemberRecord['status'] = 'active'
): WorkspaceMemberRecord {
  const now = '2026-12-08T10:00:00.000Z';
  return {
    uid,
    workspaceId: 'ws_alpha_001',
    email,
    displayName: email.split('@')[0] || uid,
    role,
    status,
    joinedAt: now,
    updatedAt: now,
  };
}

interface MockHarness {
  workspace: WorkspaceRecord;
  members: Map<string, WorkspaceMemberRecord>;
  invitations: Map<string, InvitationRecord>;
  shares: Map<string, StoredShareLinkInternal>;
  auditLogs: AuditLogRecord[];
  scopedResources: Map<string, { workspaceId: string; type: string; data: Record<string, unknown> }>;
  blobs: Map<string, Buffer>;
  adminStore: AdminWorkspaceStore;
  publicShareStore: PublicShareStore;
  gatewayStore: EvidenceGatewayStore;
}

function createHarness(): MockHarness {
  let workspace = makeWorkspace();
  const members = new Map<string, WorkspaceMemberRecord>([
    ['uid_owner', makeMember('uid_owner', 'owner', 'owner@alpha.com')],
    ['uid_admin', makeMember('uid_admin', 'admin', 'admin@alpha.com')],
    ['uid_manager', makeMember('uid_manager', 'manager', 'manager@alpha.com')],
    ['uid_analyst', makeMember('uid_analyst', 'analyst', 'analyst@alpha.com')],
    ['uid_viewer', makeMember('uid_viewer', 'viewer', 'viewer@alpha.com')],
  ]);
  const invitations = new Map<string, InvitationRecord>();
  const shares = new Map<string, StoredShareLinkInternal>();
  const auditLogs: AuditLogRecord[] = [];
  const blobs = new Map<string, Buffer>([
    ['workspaces/ws_alpha_001/evidence/ev_doc_001/receipt.pdf', Buffer.from('%PDF-1.4 receipt')],
  ]);

  const scopedResources = new Map<
    string,
    { workspaceId: string; type: string; data: Record<string, unknown> }
  >([
    [
      'evidence:ev_doc_001',
      {
        workspaceId: 'ws_alpha_001',
        type: 'evidence',
        data: {
          id: 'ev_doc_001',
          workspaceId: 'ws_alpha_001',
          originalFileName: 'receipt.pdf',
          safeFileName: 'receipt.pdf',
          storagePath: 'workspaces/ws_alpha_001/evidence/ev_doc_001/receipt.pdf',
          fileSizeBytes: 16,
          contentType: 'application/pdf',
          fileExtension: 'pdf',
          category: 'receipt',
          description: 'Customer receipt PDF',
          uploadedBy: 'uid_owner',
          uploadedByName: 'Owner',
          uploadedAt: '2026-12-08T10:00:00.000Z',
          updatedAt: '2026-12-08T10:00:00.000Z',
          updatedBy: 'uid_owner',
          transactionIds: ['tx_001'],
          primaryTransactionId: 'tx_001',
          reviewStatus: 'verified',
          extractionStatus: 'not_requested',
          integrityStatus: 'hash_matches',
          sha256: crypto.createHash('sha256').update(Buffer.from('%PDF-1.4 receipt')).digest('hex'),
          hashAlgorithm: 'SHA-256',
          isArchived: false,
        },
      },
    ],
    [
      'transaction:tx_001',
      {
        workspaceId: 'ws_alpha_001',
        type: 'transaction',
        data: {
          id: 'tx_001',
          transactionReference: 'AT-1001',
          transactionCategory: 'physical_goods',
          customerName: 'Acme Buyer',
          productOrService: 'Industrial Valve',
          quantity: 2,
          totalAmountMinor: 25000,
          currency: 'USD',
          orderDate: '2026-12-01',
          paymentMethod: 'card',
          paymentStatus: 'paid',
          deliveryStatus: 'delivered',
          transactionStatus: 'verified',
        },
      },
    ],
    [
      'dispute_packet:tx_001',
      {
        workspaceId: 'ws_alpha_001',
        type: 'dispute_packet',
        data: { id: 'tx_001' },
      },
    ],
    [
      'report:rep_001',
      {
        workspaceId: 'ws_alpha_001',
        type: 'report',
        data: {
          id: 'rep_001',
          reportNumber: 'RPT-2026-001',
          title: 'Q4 Dispute Readiness Summary',
          reportType: 'dispute_packet',
          summary: 'Verified delivery and payment record attached.',
          createdAt: '2026-12-08T10:00:00.000Z',
        },
      },
    ],
    [
      'evidence:ev_other_ws',
      {
        workspaceId: 'ws_beta_999',
        type: 'evidence',
        data: { id: 'ev_other_ws', workspaceId: 'ws_beta_999' },
      },
    ],
  ]);

  const adminStore: AdminWorkspaceStore = {
    async getWorkspace(workspaceId) {
      return workspaceId === workspace.id ? { ...workspace } : null;
    },
    async updateWorkspaceSettings({ patch, auditInput }) {
      workspace = { ...workspace, ...patch, updatedAt: new Date().toISOString() };
      auditLogs.unshift(buildAuditLogPayload(auditInput));
      return { ...workspace };
    },
    async listMembers() {
      return Array.from(members.values());
    },
    async getMember(workspaceId, uid) {
      if (workspaceId !== workspace.id) return null;
      return members.get(uid) ?? null;
    },
    async updateMemberRole({ targetUid, newRole, auditInput }) {
      const m = members.get(targetUid);
      if (m) members.set(targetUid, { ...m, role: newRole });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
    },
    async updateMemberStatus({ targetUid, status, auditInput }) {
      const m = members.get(targetUid);
      if (m) members.set(targetUid, { ...m, status });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
    },
    async transferOwnership({ currentOwnerUid, newOwnerUid, auditInput }) {
      const oldMem = members.get(currentOwnerUid)!;
      const newMem = members.get(newOwnerUid)!;
      workspace = { ...workspace, ownerUid: newOwnerUid };
      members.set(currentOwnerUid, { ...oldMem, role: 'admin' });
      members.set(newOwnerUid, { ...newMem, role: 'owner' });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
    },
    async listInvitations() {
      return Array.from(invitations.values());
    },
    async getInvitation(_workspaceId, invitationId) {
      return invitations.get(invitationId) ?? null;
    },
    async createInvitation({ invitation, auditInput }) {
      const now = new Date().toISOString();
      const rec: InvitationRecord = { ...invitation, createdAt: now, updatedAt: now };
      invitations.set(rec.id, rec);
      auditLogs.unshift(buildAuditLogPayload(auditInput));
      return rec;
    },
    async resendInvitation({ invitationId, tokenHash, expiresAt, auditInput }) {
      const existing = invitations.get(invitationId)!;
      const updated: InvitationRecord = {
        ...existing,
        tokenHash,
        expiresAt,
        status: 'pending',
        resentAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      };
      invitations.set(invitationId, updated);
      auditLogs.unshift(buildAuditLogPayload(auditInput));
      return updated;
    },
    async revokeInvitation({ invitationId, actorUid, auditInput }) {
      const existing = invitations.get(invitationId)!;
      invitations.set(invitationId, {
        ...existing,
        status: 'revoked',
        revokedBy: actorUid,
        revokedAt: new Date().toISOString(),
      });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
    },
    async acceptInvitation({ workspaceId, invitationId, actorUid, actorEmail, actorDisplayName, auditInput }) {
      const inv = invitations.get(invitationId)!;
      if (inv.status !== 'pending') {
        throw new Error(`CONFLICT: This invitation has already been ${inv.status}.`);
      }
      if (new Date(inv.expiresAt).getTime() <= Date.now()) {
        throw new Error('EXPIRED: This invitation has expired.');
      }
      invitations.set(invitationId, {
        ...inv,
        status: 'accepted',
        acceptedBy: actorUid,
        acceptedAt: new Date().toISOString(),
      });
      members.set(actorUid, {
        uid: actorUid,
        workspaceId,
        email: actorEmail.toLowerCase(),
        displayName: actorDisplayName,
        role: inv.role,
        status: 'active',
        joinedAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
      });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
      return { workspaceId, workspaceName: inv.workspaceName, role: inv.role };
    },
    async listShareLinks() {
      return Array.from(shares.values());
    },
    async getShareLink(_workspaceId, shareId) {
      return shares.get(shareId) ?? null;
    },
    async verifyScopedResourceExists(workspaceId, resourceType, resourceId) {
      const entry = scopedResources.get(`${resourceType}:${resourceId}`);
      return Boolean(entry && entry.workspaceId === workspaceId);
    },
    async createShareLink({ share, auditInput }) {
      const now = new Date().toISOString();
      const rec: StoredShareLinkInternal = { ...share, createdAt: now, updatedAt: now };
      shares.set(rec.id, rec);
      auditLogs.unshift(buildAuditLogPayload(auditInput));
      return rec;
    },
    async revokeShareLink({ shareId, actorUid, auditInput }) {
      const existing = shares.get(shareId)!;
      shares.set(shareId, {
        ...existing,
        isRevoked: true,
        revokedBy: actorUid,
        revokedAt: new Date().toISOString(),
      });
      auditLogs.unshift(buildAuditLogPayload(auditInput));
    },
    async appendAuditLog(input) {
      const log = buildAuditLogPayload(input);
      auditLogs.unshift(log);
      return log;
    },
    async listAuditLogs() {
      return [...auditLogs];
    },
  };

  const publicShareStore: PublicShareStore = {
    async isWorkspaceActive(wsId) {
      return wsId === workspace.id && workspace.status === 'active';
    },
    async getShare(wsId, shareId) {
      const s = shares.get(shareId);
      if (!s || s.workspaceId !== wsId) return null;
      return s;
    },
    async recordShareAccess({ shareId, nextUseCount, outcome, summary, action, actorEmail, actorUid }) {
      const s = shares.get(shareId);
      if (s && outcome === 'success') {
        shares.set(shareId, { ...s, useCount: nextUseCount });
      }
      auditLogs.unshift(
        buildAuditLogPayload({
          workspaceId: workspace.id,
          actorUid: actorUid || 'external_viewer',
          actorEmail,
          actorName: actorEmail || 'External Recipient',
          actorRole: 'external',
          action,
          category: 'sharing',
          targetType: 'share',
          targetId: shareId,
          outcome,
          summary,
        })
      );
    },
    async getEvidenceItems(_wsId, evidenceIds) {
      return evidenceIds
        .map((id) => scopedResources.get(`evidence:${id}`)?.data)
        .filter((d): d is Record<string, unknown> => Boolean(d));
    },
    async getScopedTransactionsAndPackets({ transactionIds, includeDisputeDetails }) {
      const transactions = transactionIds
        .map((id) => scopedResources.get(`transaction:${id}`)?.data)
        .filter((d): d is Record<string, unknown> => Boolean(d));
      const linkedEvidence = [scopedResources.get('evidence:ev_doc_001')!.data];
      const complaints = includeDisputeDetails
        ? [{ id: 'cmp_001', transactionId: 'tx_001', title: 'Late delivery claim', status: 'open', priority: 'high', description: 'Tracking delayed by 2 days.', category: 'delivery', reportedAt: '2026-12-05' }]
        : [];
      const aiFindings = includeDisputeDetails
        ? [
            { id: 'ms_1', transactionId: 'tx_001', evidenceId: 'ev_doc_001', matchingStatus: 'confirmed', deterministicScore: 0.94, explanation: 'Invoice matches amount', provenance: 'human_reviewed' },
            { id: 'ms_2', transactionId: 'tx_001', evidenceId: 'ev_doc_001', matchingStatus: 'suggested', deterministicScore: 0.72, explanation: 'Potential tracking link', provenance: 'ai_suggestion' },
          ]
        : [];
      return { transactions, complaints, aiFindings, linkedEvidence };
    },
    async getScopedReports(_wsId, reportIds) {
      return reportIds
        .map((id) => scopedResources.get(`report:${id}`)?.data)
        .filter((d): d is Record<string, unknown> => Boolean(d));
    },
  };

  const gatewayStore: EvidenceGatewayStore = {
    async getWorkspace(wsId) {
      return wsId === workspace.id ? { id: workspace.id, status: workspace.status } : null;
    },
    async getMember() {
      return null;
    },
    async getTransaction() {
      return null;
    },
    async getEvidence(_wsId, evidenceId) {
      const d = scopedResources.get(`evidence:${evidenceId}`)?.data;
      return d ? (d as unknown as GatewayEvidenceDoc) : null;
    },
    async getShareLink(wsId, shareId) {
      const s = shares.get(shareId);
      if (!s || s.workspaceId !== wsId) return null;
      return {
        id: s.id,
        workspaceId: s.workspaceId,
        resourceType: s.resourceType,
        resourceIds: s.resourceIds,
        title: s.title,
        tokenHash: s.tokenHash,
        passwordHash: s.passwordHash,
        recipientEmail: s.recipientEmail,
        expiresAt: s.expiresAt,
        maxUses: s.maxUses,
        useCount: s.useCount,
        isRevoked: s.isRevoked,
        allowDownload: s.allowDownload,
      };
    },
    async storageObjectExists(p) {
      return blobs.has(p);
    },
    async putStorageObject() {
      return { generation: '1' };
    },
    async readStorageObject(p) {
      return blobs.get(p) ?? null;
    },
    async deleteStorageObject() {
      return { deleted: true, preconditionFailed: false };
    },
    async commitEvidenceUpload() {},
    async commitIntegrityRecheck() {},
    async consumeShareFileAccess({ shareId, incrementUse, outcome, action, summary, actorEmail, actorUid }) {
      const s = shares.get(shareId);
      if (!s) return { allowed: false, code: 'SHARE_NOT_FOUND' };
      if (s.isRevoked) return { allowed: false, code: 'SHARE_REVOKED' };
      if (incrementUse) {
        if (s.maxUses <= 0 || s.useCount >= s.maxUses) {
          return { allowed: false, code: 'SHARE_MAX_USES_EXCEEDED' };
        }
        s.useCount += 1;
        shares.set(shareId, { ...s });
      }
      auditLogs.unshift(
        buildAuditLogPayload({
          workspaceId: workspace.id,
          actorUid: actorUid || 'external_viewer',
          actorEmail,
          actorName: actorEmail || 'External Recipient',
          actorRole: 'external',
          action,
          category: 'sharing',
          targetType: 'share',
          targetId: shareId,
          outcome,
          summary,
        })
      );
      return { allowed: true, useCount: s.useCount };
    },
  };

  return {
    workspace,
    members,
    invitations,
    shares,
    auditLogs,
    scopedResources,
    blobs,
    adminStore,
    publicShareStore,
    gatewayStore,
  };
}

function tokenFor(uid: string, email: string, emailVerified = true): (h: string | undefined) => Promise<VerifiedCaller> {
  return async (h) => {
    if (!h?.startsWith('Bearer ')) throw new Error('Missing bearer');
    return { uid, email, emailVerified };
  };
}

describe('Prompt 09 Admin, Team Governance, Sharing & Audit Server Tests', () => {
  it('enforces auth, email verification, RBAC, and logs denied attempts on workspace updates', async () => {
    resetTestMemoryStore();
    const h = createHarness();

    const unauth = await handleAdminUpdateWorkspace({
      authHeader: undefined,
      rawBody: { workspaceId: 'ws_alpha_001', updates: { name: 'Hacked' } },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com') },
    });
    assert.equal(unauth.status, 401);

    const unverified = await handleAdminUpdateWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', updates: { name: 'Hacked' } },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com', false) },
    });
    assert.equal(unverified.status, 403);

    const analystDenied = await handleAdminUpdateWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', updates: { name: 'Unauthorized Name' } },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_analyst', 'analyst@alpha.com') },
    });
    assert.equal(analystDenied.status, 403);
    assert.equal(h.auditLogs[0]?.action, 'authz.access_denied');
    assert.equal(h.auditLogs[0]?.outcome, 'denied');

    const adminOk = await handleAdminUpdateWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', updates: { name: 'Alpha Verified LLC' } },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(adminOk.status, 200);
    assert.equal((adminOk.body as { workspace: WorkspaceRecord }).workspace.name, 'Alpha Verified LLC');
    assert.equal(h.auditLogs[0]?.action, 'workspace.settings_updated');
  });

  it('prevents privilege escalation on member role edits and enforces atomic ownership transfer', async () => {
    const h = createHarness();

    // Admin cannot edit owner role
    const editOwnerDenied = await handleAdminUpdateMemberRole({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', targetUid: 'uid_owner', newRole: 'viewer' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(editOwnerDenied.status, 403);

    // Admin cannot edit own role
    const selfEditDenied = await handleAdminUpdateMemberRole({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', targetUid: 'uid_admin', newRole: 'viewer' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(selfEditDenied.status, 403);

    // Non-owner cannot transfer ownership
    const nonOwnerTransfer = await handleAdminTransferOwnership({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', newOwnerUid: 'uid_admin', confirmationText: 'TRANSFER' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(nonOwnerTransfer.status, 403);

    // Wrong confirmation phrase blocked
    const badConfirm = await handleAdminTransferOwnership({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', newOwnerUid: 'uid_admin', confirmationText: 'WRONG' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com') },
    });
    assert.equal(badConfirm.status, 400);

    // Owner cannot leave before transferring ownership
    const ownerLeaveDenied = await handleAdminLeaveWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com') },
    });
    assert.equal(ownerLeaveDenied.status, 403);

    // Valid transfer demotes prior owner to admin and elevates new owner
    const transferOk = await handleAdminTransferOwnership({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', newOwnerUid: 'uid_admin', confirmationText: 'TRANSFER' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com') },
    });
    assert.equal(transferOk.status, 200);
    assert.equal(h.members.get('uid_admin')?.role, 'owner');
    assert.equal(h.members.get('uid_owner')?.role, 'admin');

    // Former owner (now admin) can voluntarily leave workspace
    const formerOwnerLeave = await handleAdminLeaveWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_owner', 'owner@alpha.com') },
    });
    assert.equal(formerOwnerLeave.status, 200);
    assert.equal(h.members.get('uid_owner')?.status, 'removed');
  });

  it('supports member suspend, reactivate, and remove lifecycle cleanly', async () => {
    const h = createHarness();

    const suspendOk = await handleAdminUpdateMemberStatus({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', targetUid: 'uid_viewer', action: 'suspend' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(suspendOk.status, 200);
    assert.equal(h.members.get('uid_viewer')?.status, 'suspended');

    // Suspended member loses API access immediately
    const suspendedBlocked = await handleAdminLeaveWorkspace({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_viewer', 'viewer@alpha.com') },
    });
    assert.equal(suspendedBlocked.status, 403);

    const reactivateOk = await handleAdminUpdateMemberStatus({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', targetUid: 'uid_viewer', action: 'reactivate' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(reactivateOk.status, 200);
    assert.equal(h.members.get('uid_viewer')?.status, 'active');

    const removeOk = await handleAdminUpdateMemberStatus({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', targetUid: 'uid_viewer', action: 'remove' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(removeOk.status, 200);
    assert.equal(h.members.get('uid_viewer')?.status, 'removed');
  });

  it('enforces hashed single-use invitations, duplicate check, token rotation on resend, revoke, and email binding', async () => {
    const h = createHarness();

    const createRes = await handleAdminCreateInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', email: 'new.analyst@partner.com', role: 'analyst', expiresInDays: 7 },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(createRes.status, 201);
    const createdBody = createRes.body as { invitation: InvitationRecord; plainToken: string };
    const storedInv = h.invitations.get(createdBody.invitation.id)!;
    // Plain token is never stored in DB — only SHA-256 hex digest
    assert.notEqual(storedInv.tokenHash, createdBody.plainToken);
    assert.equal(storedInv.tokenHash, hashSha256Hex(createdBody.plainToken));

    // Duplicate active pending invite blocked
    const dupRes = await handleAdminCreateInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', email: 'new.analyst@partner.com', role: 'viewer' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(dupRes.status, 409);

    // Resend rotates token hash and invalidates old token
    const resendRes = await handleAdminResendInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: storedInv.id },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(resendRes.status, 200);
    const rotatedToken = (resendRes.body as { plainToken: string }).plainToken;
    assert.notEqual(rotatedToken, createdBody.plainToken);

    const oldTokenRejected = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: storedInv.id, token: createdBody.plainToken },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_new', 'new.analyst@partner.com') },
    });
    assert.equal(oldTokenRejected.status, 403);

    // Email mismatch rejected
    const wrongEmailRejected = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: storedInv.id, token: rotatedToken },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_wrong', 'attacker@evil.com') },
    });
    assert.equal(wrongEmailRejected.status, 403);

    // Correct email & rotated token succeeds (single-use)
    const acceptOk = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: storedInv.id, token: rotatedToken },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_new', 'new.analyst@partner.com') },
    });
    assert.equal(acceptOk.status, 200);
    assert.equal(h.members.get('uid_new')?.role, 'analyst');

    // Replay of accepted invitation blocked
    const replayBlocked = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: storedInv.id, token: rotatedToken },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_new', 'new.analyst@partner.com') },
    });
    assert.equal(replayBlocked.status, 409);

    // Revoked invitation cannot be accepted
    const create2 = await handleAdminCreateInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', email: 'revoked@partner.com', role: 'viewer' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    const body2 = create2.body as { invitation: InvitationRecord; plainToken: string };
    const revokeRes = await handleAdminRevokeInvitation({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: body2.invitation.id },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(revokeRes.status, 200);

    const revokedAccept = await handleAdminAcceptInvitation({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', invitationId: body2.invitation.id, token: body2.plainToken },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_rev', 'revoked@partner.com') },
    });
    assert.equal(revokedAccept.status, 409);
  });

  it('enforces scoped external sharing with scrypt password, recipient email restriction, download guard, and instant revocation', async () => {
    const h = createHarness();

    // Cross-workspace resource blocked
    const crossWsBlocked = await handleAdminCreateShare({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        resourceType: 'evidence',
        resourceIds: ['ev_other_ws'],
        title: 'Cross-tenant leak attempt',
      },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_manager', 'manager@alpha.com') },
    });
    assert.equal(crossWsBlocked.status, 404);

    // Create protected dispute packet share
    const shareRes = await handleAdminCreateShare({
      authHeader: 'Bearer tok',
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        resourceType: 'dispute_packet',
        resourceIds: ['tx_001'],
        title: 'Chargeback Dispute Packet AT-1001',
        recipientEmail: 'auditor@bank.com',
        password: 'StrongPassword#2026',
        maxUses: 3,
        allowDownload: false,
      },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_manager', 'manager@alpha.com') },
    });
    assert.equal(shareRes.status, 201);
    const shareBody = shareRes.body as { share: { id: string; requiresPassword: boolean }; plainToken: string };
    assert.equal(shareBody.share.requiresPassword, true);

    // Anonymous verification rejected because recipientEmail is set
    const anonVerify = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', shareId: shareBody.share.id, token: shareBody.plainToken },
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext', 'auditor@bank.com') },
    });
    assert.equal(anonVerify.status, 401);
    assert.equal((anonVerify.body as { code: string }).code, 'SHARE_RECIPIENT_AUTH_REQUIRED');

    // Wrong recipient rejected
    const wrongRecipient = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', shareId: shareBody.share.id, token: shareBody.plainToken },
      authHeader: 'Bearer ext',
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext_bad', 'other@bank.com') },
    });
    assert.equal(wrongRecipient.status, 403);

    // Correct recipient without password gets SHARE_PASSWORD_REQUIRED
    const missingPass = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', shareId: shareBody.share.id, token: shareBody.plainToken },
      authHeader: 'Bearer ext',
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(missingPass.status, 401);
    assert.equal((missingPass.body as { code: string }).code, 'SHARE_PASSWORD_REQUIRED');

    // Wrong password rejected
    const wrongPass = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: shareBody.share.id,
        token: shareBody.plainToken,
        password: 'WrongPassword!',
      },
      authHeader: 'Bearer ext',
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(wrongPass.status, 403);

    // Correct recipient + password succeeds and distinguishes human_reviewed vs ai_suggestion
    const okVerify = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: shareBody.share.id,
        token: shareBody.plainToken,
        password: 'StrongPassword#2026',
      },
      authHeader: 'Bearer ext',
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(okVerify.status, 200);
    const verifyData = okVerify.body as {
      transactions: unknown[];
      complaints: unknown[];
      aiFindings: { provenance: string }[];
      evidenceItems: unknown[];
    };
    assert.equal(verifyData.transactions.length, 1);
    assert.equal(verifyData.complaints.length, 1);
    assert.equal(verifyData.aiFindings.some((f) => f.provenance === 'human_reviewed'), true);
    assert.equal(verifyData.aiFindings.some((f) => f.provenance === 'ai_suggestion'), true);

    // Attachment download denied when allowDownload: false, inline preview allowed
    const dlBlocked = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: shareBody.share.id,
        token: shareBody.plainToken,
        evidenceId: 'ev_doc_001',
        password: 'StrongPassword#2026',
        disposition: 'attachment',
      },
      authHeader: 'Bearer ext',
      deps: { store: h.gatewayStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(dlBlocked.status, 403);

    const inlineOk = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: shareBody.share.id,
        token: shareBody.plainToken,
        evidenceId: 'ev_doc_001',
        password: 'StrongPassword#2026',
        disposition: 'inline',
      },
      authHeader: 'Bearer ext',
      deps: { store: h.gatewayStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(inlineOk.status, 200);

    // Immediate revocation blocks subsequent verify and file delivery
    const revokeShare = await handleAdminRevokeShare({
      authHeader: 'Bearer tok',
      rawBody: { workspaceId: 'ws_alpha_001', shareId: shareBody.share.id },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_manager', 'manager@alpha.com') },
    });
    assert.equal(revokeShare.status, 200);

    const postRevokeVerify = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: shareBody.share.id,
        token: shareBody.plainToken,
        password: 'StrongPassword#2026',
      },
      authHeader: 'Bearer ext',
      deps: { store: h.publicShareStore, verifyToken: tokenFor('ext_ok', 'auditor@bank.com') },
    });
    assert.equal(postRevokeVerify.status, 403);
  });

  it('strips sensitive secrets from audit metadata and restricts audit logs to owner/admin', async () => {
    const clean = sanitizeAuditMetadata({
      plainToken: 'secret_abc',
      password: '123',
      passwordHash: 'scrypt:...',
      authorizationHeader: 'Bearer xyz',
      role: 'analyst',
      resourceCount: 2,
    });
    assert.equal('plainToken' in clean, false);
    assert.equal('password' in clean, false);
    assert.equal('passwordHash' in clean, false);
    assert.equal('authorizationHeader' in clean, false);
    assert.equal(clean.role, 'analyst');
    assert.equal(clean.resourceCount, 2);

    const h = createHarness();
    const managerDenied = await handleAdminListAuditLogs({
      authHeader: 'Bearer tok',
      query: { workspaceId: 'ws_alpha_001' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_manager', 'manager@alpha.com') },
    });
    assert.equal(managerDenied.status, 403);

    const adminOk = await handleAdminListAuditLogs({
      authHeader: 'Bearer tok',
      query: { workspaceId: 'ws_alpha_001' },
      deps: { store: h.adminStore, verifyToken: tokenFor('uid_admin', 'admin@alpha.com') },
    });
    assert.equal(adminOk.status, 200);
  });

  it('enforces single-use maxUses=1 with signed sessionGrant and strips PII on redactedOnly dispute/report shares', async () => {
    const h = createHarness();

    // Seed rich PII inside transaction, complaint, aiFinding, evidence, and report
    h.scopedResources.set('transaction:tx_pii', {
      workspaceId: 'ws_alpha_001',
      type: 'transaction',
      data: {
        id: 'tx_pii',
        transactionReference: 'AT-PII-99',
        transactionCategory: 'physical_goods',
        customerName: 'Nadia Private Customer',
        productOrService: 'Custom Hardware Order (contact nadia.private@example.com)',
        quantity: 1,
        totalAmountMinor: 50000,
        currency: 'USD',
        orderDate: '2026-12-09',
        paymentMethod: 'card',
        paymentStatus: 'paid',
        deliveryStatus: 'delivered',
        transactionStatus: 'disputed',
        orderReference: 'ORD-SECRET-7788',
        invoiceNumber: 'INV-SECRET-9911',
        courierTrackingNumber: 'TRK-SECRET-5544',
        notes: 'VIP buyer phone +1-555-867-5309',
      },
    });
    h.scopedResources.set('dispute_packet:tx_pii', {
      workspaceId: 'ws_alpha_001',
      type: 'dispute_packet',
      data: { id: 'tx_pii' },
    });
    h.scopedResources.set('evidence:ev_redacted_01', {
      workspaceId: 'ws_alpha_001',
      type: 'evidence',
      data: {
        id: 'ev_redacted_01',
        workspaceId: 'ws_alpha_001',
        originalFileName: 'nadia_private@example.com_receipt.pdf',
        safeFileName: 'redacted_receipt.pdf',
        storagePath: 'workspaces/ws_alpha_001/evidence/ev_redacted_01/redacted_receipt.pdf',
        fileSizeBytes: 20,
        contentType: 'application/pdf',
        fileExtension: 'pdf',
        category: 'receipt',
        description: 'Unredacted note: ship to Nadia +1-555-867-5309',
        uploadedBy: 'uid_owner',
        uploadedByName: 'Alice Owner RealName',
        uploadedAt: '2026-12-09T10:00:00.000Z',
        updatedAt: '2026-12-09T10:00:00.000Z',
        updatedBy: 'uid_owner',
        transactionIds: ['tx_pii'],
        primaryTransactionId: 'tx_pii',
        reviewStatus: 'verified',
        extractionStatus: 'not_requested',
        integrityStatus: 'hash_matches',
        sha256: 'a'.repeat(64),
        hashAlgorithm: 'SHA-256',
        isArchived: false,
        isRedactedDerivative: true,
        originalEvidenceId: 'ev_doc_001',
      },
    });
    h.blobs.set(
      'workspaces/ws_alpha_001/evidence/ev_redacted_01/redacted_receipt.pdf',
      Buffer.from('%PDF-1.4 redacted')
    );

    const shareSecret = '0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    h.shares.set('share_redacted_1use', {
      id: 'share_redacted_1use',
      workspaceId: 'ws_alpha_001',
      resourceType: 'dispute_packet',
      resourceIds: ['tx_pii'],
      title: 'Redacted Dispute Share',
      description: 'Shared with bank for nadia.private@example.com',
      tokenHash: hashSha256Hex(shareSecret),
      passwordHash: null,
      recipientEmail: null,
      expiresAt: '2099-01-01T00:00:00.000Z',
      maxUses: 1,
      useCount: 0,
      isRevoked: false,
      allowDownload: true,
      redactedOnly: true,
      createdBy: 'uid_owner',
      createdAt: '2026-12-09T10:00:00.000Z',
      updatedAt: '2026-12-09T10:00:00.000Z',
    });

    // Inject rich complaint + aiFinding containing PII when queried for tx_pii
    const baseScopedFn = h.publicShareStore.getScopedTransactionsAndPackets;
    h.publicShareStore.getScopedTransactionsAndPackets = async (arg) => {
      if (arg.transactionIds.includes('tx_pii')) {
        return {
          transactions: [h.scopedResources.get('transaction:tx_pii')!.data],
          complaints: [
            {
              id: 'cmp_pii',
              transactionId: 'tx_pii',
              title: 'Nadia Private Customer complained about INV-SECRET-9911',
              description: 'Email nadia.private@example.com reported damaged delivery at 123 Main St',
              category: 'delivery',
              status: 'open',
              priority: 'high',
              reportedAt: '2026-12-09',
              resolutionSummary: 'Contacted Nadia at +1-555-867-5309',
              provenance: 'recorded_fact',
            },
          ],
          aiFindings: [
            {
              id: 'ms_pii',
              transactionId: 'tx_pii',
              evidenceId: 'ev_redacted_01',
              matchingStatus: 'confirmed',
              deterministicScore: 0.96,
              explanation: 'Matched buyer email nadia.private@example.com and phone +1-555-867-5309',
              provenance: 'human_reviewed',
            },
          ],
          linkedEvidence: [
            h.scopedResources.get('evidence:ev_doc_001')!.data,
            h.scopedResources.get('evidence:ev_redacted_01')!.data,
          ],
        };
      }
      return baseScopedFn(arg);
    };

    // 1. Portal verification succeeds once (useCount: 0 -> 1) and returns redacted DTO + sessionGrant
    const verifyOk = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', shareId: 'share_redacted_1use', token: shareSecret },
      deps: { store: h.publicShareStore },
    });
    assert.equal(verifyOk.status, 200);
    const body = verifyOk.body as {
      sessionGrant?: string;
      shareLink: { title: string; description?: string; remainingViews: number };
      transactions: Array<Record<string, unknown>>;
      complaints: Array<Record<string, unknown>>;
      aiFindings: Array<Record<string, unknown>>;
      evidenceItems: Array<Record<string, unknown>>;
    };
    assert.ok(typeof body.sessionGrant === 'string' && body.sessionGrant.includes('.'));
    assert.equal(body.shareLink.remainingViews, 0);
    assert.equal(body.shareLink.description?.includes('nadia.private@example.com'), false);

    // Transaction PII stripped
    assert.equal(body.transactions[0].customerName, 'Redacted Customer');
    assert.equal(body.transactions[0].orderReference, '');
    assert.equal(body.transactions[0].invoiceNumber, '');
    assert.equal(body.transactions[0].courierTrackingNumber, '');
    assert.equal(body.transactions[0].notes, '');
    assert.equal(
      String(body.transactions[0].productOrService).includes('nadia.private@example.com'),
      false
    );

    // Complaint PII stripped
    assert.equal(body.complaints[0].title, 'Redacted Dispute Record');
    assert.equal(body.complaints[0].description, '');
    assert.equal(body.complaints[0].resolutionSummary, '');

    // AI finding explanation scrubbed & only redacted derivative included
    assert.equal(
      String(body.aiFindings[0].explanation).includes('nadia.private@example.com'),
      false
    );
    assert.equal(String(body.aiFindings[0].explanation).includes('+1-555-867-5309'), false);
    assert.equal(body.evidenceItems.length, 1);
    assert.equal(body.evidenceItems[0].id, 'ev_redacted_01');
    assert.equal(body.evidenceItems[0].uploadedByName, 'Workspace Member');
    assert.equal(body.evidenceItems[0].description, '');

    // 2. Preview file within same verified session using sessionGrant succeeds even though useCount === maxUses (1)
    const previewWithGrant = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: 'share_redacted_1use',
        evidenceId: 'ev_redacted_01',
        token: shareSecret,
        sessionGrant: body.sessionGrant,
        disposition: 'inline',
      },
      deps: { store: h.gatewayStore },
    });
    assert.equal(previewWithGrant.kind, 'binary');
    assert.equal(previewWithGrant.status, 200);

    // 3. Second verify attempt rejected because maxUses=1 exhausted
    const secondVerify = await handleVerifyPublicShare({
      clientIp: TEST_CLIENT_IP,
      rawBody: { workspaceId: 'ws_alpha_001', shareId: 'share_redacted_1use', token: shareSecret },
      deps: { store: h.publicShareStore },
    });
    assert.equal(secondVerify.status, 403);
    assert.equal((secondVerify.body as { code?: string }).code, 'SHARE_MAX_USES_EXCEEDED');

    // 4. Direct /api/public/share-file call WITHOUT sessionGrant is blocked because useCount === maxUses (1)
    const directBlocked = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: 'share_redacted_1use',
        evidenceId: 'ev_redacted_01',
        token: shareSecret,
        disposition: 'inline',
      },
      deps: { store: h.gatewayStore },
    });
    assert.equal(directBlocked.kind, 'json');
    if (directBlocked.kind === 'json') {
      assert.equal(directBlocked.status, 403);
      assert.equal(directBlocked.body.code, 'SHARE_MAX_USES_EXCEEDED');
    }

    // 5. Tampered sessionGrant is rejected (403 INVALID_SHARE_SESSION)
    const forgedGrant = await handlePublicShareFileRetrieve({
      clientIp: TEST_CLIENT_IP,
      rawBody: {
        workspaceId: 'ws_alpha_001',
        shareId: 'share_redacted_1use',
        evidenceId: 'ev_redacted_01',
        token: shareSecret,
        sessionGrant: `${body.sessionGrant}tampered`,
        disposition: 'inline',
      },
      deps: { store: h.gatewayStore },
    });
    assert.equal(forgedGrant.kind, 'json');
    if (forgedGrant.kind === 'json') {
      assert.equal(forgedGrant.status, 403);
      assert.equal(forgedGrant.body.code, 'INVALID_SHARE_SESSION');
    }
  });
});
