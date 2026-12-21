const RELOAD_STORAGE_KEY = 'proofly:staleBundleReloadAt';
const RELOAD_COOLDOWN_MS = 15_000;

const STALE_BUNDLE_PATTERNS: readonly RegExp[] = [
  /cannot read properties of null \(reading 'use[a-z]*'\)/i,
  /invalid hook call/i,
  /outdated optimize dep/i,
  /failed to fetch dynamically imported module/i,
  /importing a module script failed/i,
  /loading chunk [\d]+ failed/i,
];

export function isStaleBundleError(error: unknown): boolean {
  const message =
    error instanceof Error
      ? `${error.name}: ${error.message}`
      : typeof error === 'string'
        ? error
        : '';
  if (!message) return false;
  return STALE_BUNDLE_PATTERNS.some((pattern) => pattern.test(message));
}

export function shouldAttemptStaleReload(
  storage: Pick<Storage, 'getItem' | 'setItem'> | null | undefined,
  nowMs: number = Date.now()
): boolean {
  if (!storage) return false;
  try {
    const raw = storage.getItem(RELOAD_STORAGE_KEY);
    const lastAttempt = raw ? Number(raw) : NaN;
    if (Number.isFinite(lastAttempt) && nowMs - lastAttempt < RELOAD_COOLDOWN_MS) {
      return false;
    }
    storage.setItem(RELOAD_STORAGE_KEY, String(nowMs));
    return true;
  } catch {
    return false;
  }
}

export async function clearStaleCaches(options?: { unregisterServiceWorkers?: boolean }): Promise<void> {
  if (typeof window === 'undefined') return;
  try {
    if (options?.unregisterServiceWorkers && 'serviceWorker' in navigator) {
      const regs = await navigator.serviceWorker.getRegistrations();
      await Promise.all(regs.map((reg) => reg.unregister()));
    }
    if ('caches' in window) {
      const keys = await window.caches.keys();
      await Promise.all(
        keys.filter((key) => key.startsWith('proofly-')).map((key) => window.caches.delete(key))
      );
    }
  } catch {
    // Ignore storage/SW cleanup errors in restricted browsing contexts.
  }
}
