import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowLeft,
  FlaskConical,
  RefreshCw,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { Container } from '../../components/common/Container';
import { OfflineEvidenceWorkspace } from '../../components/offline/OfflineEvidenceWorkspace';
import { SecondaryButton } from '../../components/ui/Button';
import { createIndexedDbAdapter } from '../../services/offline/offlineDb';
import {
  listWorkspaceOfflineDrafts,
  deleteOfflineDraft,
  saveWorkspaceTransactionSnapshots,
  type OfflineSyncGateway,
} from '../../services/offline/offlineSyncCoordinator';
import { useOnlineStatus } from '../../services/offline/swRegistration';
import type { EvidenceRecord } from '../../types/evidence';
import type { OfflineTransactionSnapshot } from '../../types/offline';
import { EvidenceUploadHttpError } from '../../services/evidence/evidenceService';

const DEMO_OWNER_UID = 'usr_demo_offline_owner';
const DEMO_OWNER_EMAIL = 'offline.preview@proofly.local';
const DEMO_WORKSPACE_ID = 'ws_demo_offline_feature_e';
const DEMO_WORKSPACE_NAME = 'PROOFLY Offline Preview Workspace';

const INITIAL_TX_SNAPSHOTS: OfflineTransactionSnapshot[] = [
  {
    id: 'tx_demo_active_1001',
    workspaceId: DEMO_WORKSPACE_ID,
    transactionReference: 'ORD-2026-1001',
    customerName: 'Apex Logistics Ltd',
    productOrService: 'Freight Dispatch Batch #14',
    totalAmountMinor: 148500,
    currency: 'USD',
    transactionStatus: 'disputed',
    orderDate: '2026-11-28',
    isArchived: false,
    cachedAt: '2026-12-01T10:00:00.000Z',
  },
  {
    id: 'tx_demo_archived_1002',
    workspaceId: DEMO_WORKSPACE_ID,
    transactionReference: 'ORD-2026-1002-ARCHIVED',
    customerName: 'Northstar Retail',
    productOrService: 'Archived Sample Order',
    totalAmountMinor: 42000,
    currency: 'USD',
    transactionStatus: 'completed',
    orderDate: '2026-10-15',
    isArchived: true,
    cachedAt: '2026-12-01T10:00:00.000Z',
  },
];

type SimulatedConflictMode = 'none' | 'duplicate_sha256' | 'archived_transaction';

export const FeatureEPreviewPage: React.FC = () => {
  const browserOnline = useOnlineStatus();
  const [simulatedOffline, setSimulatedOffline] = useState(false);
  const [simulateExpiredAuth, setSimulateExpiredAuth] = useState(false);
  const [conflictMode, setConflictMode] = useState<SimulatedConflictMode>('none');
  const [resetVersion, setResetVersion] = useState(0);
  const [seeded, setSeeded] = useState(false);

  const effectiveOnline = browserOnline && !simulatedOffline;
  const storage = useMemo(() => createIndexedDbAdapter(), []);

  const serverCommittedByReqRef = useRef<Map<string, EvidenceRecord>>(new Map());
  const serverCommittedByShaRef = useRef<Map<string, EvidenceRecord>>(new Map());
  const stateRef = useRef({
    effectiveOnline,
    simulateExpiredAuth,
    conflictMode,
  });
  stateRef.current = { effectiveOnline, simulateExpiredAuth, conflictMode };

  const seedTransactions = useCallback(async () => {
    await saveWorkspaceTransactionSnapshots(DEMO_WORKSPACE_ID, INITIAL_TX_SNAPSHOTS, {
      storage,
    });
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('proofly:offline-tx-updated'));
    }
  }, [storage]);

  useEffect(() => {
    void seedTransactions().finally(() => setSeeded(true));
  }, [seedTransactions]);

  const gateway = useMemo<OfflineSyncGateway>(() => {
    return {
      isAuthenticated: () => !stateRef.current.simulateExpiredAuth,
      isOnline: () => stateRef.current.effectiveOnline,
      async reconcile(req) {
        if (!stateRef.current.effectiveOnline) {
          throw new EvidenceUploadHttpError('Device is offline.', 0, 'NETWORK_ERROR');
        }
        if (stateRef.current.simulateExpiredAuth) {
          throw new EvidenceUploadHttpError('Simulated session expired.', 401, 'UNAUTHENTICATED');
        }

        const existingReq = serverCommittedByReqRef.current.get(req.clientRequestId);
        if (existingReq) {
          if (existingReq.sha256 !== req.localSha256) {
            return {
              status: 'conflict',
              conflictReason: 'idempotency_payload_mismatch',
              existingByRequestId: existingReq,
              message:
                'Idempotency key was previously uploaded with different file bytes on server.',
            };
          }
          return {
            status: 'already_synced',
            existingByRequestId: existingReq,
            message: 'Evidence already synced cleanly under this clientRequestId.',
          };
        }

        if (
          stateRef.current.conflictMode === 'archived_transaction' ||
          req.transactionIds.includes('tx_demo_archived_1002')
        ) {
          return {
            status: 'conflict',
            conflictReason: 'linked_transaction_archived',
            archivedTransactionIds: req.transactionIds.length
              ? req.transactionIds
              : ['tx_demo_archived_1002'],
            message:
              'Linked transaction ORD-2026-1002-ARCHIVED was archived on the server while your device was offline.',
          };
        }

        const existingSha = serverCommittedByShaRef.current.get(req.localSha256);
        if (stateRef.current.conflictMode === 'duplicate_sha256' || existingSha) {
          const remoteEvidence: EvidenceRecord = existingSha ?? {
            id: 'ev_server_existing_dup',
            workspaceId: DEMO_WORKSPACE_ID,
            originalFileName: req.fileName,
            safeFileName: req.fileName,
            storagePath: `workspaces/${DEMO_WORKSPACE_ID}/evidence/ev_server_existing_dup/${req.fileName}`,
            fileSizeBytes: 1024,
            contentType: 'application/octet-stream',
            fileExtension: '.png',
            category: 'receipt',
            description: 'Existing server evidence record',
            uploadedBy: DEMO_OWNER_UID,
            uploadedByName: 'Workspace Owner',
            uploadedAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
            updatedBy: DEMO_OWNER_UID,
            transactionIds: [],
            primaryTransactionId: null,
            reviewStatus: 'pending_review',
            extractionStatus: 'not_requested',
            integrityStatus: 'hash_recorded',
            sha256: req.localSha256,
            hashAlgorithm: 'SHA-256',
            hashCalculatedAt: new Date().toISOString(),
            lastIntegrityCheckAt: null,
            isArchived: false,
            archivedAt: null,
            archivedBy: null,
          };
          return {
            status: 'conflict',
            conflictReason: 'duplicate_sha256_on_server',
            duplicateBySha256: [remoteEvidence],
            message:
              'A matching SHA-256 evidence artifact already exists in this workspace on the server.',
          };
        }

        return {
          status: 'clear_to_upload',
          message: 'Clear to upload.',
        };
      },
      async upload({ draft }) {
        if (!stateRef.current.effectiveOnline) {
          throw new EvidenceUploadHttpError('Network offline during upload.', 0, 'NETWORK_ERROR');
        }
        if (stateRef.current.simulateExpiredAuth) {
          throw new EvidenceUploadHttpError('Simulated 401 unauthorized.', 401, 'UNAUTHENTICATED');
        }
        const existingReq = serverCommittedByReqRef.current.get(draft.clientRequestId);
        if (existingReq) {
          return existingReq;
        }
        const nowIso = new Date().toISOString();
        const evId = `ev_sync_${draft.localId.slice(-8)}`;
        const record: EvidenceRecord = {
          id: evId,
          workspaceId: draft.workspaceId,
          originalFileName: draft.fileName,
          safeFileName: draft.safeFileName,
          storagePath: `workspaces/${draft.workspaceId}/evidence/${evId}/${draft.safeFileName}`,
          fileSizeBytes: draft.fileSizeBytes,
          contentType: draft.contentType,
          fileExtension: draft.fileExtension,
          category: draft.category,
          description: draft.description,
          documentDate: draft.documentDate,
          referenceIdentifiers: draft.referenceIdentifiers,
          uploadedBy: draft.ownerUid,
          uploadedByName: draft.actorName,
          uploadedAt: nowIso,
          updatedAt: nowIso,
          updatedBy: draft.ownerUid,
          transactionIds: draft.transactionIds,
          primaryTransactionId: draft.transactionIds[0] ?? null,
          reviewStatus: 'pending_review',
          extractionStatus: 'not_requested',
          integrityStatus: 'hash_recorded',
          sha256: draft.localSha256,
          hashAlgorithm: 'SHA-256',
          hashCalculatedAt: nowIso,
          lastIntegrityCheckAt: null,
          isArchived: false,
          archivedAt: null,
          archivedBy: null,
        };
        serverCommittedByReqRef.current.set(draft.clientRequestId, record);
        if (!draft.allowDuplicateUpload) {
          serverCommittedByShaRef.current.set(draft.localSha256, record);
        }
        return record;
      },
    };
  }, []);

  const handleResetDemo = async () => {
    const existing = await listWorkspaceOfflineDrafts(DEMO_OWNER_UID, DEMO_WORKSPACE_ID, {
      storage,
    });
    for (const d of existing) {
      if (d.status !== 'uploading') {
        await deleteOfflineDraft(
          { ownerUid: DEMO_OWNER_UID, workspaceId: DEMO_WORKSPACE_ID, localId: d.localId },
          { storage }
        );
      }
    }
    serverCommittedByReqRef.current.clear();
    serverCommittedByShaRef.current.clear();
    setSimulatedOffline(false);
    setSimulateExpiredAuth(false);
    setConflictMode('none');
    await seedTransactions();
    setResetVersion((v) => v + 1);
  };

  return (
    <div className="min-h-screen flex flex-col bg-ivory text-ink">
      {/* Permanent Explicit Synthetic Dev Banner */}
      <div
        role="status"
        className="border-b border-amber-300 bg-amber-50 px-4 py-2.5 text-xs font-medium text-amber-950"
      >
        <Container className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <FlaskConical className="h-4 w-4 text-amber-800 shrink-0" aria-hidden="true" />
            <span>
              DEVELOPMENT DEMO — Uses real browser IndexedDB (<code>proofly_offline_evidence_v1</code>)
              and Service Worker shell caching with a local simulated upload gateway (zero production
              Firebase writes).
            </span>
          </div>
          <Link
            to="/"
            className="inline-flex items-center gap-1.5 font-semibold text-ink hover:underline whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            Back to PROOFLY Home
          </Link>
        </Container>
      </div>

      {/* Preview Controls */}
      <header className="border-b border-neutral-border bg-white py-4">
        <Container className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-xl font-bold text-ink">
              Feature E Preview — Offline Evidence Capture & Sync
            </h1>
            <p className="text-xs text-slate mt-0.5">
              Test offline IndexedDB persistence across reloads, simulated network loss, and
              deterministic conflict resolution.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <SecondaryButton
              size="sm"
              onClick={() => setSimulatedOffline((v) => !v)}
            >
              {effectiveOnline ? (
                <>
                  <Wifi className="h-3.5 w-3.5 mr-1.5 text-emerald-700" />
                  Sim: Online (Click to Go Offline)
                </>
              ) : (
                <>
                  <WifiOff className="h-3.5 w-3.5 mr-1.5 text-amber-800" />
                  Sim: Offline (Click to Reconnect)
                </>
              )}
            </SecondaryButton>

            <SecondaryButton
              size="sm"
              onClick={() => setSimulateExpiredAuth((v) => !v)}
            >
              {simulateExpiredAuth ? 'Auth: Expired (401)' : 'Auth: Verified'}
            </SecondaryButton>

            <select
              aria-label="Simulated server conflict mode"
              value={conflictMode}
              onChange={(e) => setConflictMode(e.target.value as SimulatedConflictMode)}
              className="h-8 rounded-[4px] border border-neutral-border bg-white px-2.5 text-xs text-ink"
            >
              <option value="none">Conflict Sim: None</option>
              <option value="duplicate_sha256">Conflict Sim: Duplicate SHA-256</option>
              <option value="archived_transaction">Conflict Sim: Archived Transaction</option>
            </select>

            <SecondaryButton size="sm" onClick={() => void handleResetDemo()}>
              <RefreshCw className="h-3.5 w-3.5 mr-1.5" />
              Reset Preview DB
            </SecondaryButton>
          </div>
        </Container>
      </header>

      <main className="flex-1 py-6">
        <Container>
          {!seeded ? (
            <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
              Initializing IndexedDB preview storage...
            </div>
          ) : (
            <OfflineEvidenceWorkspace
              key={resetVersion}
              ownerUid={DEMO_OWNER_UID}
              ownerEmail={DEMO_OWNER_EMAIL}
              actorName="Offline Preview User"
              workspaceId={DEMO_WORKSPACE_ID}
              workspaceName={DEMO_WORKSPACE_NAME}
              canUpload={true}
              isOnline={effectiveOnline}
              storageAdapter={storage}
              gateway={gateway}
              onRefreshTransactions={async () => {
                await seedTransactions();
                return INITIAL_TX_SNAPSHOTS;
              }}
              vaultHref="/app/evidence"
              integrityHref="/__dev/feature-c-preview"
              redactionHref="/__dev/feature-d-preview"
            />
          )}
        </Container>
      </main>
    </div>
  );
};
