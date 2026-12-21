import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { FolderLock, RotateCcw, Wifi, WifiOff } from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { OfflineEvidenceWorkspace } from '../../components/offline/OfflineEvidenceWorkspace';
import { SecondaryButton } from '../../components/ui/Button';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { queryTransactionsPage } from '../../services/transactions/transactionService';
import {
  listWorkspaceTransactionSnapshots,
  saveWorkspaceTransactionSnapshots,
} from '../../services/offline/offlineSyncCoordinator';
import { useOnlineStatus } from '../../services/offline/swRegistration';
import type { OfflineTransactionSnapshot } from '../../types/offline';
import { createVittoreOfflineAdapters } from '../../demo/demoAdapters';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';

export const OfflineSyncPage: React.FC = () => {
  const { firebaseUser, userProfile } = useAuth();
  const {
    activeWorkspace,
    activeMembership,
    isOfflineFallback,
    can,
  } = useWorkspace();
  const browserIsOnline = useOnlineStatus();
  const isDemo = isDemoWorkspace(activeWorkspace?.id);

  const vittoreAdapters = useMemo(() => {
    if (!isDemo) return null;
    return createVittoreOfflineAdapters();
  }, [isDemo, activeWorkspace?.id]);

  const [demoOnline, setDemoOnline] = useState<boolean>(true);
  const [queueEpoch, setQueueEpoch] = useState(0);

  useEffect(() => {
    if (vittoreAdapters) {
      setDemoOnline(vittoreAdapters.isSimulatedOnline());
    }
  }, [vittoreAdapters]);

  const isOnline = isDemo ? demoOnline : browserIsOnline;

  const refreshTxSnapshots = useCallback(async (): Promise<OfflineTransactionSnapshot[]> => {
    if (!activeWorkspace) return [];
    if (!isOnline) {
      if (vittoreAdapters) {
        return vittoreAdapters.storageAdapter.listWorkspaceTxSnapshots(activeWorkspace.id);
      }
      return listWorkspaceTransactionSnapshots(activeWorkspace.id);
    }

    const res = await queryTransactionsPage({
      workspaceId: activeWorkspace.id,
      filters: {
        search: '',
        transactionStatus: 'all',
        paymentStatus: 'all',
        deliveryStatus: 'all',
        archivedScope: 'active',
        dateFrom: '',
        dateTo: '',
        sortField: 'orderDate',
        sortDirection: 'desc',
      },
      pageSize: 50,
    });

    const cachedAt = new Date().toISOString();
    const snapshots: OfflineTransactionSnapshot[] = res.items.map((tx) => ({
      id: tx.id,
      workspaceId: activeWorkspace.id,
      transactionReference: tx.transactionReference,
      customerName: tx.customerName,
      productOrService: tx.productOrService,
      totalAmountMinor: tx.totalAmountMinor,
      currency: tx.currency,
      transactionStatus: tx.transactionStatus,
      orderDate: tx.orderDate,
      isArchived: Boolean(tx.isArchived),
      cachedAt,
    }));

    if (vittoreAdapters) {
      await vittoreAdapters.storageAdapter.replaceWorkspaceTxSnapshots(activeWorkspace.id, snapshots);
    } else {
      await saveWorkspaceTransactionSnapshots(activeWorkspace.id, snapshots);
    }
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('proofly:offline-tx-updated'));
    }
    return snapshots;
  }, [activeWorkspace, isOnline, vittoreAdapters]);

  useEffect(() => {
    if (activeWorkspace && isOnline) {
      void refreshTxSnapshots().catch(() => {});
    }
  }, [activeWorkspace?.id, isOnline, refreshTxSnapshots]);

  const ownerUid = firebaseUser?.uid ?? (isDemo ? 'demo_uid_zubair' : '');
  const ownerEmail = firebaseUser?.email ?? (isDemo ? 'zubair@vittore.demo' : '');
  const actorName =
    userProfile?.displayName || activeMembership?.displayName || firebaseUser?.displayName || 'Member';

  return (
    <AppShell
      title="Offline Capture & Sync"
      subtitle="Capture receipts, photos, and supporting files offline in IndexedDB with idempotent workspace sync"
      actions={
        <Link to="/app/evidence">
          <SecondaryButton size="sm">
            <FolderLock className="h-3.5 w-3.5 mr-1.5" />
            Evidence Vault
          </SecondaryButton>
        </Link>
      }
    >
      {isDemo && vittoreAdapters && (
        <div className="mb-4 rounded-[6px] border border-brass/50 bg-ivory px-4 py-3 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2">
            {demoOnline ? (
              <Wifi className="h-4 w-4 text-emerald-700 shrink-0" aria-hidden="true" />
            ) : (
              <WifiOff className="h-4 w-4 text-amber-700 shrink-0" aria-hidden="true" />
            )}
            <div>
              <span className="font-semibold text-ink">Demo Network Simulator: </span>
              <span className="text-slate">
                {demoOnline
                  ? 'Simulated Online — test syncing queued VITTORE drafts into your session.'
                  : 'Simulated Offline — capture new drafts locally while offline, then toggle back online to sync.'}
              </span>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <SecondaryButton
              size="sm"
              onClick={() => {
                const next = !demoOnline;
                vittoreAdapters.setSimulatedOnline(next);
                setDemoOnline(next);
              }}
            >
              {demoOnline ? (
                <>
                  <WifiOff className="h-3.5 w-3.5 mr-1" />
                  Simulate Offline
                </>
              ) : (
                <>
                  <Wifi className="h-3.5 w-3.5 mr-1" />
                  Go Back Online
                </>
              )}
            </SecondaryButton>
            <SecondaryButton
              size="sm"
              onClick={async () => {
                await vittoreAdapters.resetOfflineQueue();
                setDemoOnline(true);
                setQueueEpoch((e) => e + 1);
              }}
            >
              <RotateCcw className="h-3.5 w-3.5 mr-1" />
              Reset Demo Queue
            </SecondaryButton>
          </div>
        </div>
      )}

      {!activeWorkspace || !ownerUid ? (
        <div className="rounded-[6px] border border-neutral-border bg-white p-8 text-center text-xs text-slate">
          Select an active workspace to inspect or capture offline evidence drafts.
        </div>
      ) : (
        <OfflineEvidenceWorkspace
          key={`offline-${activeWorkspace.id}-${queueEpoch}`}
          ownerUid={ownerUid}
          ownerEmail={ownerEmail}
          actorName={actorName}
          workspaceId={activeWorkspace.id}
          workspaceName={activeWorkspace.name}
          canUpload={can('evidence:upload')}
          isOnline={isOnline}
          isOfflineWorkspaceFallback={isOfflineFallback}
          storageAdapter={vittoreAdapters?.storageAdapter}
          gateway={vittoreAdapters?.gateway}
          onRefreshTransactions={refreshTxSnapshots}
        />
      )}
    </AppShell>
  );
};
