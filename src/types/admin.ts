import type { WorkspaceRole } from './auth';

export type ShareResourceType =
  | 'bundle'
  | 'transaction'
  | 'evidence'
  | 'report'
  | 'dispute_packet';

export interface ShareLinkRecord {
  id: string;
  workspaceId: string;
  resourceType: ShareResourceType;
  resourceIds: string[];
  title: string;
  description?: string;
  tokenHash?: string;
  expiresAt: string;
  maxUses: number;
  useCount: number;
  isRevoked: boolean;
  allowDownload: boolean;
  redactedOnly?: boolean;
  recipientEmail?: string | null;
  requiresPassword?: boolean;
  lastAccessedAt?: string | null;
  revokedAt?: string | null;
  revokedBy?: string | null;
  createdBy: string;
  createdByName?: string;
  createdAt: string;
  updatedAt?: string;
}

export type AuditOutcome = 'success' | 'denied' | 'failed';

export type AuditCategory =
  | 'workspace'
  | 'team'
  | 'invitation'
  | 'sharing'
  | 'security'
  | 'integrity'
  | 'report'
  | 'redaction';

export interface AuditLogRecord {
  id: string;
  workspaceId: string;
  actorUid: string;
  actorEmail?: string | null;
  actorName: string;
  actorRole?: WorkspaceRole | 'external' | 'system';
  action: string;
  category: AuditCategory;
  targetType: string;
  targetId: string;
  targetLabel?: string;
  outcome: AuditOutcome;
  summary: string;
  metadata?: Record<string, string | number | boolean | null>;
  createdAt: string;
}

export interface InvitationRecord {
  id: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  email: string;
  role: WorkspaceRole;
  tokenHash: string;
  status: 'pending' | 'accepted' | 'revoked' | 'expired';
  invitedBy: string;
  invitedByName: string;
  expiresAt: string;
  acceptedBy?: string | null;
  acceptedAt?: string | null;
  revokedBy?: string | null;
  revokedAt?: string | null;
  resentAt?: string | null;
  createdAt: string;
  updatedAt?: string;
}
