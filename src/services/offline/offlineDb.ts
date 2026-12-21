import type {
  OfflineBinaryRecord,
  OfflineEvidenceDraft,
  OfflineStorageQuotaInfo,
  OfflineTransactionSnapshot,
  OfflineWorkspaceCache,
} from '../../types/offline';

export const OFFLINE_DB_NAME = 'proofly_offline_evidence_v1';
export const OFFLINE_DB_VERSION = 1;

export const STORE_DRAFTS = 'drafts';
export const STORE_BINARIES = 'binaries';
export const STORE_TX_SNAPSHOTS = 'txSnapshots';
export const STORE_WORKSPACE_CACHES = 'workspaceCaches';

export class OfflineStorageQuotaError extends Error {
  constructor(message = 'Browser IndexedDB storage quota exceeded while saving offline evidence.') {
    super(message);
    this.name = 'OfflineStorageQuotaError';
  }
}

export interface OfflineStorageAdapter {
  putDraft(draft: OfflineEvidenceDraft): Promise<void>;
  getDraft(localId: string): Promise<OfflineEvidenceDraft | null>;
  listDraftsByWorkspace(workspaceId: string): Promise<OfflineEvidenceDraft[]>;
  listAllDrafts(): Promise<OfflineEvidenceDraft[]>;
  deleteDraft(localId: string): Promise<void>;

  putBinary(record: OfflineBinaryRecord): Promise<void>;
  getBinary(blobKey: string): Promise<OfflineBinaryRecord | null>;
  deleteBinary(blobKey: string): Promise<void>;

  replaceWorkspaceTxSnapshots(
    workspaceId: string,
    snapshots: OfflineTransactionSnapshot[]
  ): Promise<void>;
  listWorkspaceTxSnapshots(workspaceId: string): Promise<OfflineTransactionSnapshot[]>;

  putWorkspaceCache(cache: OfflineWorkspaceCache): Promise<void>;
  getWorkspaceCache(ownerUid: string, workspaceId: string): Promise<OfflineWorkspaceCache | null>;
  listWorkspaceCachesForOwner(ownerUid: string): Promise<OfflineWorkspaceCache[]>;
}

export async function computeArrayBufferSha256Hex(buffer: ArrayBuffer): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle && typeof crypto.subtle.digest === 'function') {
    const digest = await crypto.subtle.digest('SHA-256', buffer);
    const bytes = new Uint8Array(digest);
    return Array.from(bytes)
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Web Crypto SHA-256 digest is unavailable in this browser environment.');
}

export async function validateDraftBinaryIntegrity(
  draft: OfflineEvidenceDraft,
  binary: OfflineBinaryRecord | null
): Promise<{ valid: boolean; reason?: string }> {
  if (!binary || !(binary.data instanceof ArrayBuffer)) {
    return {
      valid: false,
      reason: 'Local binary file data is missing from IndexedDB. Re-attach or delete this draft.',
    };
  }
  if (binary.data.byteLength !== draft.fileSizeBytes) {
    return {
      valid: false,
      reason: `Local binary size mismatch (expected ${draft.fileSizeBytes} bytes, found ${binary.data.byteLength}).`,
    };
  }
  const actualSha = await computeArrayBufferSha256Hex(binary.data);
  if (actualSha !== draft.localSha256) {
    return {
      valid: false,
      reason: 'Local binary SHA-256 digest does not match the recorded capture checksum.',
    };
  }
  return { valid: true };
}

export async function estimateOfflineStorageQuota(): Promise<OfflineStorageQuotaInfo> {
  if (typeof navigator === 'undefined' || !navigator.storage || !navigator.storage.estimate) {
    return {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      percentUsed: null,
      persisted: null,
      supported: false,
    };
  }

  try {
    const [est, persisted] = await Promise.all([
      navigator.storage.estimate(),
      navigator.storage.persisted ? navigator.storage.persisted().catch(() => null) : Promise.resolve(null),
    ]);
    const usageBytes = typeof est.usage === 'number' ? est.usage : null;
    const quotaBytes = typeof est.quota === 'number' ? est.quota : null;
    const availableBytes =
      usageBytes !== null && quotaBytes !== null ? Math.max(0, quotaBytes - usageBytes) : null;
    const percentUsed =
      usageBytes !== null && quotaBytes !== null && quotaBytes > 0
        ? Math.min(100, Math.round((usageBytes / quotaBytes) * 1000) / 10)
        : null;

    return {
      usageBytes,
      quotaBytes,
      availableBytes,
      percentUsed,
      persisted,
      supported: true,
    };
  } catch {
    return {
      usageBytes: null,
      quotaBytes: null,
      availableBytes: null,
      percentUsed: null,
      persisted: null,
      supported: false,
    };
  }
}

function isQuotaError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = 'name' in err ? String((err as { name?: unknown }).name) : '';
  const msg = 'message' in err ? String((err as { message?: unknown }).message) : '';
  return (
    name === 'QuotaExceededError' ||
    name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    msg.toLowerCase().includes('quota')
  );
}

function openOfflineDatabase(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB is unavailable in this environment.'));
  }

  return new Promise((resolve, reject) => {
    const request = indexedDB.open(OFFLINE_DB_NAME, OFFLINE_DB_VERSION);

    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_DRAFTS)) {
        const store = db.createObjectStore(STORE_DRAFTS, { keyPath: 'localId' });
        store.createIndex('by_workspace', 'workspaceId', { unique: false });
        store.createIndex('by_owner_workspace', ['ownerUid', 'workspaceId'], { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_BINARIES)) {
        const store = db.createObjectStore(STORE_BINARIES, { keyPath: 'blobKey' });
        store.createIndex('by_workspace', 'workspaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_TX_SNAPSHOTS)) {
        const store = db.createObjectStore(STORE_TX_SNAPSHOTS, { keyPath: 'id' });
        store.createIndex('by_workspace', 'workspaceId', { unique: false });
      }
      if (!db.objectStoreNames.contains(STORE_WORKSPACE_CACHES)) {
        const store = db.createObjectStore(STORE_WORKSPACE_CACHES, { keyPath: 'cacheKey' });
        store.createIndex('by_owner', 'ownerUid', { unique: false });
      }
    };

    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error('Unable to open offline IndexedDB storage.'));
    request.onblocked = () =>
      reject(new Error('Offline database upgrade is blocked by another open tab.'));
  });
}

function runIdbTransaction<T>(
  storeNames: string[],
  mode: IDBTransactionMode,
  fn: (tx: IDBTransaction) => Promise<T> | T
): Promise<T> {
  return openOfflineDatabase().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(storeNames, mode);
        let resultValue: T;

        tx.oncomplete = () => {
          db.close();
          resolve(resultValue);
        };
        tx.onerror = () => {
          const err = tx.error ?? new Error('IndexedDB transaction failed.');
          db.close();
          if (isQuotaError(err)) {
            reject(new OfflineStorageQuotaError());
          } else {
            reject(err);
          }
        };
        tx.onabort = () => {
          const err = tx.error ?? new Error('IndexedDB transaction aborted.');
          db.close();
          if (isQuotaError(err)) {
            reject(new OfflineStorageQuotaError());
          } else {
            reject(err);
          }
        };

        Promise.resolve(fn(tx))
          .then((val) => {
            resultValue = val;
          })
          .catch((err) => {
            try {
              tx.abort();
            } catch {
              // already aborted
            }
            reject(isQuotaError(err) ? new OfflineStorageQuotaError() : err);
          });
      })
  );
}

function requestToPromise<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB request failed.'));
  });
}

export function createIndexedDbAdapter(): OfflineStorageAdapter {
  return {
    async putDraft(draft) {
      await runIdbTransaction([STORE_DRAFTS], 'readwrite', async (tx) => {
        await requestToPromise(tx.objectStore(STORE_DRAFTS).put(draft));
      });
    },
    async getDraft(localId) {
      return runIdbTransaction([STORE_DRAFTS], 'readonly', async (tx) => {
        const found = await requestToPromise(
          tx.objectStore(STORE_DRAFTS).get(localId) as IDBRequest<OfflineEvidenceDraft | undefined>
        );
        return found ?? null;
      });
    },
    async listDraftsByWorkspace(workspaceId) {
      return runIdbTransaction([STORE_DRAFTS], 'readonly', async (tx) => {
        const index = tx.objectStore(STORE_DRAFTS).index('by_workspace');
        const list = await requestToPromise(
          index.getAll(IDBKeyRange.only(workspaceId)) as IDBRequest<OfflineEvidenceDraft[]>
        );
        return list ?? [];
      });
    },
    async listAllDrafts() {
      return runIdbTransaction([STORE_DRAFTS], 'readonly', async (tx) => {
        const list = await requestToPromise(
          tx.objectStore(STORE_DRAFTS).getAll() as IDBRequest<OfflineEvidenceDraft[]>
        );
        return list ?? [];
      });
    },
    async deleteDraft(localId) {
      await runIdbTransaction([STORE_DRAFTS], 'readwrite', async (tx) => {
        await requestToPromise(tx.objectStore(STORE_DRAFTS).delete(localId));
      });
    },

    async putBinary(record) {
      await runIdbTransaction([STORE_BINARIES], 'readwrite', async (tx) => {
        await requestToPromise(tx.objectStore(STORE_BINARIES).put(record));
      });
    },
    async getBinary(blobKey) {
      return runIdbTransaction([STORE_BINARIES], 'readonly', async (tx) => {
        const found = await requestToPromise(
          tx.objectStore(STORE_BINARIES).get(blobKey) as IDBRequest<OfflineBinaryRecord | undefined>
        );
        return found ?? null;
      });
    },
    async deleteBinary(blobKey) {
      await runIdbTransaction([STORE_BINARIES], 'readwrite', async (tx) => {
        await requestToPromise(tx.objectStore(STORE_BINARIES).delete(blobKey));
      });
    },

    async replaceWorkspaceTxSnapshots(workspaceId, snapshots) {
      await runIdbTransaction([STORE_TX_SNAPSHOTS], 'readwrite', async (tx) => {
        const store = tx.objectStore(STORE_TX_SNAPSHOTS);
        const index = store.index('by_workspace');
        const existingKeys = await requestToPromise(
          index.getAllKeys(IDBKeyRange.only(workspaceId))
        );
        for (const key of existingKeys) {
          await requestToPromise(store.delete(key));
        }
        for (const snap of snapshots) {
          await requestToPromise(store.put(snap));
        }
      });
    },
    async listWorkspaceTxSnapshots(workspaceId) {
      return runIdbTransaction([STORE_TX_SNAPSHOTS], 'readonly', async (tx) => {
        const index = tx.objectStore(STORE_TX_SNAPSHOTS).index('by_workspace');
        const list = await requestToPromise(
          index.getAll(IDBKeyRange.only(workspaceId)) as IDBRequest<OfflineTransactionSnapshot[]>
        );
        return list ?? [];
      });
    },

    async putWorkspaceCache(cache) {
      await runIdbTransaction([STORE_WORKSPACE_CACHES], 'readwrite', async (tx) => {
        await requestToPromise(tx.objectStore(STORE_WORKSPACE_CACHES).put(cache));
      });
    },
    async getWorkspaceCache(ownerUid, workspaceId) {
      const cacheKey = `${ownerUid}:${workspaceId}`;
      return runIdbTransaction([STORE_WORKSPACE_CACHES], 'readonly', async (tx) => {
        const found = await requestToPromise(
          tx
            .objectStore(STORE_WORKSPACE_CACHES)
            .get(cacheKey) as IDBRequest<OfflineWorkspaceCache | undefined>
        );
        return found ?? null;
      });
    },
    async listWorkspaceCachesForOwner(ownerUid) {
      return runIdbTransaction([STORE_WORKSPACE_CACHES], 'readonly', async (tx) => {
        const index = tx.objectStore(STORE_WORKSPACE_CACHES).index('by_owner');
        const list = await requestToPromise(
          index.getAll(IDBKeyRange.only(ownerUid)) as IDBRequest<OfflineWorkspaceCache[]>
        );
        return list ?? [];
      });
    },
  };
}

export function createMemoryOfflineStorageAdapter(): OfflineStorageAdapter {
  const drafts = new Map<string, OfflineEvidenceDraft>();
  const binaries = new Map<string, OfflineBinaryRecord>();
  const txSnapshots = new Map<string, OfflineTransactionSnapshot>();
  const workspaceCaches = new Map<string, OfflineWorkspaceCache>();

  return {
    async putDraft(draft) {
      drafts.set(draft.localId, structuredClone(draft));
    },
    async getDraft(localId) {
      const hit = drafts.get(localId);
      return hit ? structuredClone(hit) : null;
    },
    async listDraftsByWorkspace(workspaceId) {
      return Array.from(drafts.values())
        .filter((d) => d.workspaceId === workspaceId)
        .map((d) => structuredClone(d));
    },
    async listAllDrafts() {
      return Array.from(drafts.values()).map((d) => structuredClone(d));
    },
    async deleteDraft(localId) {
      drafts.delete(localId);
    },

    async putBinary(record) {
      binaries.set(record.blobKey, {
        ...record,
        data: record.data.slice(0),
      });
    },
    async getBinary(blobKey) {
      const hit = binaries.get(blobKey);
      if (!hit) return null;
      return {
        ...hit,
        data: hit.data.slice(0),
      };
    },
    async deleteBinary(blobKey) {
      binaries.delete(blobKey);
    },

    async replaceWorkspaceTxSnapshots(workspaceId, snapshots) {
      for (const [id, item] of txSnapshots.entries()) {
        if (item.workspaceId === workspaceId) {
          txSnapshots.delete(id);
        }
      }
      for (const snap of snapshots) {
        txSnapshots.set(snap.id, structuredClone(snap));
      }
    },
    async listWorkspaceTxSnapshots(workspaceId) {
      return Array.from(txSnapshots.values())
        .filter((s) => s.workspaceId === workspaceId)
        .map((s) => structuredClone(s));
    },

    async putWorkspaceCache(cache) {
      workspaceCaches.set(cache.cacheKey, structuredClone(cache));
    },
    async getWorkspaceCache(ownerUid, workspaceId) {
      const hit = workspaceCaches.get(`${ownerUid}:${workspaceId}`);
      return hit ? structuredClone(hit) : null;
    },
    async listWorkspaceCachesForOwner(ownerUid) {
      return Array.from(workspaceCaches.values())
        .filter((c) => c.ownerUid === ownerUid)
        .map((c) => structuredClone(c));
    },
  };
}
