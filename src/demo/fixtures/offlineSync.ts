import type {
  OfflineEvidenceDraft,
  OfflineTransactionSnapshot,
  OfflineWorkspaceCache,
} from '../../types/offline';
import { DEMO_WORKSPACE_ID, DEMO_WORKSPACE_SLUG } from '../demoRuntimeGuard';
import { GENERATED_EVIDENCE_ASSETS } from './generatedAssetManifest';
import { VITTORE_TRANSACTIONS } from './transactions';

export const VITTORE_OFFLINE_TX_SNAPSHOTS: OfflineTransactionSnapshot[] = VITTORE_TRANSACTIONS.map(
  (tx) => ({
    id: tx.id,
    workspaceId: DEMO_WORKSPACE_ID,
    transactionReference: tx.transactionReference,
    customerName: tx.customerName,
    productOrService: tx.productOrService,
    totalAmountMinor: tx.totalAmountMinor,
    currency: tx.currency,
    transactionStatus: tx.transactionStatus,
    orderDate: tx.orderDate,
    isArchived: tx.isArchived,
    cachedAt: '2026-12-20T08:00:00.000Z',
  })
);

export const VITTORE_OFFLINE_WORKSPACE_CACHE: OfflineWorkspaceCache = {
  cacheKey: `demo_uid_zubair:${DEMO_WORKSPACE_ID}`,
  ownerUid: 'demo_uid_zubair',
  workspaceId: DEMO_WORKSPACE_ID,
  workspaceName: 'VITTORE',
  workspaceSlug: DEMO_WORKSPACE_SLUG,
  currency: 'BDT',
  role: 'owner',
  onboardingCompleted: true,
  cachedAt: '2026-12-20T08:00:00.000Z',
};

const DRAFT_STATES: Array<{
  idx: number;
  evId: string;
  txId: string;
  status: OfflineEvidenceDraft['status'];
  captureMode: OfflineEvidenceDraft['captureMode'];
  desc: string;
  error?: string | null;
  conflict?: OfflineEvidenceDraft['conflict'];
}> = [
  { idx: 1, evId: 'EVD-001', txId: 'VIT-TXN-001', status: 'synced', captureMode: 'file_upload', desc: 'Synced ProBook 14 tax invoice PDF from field tablet.' },
  { idx: 2, evId: 'EVD-002', txId: 'VIT-TXN-001', status: 'synced', captureMode: 'batch_import', desc: 'Synced bKash merchant settlement receipt.' },
  { idx: 3, evId: 'EVD-004', txId: 'VIT-TXN-001', status: 'synced', captureMode: 'camera_capture', desc: 'Synced courier OTP delivery proof.' },
  { idx: 4, evId: 'EVD-008', txId: 'VIT-TXN-002', status: 'queued', captureMode: 'camera_capture', desc: 'Queued supplemental AeroBuds bundle unboxing photo.' },
  { idx: 5, evId: 'EVD-010', txId: 'VIT-TXN-003', status: 'queued', captureMode: 'file_upload', desc: 'Queued Nagad BDT 200.00 balance follow-up slip.' },
  { idx: 6, evId: 'EVD-016', txId: 'VIT-TXN-005', status: 'local_draft', captureMode: 'camera_capture', desc: 'Local warehouse dock receiving pallet checklist draft.' },
  { idx: 7, evId: 'EVD-020', txId: 'VIT-TXN-006', status: 'local_draft', captureMode: 'camera_capture', desc: 'Local draft: secondary bevel angle inspection photo.' },
  { idx: 8, evId: 'EVD-019', txId: 'VIT-TXN-006', status: 'conflict', captureMode: 'file_upload', desc: 'Conflict: freight waybill digest mismatch detected on reconcile.', conflict: {
    reason: 'duplicate_sha256_on_server',
    detectedAt: '2026-12-19T18:15:00.000Z',
    message: 'A matching file digest or altered freight manifest already exists for VIT-TXN-006. Choose Keep Remote or Upload New Copy.',
    recommendedAction: 'upload_new_copy',
  } },
  { idx: 9, evId: 'EVD-027', txId: 'VIT-TXN-008', status: 'retry_pending', captureMode: 'camera_capture', desc: 'Retry pending: Gulshan Pantry delivery seal photo queued during warehouse Wi-Fi drop.', error: 'Temporary offline tunnel interruption (simulated).' },
  { idx: 10, evId: 'EVD-030', txId: 'VIT-TXN-009', status: 'synced', captureMode: 'file_upload', desc: 'Synced sealed return chat authorization archive.' },
  { idx: 11, evId: 'EVD-034', txId: 'VIT-TXN-011', status: 'retry_pending', captureMode: 'file_upload', desc: 'Retry pending: Clinic printer calibration sign-off sheet.', error: 'Simulated courier cellular backoff.' },
  { idx: 12, evId: 'EVD-038', txId: 'VIT-TXN-012', status: 'queued', captureMode: 'batch_import', desc: 'Queued Paperfly hub release update for cartons 19-20.' },
];

export const VITTORE_OFFLINE_DRAFTS: OfflineEvidenceDraft[] = DRAFT_STATES.map((d) => {
  const asset = GENERATED_EVIDENCE_ASSETS[d.evId];
  const tx = VITTORE_TRANSACTIONS.find((t) => t.id === d.txId)!;
  const ts = `2026-12-${String(10 + (d.idx % 10)).padStart(2, '0')}T1${d.idx % 9}:00:00.000Z`;
  return {
    localId: `OFF-VIT-${String(d.idx).padStart(3, '0')}`,
    clientRequestId: `req_off_vittore_${String(d.idx).padStart(3, '0')}`,
    workspaceId: DEMO_WORKSPACE_ID,
    workspaceName: 'VITTORE',
    ownerUid: 'demo_uid_zubair',
    ownerEmail: 'zubair.owner@example.com',
    actorName: 'Tariq Hasan',
    captureMode: d.captureMode,
    blobKey: asset.publicUrl,
    fileName: asset.fileName,
    safeFileName: asset.fileName,
    contentType: 'application/pdf',
    fileExtension: 'pdf',
    fileSizeBytes: asset.fileSizeBytes,
    localSha256: asset.sha256,
    category: d.evId === 'EVD-001' || d.evId === 'EVD-034' ? 'invoice' : 'waybill',
    description: d.desc,
    documentDate: tx.orderDate,
    transactionIds: [d.txId],
    transactionReferences: [tx.transactionReference],
    referenceIdentifiers: {
      transactionId: tx.id,
      transactionReference: tx.transactionReference,
      orderReference: tx.orderReference,
    },
    status: d.status,
    attemptCount: d.status === 'synced' ? 1 : d.status === 'retry_pending' ? 2 : 0,
    maxAttempts: 5,
    nextRetryAt: d.status === 'retry_pending' ? '2026-12-20T09:30:00.000Z' : null,
    lastAttemptAt: d.status === 'local_draft' ? null : ts,
    lastError: d.error ?? null,
    lastErrorCode: d.error ? 'OFFLINE_RETRY_SIMULATED' : null,
    conflict: d.conflict ?? null,
    allowDuplicateUpload: false,
    syncedEvidenceId: d.status === 'synced' ? d.evId : null,
    syncedRecord: null,
    idempotentReplay: false,
    capturedAt: ts,
    updatedAt: ts,
    syncedAt: d.status === 'synced' ? ts : null,
  };
});
