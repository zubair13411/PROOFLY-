import React, { useEffect, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { ShieldCheck, AlertTriangle, CheckCircle2, ArrowRight } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { LoadingIndicator } from '../../components/common/CommonPrimitives';
import { acceptWorkspaceInvitation } from '../../services/workspace/teamService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { WORKSPACE_ROLE_LABELS } from '../../utils/permissions';
import type { WorkspaceRole } from '../../types/auth';

function extractInviteToken(searchParams: URLSearchParams, hash: string): string {
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashParams = new URLSearchParams(hashClean);
  return hashParams.get('token') || searchParams.get('token') || '';
}

export const InviteAcceptPage: React.FC = () => {
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const { firebaseUser, userProfile, authReady, logout } = useAuth();
  const { refreshWorkspaces, selectWorkspace } = useWorkspace();

  const workspaceId = searchParams.get('w') || '';
  const invitationId = searchParams.get('inv') || '';
  const token = extractInviteToken(searchParams, location.hash);

  const [accepting, setAccepting] = useState(false);
  const [acceptedInfo, setAcceptedInfo] = useState<{
    workspaceId: string;
    workspaceName: string;
    role: string;
  } | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    if (!workspaceId || !invitationId || !token) {
      setErrorMsg('Invitation link is incomplete or missing required security parameters.');
    } else {
      setErrorMsg(null);
    }
  }, [workspaceId, invitationId, token]);

  const currentRelativeUrl = `${location.pathname}${location.search}${location.hash}`;

  const handleAccept = async () => {
    if (!firebaseUser || !firebaseUser.email) return;
    setAccepting(true);
    setErrorMsg(null);
    try {
      const res = await acceptWorkspaceInvitation({
        workspaceId,
        invitationId,
        plainToken: token,
        actorUid: firebaseUser.uid,
        actorEmail: firebaseUser.email,
        actorDisplayName: userProfile?.displayName || firebaseUser.displayName || firebaseUser.email,
      });
      setAcceptedInfo(res);
      await refreshWorkspaces();
      await selectWorkspace(res.workspaceId);
    } catch (err) {
      setErrorMsg(toFriendlyFirestoreMessage(err));
    } finally {
      setAccepting(false);
    }
  };

  if (!authReady) {
    return <LoadingIndicator fullPage label="Checking authentication..." />;
  }

  return (
    <div className="min-h-screen bg-ivory text-ink flex flex-col">
      <header className="border-b border-neutral-border bg-white px-6 py-4 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-[#1C5332] text-white font-display font-bold text-sm">
            P
          </div>
          <span className="font-display font-bold text-ink">PROOFLY</span>
        </Link>
        <div className="flex items-center gap-1.5 text-xs text-slate">
          <ShieldCheck className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
          Verified Workspace Invitation
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-8 shadow-sm">
          {acceptedInfo ? (
            <div className="text-center space-y-4">
              <CheckCircle2 className="mx-auto h-10 w-10 text-[#1C5332]" aria-hidden="true" />
              <h1 className="font-display text-xl font-semibold text-ink">
                Joined {acceptedInfo.workspaceName}
              </h1>
              <p className="text-xs text-slate leading-relaxed">
                Your membership is now active with the{' '}
                <span className="font-semibold text-ink">
                  {WORKSPACE_ROLE_LABELS[acceptedInfo.role as WorkspaceRole] ?? acceptedInfo.role}
                </span>{' '}
                role.
              </p>
              <PrimaryButton onClick={() => navigate('/app/dashboard')} size="sm">
                Open Workspace Dashboard
                <ArrowRight className="h-4 w-4 ml-1.5" aria-hidden="true" />
              </PrimaryButton>
            </div>
          ) : errorMsg ? (
            <div className="text-center space-y-4">
              <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" aria-hidden="true" />
              <h1 className="font-display text-lg font-semibold text-ink">Invitation Unavailable</h1>
              <p className="text-xs text-slate leading-relaxed">{errorMsg}</p>
              <div className="pt-2 flex flex-wrap justify-center gap-2">
                {firebaseUser && (
                  <SecondaryButton
                    size="sm"
                    onClick={() => {
                      void logout().then(() =>
                        navigate(`/login?redirect=${encodeURIComponent(currentRelativeUrl)}`)
                      );
                    }}
                  >
                    Switch Account
                  </SecondaryButton>
                )}
                <SecondaryButton to="/" size="sm">
                  Return to PROOFLY
                </SecondaryButton>
              </div>
            </div>
          ) : !firebaseUser ? (
            <div className="space-y-4">
              <h1 className="font-display text-xl font-semibold text-ink">Accept Workspace Invitation</h1>
              <p className="text-xs text-slate leading-relaxed">
                Sign in or create an account using the invited email address to verify your identity and join the workspace.
              </p>
              <div className="flex flex-wrap gap-2.5 pt-2">
                <PrimaryButton
                  to={`/login?redirect=${encodeURIComponent(currentRelativeUrl)}`}
                  size="sm"
                >
                  Sign In to Accept
                </PrimaryButton>
                <SecondaryButton
                  to={`/signup?redirect=${encodeURIComponent(currentRelativeUrl)}`}
                  size="sm"
                >
                  Create Account
                </SecondaryButton>
              </div>
            </div>
          ) : !firebaseUser.emailVerified ? (
            <div className="space-y-4">
              <AlertTriangle className="h-8 w-8 text-amber-600" aria-hidden="true" />
              <h1 className="font-display text-lg font-semibold text-ink">Email Verification Required</h1>
              <p className="text-xs text-slate leading-relaxed">
                Signed in as <span className="font-medium text-ink">{firebaseUser.email}</span>. Verify your email address before accepting workspace memberships.
              </p>
              <PrimaryButton
                to={`/verify-email?redirect=${encodeURIComponent(currentRelativeUrl)}`}
                size="sm"
              >
                Verify Email Address
              </PrimaryButton>
            </div>
          ) : (
            <div className="space-y-4">
              <h1 className="font-display text-xl font-semibold text-ink">Confirm Membership</h1>
              <p className="text-xs text-slate leading-relaxed">
                Signed in as{' '}
                <span className="font-semibold text-ink">{firebaseUser.email}</span>. Click below to verify your invitation token and join this workspace.
              </p>
              <div className="flex items-center gap-2.5 pt-2">
                <PrimaryButton onClick={() => void handleAccept()} loading={accepting} size="sm">
                  Accept & Join Workspace
                </PrimaryButton>
                <SecondaryButton to="/app/dashboard" size="sm">
                  Cancel
                </SecondaryButton>
              </div>
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
