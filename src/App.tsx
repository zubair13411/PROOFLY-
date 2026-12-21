/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router-dom';
import { MotionConfig } from 'motion/react';
import { ToastProvider } from './components/ui/Toast';
import { LoadingIndicator } from './components/common/CommonPrimitives';
import { ErrorBoundary } from './components/common/ErrorBoundary';
import './services/firebase/appCheck';
import { HomePage } from './pages/marketing/HomePage';
import { ProductPage } from './pages/marketing/ProductPage';
import { SolutionsPage } from './pages/marketing/SolutionsPage';
import { HowItWorksPage } from './pages/marketing/HowItWorksPage';
import { SecurityPage } from './pages/marketing/SecurityPage';
import { AboutPage } from './pages/marketing/AboutPage';
import { FaqPage } from './pages/marketing/FaqPage';
import { ContactPage } from './pages/marketing/ContactPage';
import { PrivacyPage, TermsPage } from './pages/marketing/LegalPage';
import { ThankYouPage } from './pages/marketing/ThankYouPage';
import { NotFoundPage } from './pages/marketing/NotFoundPage';
import { AnalyticsConsentProvider } from './components/common/AnalyticsConsent';
import { DemoModeProvider, useDemoMode } from './demo/DemoModeContext';

import { routeImporters } from './utils/routePrefetch';

const WorkspaceProviders = lazy(() => import('./context/WorkspaceProviders'));
const ProtectedRoute = lazy(() =>
  import('./components/auth/RouteGuards').then((m) => ({ default: m.ProtectedRoute }))
);
const PublicOnlyRoute = lazy(() =>
  import('./components/auth/RouteGuards').then((m) => ({ default: m.PublicOnlyRoute }))
);

const LoginPage = lazy(() =>
  import('./pages/auth/AuthPages').then((m) => ({ default: m.LoginPage }))
);
const SignupPage = lazy(() =>
  import('./pages/auth/AuthPages').then((m) => ({ default: m.SignupPage }))
);
const ForgotPasswordPage = lazy(() =>
  import('./pages/auth/AuthPages').then((m) => ({ default: m.ForgotPasswordPage }))
);
const VerifyEmailPage = lazy(() =>
  import('./pages/auth/AuthPages').then((m) => ({ default: m.VerifyEmailPage }))
);

const OnboardingPage = lazy(() =>
  (routeImporters.onboarding() as Promise<typeof import('./pages/onboarding/OnboardingPage')>).then(
    (m) => ({ default: m.OnboardingPage })
  )
);
const DashboardPage = lazy(() =>
  (routeImporters.dashboard() as Promise<typeof import('./pages/app/DashboardPage')>).then((m) => ({
    default: m.DashboardPage,
  }))
);
const TransactionsPage = lazy(() =>
  (routeImporters.transactions() as Promise<typeof import('./pages/app/TransactionsPage')>).then(
    (m) => ({ default: m.TransactionsPage })
  )
);
const TransactionDetailPage = lazy(() =>
  (
    routeImporters.transactionDetail() as Promise<
      typeof import('./pages/app/TransactionDetailPage')
    >
  ).then((m) => ({ default: m.TransactionDetailPage }))
);
const SettingsPage = lazy(() =>
  (routeImporters.settings() as Promise<typeof import('./pages/app/SettingsPage')>).then((m) => ({
    default: m.SettingsPage,
  }))
);
const EvidenceVaultPage = lazy(() =>
  (routeImporters.evidence() as Promise<typeof import('./pages/app/EvidenceVaultPage')>).then(
    (m) => ({ default: m.EvidenceVaultPage })
  )
);
const ChecklistsPage = lazy(() =>
  (routeImporters.checklists() as Promise<typeof import('./pages/app/ChecklistsPage')>).then(
    (m) => ({ default: m.ChecklistsPage })
  )
);
const TimelinePage = lazy(() =>
  (routeImporters.timeline() as Promise<typeof import('./pages/app/TimelinePage')>).then((m) => ({
    default: m.TimelinePage,
  }))
);
const IntelligencePage = lazy(() =>
  (routeImporters.intelligence() as Promise<typeof import('./pages/app/IntelligencePage')>).then(
    (m) => ({ default: m.IntelligencePage })
  )
);
const ComplaintsPage = lazy(() =>
  (routeImporters.complaints() as Promise<typeof import('./pages/app/ComplaintsPage')>).then(
    (m) => ({ default: m.ComplaintsPage })
  )
);
const ReportsPage = lazy(() =>
  (routeImporters.reports() as Promise<typeof import('./pages/app/ReportsPage')>).then((m) => ({
    default: m.ReportsPage,
  }))
);
const AnalyticsPage = lazy(() =>
  (routeImporters.analytics() as Promise<typeof import('./pages/app/AnalyticsPage')>).then((m) => ({
    default: m.AnalyticsPage,
  }))
);
const IntegrityPage = lazy(() =>
  (routeImporters.integrity() as Promise<typeof import('./pages/app/IntegrityPage')>).then((m) => ({
    default: m.IntegrityPage,
  }))
);
const TeamManagementPage = lazy(() =>
  (routeImporters.team() as Promise<typeof import('./pages/app/TeamManagementPage')>).then((m) => ({
    default: m.TeamManagementPage,
  }))
);
const PermissionsMatrixPage = lazy(() =>
  (
    routeImporters.permissions() as Promise<typeof import('./pages/app/PermissionsMatrixPage')>
  ).then((m) => ({ default: m.PermissionsMatrixPage }))
);
const SharingSettingsPage = lazy(() =>
  (routeImporters.sharing() as Promise<typeof import('./pages/app/SharingSettingsPage')>).then(
    (m) => ({ default: m.SharingSettingsPage })
  )
);
const AuditLogPage = lazy(() =>
  (routeImporters.auditLog() as Promise<typeof import('./pages/app/AuditLogPage')>).then((m) => ({
    default: m.AuditLogPage,
  }))
);
const SharedEvidencePage = lazy(() =>
  import('./pages/public/SharedEvidencePage').then((m) => ({ default: m.SharedEvidencePage }))
);
const InviteAcceptPage = lazy(() =>
  import('./pages/public/InviteAcceptPage').then((m) => ({ default: m.InviteAcceptPage }))
);
const NotificationsPage = lazy(() =>
  (routeImporters.notifications() as Promise<typeof import('./pages/app/NotificationsPage')>).then(
    (m) => ({ default: m.NotificationsPage })
  )
);
const RedactionPage = lazy(() =>
  (routeImporters.redaction() as Promise<typeof import('./pages/app/RedactionPage')>).then((m) => ({
    default: m.RedactionPage,
  }))
);
const OfflineSyncPage = lazy(() =>
  (routeImporters.offline() as Promise<typeof import('./pages/app/OfflineSyncPage')>).then((m) => ({
    default: m.OfflineSyncPage,
  }))
);
const EvidenceGraphPage = lazy(() =>
  (routeImporters.graph() as Promise<typeof import('./pages/app/EvidenceGraphPage')>).then((m) => ({
    default: m.EvidenceGraphPage,
  }))
);
const RiskRadarPage = lazy(() =>
  (routeImporters.riskRadar() as Promise<typeof import('./pages/app/RiskRadarPage')>).then((m) => ({
    default: m.RiskRadarPage,
  }))
);
const FeatureCPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import('./pages/dev/FeatureCPreviewPage').then((m) => ({ default: m.FeatureCPreviewPage }))
    )
  : null;
const FeatureDPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import('./pages/dev/FeatureDPreviewPage').then((m) => ({ default: m.FeatureDPreviewPage }))
    )
  : null;
const FeatureEPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import('./pages/dev/FeatureEPreviewPage').then((m) => ({ default: m.FeatureEPreviewPage }))
    )
  : null;
const FeatureFPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import('./pages/dev/FeatureFPreviewPage').then((m) => ({ default: m.FeatureFPreviewPage }))
    )
  : null;
const FeatureIPreviewPage = import.meta.env.DEV
  ? lazy(() =>
      import('./pages/dev/FeatureIPreviewPage').then((m) => ({ default: m.FeatureIPreviewPage }))
    )
  : null;

function normalizePath(pathname: string): string {
  return pathname.length > 1 && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname;
}

function isWorkspaceShellPath(pathname: string): boolean {
  const p = normalizePath(pathname);
  return (
    p === '/demo' ||
    p.startsWith('/demo/') ||
    p === '/login' ||
    p === '/signup' ||
    p === '/forgot-password' ||
    p === '/verify-email' ||
    p === '/onboarding' ||
    p === '/app' ||
    p.startsWith('/app/') ||
    p.startsWith('/share/') ||
    p === '/invite/accept' ||
    (import.meta.env.DEV && p.startsWith('/__dev/'))
  );
}

const DemoEntryRoute: React.FC = () => {
  const { isDemoMode, enterDemo } = useDemoMode();
  const location = useLocation();
  const subPath = location.pathname.replace(/^\/demo\/?/, '');
  const target = subPath ? `/app/${subPath}${location.search}` : '/app/dashboard';

  useEffect(() => {
    enterDemo('owner');
  }, [enterDemo]);

  if (!isDemoMode) {
    return <LoadingIndicator fullPage label="Launching VITTORE demonstration workspace..." />;
  }

  return <Navigate to={target} replace />;
};

const ScrollToTop: React.FC = () => {
  const { pathname } = useLocation();
  useEffect(() => {
    window.scrollTo({ top: 0, left: 0, behavior: 'instant' as ScrollBehavior });
  }, [pathname]);
  return null;
};

const AppRouter: React.FC = () => {
  const { pathname } = useLocation();
  const isWorkspacePath = isWorkspaceShellPath(pathname);

  useEffect(() => {
    if (!isWorkspacePath) return;
    let robots = document.querySelector('meta[name="robots"]');
    if (!robots) {
      robots = document.createElement('meta');
      robots.setAttribute('name', 'robots');
      document.head.appendChild(robots);
    }
    robots.setAttribute('content', 'noindex, nofollow');
    document.querySelector('link[rel="canonical"]')?.remove();
    document.querySelector('meta[property="og:url"]')?.remove();
  }, [isWorkspacePath, pathname]);

  if (!isWorkspacePath) {
    return (
      <Routes>
        {/* Public Marketing Routes (instant synchronous transitions, zero Firebase payload) */}
        <Route path="/" element={<HomePage />} />
        <Route path="/product" element={<ProductPage />} />
        <Route path="/solutions" element={<SolutionsPage />} />
        <Route path="/how-it-works" element={<HowItWorksPage />} />
        <Route path="/security" element={<SecurityPage />} />
        <Route path="/about" element={<AboutPage />} />
        <Route path="/faq" element={<FaqPage />} />
        <Route path="/contact" element={<ContactPage />} />
        <Route path="/privacy-policy" element={<PrivacyPage />} />
        <Route path="/privacy" element={<Navigate to="/privacy-policy" replace />} />
        <Route path="/terms" element={<TermsPage />} />
        <Route path="/thank-you" element={<ThankYouPage />} />
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    );
  }

  return (
    <Suspense fallback={<LoadingIndicator fullPage label="Loading PROOFLY..." />}>
      <WorkspaceProviders>
        <Suspense fallback={<LoadingIndicator fullPage label="Loading PROOFLY..." />}>
          <Routes>
            {/* Public VITTORE Demo Entry */}
            <Route path="/demo" element={<DemoEntryRoute />} />
            <Route path="/demo/*" element={<DemoEntryRoute />} />

            {/* Authentication Routes */}
            <Route
              path="/login"
              element={
                <PublicOnlyRoute>
                  <LoginPage />
                </PublicOnlyRoute>
              }
            />
            <Route
              path="/signup"
              element={
                <PublicOnlyRoute>
                  <SignupPage />
                </PublicOnlyRoute>
              }
            />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/verify-email" element={<VerifyEmailPage />} />

            {/* Onboarding Route (Authenticated + Verified Email Required) */}
            <Route
              path="/onboarding"
              element={
                <ProtectedRoute requireWorkspace={false}>
                  <OnboardingPage />
                </ProtectedRoute>
              }
            />

            {/* Authenticated Workspace Application Routes */}
            <Route
              path="/app"
              element={
                <ProtectedRoute>
                  <Navigate to="/app/dashboard" replace />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/transactions"
              element={
                <ProtectedRoute>
                  <TransactionsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/transactions/:transactionId"
              element={
                <ProtectedRoute>
                  <TransactionDetailPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/evidence"
              element={
                <ProtectedRoute>
                  <EvidenceVaultPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/offline"
              element={
                <ProtectedRoute>
                  <OfflineSyncPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/redaction"
              element={
                <ProtectedRoute>
                  <RedactionPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/checklists"
              element={
                <ProtectedRoute>
                  <ChecklistsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/timeline"
              element={
                <ProtectedRoute>
                  <TimelinePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/intelligence"
              element={
                <ProtectedRoute>
                  <IntelligencePage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/complaints"
              element={
                <ProtectedRoute>
                  <ComplaintsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/reports"
              element={
                <ProtectedRoute>
                  <ReportsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/analytics"
              element={
                <ProtectedRoute>
                  <AnalyticsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/integrity"
              element={
                <ProtectedRoute>
                  <IntegrityPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/graph"
              element={
                <ProtectedRoute>
                  <EvidenceGraphPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/risk-radar"
              element={
                <ProtectedRoute>
                  <RiskRadarPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/team"
              element={
                <ProtectedRoute>
                  <TeamManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/share/:workspaceId/:shareId"
              element={<SharedEvidencePage />}
            />
            <Route
              path="/share/:shareId"
              element={<SharedEvidencePage />}
            />
            <Route
              path="/invite/accept"
              element={<InviteAcceptPage />}
            />
            <Route
              path="/app/notifications"
              element={
                <ProtectedRoute>
                  <NotificationsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/workspace"
              element={
                <ProtectedRoute>
                  <SettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/team"
              element={
                <ProtectedRoute>
                  <TeamManagementPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/permissions"
              element={
                <ProtectedRoute>
                  <PermissionsMatrixPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/sharing"
              element={
                <ProtectedRoute>
                  <SharingSettingsPage />
                </ProtectedRoute>
              }
            />
            <Route
              path="/app/settings/audit-log"
              element={
                <ProtectedRoute>
                  <AuditLogPage />
                </ProtectedRoute>
              }
            />

            {import.meta.env.DEV && FeatureCPreviewPage && (
              <Route path="/__dev/feature-c-preview" element={<FeatureCPreviewPage />} />
            )}
            {import.meta.env.DEV && FeatureDPreviewPage && (
              <Route path="/__dev/feature-d-preview" element={<FeatureDPreviewPage />} />
            )}
            {import.meta.env.DEV && FeatureEPreviewPage && (
              <Route path="/__dev/feature-e-preview" element={<FeatureEPreviewPage />} />
            )}
            {import.meta.env.DEV && FeatureFPreviewPage && (
              <Route path="/__dev/feature-f-preview" element={<FeatureFPreviewPage />} />
            )}
            {import.meta.env.DEV && FeatureIPreviewPage && (
              <Route path="/__dev/feature-i-preview" element={<FeatureIPreviewPage />} />
            )}

            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </WorkspaceProviders>
    </Suspense>
  );
};

export default function App() {
  return (
    <ErrorBoundary>
      <MotionConfig reducedMotion="user">
        <ToastProvider>
          <DemoModeProvider>
            <BrowserRouter>
              <AnalyticsConsentProvider>
                <ScrollToTop />
                <AppRouter />
              </AnalyticsConsentProvider>
            </BrowserRouter>
          </DemoModeProvider>
        </ToastProvider>
      </MotionConfig>
    </ErrorBoundary>
  );
}
