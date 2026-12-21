import type { RiskRadarFinding, RiskRadarScanResult } from '../../types/riskRadar';

export const MAX_CACHE_ENTRIES = 20;
export const CACHE_TTL_MS = 5 * 60 * 1000;

export interface WorkspaceFindingsCacheEntry {
  cachedAtMs: number;
  findings: Map<string, RiskRadarFinding>;
}

// Session-scoped, bounded LRU in-memory caches (keyed by `${userUid}::${workspaceId}`)
export const findingsMemoryCache = new Map<string, WorkspaceFindingsCacheEntry>();
export const lastScanMemoryCache = new Map<string, RiskRadarScanResult>();

export function buildRiskRadarCacheKey(workspaceId: string, userUid?: string): string {
  const uid = userUid && userUid.trim().length > 0 ? userUid.trim() : 'anonymous';
  return `${uid}::${workspaceId}`;
}

export function enforceRiskRadarCacheBounds(): void {
  while (findingsMemoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = findingsMemoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    findingsMemoryCache.delete(oldestKey);
  }
  while (lastScanMemoryCache.size > MAX_CACHE_ENTRIES) {
    const oldestKey = lastScanMemoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    lastScanMemoryCache.delete(oldestKey);
  }
}

export function getOrCreateRiskRadarCacheEntry(
  workspaceId: string,
  userUid?: string
): WorkspaceFindingsCacheEntry {
  const key = buildRiskRadarCacheKey(workspaceId, userUid);
  const existing = findingsMemoryCache.get(key);
  if (existing) {
    findingsMemoryCache.delete(key);
    findingsMemoryCache.set(key, existing);
    return existing;
  }

  const created: WorkspaceFindingsCacheEntry = {
    cachedAtMs: Date.now(),
    findings: new Map<string, RiskRadarFinding>(),
  };
  findingsMemoryCache.set(key, created);
  enforceRiskRadarCacheBounds();
  return created;
}

export function setLastScanRiskRadarCache(
  workspaceId: string,
  scan: RiskRadarScanResult,
  userUid?: string
): void {
  const key = buildRiskRadarCacheKey(workspaceId, userUid);
  if (lastScanMemoryCache.has(key)) {
    lastScanMemoryCache.delete(key);
  }
  lastScanMemoryCache.set(key, scan);
  enforceRiskRadarCacheBounds();
}

/**
 * Clears in-memory Risk Radar caches on logout, session change, or workspace switch.
 */
export function clearRiskRadarCache(scope?: { uid?: string; workspaceId?: string }): void {
  if (!scope || (!scope.uid && !scope.workspaceId)) {
    findingsMemoryCache.clear();
    lastScanMemoryCache.clear();
    return;
  }

  for (const key of Array.from(findingsMemoryCache.keys())) {
    const [keyUid, keyWs] = key.split('::');
    const uidMatches = !scope.uid || keyUid === scope.uid;
    const wsMatches = !scope.workspaceId || keyWs === scope.workspaceId;
    if (uidMatches && wsMatches) {
      findingsMemoryCache.delete(key);
    }
  }

  for (const key of Array.from(lastScanMemoryCache.keys())) {
    const [keyUid, keyWs] = key.split('::');
    const uidMatches = !scope.uid || keyUid === scope.uid;
    const wsMatches = !scope.workspaceId || keyWs === scope.workspaceId;
    if (uidMatches && wsMatches) {
      lastScanMemoryCache.delete(key);
    }
  }
}
