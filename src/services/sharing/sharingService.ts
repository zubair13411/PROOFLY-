import {
  collection,
  doc,
  getDocs,
  limit,
  query,
  serverTimestamp,
  writeBatch,
} from 'firebase/firestore';
import { db } from '../firebase/firebase';
import { OperationType, handleFirestoreError, timestampToIso } from '../firebase/firestore';
import { generateCryptographicId, generateSecureTokenAsync } from '../../utils/tokenHash';
import type { ShareLinkRecord, ShareResourceType } from '../../types/admin';
import { AdminCredentialsUnavailableError, callAdminApi } from '../workspace/adminApiClient';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';

export type { ShareLinkRecord, ShareResourceType };

export async function createShareLink(params: {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  resourceType: ShareResourceType;
  resourceIds: string[];
  title: string;
  description?: string;
  expiresInDays: number;
  maxUses: number;
  allowDownload: boolean;
  redactedOnly?: boolean;
  recipientEmail?: string;
  password?: string;
}): Promise<{ shareId: string; plainToken: string; shareUrl: string; share: ShareLinkRecord }> {
  const {
    workspaceId,
    actorUid,
    actorName,
    resourceType,
    resourceIds,
    title,
    description,
    expiresInDays,
    maxUses,
    allowDownload,
    redactedOnly,
    recipientEmail,
    password,
  } = params;

  if (!resourceIds || resourceIds.length === 0) {
    throw new Error('Select at least one resource to share.');
  }
  if (resourceIds.length > 25) {
    throw new Error('A share bundle may include up to 25 resources.');
  }

  if (isDemoWorkspace(workspaceId)) {
    const { share, rawToken } = demoRepository.createShare({
      resourceType,
      resourceIds,
      title,
      description,
      expiresInDays,
      maxUses,
      allowDownload,
      redactedOnly,
      recipientEmail: recipientEmail?.trim() || undefined,
    });
    const origin = typeof window !== 'undefined' ? window.location.origin : '';
    return {
      shareId: share.id,
      plainToken: rawToken,
      shareUrl: `${origin}/share/${workspaceId}/${share.id}#token=${rawToken}`,
      share,
    };
  }

  try {
    const serverRes = await callAdminApi<{ share: ShareLinkRecord; plainToken: string }>(
      '/api/admin/shares/create',
      {
        method: 'POST',
        body: {
          workspaceId,
          resourceType,
          resourceIds,
          title,
          ...(description?.trim() ? { description: description.trim() } : {}),
          expiresInDays,
          maxUses,
          allowDownload,
          redactedOnly: Boolean(redactedOnly),
          ...(recipientEmail?.trim() ? { recipientEmail: recipientEmail.trim() } : {}),
          ...(password?.trim() ? { password: password.trim() } : {}),
        },
      }
    );
    if (serverRes.share && serverRes.plainToken) {
      const shareUrl = `${window.location.origin}/share/${workspaceId}/${serverRes.share.id}#token=${serverRes.plainToken}`;
      return {
        shareId: serverRes.share.id,
        plainToken: serverRes.plainToken,
        shareUrl,
        share: serverRes.share,
      };
    }
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
    if (password?.trim() || recipientEmail?.trim()) {
      throw new Error(
        'Password-protected and email-restricted external shares require Firebase Admin SDK credentials on the server so passcodes and recipient constraints are hashed and enforced server-side.'
      );
    }
  }

  const { plainToken, tokenHash } = await generateSecureTokenAsync();
  const shareId = generateCryptographicId('share');
  const eventId = generateCryptographicId('evt');

  const expiresDate = new Date();
  expiresDate.setDate(expiresDate.getDate() + Math.max(1, Math.min(90, expiresInDays)));

  const cleanTitle = title.trim().slice(0, 120) || 'PROOFLY Shared Record';
  const batch = writeBatch(db);
  const shareRef = doc(db, 'workspaces', workspaceId, 'shareLinks', shareId);
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const nowIso = new Date().toISOString();
  const safeMaxUses = Math.max(1, Math.min(1000, maxUses));

  batch.set(shareRef, {
    id: shareId,
    workspaceId,
    resourceType,
    resourceIds,
    title: cleanTitle,
    ...(description?.trim() ? { description: description.trim().slice(0, 500) } : {}),
    tokenHash,
    requiresPassword: false,
    expiresAt: expiresDate.toISOString(),
    maxUses: safeMaxUses,
    useCount: 0,
    isRevoked: false,
    allowDownload: Boolean(allowDownload),
    redactedOnly: Boolean(redactedOnly),
    createdBy: actorUid,
    createdByName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });

  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: shareId,
    eventType: 'workspace.updated',
    summary: `Created secure read-only share link "${cleanTitle.slice(0, 80)}" (${resourceType}).`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Member',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${workspaceId}/shareLinks/${shareId}`);
  }

  const shareUrl = `${window.location.origin}/share/${workspaceId}/${shareId}#token=${plainToken}`;
  return {
    shareId,
    plainToken,
    shareUrl,
    share: {
      id: shareId,
      workspaceId,
      resourceType,
      resourceIds,
      title: cleanTitle,
      description: description?.trim() || undefined,
      requiresPassword: false,
      recipientEmail: null,
      expiresAt: expiresDate.toISOString(),
      maxUses: safeMaxUses,
      useCount: 0,
      isRevoked: false,
      allowDownload: Boolean(allowDownload),
      redactedOnly: Boolean(redactedOnly),
      createdBy: actorUid,
      createdByName: actorName,
      lastAccessedAt: null,
      revokedAt: null,
      revokedBy: null,
      createdAt: nowIso,
      updatedAt: nowIso,
    },
  };
}

export async function listShareLinks(workspaceId: string): Promise<ShareLinkRecord[]> {
  if (isDemoWorkspace(workspaceId)) {
    return demoRepository.listShares();
  }
  try {
    const res = await callAdminApi<{ shares: ShareLinkRecord[] }>(
      `/api/admin/shares?workspaceId=${encodeURIComponent(workspaceId)}`,
      { method: 'GET' }
    );
    if (Array.isArray(res.shares)) return res.shares;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const path = `workspaces/${workspaceId}/shareLinks`;
  try {
    const q = query(collection(db, 'workspaces', workspaceId, 'shareLinks'), limit(100));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: String(data.id ?? d.id),
        workspaceId: String(data.workspaceId ?? workspaceId),
        resourceType: (data.resourceType as ShareResourceType) ?? 'bundle',
        resourceIds: Array.isArray(data.resourceIds) ? data.resourceIds.map(String) : [],
        title: String(data.title ?? 'Share Link'),
        description: typeof data.description === 'string' ? data.description : undefined,
        requiresPassword: Boolean(data.requiresPassword || data.passwordHash),
        recipientEmail: typeof data.recipientEmail === 'string' ? data.recipientEmail : null,
        expiresAt: timestampToIso(data.expiresAt),
        maxUses: Number(data.maxUses ?? 100),
        useCount: Number(data.useCount ?? 0),
        isRevoked: Boolean(data.isRevoked),
        allowDownload: Boolean(data.allowDownload),
        redactedOnly: Boolean(data.redactedOnly),
        createdBy: String(data.createdBy ?? ''),
        createdByName: typeof data.createdByName === 'string' ? data.createdByName : undefined,
        lastAccessedAt: data.lastAccessedAt ? timestampToIso(data.lastAccessedAt) : null,
        revokedAt: data.revokedAt ? timestampToIso(data.revokedAt) : null,
        revokedBy: typeof data.revokedBy === 'string' ? data.revokedBy : null,
        createdAt: timestampToIso(data.createdAt),
        updatedAt: timestampToIso(data.updatedAt),
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function revokeShareLink(params: {
  workspaceId: string;
  shareId: string;
  actorUid: string;
  actorName: string;
}): Promise<void> {
  const { workspaceId, shareId, actorUid, actorName } = params;

  if (isDemoWorkspace(workspaceId)) {
    demoRepository.revokeShare(shareId);
    return;
  }

  try {
    await callAdminApi('/api/admin/shares/revoke', {
      method: 'POST',
      body: { workspaceId, shareId },
    });
    return;
  } catch (err) {
    if (!(err instanceof AdminCredentialsUnavailableError)) {
      throw err;
    }
  }

  const shareRef = doc(db, 'workspaces', workspaceId, 'shareLinks', shareId);
  const eventId = generateCryptographicId('evt');
  const eventRef = doc(db, 'workspaces', workspaceId, 'activityEvents', eventId);

  const batch = writeBatch(db);
  batch.update(shareRef, {
    isRevoked: true,
    revokedBy: actorUid,
    revokedAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  });
  batch.set(eventRef, {
    id: eventId,
    workspaceId,
    entityType: 'workspace',
    entityId: shareId,
    eventType: 'workspace.updated',
    summary: `Revoked secure share link ${shareId}.`,
    actorUid,
    actorName: actorName.trim().slice(0, 80) || 'Admin',
    createdAt: serverTimestamp(),
  });

  try {
    await batch.commit();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `workspaces/${workspaceId}/shareLinks/${shareId}`);
  }
}
