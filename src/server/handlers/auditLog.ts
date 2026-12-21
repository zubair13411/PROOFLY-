import crypto from 'node:crypto';
import { FieldValue, type Firestore } from 'firebase-admin/firestore';
import type { AuditCategory, AuditLogRecord, AuditOutcome } from '../../types/admin';
import type { WorkspaceRole } from '../../types/auth';

const SENSITIVE_KEY_PATTERN =
  /(token|password|passphrase|secret|hash|authorization|bearer|cookie|privatekey|apikey|credential|signature)/i;

export function sanitizeAuditMetadata(
  raw: Record<string, unknown> | undefined
): Record<string, string | number | boolean | null> {
  if (!raw || typeof raw !== 'object') {
    return {};
  }
  const clean: Record<string, string | number | boolean | null> = {};
  const entries = Object.entries(raw).slice(0, 20);
  for (const [key, val] of entries) {
    const cleanKey = key.replace(/[^a-zA-Z0-9_.-]/g, '').slice(0, 48);
    if (!cleanKey || SENSITIVE_KEY_PATTERN.test(cleanKey)) {
      continue;
    }
    if (val === null || typeof val === 'boolean' || typeof val === 'number') {
      if (typeof val === 'number' && !Number.isFinite(val)) continue;
      clean[cleanKey] = val;
    } else if (typeof val === 'string') {
      clean[cleanKey] = val.slice(0, 240);
    } else if (Array.isArray(val)) {
      clean[cleanKey] = val.slice(0, 10).map(String).join(', ').slice(0, 240);
    }
  }
  return clean;
}

export interface CreateAuditLogInput {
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
  metadata?: Record<string, unknown>;
}

export function buildAuditLogPayload(
  input: CreateAuditLogInput,
  nowIso = new Date().toISOString()
): AuditLogRecord {
  const logId = `aud_${crypto.randomBytes(12).toString('hex')}`;
  return {
    id: logId,
    workspaceId: input.workspaceId,
    actorUid: input.actorUid.slice(0, 128),
    ...(input.actorEmail ? { actorEmail: input.actorEmail.slice(0, 254) } : {}),
    actorName: (input.actorName || 'System').trim().slice(0, 80) || 'System',
    actorRole: input.actorRole ?? 'system',
    action: input.action.slice(0, 80),
    category: input.category,
    targetType: input.targetType.slice(0, 48),
    targetId: input.targetId.slice(0, 128),
    ...(input.targetLabel ? { targetLabel: input.targetLabel.slice(0, 160) } : {}),
    outcome: input.outcome,
    summary: input.summary.trim().slice(0, 300),
    metadata: sanitizeAuditMetadata(input.metadata),
    createdAt: nowIso,
  };
}

export async function appendAdminAuditLog(
  adminDb: Firestore,
  input: CreateAuditLogInput
): Promise<AuditLogRecord> {
  const entry = buildAuditLogPayload(input);
  await adminDb
    .collection('workspaces')
    .doc(input.workspaceId)
    .collection('auditLogs')
    .doc(entry.id)
    .set({
      ...entry,
      createdAt: FieldValue.serverTimestamp(),
    });
  return entry;
}
