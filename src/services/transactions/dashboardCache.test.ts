import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  DASHBOARD_CACHE_TTL_MS,
  clearDashboardSummaryCache,
  getCachedDashboardSummary,
  setCachedDashboardSummary,
} from './dashboardCache';
import type { DashboardMetrics } from '../../types/transaction';

function sampleMetrics(total: number): DashboardMetrics {
  return {
    counts: {
      totalTransactions: total,
      completedTransactions: 0,
      pendingTransactions: total,
      disputedTransactions: 0,
      archivedTransactions: 0,
    },
    evidenceCount: 0,
    evidenceCompletenessPercent: null,
    missingEvidenceIndicatorsCount: 0,
    unresolvedComplaintsCount: null,
    evidenceModuleReady: true,
    checklistModuleReady: true,
    complaintsModuleReady: false,
    isEmptyWorkspace: total === 0,
    recentTransactions: [],
    recentActivity: [],
  };
}

describe('dashboardCache', () => {
  beforeEach(() => {
    clearDashboardSummaryCache();
  });

  it('scopes entries by workspaceId and date bounds and respects TTL', () => {
    const keyA = { workspaceId: 'ws_a', dateFrom: null, dateTo: null };
    const keyB = { workspaceId: 'ws_b', dateFrom: null, dateTo: null };
    const keyRange = { workspaceId: 'ws_a', dateFrom: '2026-01-01', dateTo: '2026-01-31' };

    setCachedDashboardSummary(keyA, sampleMetrics(5), 1000);
    setCachedDashboardSummary(keyB, sampleMetrics(9), 1000);

    assert.equal(getCachedDashboardSummary(keyA, 1500)?.counts.totalTransactions, 5);
    assert.equal(getCachedDashboardSummary(keyB, 1500)?.counts.totalTransactions, 9);
    assert.equal(getCachedDashboardSummary(keyRange, 1500), null);
    assert.equal(getCachedDashboardSummary(keyA, 1000 + DASHBOARD_CACHE_TTL_MS + 1), null);
  });

  it('clears a single workspace without evicting others', () => {
    const keyA = { workspaceId: 'ws_a', dateFrom: null, dateTo: null };
    const keyB = { workspaceId: 'ws_b', dateFrom: null, dateTo: null };
    setCachedDashboardSummary(keyA, sampleMetrics(2), 1000);
    setCachedDashboardSummary(keyB, sampleMetrics(4), 1000);

    clearDashboardSummaryCache('ws_a');
    assert.equal(getCachedDashboardSummary(keyA, 1100), null);
    assert.equal(getCachedDashboardSummary(keyB, 1100)?.counts.totalTransactions, 4);
  });
});
