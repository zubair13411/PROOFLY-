import {
  collection,
  getDocs,
  limit,
  orderBy,
  query,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { timestampToIso } from '../firebase/firestore';
import type { AuditLogRecord } from '../../types/admin';
import { AdminCredentialsUnavailableError, callAdminApi } from './adminApiClient';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export interface AuditLogFetchResult {
  logs: AuditLogRecord[];
  source: 'server' | 'firestore_readonly';
  serverCredentialsUnavailable: boolean;
}

export async function fetchWorkspaceAuditLogs(
  workspaceId: string,
  limitCount = 120
): Promise<AuditLogFetchResult> {
  if (isDemoWorkspace(workspaceId)) {
    return {
      logs: demoRepository.listAuditLogs().slice(0, limitCount),
      source: 'server',
      serverCredentialsUnavailable: false,
    };
  }
  try {
    const res = await callAdminApi<{ logs: AuditLogRecord[] }>(
      `/api/admin/audit-logs?workspaceId=${encodeURIComponent(workspaceId)}&limit=${limitCount}`,
      { method: 'GET' }
    );
    return {
      logs: Array.isArray(res.logs) ? res.logs : [],
      source: 'server',
      serverCredentialsUnavailable: false,
    };
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }

    // Read-only fallback from server-written /auditLogs collection; never write audit logs from client.
    try {
      const q = query(
        collection(db, 'workspaces', workspaceId, 'auditLogs'),
        orderBy('createdAt', 'desc'),
        limit(limitCount)
      );
      const snap = await getDocs(q);
      const logs: AuditLogRecord[] = snap.docs.map((d) => {
        const data = d.data();
        return {
          id: String(data.id ?? d.id),
          workspaceId: String(data.workspaceId ?? workspaceId),
          actorUid: String(data.actorUid ?? ''),
          actorEmail: typeof data.actorEmail === 'string' ? data.actorEmail : null,
          actorName: String(data.actorName ?? 'System'),
          actorRole: (data.actorRole as AuditLogRecord['actorRole']) ?? 'system',
          action: String(data.action ?? ''),
          category: (data.category as AuditLogRecord['category']) ?? 'workspace',
          targetType: String(data.targetType ?? 'workspace'),
          targetId: String(data.targetId ?? ''),
          targetLabel: typeof data.targetLabel === 'string' ? data.targetLabel : undefined,
          outcome: (data.outcome as AuditLogRecord['outcome']) ?? 'success',
          summary: String(data.summary ?? ''),
          metadata:
            data.metadata && typeof data.metadata === 'object'
              ? (data.metadata as AuditLogRecord['metadata'])
              : undefined,
          createdAt: timestampToIso(data.createdAt),
        };
      });
      return {
        logs,
        source: 'firestore_readonly',
        serverCredentialsUnavailable: true,
      };
    } catch {
      return {
        logs: [],
        source: 'firestore_readonly',
        serverCredentialsUnavailable: true,
      };
    }
  }
}
