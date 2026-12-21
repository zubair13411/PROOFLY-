import type {
  EvidenceCategory,
  EvidenceRecord,
  EvidenceReferenceIdentifiers,
} from './evidence';
import type { WorkspaceRole } from './auth';

export type OfflineSyncStatus =
  | 'local_draft'
  | 'queued'
  | 'uploading'
  | 'uploaded'
  | 'server_processing'
  | 'synced'
  | 'retry_pending'
  | 'conflict'
  | 'failed'
  | 'requires_reauthentication';

export type OfflineCaptureMode = 'file_upload' | 'camera_capture' | 'batch_import';

export type OfflineConflictReason =
  | 'duplicate_sha256_on_server'
  | 'idempotency_payload_mismatch'
  | 'linked_transaction_missing'
  | 'linked_transaction_archived'
  | 'workspace_membership_changed'
  | 'permission_revoked';

export type OfflineConflictResolutionChoice =
  | 'keep_remote'
  | 'upload_new_copy'
  | 'unlink_invalid_transactions_and_retry';

export interface OfflineConflictDetails {
  reason: OfflineConflictReason;
  detectedAt: string;
  message: string;
  remoteEvidence?: EvidenceRecord;
  missingTransactionIds?: string[];
  archivedTransactionIds?: string[];
  recommendedAction: OfflineConflictResolutionChoice | 'reauthenticate';
}

export interface OfflineEvidenceDraft {
  localId: string;
  clientRequestId: string;
  workspaceId: string;
  workspaceName: string;
  ownerUid: string;
  ownerEmail: string;
  actorName: string;
  captureMode: OfflineCaptureMode;
  blobKey: string;
  fileName: string;
  safeFileName: string;
  contentType: string;
  fileExtension: string;
  fileSizeBytes: number;
  localSha256: string;
  category: EvidenceCategory;
  description: string;
  documentDate?: string;
  transactionIds: string[];
  transactionReferences: string[];
  referenceIdentifiers?: EvidenceReferenceIdentifiers;
  status: OfflineSyncStatus;
  attemptCount: number;
  maxAttempts: number;
  nextRetryAt: string | null;
  lastAttemptAt: string | null;
  lastError: string | null;
  lastErrorCode?: string | null;
  conflict?: OfflineConflictDetails | null;
  allowDuplicateUpload?: boolean;
  syncedEvidenceId?: string | null;
  syncedRecord?: EvidenceRecord | null;
  idempotentReplay?: boolean;
  capturedAt: string;
  updatedAt: string;
  syncedAt: string | null;
}

export interface OfflineBinaryRecord {
  blobKey: string;
  ownerUid: string;
  workspaceId: string;
  fileName: string;
  contentType: string;
  fileSizeBytes: number;
  localSha256: string;
  data: ArrayBuffer;
  createdAt: string;
}

export interface OfflineTransactionSnapshot {
  id: string;
  workspaceId: string;
  transactionReference: string;
  customerName: string;
  productOrService: string;
  totalAmountMinor: number;
  currency: string;
  transactionStatus: string;
  orderDate: string;
  isArchived: boolean;
  cachedAt: string;
}

export interface OfflineWorkspaceCache {
  cacheKey: string; // `${ownerUid}:${workspaceId}`
  ownerUid: string;
  workspaceId: string;
  workspaceName: string;
  workspaceSlug: string;
  currency: string;
  role: WorkspaceRole;
  onboardingCompleted: boolean;
  cachedAt: string;
}

export interface OfflineStorageQuotaInfo {
  usageBytes: number | null;
  quotaBytes: number | null;
  availableBytes: number | null;
  percentUsed: number | null;
  persisted: boolean | null;
  supported: boolean;
}

export interface OfflineSyncReconcileRequest {
  workspaceId: string;
  clientRequestId: string;
  localSha256: string;
  fileName: string;
  transactionIds: string[];
}

export interface OfflineSyncReconcileResponse {
  status: 'clear_to_upload' | 'already_synced' | 'conflict';
  existingByRequestId?: EvidenceRecord | null;
  duplicateBySha256?: EvidenceRecord[];
  conflictReason?: OfflineConflictReason;
  missingTransactionIds?: string[];
  archivedTransactionIds?: string[];
  message: string;
}

export interface OfflineSyncBatchResult {
  processed: number;
  synced: number;
  conflicts: number;
  retryPending: number;
  failed: number;
  requiresReauth: number;
}
