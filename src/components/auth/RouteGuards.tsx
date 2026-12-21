import React, { useEffect } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import { AlertCircle, Lock, RotateCcw } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { useDemoMode } from '../../demo/DemoModeContext';
import { LoadingIndicator } from '../common/CommonPrimitives';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { sanitizeRedirectPath } from '../../utils/transactionValidation';
import { AuthShellLayout } from '../layout/AuthShellLayout';

export const ProtectedRoute: React.FC<{
  children: React.ReactNode;
  requireWorkspace?: boolean;
}> = ({ children, requireWorkspace = true }) => {
  const { status, authReady, emailVerified, logout } = useAuth();
  const { workspaceState, errorMessage, refreshWorkspaces } = useWorkspace();
  const location = useLocation();

  if (!authReady || status === 'initializing') {
    return <LoadingIndicator fullPage label="Verifying your PROOFLY session..." />;
  }

  if (status === 'logged_out') {
    const requested = `${location.pathname}${location.search}`;
    const safeTarget = encodeURIComponent(sanitizeRedirectPath(requested));
    return <Navigate to={`/login?redirect=${safeTarget}`} replace />;
  }

  if (!emailVerified) {
    return <Navigate to="/verify-email" replace />;
  }

  if (!requireWorkspace) {
    return <>{children}</>;
  }

  if (workspaceState === 'idle' || workspaceState === 'workspace_loading') {
    return <LoadingIndicator fullPage label="Loading business workspace..." />;
  }

  if (workspaceState === 'no_workspace' || workspaceState === 'onboarding_incomplete') {
    return <Navigate to="/onboarding" replace />;
  }

  if (workspaceState === 'suspended_account' || workspaceState === 'suspended_workspace') {
    return (
      <AuthShellLayout
        title="Workspace access paused"
        subtitle={
          workspaceState === 'suspended_workspace'
            ? 'This business workspace is currently suspended.'
            : 'Your membership or account status is currently suspended.'
        }
      >
        <div
          role="alert"
          className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323] leading-relaxed"
        >
          Contact your workspace owner or PROOFLY support to restore access to ledger records.
        </div>
        <div className="mt-5 flex gap-2.5">
          <SecondaryButton onClick={() => void logout()} className="flex-1">
            Sign Out
          </SecondaryButton>
          <PrimaryButton to="/" className="flex-1">
            Return Home
          </PrimaryButton>
        </div>
      </AuthShellLayout>
    );
  }

  if (workspaceState === 'permission_denied' || workspaceState === 'recoverable_error') {
    return (
      <AuthShellLayout
        title={
          workspaceState === 'permission_denied'
            ? 'Workspace permission required'
            : 'Could not load workspace'
        }
        subtitle="PROOFLY isolates every business record by verified workspace membership."
      >
        <div
          role="alert"
          className="flex items-start gap-2.5 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-4 text-xs text-[#8C2323]"
        >
          {workspaceState === 'permission_denied' ? (
            <Lock className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          ) : (
            <AlertCircle className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
          )}
          <p className="leading-relaxed">
            {errorMessage || 'Unable to verify membership for this workspace.'}
          </p>
        </div>
        <div className="mt-5 flex flex-wrap gap-2.5">
          <PrimaryButton onClick={() => void refreshWorkspaces()} className="flex-1">
            <RotateCcw className="h-4 w-4" aria-hidden="true" />
            Retry
          </PrimaryButton>
          <SecondaryButton to="/onboarding" className="flex-1">
            Create Workspace
          </SecondaryButton>
        </div>
      </AuthShellLayout>
    );
  }

  return <>{children}</>;
};

export const PublicOnlyRoute: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { status, authReady, emailVerified } = useAuth();
  const { isDemoMode, exitDemo } = useDemoMode();
  const location = useLocation();

  useEffect(() => {
    if (isDemoMode) {
      exitDemo();
    }
  }, [isDemoMode, exitDemo]);

  if (isDemoMode) {
    return <>{children}</>;
  }

  if (!authReady || status === 'initializing') {
    return <LoadingIndicator fullPage label="Checking session..." />;
  }

  if (status === 'authenticated') {
    if (!emailVerified) {
      return <Navigate to="/verify-email" replace />;
    }
    const params = new URLSearchParams(location.search);
    const redirectTarget = sanitizeRedirectPath(params.get('redirect'));
    return <Navigate to={redirectTarget} replace />;
  }

  return <>{children}</>;
};
