import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  CloudUpload,
  Download,
  RefreshCw,
  Share,
  Wifi,
  WifiOff,
} from 'lucide-react';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useAuth } from '../../context/AuthContext';
import {
  useOnlineStatus,
  usePWAInstall,
  usePWAUpdate,
} from '../../services/offline/swRegistration';
import { listWorkspaceOfflineDrafts } from '../../services/offline/offlineSyncCoordinator';
import { summarizeOfflineQueue } from '../../services/offline/offlineQueueStateMachine';

export const OFFLINE_QUEUE_CHANGED_EVENT = 'proofly:offline-queue-changed';

export function emitOfflineQueueChanged(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(OFFLINE_QUEUE_CHANGED_EVENT));
  }
}

export const OfflineStatusBar: React.FC = () => {
  const isOnline = useOnlineStatus();
  const { updateAvailable, applyUpdate } = usePWAUpdate();
  const { isInstallable, isInstalled, isIOS, promptInstall } = usePWAInstall();
  const { firebaseUser } = useAuth();
  const { activeWorkspace } = useWorkspace();

  const [pendingCount, setPendingCount] = useState(0);
  const [conflictCount, setConflictCount] = useState(0);
  const [iosHelpOpen, setIosHelpOpen] = useState(false);

  const refreshCounts = useCallback(async () => {
    if (!firebaseUser?.uid || !activeWorkspace?.id) {
      setPendingCount(0);
      setConflictCount(0);
      return;
    }
    try {
      const drafts = await listWorkspaceOfflineDrafts(firebaseUser.uid, activeWorkspace.id);
      const summary = summarizeOfflineQueue(drafts);
      setPendingCount(summary.pendingCount);
      setConflictCount(summary.conflictCount);
    } catch {
      // Ignore if IndexedDB is restricted in current browser context
    }
  }, [firebaseUser?.uid, activeWorkspace?.id]);

  useEffect(() => {
    void refreshCounts();
    const handleChanged = () => {
      void refreshCounts();
    };
    window.addEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleChanged);
    return () => {
      window.removeEventListener(OFFLINE_QUEUE_CHANGED_EVENT, handleChanged);
    };
  }, [refreshCounts]);

  return (
    <div className="flex items-center gap-2 relative">
      {/* Connectivity Indicator */}
      <div
        role="status"
        aria-live="polite"
        title={isOnline ? 'Browser reports network connectivity' : 'Offline — new evidence saves locally in IndexedDB'}
        className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] border px-2.5 text-[11px] font-medium ${
          isOnline
            ? 'border-neutral-border bg-white text-ink'
            : 'border-amber-300 bg-amber-50 text-amber-950'
        }`}
      >
        {isOnline ? (
          <Wifi className="h-3.5 w-3.5 text-emerald-700 shrink-0" aria-hidden="true" />
        ) : (
          <WifiOff className="h-3.5 w-3.5 text-amber-800 shrink-0" aria-hidden="true" />
        )}
        <span className="hidden md:inline">{isOnline ? 'Online' : 'Offline Mode'}</span>
      </div>

      {/* Pending Offline Queue Link */}
      {(pendingCount > 0 || !isOnline) && (
        <Link
          to="/app/offline"
          className={`inline-flex h-8 items-center gap-1.5 rounded-[4px] border px-2.5 text-[11px] font-medium transition-colors ${
            conflictCount > 0
              ? 'border-rose-300 bg-rose-50 text-rose-900 hover:bg-rose-100'
              : 'border-neutral-border bg-white text-ink hover:bg-ivory'
          }`}
          title="Open Offline Capture & Sync Queue"
        >
          <CloudUpload className="h-3.5 w-3.5 text-brass-text shrink-0" aria-hidden="true" />
          <span className="font-mono">{pendingCount}</span>
          <span className="hidden sm:inline">
            {conflictCount > 0 ? 'Sync Conflicts' : 'Offline Queue'}
          </span>
        </Link>
      )}

      {/* Service Worker Update Prompt */}
      {updateAvailable && (
        <button
          type="button"
          onClick={applyUpdate}
          className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-brass bg-brass/15 px-2.5 text-[11px] font-semibold text-ink hover:bg-brass/25 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span className="hidden sm:inline">Update App</span>
        </button>
      )}

      {/* Installable PWA Action */}
      {isInstallable && !isInstalled && (
        <button
          type="button"
          onClick={() => void promptInstall()}
          className="inline-flex h-8 items-center gap-1.5 rounded-[4px] border border-neutral-border bg-white px-2.5 text-[11px] font-medium text-ink hover:bg-ivory cursor-pointer"
          title="Install PROOFLY as an offline-capable app"
        >
          <Download className="h-3.5 w-3.5 text-ink shrink-0" aria-hidden="true" />
          <span className="hidden xl:inline">Install App</span>
        </button>
      )}

      {!isInstallable && !isInstalled && isIOS && (
        <div className="relative">
          <button
            type="button"
            onClick={() => setIosHelpOpen((o) => !o)}
            className="inline-flex h-8 items-center gap-1 rounded-[4px] border border-neutral-border bg-white px-2.5 text-[11px] font-medium text-ink hover:bg-ivory cursor-pointer"
          >
            <Share className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden xl:inline">Install</span>
          </button>
          {iosHelpOpen && (
            <div className="absolute right-0 top-10 z-50 w-64 rounded-[6px] border border-neutral-border bg-white p-3 text-xs text-slate shadow-lg">
              <p className="font-semibold text-ink mb-1">Install PROOFLY on iOS</p>
              <p>
                Tap the Safari Share button and select <strong>Add to Home Screen</strong> to use
                offline evidence capture cleanly.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
