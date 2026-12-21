type Importer = () => Promise<unknown>;

const importedCache = new Map<string, Promise<unknown>>();

function loadOnce(key: string, importer: Importer): Promise<unknown> {
  const existing = importedCache.get(key);
  if (existing) return existing;
  const promise = importer().catch((err) => {
    importedCache.delete(key);
    throw err;
  });
  importedCache.set(key, promise);
  return promise;
}

export const routeImporters = {
  dashboard: () => loadOnce('dashboard', () => import('../pages/app/DashboardPage')),
  transactions: () => loadOnce('transactions', () => import('../pages/app/TransactionsPage')),
  transactionDetail: () =>
    loadOnce('transactionDetail', () => import('../pages/app/TransactionDetailPage')),
  evidence: () => loadOnce('evidence', () => import('../pages/app/EvidenceVaultPage')),
  graph: () => loadOnce('graph', () => import('../pages/app/EvidenceGraphPage')),
  riskRadar: () => loadOnce('riskRadar', () => import('../pages/app/RiskRadarPage')),
  offline: () => loadOnce('offline', () => import('../pages/app/OfflineSyncPage')),
  redaction: () => loadOnce('redaction', () => import('../pages/app/RedactionPage')),
  integrity: () => loadOnce('integrity', () => import('../pages/app/IntegrityPage')),
  reports: () => loadOnce('reports', () => import('../pages/app/ReportsPage')),
  analytics: () => loadOnce('analytics', () => import('../pages/app/AnalyticsPage')),
  checklists: () => loadOnce('checklists', () => import('../pages/app/ChecklistsPage')),
  intelligence: () => loadOnce('intelligence', () => import('../pages/app/IntelligencePage')),
  timeline: () => loadOnce('timeline', () => import('../pages/app/TimelinePage')),
  complaints: () => loadOnce('complaints', () => import('../pages/app/ComplaintsPage')),
  notifications: () => loadOnce('notifications', () => import('../pages/app/NotificationsPage')),
  team: () => loadOnce('team', () => import('../pages/app/TeamManagementPage')),
  settings: () => loadOnce('settings', () => import('../pages/app/SettingsPage')),
  permissions: () => loadOnce('permissions', () => import('../pages/app/PermissionsMatrixPage')),
  sharing: () => loadOnce('sharing', () => import('../pages/app/SharingSettingsPage')),
  auditLog: () => loadOnce('auditLog', () => import('../pages/app/AuditLogPage')),
  onboarding: () => loadOnce('onboarding', () => import('../pages/onboarding/OnboardingPage')),
} as const;

const PATH_TO_PREFETCHER: Array<{ prefix: string; load: Importer }> = [
  { prefix: '/app/transactions/', load: routeImporters.transactionDetail },
  { prefix: '/app/transactions', load: routeImporters.transactions },
  { prefix: '/app/dashboard', load: routeImporters.dashboard },
  { prefix: '/app/evidence', load: routeImporters.evidence },
  { prefix: '/app/graph', load: routeImporters.graph },
  { prefix: '/app/risk-radar', load: routeImporters.riskRadar },
  { prefix: '/app/offline', load: routeImporters.offline },
  { prefix: '/app/redaction', load: routeImporters.redaction },
  { prefix: '/app/integrity', load: routeImporters.integrity },
  { prefix: '/app/reports', load: routeImporters.reports },
  { prefix: '/app/analytics', load: routeImporters.analytics },
  { prefix: '/app/checklists', load: routeImporters.checklists },
  { prefix: '/app/intelligence', load: routeImporters.intelligence },
  { prefix: '/app/timeline', load: routeImporters.timeline },
  { prefix: '/app/complaints', load: routeImporters.complaints },
  { prefix: '/app/notifications', load: routeImporters.notifications },
  { prefix: '/app/settings/team', load: routeImporters.team },
  { prefix: '/app/settings/permissions', load: routeImporters.permissions },
  { prefix: '/app/settings/sharing', load: routeImporters.sharing },
  { prefix: '/app/settings/audit-log', load: routeImporters.auditLog },
  { prefix: '/app/settings', load: routeImporters.settings },
  { prefix: '/app/team', load: routeImporters.team },
  { prefix: '/onboarding', load: routeImporters.onboarding },
];

export function prefetchRoute(to: string): void {
  const cleanPath = to.split('?')[0].split('#')[0];
  const match = PATH_TO_PREFETCHER.find((entry) =>
    entry.prefix.endsWith('/') ? cleanPath.startsWith(entry.prefix) : cleanPath === entry.prefix
  );
  if (match) {
    void match.load().catch(() => {
      // Ignore speculative prefetch failures; actual navigation handles errors via ErrorBoundary.
    });
  }
}

let idleWarmStarted = false;

export function prefetchCoreWorkspaceRoutesOnIdle(): void {
  if (idleWarmStarted || typeof window === 'undefined') return;
  idleWarmStarted = true;

  const warm = () => {
    const core: Importer[] = [
      routeImporters.dashboard,
      routeImporters.transactions,
      routeImporters.evidence,
      routeImporters.checklists,
      routeImporters.settings,
      routeImporters.team,
      routeImporters.integrity,
    ];
    for (const load of core) {
      void load().catch(() => {
        // ignore speculative prefetch errors
      });
    }
  };

  if ('requestIdleCallback' in window && typeof window.requestIdleCallback === 'function') {
    window.requestIdleCallback(warm, { timeout: 2500 });
  } else {
    setTimeout(warm, 800);
  }
}
