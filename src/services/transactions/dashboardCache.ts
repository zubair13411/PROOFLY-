import type { DashboardMetrics } from '../../types/transaction';

export const DASHBOARD_CACHE_TTL_MS = 60 * 1000;
const MAX_DASHBOARD_CACHE_ENTRIES = 20;

interface DashboardCacheEntry {
  cachedAtMs: number;
  metrics: DashboardMetrics;
}

const dashboardSummaryCache = new Map<string, DashboardCacheEntry>();

export function buildDashboardCacheKey(params: {
  workspaceId: string;
  dateFrom: string | null;
  dateTo: string | null;
}): string {
  return `${params.workspaceId}::${params.dateFrom ?? ''}::${params.dateTo ?? ''}`;
}

export function getCachedDashboardSummary(
  params: { workspaceId: string; dateFrom: string | null; dateTo: string | null },
  nowMs = Date.now()
): DashboardMetrics | null {
  const key = buildDashboardCacheKey(params);
  const entry = dashboardSummaryCache.get(key);
  if (!entry) return null;
  if (nowMs - entry.cachedAtMs > DASHBOARD_CACHE_TTL_MS) {
    dashboardSummaryCache.delete(key);
    return null;
  }
  // Refresh insertion order for LRU eviction.
  dashboardSummaryCache.delete(key);
  dashboardSummaryCache.set(key, entry);
  return entry.metrics;
}

export function setCachedDashboardSummary(
  params: { workspaceId: string; dateFrom: string | null; dateTo: string | null },
  metrics: DashboardMetrics,
  nowMs = Date.now()
): void {
  const key = buildDashboardCacheKey(params);
  if (dashboardSummaryCache.has(key)) {
    dashboardSummaryCache.delete(key);
  }
  dashboardSummaryCache.set(key, { cachedAtMs: nowMs, metrics });
  while (dashboardSummaryCache.size > MAX_DASHBOARD_CACHE_ENTRIES) {
    const oldest = dashboardSummaryCache.keys().next().value;
    if (oldest === undefined) break;
    dashboardSummaryCache.delete(oldest);
  }
}

export function clearDashboardSummaryCache(workspaceId?: string): void {
  if (!workspaceId) {
    dashboardSummaryCache.clear();
    return;
  }
  const prefix = `${workspaceId}::`;
  for (const key of Array.from(dashboardSummaryCache.keys())) {
    if (key.startsWith(prefix)) {
      dashboardSummaryCache.delete(key);
    }
  }
}
