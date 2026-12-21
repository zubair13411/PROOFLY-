import React, { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { RefreshCw } from 'lucide-react';
import { AppShell } from '../../components/layout/AppShell';
import { PrivacyRedactionWorkspace } from '../../components/evidence/PrivacyRedactionWorkspace';
import { SecondaryButton } from '../../components/ui/Button';
import { useToast } from '../../components/ui/Toast';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import {
  fetchLinkableWorkspaceEvidence,
  getEvidenceById,
} from '../../services/evidence/evidenceService';
import { createRealRedactionAdapter } from '../../services/evidence/redactionService';
import { createVittoreRedactionAdapter } from '../../demo/demoAdapters';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import type { EvidenceRecord } from '../../types/evidence';

export const RedactionPage: React.FC = () => {
  const { firebaseUser, userProfile } = useAuth();
  const { activeWorkspace, activeMembership, activeRole, can } = useWorkspace();
  const { notify } = useToast();
  const [searchParams] = useSearchParams();
  const requestedEvidenceId = searchParams.get('evidenceId') ?? undefined;

  const [evidenceList, setEvidenceList] = useState<EvidenceRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);

  const loadEvidence = async () => {
    if (!activeWorkspace) return;
    setIsLoading(true);
    try {
      const [list, direct] = await Promise.all([
        fetchLinkableWorkspaceEvidence(activeWorkspace.id),
        requestedEvidenceId
          ? getEvidenceById(activeWorkspace.id, requestedEvidenceId).catch(() => null)
          : Promise.resolve(null),
      ]);
      if (direct && !list.some((item) => item.id === direct.id)) {
        setEvidenceList([direct, ...list]);
      } else {
        setEvidenceList(list);
      }
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Unable to load workspace evidence files.',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setIsLoading(false);
    }
  };

  useEffect(() => {
    void loadEvidence();
  }, [activeWorkspace?.id, requestedEvidenceId]);

  const actorUid = firebaseUser?.uid ?? '';
  const actorName =
    activeMembership?.displayName ||
    userProfile?.displayName ||
    firebaseUser?.displayName ||
    firebaseUser?.email ||
    'Workspace Operator';
  const actorRole = activeRole ?? 'member';

  const adapter = useMemo(() => {
    if (!activeWorkspace) return null;
    if (isDemoWorkspace(activeWorkspace.id)) {
      return createVittoreRedactionAdapter({
        role: actorRole,
        actorUid: actorUid || 'demo_uid_zubair',
        actorName,
      });
    }
    return createRealRedactionAdapter({
      workspaceId: activeWorkspace.id,
      workspaceName: activeWorkspace.name,
      canScan: can('redaction:scan'),
      canApprove: can('redaction:approve'),
      actorUid,
      actorName,
      actorRole,
    });
  }, [activeWorkspace?.id, activeWorkspace?.name, can, actorUid, actorName, actorRole]);

  return (
    <AppShell
      title="Smart Privacy Redaction"
      subtitle="Detect, review, and permanently remove sensitive PII & payment values into verified derivatives"
      actions={
        <SecondaryButton onClick={() => void loadEvidence()} size="sm">
          <RefreshCw className={`h-3.5 w-3.5 mr-1 ${isLoading ? 'animate-spin' : ''}`} />
          Refresh Files
        </SecondaryButton>
      }
    >
      {!adapter || isLoading ? (
        <div className="rounded-[6px] border border-neutral-border bg-white p-10 text-center text-xs text-slate">
          <RefreshCw className="h-6 w-6 animate-spin mx-auto mb-2 text-ink" />
          Loading privacy redaction workspace...
        </div>
      ) : (
        <PrivacyRedactionWorkspace
          adapter={adapter}
          evidenceList={evidenceList}
          initialEvidenceId={requestedEvidenceId}
          onEvidenceCreated={(derived) =>
            setEvidenceList((prev) => [
              derived,
              ...prev.filter((item) => item.id !== derived.id),
            ])
          }
        />
      )}
    </AppShell>
  );
};
