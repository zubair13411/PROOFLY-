import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { computeWorkspaceDashboardMetrics, resolveDateRangeBounds } from './dashboardMetrics.ts';

describe('Dashboard Metrics & Honest Empty-Workspace States', () => {
  it('computes honest zero states for new workspaces without fabricating module metrics', () => {
    const metrics = computeWorkspaceDashboardMetrics({
      counts: {
        totalTransactions: 0,
        completedTransactions: 0,
        pendingTransactions: 0,
        disputedTransactions: 0,
        archivedTransactions: 0,
      },
      recentTransactions: [],
      recentActivity: [],
    });

    assert.equal(metrics.isEmptyWorkspace, true);
    assert.equal(metrics.evidenceCount, null);
    assert.equal(metrics.evidenceCompletenessPercent, null);
    assert.equal(metrics.missingEvidenceIndicatorsCount, null);
    assert.equal(metrics.unresolvedComplaintsCount, null);
  });

  it('resolves deterministic date range bounds for presets and custom dates', () => {
    const fixedNow = new Date('2026-10-31T12:00:00.000Z');
    assert.deepEqual(resolveDateRangeBounds('all', undefined, undefined, fixedNow), {
      dateFrom: null,
      dateTo: null,
    });
    assert.deepEqual(resolveDateRangeBounds('7d', undefined, undefined, fixedNow), {
      dateFrom: '2026-10-24',
      dateTo: '2026-10-31',
    });
    assert.deepEqual(resolveDateRangeBounds('custom', '2026-10-01', '2026-10-15', fixedNow), {
      dateFrom: '2026-10-01',
      dateTo: '2026-10-15',
    });
  });

  it('uses explicit complaintsSummary count when complaints module is active', () => {
    const metrics = computeWorkspaceDashboardMetrics({
      counts: {
        totalTransactions: 3,
        completedTransactions: 1,
        pendingTransactions: 1,
        disputedTransactions: 1,
        archivedTransactions: 0,
      },
      recentTransactions: [],
      recentActivity: [],
      complaintsSummary: { unresolvedComplaintsCount: 4 },
      complaintsModuleReady: true,
    });

    assert.equal(metrics.complaintsModuleReady, true);
    assert.equal(metrics.unresolvedComplaintsCount, 4);
  });
});
