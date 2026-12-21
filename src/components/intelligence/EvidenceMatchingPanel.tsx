import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ExternalLink,
  GitCompareArrows,
  RotateCcw,
  ScanSearch,
  X,
} from 'lucide-react';
import type { EvidenceRecord } from '../../types/evidence';
import type { EvidenceMatchResult, MatchingStatus } from '../../types/intelligence';
import type { TransactionRecord } from '../../types/transaction';
import {
  confirmMatchingSuggestion,
  fetchMatchingSuggestions,
  rejectMatchingSuggestion,
  runMatchingForEvidence,
} from '../../services/intelligence/matchingService';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { useToast } from '../ui/Toast';

interface EvidenceMatchingPanelProps {
  workspaceId: string;
  actorUid: string;
  actorName: string;
  evidence?: EvidenceRecord | null;
  transaction?: TransactionRecord | null;
  transactionsById?: Record<string, TransactionRecord>;
  evidenceById?: Record<string, EvidenceRecord>;
  canSuggest: boolean;
  canConfirm: boolean;
  canReject: boolean;
  onChanged?: () => void;
}

const MATCH_STATUS_META: Record<
  MatchingStatus,
  { label: string; badgeClass: string }
> = {
  suggested: {
    label: 'Suggested Match',
    badgeClass: 'border-[#B8D4BE] bg-[#EDF5EF] text-[#1F542D]',
  },
  needs_review: {
    label: 'Needs Human Review',
    badgeClass: 'border-[#EAD5A6] bg-[#FCF4E3] text-[#7B4E00]',
  },
  conflict: {
    label: 'Identifier Conflict',
    badgeClass: 'border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]',
  },
  confirmed: {
    label: 'Confirmed & Linked',
    badgeClass: 'border-neutral-border bg-ink text-ivory',
  },
  rejected: {
    label: 'Rejected',
    badgeClass: 'border-neutral-border bg-ivory text-slate',
  },
};

export const EvidenceMatchingPanel: React.FC<EvidenceMatchingPanelProps> = ({
  workspaceId,
  actorUid,
  actorName,
  evidence,
  transaction,
  transactionsById = {},
  evidenceById = {},
  canSuggest,
  canConfirm,
  canReject,
  onChanged,
}) => {
  const { notify } = useToast();
  const [suggestions, setSuggestions] = useState<EvidenceMatchResult[]>([]);
  const [loading, setLoading] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [confirmPromptId, setConfirmPromptId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadSuggestions = useCallback(async () => {
    if (!workspaceId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await fetchMatchingSuggestions({
        workspaceId,
        evidenceId: evidence?.id,
        transactionId: !evidence ? transaction?.id : undefined,
        maxItems: 20,
      });
      setSuggestions(list);
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setLoading(false);
    }
  }, [workspaceId, evidence?.id, transaction?.id]);

  useEffect(() => {
    void loadSuggestions();
  }, [loadSuggestions]);

  const handleRunScan = async () => {
    if (!evidence || evidence.isArchived) return;
    setScanning(true);
    setError(null);
    try {
      const updated = await runMatchingForEvidence({
        workspaceId,
        evidence,
        actorUid,
        actorName,
      });
      setSuggestions(updated);
      notify({
        variant: 'info',
        title: 'Deterministic matching scan complete',
        description:
          updated.length > 0
            ? `${updated.length} candidate record(s) evaluated.`
            : 'No matching transaction identifiers found among active workspace transactions.',
      });
      onChanged?.();
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setScanning(false);
    }
  };

  const handleConfirm = async (sug: EvidenceMatchResult) => {
    setBusyId(sug.id);
    try {
      await confirmMatchingSuggestion({
        workspaceId,
        suggestion: sug,
        actorUid,
        actorName,
      });
      setConfirmPromptId(null);
      notify({
        variant: 'success',
        title: `Confirmed link to ${sug.candidateTransactionReference ?? sug.candidateTransactionId}`,
      });
      await loadSuggestions();
      onChanged?.();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not confirm match',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (sug: EvidenceMatchResult) => {
    setBusyId(sug.id);
    try {
      await rejectMatchingSuggestion({
        workspaceId,
        suggestion: sug,
        actorUid,
        actorName,
      });
      notify({
        variant: 'info',
        title: 'Match suggestion dismissed',
        description: 'This pair stays suppressed unless the evidence metadata changes.',
      });
      await loadSuggestions();
      onChanged?.();
    } catch (err) {
      notify({
        variant: 'error',
        title: 'Could not reject suggestion',
        description: toFriendlyFirestoreMessage(err),
      });
    } finally {
      setBusyId(null);
    }
  };

  return (
    <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <GitCompareArrows className="h-4 w-4 text-brass-text" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Deterministic Evidence Matching
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate leading-relaxed">
            Explicit identifier, counterparty, amount, and date signals ranked 0–100 (deterministic
            priority score, not statistical probability). Evidence never auto-links without human
            confirmation.
          </p>
        </div>

        {evidence && !evidence.isArchived && canSuggest && (
          <SecondaryButton
            size="sm"
            loading={scanning}
            onClick={() => void handleRunScan()}
          >
            <ScanSearch className="h-3.5 w-3.5" aria-hidden="true" />
            Run Match Scan
          </SecondaryButton>
        )}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
        >
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </span>
          <SecondaryButton size="sm" onClick={() => void loadSuggestions()}>
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Retry
          </SecondaryButton>
        </div>
      )}

      {loading ? (
        <p className="text-xs text-slate">Checking deterministic matching suggestions...</p>
      ) : suggestions.length === 0 ? (
        <div className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate">
          {evidence
            ? 'No deterministic match suggestions recorded yet for this evidence file. Add commercial identifiers (invoice number, order reference, courier tracking) or run a match scan.'
            : 'No pending or reviewed matching suggestions target this transaction.'}
        </div>
      ) : (
        <ul className="divide-y divide-neutral-border">
          {suggestions.map((sug) => {
            const meta = MATCH_STATUS_META[sug.matchingStatus] ?? MATCH_STATUS_META.needs_review;
            const tx = transactionsById[sug.candidateTransactionId];
            const ev = evidenceById[sug.evidenceId];
            const isPending =
              sug.matchingStatus === 'suggested' ||
              sug.matchingStatus === 'needs_review' ||
              sug.matchingStatus === 'conflict';
            const isConfirming = confirmPromptId === sug.id;

            return (
              <li key={sug.id} className="py-3.5 first:pt-1 last:pb-1 space-y-2.5 text-xs">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className={`inline-block rounded-[3px] border px-2 py-0.5 text-[11px] font-medium ${meta.badgeClass}`}
                      >
                        {meta.label}
                      </span>
                      <span className="font-mono text-[11px] font-semibold text-ink font-tabular">
                        Score {sug.deterministicScore}/100
                      </span>
                      <span className="text-slate" aria-hidden="true">
                        ·
                      </span>
                      <Link
                        to={`/app/transactions/${sug.candidateTransactionId}`}
                        className="inline-flex items-center gap-1 font-mono font-semibold text-ink hover:text-brass-text hover:underline"
                      >
                        {sug.candidateTransactionReference ??
                          tx?.transactionReference ??
                          sug.candidateTransactionId}
                        <ExternalLink className="h-3 w-3" aria-hidden="true" />
                      </Link>
                      {ev && !evidence && (
                        <>
                          <span className="text-slate" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-medium text-ink truncate max-w-[240px]">
                            {ev.originalFileName}
                          </span>
                        </>
                      )}
                    </div>
                    <p className="text-xs text-slate leading-relaxed">{sug.explanation}</p>
                  </div>

                  {isPending && (
                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {canConfirm && !isConfirming && (
                        <PrimaryButton
                          size="sm"
                          disabled={busyId === sug.id}
                          onClick={() => setConfirmPromptId(sug.id)}
                        >
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          Confirm &amp; Link
                        </PrimaryButton>
                      )}
                      {canReject && !isConfirming && (
                        <SecondaryButton
                          size="sm"
                          loading={busyId === sug.id}
                          onClick={() => void handleReject(sug)}
                        >
                          <X className="h-3.5 w-3.5" aria-hidden="true" />
                          Reject
                        </SecondaryButton>
                      )}
                    </div>
                  )}
                </div>

                {isConfirming && (
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs text-ink">
                      Confirm linking this evidence file to{' '}
                      <span className="font-mono font-semibold">
                        {sug.candidateTransactionReference ?? sug.candidateTransactionId}
                      </span>{' '}
                      and recording a confirmed relationship?
                    </span>
                    <div className="flex items-center gap-2">
                      <SecondaryButton
                        size="sm"
                        disabled={busyId === sug.id}
                        onClick={() => setConfirmPromptId(null)}
                      >
                        Cancel
                      </SecondaryButton>
                      <PrimaryButton
                        size="sm"
                        loading={busyId === sug.id}
                        onClick={() => void handleConfirm(sug)}
                      >
                        <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                        Yes, Confirm Link
                      </PrimaryButton>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-slate">
                  {sug.matchingSignals.length > 0 && (
                    <div>
                      <span className="font-semibold text-ink">Matching signals:</span>{' '}
                      {sug.matchingSignals.join(' · ')}
                    </div>
                  )}
                  {sug.conflictingSignals.length > 0 && (
                    <div className="text-[#8C2323]">
                      <span className="font-semibold">Conflicts:</span>{' '}
                      {sug.conflictingSignals.join(' · ')}
                    </div>
                  )}
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
};
