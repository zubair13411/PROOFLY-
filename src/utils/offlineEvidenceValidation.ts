import type {
  OfflineConflictReason,
  OfflineEvidenceDraft,
  OfflineSyncStatus,
} from '../types/offline';
import {
  EVIDENCE_BLUEPRINT_LIMITS,
  MAX_EVIDENCE_FILE_BYTES,
  MAX_EVIDENCE_FILE_LABEL,
  formatFileSize,
  sanitizeReferenceIdentifiers,
  validateEvidenceFile,
  validateEvidenceMetadataInput,
} from './evidenceValidation';
import type { EvidenceCategory, EvidenceReferenceIdentifiers } from '../types/evidence';

export const OFFLINE_MAX_FILE_BYTES = MAX_EVIDENCE_FILE_BYTES;
export const OFFLINE_MAX_FILE_LABEL = MAX_EVIDENCE_FILE_LABEL;
export const OFFLINE_MAX_QUEUE_ITEMS_PER_WORKSPACE = 50;
export const OFFLINE_MAX_TOTAL_LOCAL_BYTES = 120_000_000; // 120 MB conservative browser queue guard
export const OFFLINE_DEFAULT_MAX_RETRY_ATTEMPTS = 5;
export const OFFLINE_BASE_BACKOFF_MS = 3_000;
export const OFFLINE_MAX_BACKOFF_MS = 120_000;

/**
 * Strict state machine transitions for offline evidence records.
 * Every status mutation must be validated through `canTransitionOfflineStatus`.
 */
export const ALLOWED_OFFLINE_TRANSITIONS: Record<OfflineSyncStatus, readonly OfflineSyncStatus[]> = {
  local_draft: ['queued', 'uploading', 'failed'],
  queued: ['local_draft', 'uploading', 'requires_reauthentication', 'conflict', 'failed'],
  uploading: [
    'uploaded',
    'server_processing',
    'synced',
    'retry_pending',
    'conflict',
    'failed',
    'requires_reauthentication',
    'queued', // safe cancel before network completion
  ],
  uploaded: ['server_processing', 'synced', 'conflict', 'retry_pending', 'failed'],
  server_processing: ['synced', 'conflict', 'retry_pending', 'failed'],
  synced: [], // Terminal authoritative state
  retry_pending: ['queued', 'uploading', 'local_draft', 'requires_reauthentication', 'conflict', 'failed'],
  conflict: ['queued', 'uploading', 'local_draft', 'synced', 'failed'],
  failed: ['queued', 'local_draft', 'uploading'],
  requires_reauthentication: ['queued', 'uploading', 'local_draft', 'failed'],
};

export function canTransitionOfflineStatus(
  from: OfflineSyncStatus,
  to: OfflineSyncStatus
): boolean {
  if (from === to) return true;
  return ALLOWED_OFFLINE_TRANSITIONS[from]?.includes(to) ?? false;
}

export function assertValidOfflineTransition(
  from: OfflineSyncStatus,
  to: OfflineSyncStatus
): void {
  if (!canTransitionOfflineStatus(from, to)) {
    throw new Error(`Invalid offline sync state transition from '${from}' to '${to}'.`);
  }
}

export function isOfflineStatusEditable(status: OfflineSyncStatus): boolean {
  return (
    status === 'local_draft' ||
    status === 'queued' ||
    status === 'retry_pending' ||
    status === 'conflict' ||
    status === 'failed' ||
    status === 'requires_reauthentication'
  );
}

export function isOfflineStatusSyncable(status: OfflineSyncStatus): boolean {
  return status === 'queued' || status === 'retry_pending';
}

export function isOfflineStatusPendingAttention(status: OfflineSyncStatus): boolean {
  return status !== 'synced';
}

export function computeRetryBackoffMs(
  attemptCount: number,
  randomFraction = Math.random()
): number {
  const safeAttempt = Math.max(1, Math.min(10, Math.floor(attemptCount)));
  const exp = Math.min(
    OFFLINE_MAX_BACKOFF_MS,
    OFFLINE_BASE_BACKOFF_MS * Math.pow(2, safeAttempt - 1)
  );
  const clampedRandom = Math.max(0, Math.min(1, randomFraction));
  // Add bounded ±20% jitter to avoid synchronized retry storms across tabs/devices
  const jitter = exp * 0.2 * (clampedRandom * 2 - 1);
  return Math.max(1_000, Math.round(exp + jitter));
}

export function validateOfflineCaptureInput(params: {
  file: { name: string; size: number; type: string };
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  transactionIds?: string[];
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  currentWorkspaceItemCount?: number;
  currentWorkspaceTotalBytes?: number;
  quotaAvailableBytes?: number | null;
}): {
  valid: boolean;
  error?: string;
  safeFileName?: string;
  canonicalContentType?: string;
  fileExtension?: string;
} {
  const {
    file,
    category,
    description,
    documentDate,
    transactionIds,
    referenceIdentifiers,
    currentWorkspaceItemCount = 0,
    currentWorkspaceTotalBytes = 0,
    quotaAvailableBytes = null,
  } = params;

  if (currentWorkspaceItemCount >= OFFLINE_MAX_QUEUE_ITEMS_PER_WORKSPACE) {
    return {
      valid: false,
      error: `Offline queue limit reached (${OFFLINE_MAX_QUEUE_ITEMS_PER_WORKSPACE} pending items per workspace). Sync or remove completed drafts first.`,
    };
  }

  if (currentWorkspaceTotalBytes + file.size > OFFLINE_MAX_TOTAL_LOCAL_BYTES) {
    return {
      valid: false,
      error: `Local offline queue storage budget (${formatFileSize(
        OFFLINE_MAX_TOTAL_LOCAL_BYTES
      )}) would be exceeded. Sync existing files before queuing more.`,
    };
  }

  if (
    quotaAvailableBytes !== null &&
    Number.isFinite(quotaAvailableBytes) &&
    file.size * 1.25 > quotaAvailableBytes
  ) {
    return {
      valid: false,
      error: `Insufficient browser storage space (${formatFileSize(
        quotaAvailableBytes
      )} estimated free). Free disk space or sync existing drafts first.`,
    };
  }

  const fileCheck = validateEvidenceFile({
    name: file.name,
    size: file.size,
    type: file.type,
    maxBytes: OFFLINE_MAX_FILE_BYTES,
  });
  if (!fileCheck.valid) {
    return {
      valid: false,
      error: fileCheck.error ?? `File is not valid for Evidence Vault (${OFFLINE_MAX_FILE_LABEL} max).`,
    };
  }

  const cleanRefs = sanitizeReferenceIdentifiers(referenceIdentifiers);
  const metaCheck = validateEvidenceMetadataInput({
    category,
    description,
    documentDate,
    transactionIds: (transactionIds ?? []).slice(0, EVIDENCE_BLUEPRINT_LIMITS.MAX_LINKED_TRANSACTIONS),
    referenceIdentifiers: cleanRefs,
  });

  if (!metaCheck.valid) {
    return {
      valid: false,
      error: Object.values(metaCheck.errors)[0] ?? 'Invalid evidence metadata.',
    };
  }

  return {
    valid: true,
    safeFileName: fileCheck.safeFileName,
    canonicalContentType: fileCheck.canonicalContentType,
    fileExtension: fileCheck.fileExtension,
  };
}

export function isRecoverableNetworkOrServerError(params: {
  status?: number;
  code?: string;
  message?: string;
}): boolean {
  const status = params.status ?? 0;
  const code = (params.code ?? '').toUpperCase();
  const msg = (params.message ?? '').toLowerCase();

  if (
    status === 401 ||
    code === 'UNAUTHENTICATED' ||
    code === 'EMAIL_NOT_VERIFIED' ||
    msg.includes('sign in') ||
    msg.includes('bearer token')
  ) {
    return false;
  }

  if (
    status === 403 ||
    status === 409 ||
    status === 400 ||
    status === 413 ||
    code === 'INSUFFICIENT_ROLE_PERMISSION' ||
    code === 'WORKSPACE_MEMBERSHIP_DENIED' ||
    code === 'WORKSPACE_INACTIVE' ||
    code === 'EVIDENCE_FILE_TOO_LARGE' ||
    code === 'INVALID_EVIDENCE_FILE'
  ) {
    return false;
  }

  if (
    status === 0 ||
    status === 408 ||
    status === 429 ||
    status >= 500 ||
    msg.includes('unable to reach') ||
    msg.includes('network') ||
    msg.includes('timeout') ||
    msg.includes('offline') ||
    msg.includes('failed to fetch')
  ) {
    return true;
  }

  return false;
}

export function classifySyncErrorToStatus(params: {
  status?: number;
  code?: string;
  message?: string;
  attemptCount: number;
  maxAttempts: number;
}): {
  nextStatus: OfflineSyncStatus;
  conflictReason?: OfflineConflictReason;
} {
  const status = params.status ?? 0;
  const code = (params.code ?? '').toUpperCase();

  if (status === 401 || code === 'UNAUTHENTICATED') {
    return { nextStatus: 'requires_reauthentication' };
  }

  if (
    code === 'INSUFFICIENT_ROLE_PERMISSION' ||
    code === 'WORKSPACE_MEMBERSHIP_DENIED' ||
    code === 'WORKSPACE_INACTIVE'
  ) {
    return {
      nextStatus: 'conflict',
      conflictReason:
        code === 'INSUFFICIENT_ROLE_PERMISSION'
          ? 'permission_revoked'
          : 'workspace_membership_changed',
    };
  }

  if (code === 'TRANSACTION_ARCHIVED') {
    return {
      nextStatus: 'conflict',
      conflictReason: 'linked_transaction_archived',
    };
  }

  if (code === 'TRANSACTION_NOT_FOUND' || (status === 404 && !code)) {
    return {
      nextStatus: 'conflict',
      conflictReason: 'linked_transaction_missing',
    };
  }

  if (status === 409 || code === 'IDEMPOTENCY_CONFLICT') {
    return {
      nextStatus: 'conflict',
      conflictReason: 'idempotency_payload_mismatch',
    };
  }

  if (isRecoverableNetworkOrServerError(params)) {
    if (params.attemptCount < params.maxAttempts) {
      return { nextStatus: 'retry_pending' };
    }
    return { nextStatus: 'failed' };
  }

  return { nextStatus: 'failed' };
}

/**
 * Pure Service Worker cache allowlist check.
 * Guarantees API calls, Firebase auth/storage/firestore, and mutating requests are NEVER cached.
 */
export function shouldCacheStaticAssetRequest(params: {
  method: string;
  urlString: string;
  origin: string;
}): boolean {
  if (params.method.toUpperCase() !== 'GET') {
    return false;
  }

  let parsed: URL;
  try {
    parsed = new URL(params.urlString, params.origin);
  } catch {
    return false;
  }

  if (parsed.origin !== params.origin) {
    return false;
  }

  const pathname = parsed.pathname;
  if (
    pathname.startsWith('/api/') ||
    pathname.startsWith('/.netlify/') ||
    pathname.startsWith('/__/')
  ) {
    return false;
  }

  return (
    pathname === '/' ||
    pathname === '/index.html' ||
    pathname === '/manifest.webmanifest' ||
    pathname === '/icon.svg' ||
    pathname.endsWith('.js') ||
    pathname.endsWith('.css') ||
    pathname.endsWith('.png') ||
    pathname.endsWith('.svg') ||
    pathname.endsWith('.ico') ||
    pathname.endsWith('.woff2') ||
    pathname.endsWith('.woff')
  );
}

export function generateOfflineClientId(prefix = 'off'): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `${prefix}_${rand.slice(0, 20)}`;
}

export function draftBelongsToContext(
  draft: Pick<OfflineEvidenceDraft, 'ownerUid' | 'workspaceId'>,
  ownerUid: string | null | undefined,
  workspaceId: string | null | undefined
): boolean {
  if (!ownerUid || !workspaceId) return false;
  return draft.ownerUid === ownerUid && draft.workspaceId === workspaceId;
}
