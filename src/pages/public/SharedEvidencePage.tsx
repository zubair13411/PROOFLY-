import React, { useCallback, useEffect, useState } from 'react';
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom';
import {
  ShieldCheck,
  FileText,
  AlertTriangle,
  CheckCircle2,
  Eye,
  Download,
  Maximize2,
  RotateCcw,
  Lock,
  MailCheck,
  ReceiptText,
  MessageSquareWarning,
  Sparkles,
  FileBarChart2,
} from 'lucide-react';
import { LoadingIndicator } from '../../components/common/CommonPrimitives';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { PasswordInput } from '../../components/ui/FormControls';
import { useAuth } from '../../context/AuthContext';
import { getOptionalBearerToken } from '../../services/workspace/adminApiClient';
import { getOptionalAppCheckHeaders } from '../../services/firebase/appCheck';
import { fetchSharedEvidenceBlob } from '../../services/evidence/evidenceService';
import type { EvidenceRecord } from '../../types/evidence';
import { describeIntegrityStatus } from '../../utils/evidenceHash';
import { parseCsvPreviewRows } from '../../utils/evidenceValidation';
import { formatMinorCurrency } from '../../utils/money';
import {
  EvidenceArtifactOriginBadge,
  RedactionVerificationBadge,
} from '../../components/evidence/EvidenceStatusBadges';
import { isDemoWorkspace } from '../../demo/demoRuntimeGuard';
import { demoRepository } from '../../demo/DemoRepository';
import { PdfCanvasPreview } from '../../components/evidence/PdfCanvasPreview';
import { ImageZoomLightbox } from '../../components/evidence/ImageZoomLightbox';

type SharedResourceType = 'bundle' | 'transaction' | 'evidence' | 'report' | 'dispute_packet';

interface VerifiedShareLinkMeta {
  id: string;
  workspaceId?: string;
  resourceType: SharedResourceType;
  title: string;
  description?: string;
  expiresAt: string;
  allowDownload?: boolean;
  remainingViews?: number;
  recipientRestricted?: boolean;
  requiresRecipientAuth?: boolean;
  recipientHint?: string;
  requiresPassword?: boolean;
  redactedOnly?: boolean;
}

interface SharedTransactionRecord {
  id: string;
  transactionReference: string;
  transactionCategory: string;
  customerName: string;
  productOrService: string;
  quantity: number;
  totalAmountMinor: number;
  currency: string;
  orderDate: string;
  paymentMethod: string;
  paymentStatus: string;
  deliveryStatus: string;
  transactionStatus: string;
  orderReference?: string;
  invoiceNumber?: string;
  courierTrackingNumber?: string;
  evidenceCount?: number;
  unresolvedComplaintCount?: number;
  notes?: string;
}

interface SharedComplaintRecord {
  id: string;
  transactionId: string;
  title: string;
  description: string;
  category: string;
  status: string;
  priority: string;
  reportedAt: string;
  resolutionSummary?: string;
}

interface SharedAiFindingRecord {
  id: string;
  transactionId: string;
  evidenceId: string;
  matchingStatus: string;
  deterministicScore: number;
  explanation: string;
  provenance: 'human_reviewed' | 'ai_suggestion';
}

interface SharedReportRecord {
  id: string;
  reportNumber: string;
  title: string;
  reportType: string;
  description?: string;
  summary?: string;
  format?: string;
  recordCounts?: Record<string, number>;
  createdAt: string;
}

interface VerifiedShareBundleResponse {
  shareLink?: VerifiedShareLinkMeta;
  shareMeta?: VerifiedShareLinkMeta;
  sessionGrant?: string;
  evidenceItems?: EvidenceRecord[];
  transactions?: SharedTransactionRecord[];
  complaints?: SharedComplaintRecord[];
  aiFindings?: SharedAiFindingRecord[];
  reports?: SharedReportRecord[];
  disclaimer?: string;
  error?: string;
  code?: string;
}

interface ItemPreviewState {
  loading: boolean;
  error: string | null;
  blob?: Blob;
  blobUrl?: string;
  text?: string;
  csv?: ReturnType<typeof parseCsvPreviewRows>;
}

function extractShareToken(searchParams: URLSearchParams, hash: string): string {
  const hashClean = hash.startsWith('#') ? hash.slice(1) : hash;
  const hashParams = new URLSearchParams(hashClean);
  return hashParams.get('token') || searchParams.get('token') || '';
}

export const SharedEvidencePage: React.FC = () => {
  const { workspaceId: paramWorkspaceId = '', shareId = '' } = useParams<{
    workspaceId?: string;
    shareId: string;
  }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const { firebaseUser, authReady } = useAuth();

  const workspaceId = paramWorkspaceId || searchParams.get('w') || '';
  const token = extractShareToken(searchParams, location.hash);
  const currentRelativeUrl = `${location.pathname}${location.search}${location.hash}`;

  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);
  const [lockedMeta, setLockedMeta] = useState<VerifiedShareLinkMeta | null>(null);

  const [passwordInput, setPasswordInput] = useState('');
  const [unlockedPassword, setUnlockedPassword] = useState<string | undefined>(undefined);
  const [unlocking, setUnlocking] = useState(false);
  const [passwordError, setPasswordError] = useState<string | null>(null);

  const [shareMeta, setShareMeta] = useState<VerifiedShareLinkMeta | null>(null);
  const [sessionGrant, setSessionGrant] = useState<string | undefined>(undefined);
  const [evidenceItems, setEvidenceItems] = useState<EvidenceRecord[]>([]);
  const [transactions, setTransactions] = useState<SharedTransactionRecord[]>([]);
  const [complaints, setComplaints] = useState<SharedComplaintRecord[]>([]);
  const [aiFindings, setAiFindings] = useState<SharedAiFindingRecord[]>([]);
  const [reports, setReports] = useState<SharedReportRecord[]>([]);
  const [disclaimer, setDisclaimer] = useState<string | null>(null);

  const [previewStates, setPreviewStates] = useState<Record<string, ItemPreviewState>>({});
  const [lightboxImage, setLightboxImage] = useState<{ src: string; alt: string } | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const previewBlobUrlsRef = React.useRef<string[]>([]);

  useEffect(() => {
    return () => {
      previewBlobUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      previewBlobUrlsRef.current = [];
    };
  }, []);

  const verifyShare = useCallback(
    async (suppliedPassword?: string) => {
      if (!workspaceId || !shareId || !token) {
        setErrorMsg(
          'Invalid or incomplete share link parameters. Ask the workspace administrator for a valid external share URL.'
        );
        setErrorCode('INVALID_LINK');
        setLoading(false);
        return;
      }

      if (suppliedPassword !== undefined) {
        setUnlocking(true);
        setPasswordError(null);
      } else {
        setLoading(true);
      }

      if (isDemoWorkspace(workspaceId)) {
        const res = demoRepository.verifyPublicShare({ shareId, token });
        if (!res.ok) {
          setErrorCode(res.code);
          setErrorMsg(res.message);
          setLoading(false);
          setUnlocking(false);
          return;
        }
        const snap = demoRepository.getSnapshot();
        const txIds = new Set(res.transactions.map((t) => t.id));
        const matchedComplaints: SharedComplaintRecord[] =
          res.share.resourceType === 'dispute_packet'
            ? snap.complaints
                .filter((c) => c.transactionId && txIds.has(c.transactionId))
                .map((c) => ({
                  id: c.id,
                  transactionId: c.transactionId ?? '',
                  title: c.title,
                  description: c.description,
                  category: c.category,
                  status: c.status,
                  priority: c.priority,
                  reportedAt: c.reportedAt,
                  resolutionSummary: c.resolutionSummary,
                }))
            : [];
        const matchedReports: SharedReportRecord[] =
          res.share.resourceType === 'report'
            ? snap.reports
                .filter((r) => res.share.resourceIds.includes(r.id))
                .map((r) => ({
                  id: r.id,
                  reportNumber: r.reportNumber,
                  title: r.title,
                  reportType: r.reportType,
                  description: r.description,
                  summary: r.summary,
                  format: r.format,
                  recordCounts: r.recordCounts,
                  createdAt: r.createdAt,
                }))
            : [];
        const matchedAiFindings: SharedAiFindingRecord[] =
          res.share.resourceType === 'dispute_packet'
            ? snap.matches
                .filter((m) => txIds.has(m.candidateTransactionId))
                .map((m) => ({
                  id: m.id,
                  transactionId: m.candidateTransactionId,
                  evidenceId: m.evidenceId,
                  matchingStatus: m.matchingStatus,
                  deterministicScore: m.deterministicScore / 100,
                  explanation: m.explanation,
                  provenance:
                    m.matchingStatus === 'confirmed' || m.matchingStatus === 'rejected'
                      ? 'human_reviewed'
                      : 'ai_suggestion',
                }))
            : [];

        setShareMeta({
          id: res.share.id,
          workspaceId,
          resourceType: res.share.resourceType,
          title: res.share.title,
          description: res.share.description,
          expiresAt: res.share.expiresAt,
          allowDownload: res.share.allowDownload,
          remainingViews: Math.max(0, res.share.maxUses - res.share.useCount),
          recipientRestricted: Boolean(res.share.recipientEmail),
          requiresPassword: res.share.requiresPassword,
          redactedOnly: res.share.redactedOnly,
        });
        setEvidenceItems(res.evidence);
        setTransactions(
          res.transactions.map((t) => ({
            id: t.id,
            transactionReference: t.transactionReference,
            transactionCategory: t.transactionCategory,
            customerName: t.customerName,
            productOrService: t.productOrService,
            quantity: t.quantity,
            totalAmountMinor: t.totalAmountMinor,
            currency: t.currency,
            orderDate: t.orderDate,
            paymentMethod: t.paymentMethod ?? 'unspecified',
            paymentStatus: t.paymentStatus,
            deliveryStatus: t.deliveryStatus,
            transactionStatus: t.transactionStatus,
            orderReference: t.orderReference,
            invoiceNumber: t.invoiceNumber,
            courierTrackingNumber: t.courierTrackingNumber,
            evidenceCount: t.evidenceCount,
            unresolvedComplaintCount: t.unresolvedComplaintCount,
            notes: t.notes,
          }))
        );
        setComplaints(matchedComplaints);
        setAiFindings(matchedAiFindings);
        setReports(matchedReports);
        setDisclaimer(
          'VITTORE DEMO — DEMONSTRATION DATA ONLY. Scoped read-only verification snapshot served from isolated visitor session.'
        );
        setErrorMsg(null);
        setErrorCode(null);
        setPasswordError(null);
        setLockedMeta(null);
        setLoading(false);
        setUnlocking(false);
        return;
      }

      try {
        const [bearer, appCheckHeaders] = await Promise.all([
          getOptionalBearerToken(),
          getOptionalAppCheckHeaders(),
        ]);
        const response = await fetch('/api/public/share-verify', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...appCheckHeaders,
            ...(bearer ? { Authorization: `Bearer ${bearer}` } : {}),
          },
          body: JSON.stringify({
            workspaceId,
            shareId,
            token,
            ...(suppliedPassword ? { password: suppliedPassword } : {}),
          }),
        });

        const payload = (await response.json().catch(() => ({}))) as VerifiedShareBundleResponse;

        if (!response.ok || !payload.shareLink) {
          const code = payload.code || null;
          setErrorCode(code);
          if (payload.shareMeta) {
            setLockedMeta(payload.shareMeta);
          }

          if (code === 'SHARE_PASSWORD_INVALID') {
            setPasswordError(payload.error || 'Incorrect share password.');
          } else if (code === 'SHARE_PASSWORD_REQUIRED') {
            setErrorMsg(null);
            setPasswordError(null);
          } else {
            setErrorMsg(
              payload.error ||
                'Unable to verify this external share link right now. If this link has expired or been revoked, contact the workspace sender.'
            );
          }
          return;
        }

        setUnlockedPassword(suppliedPassword);
        setSessionGrant(typeof payload.sessionGrant === 'string' ? payload.sessionGrant : undefined);
        setErrorMsg(null);
        setErrorCode(null);
        setPasswordError(null);
        setLockedMeta(null);
        setShareMeta(payload.shareLink);
        setEvidenceItems(Array.isArray(payload.evidenceItems) ? payload.evidenceItems : []);
        setTransactions(Array.isArray(payload.transactions) ? payload.transactions : []);
        setComplaints(Array.isArray(payload.complaints) ? payload.complaints : []);
        setAiFindings(Array.isArray(payload.aiFindings) ? payload.aiFindings : []);
        setReports(Array.isArray(payload.reports) ? payload.reports : []);
        setDisclaimer(payload.disclaimer ?? null);
      } catch {
        setErrorMsg(
          'Unable to reach the share verification service. Verify your connection or contact the workspace sender.'
        );
        setErrorCode('NETWORK_ERROR');
      } finally {
        setLoading(false);
        setUnlocking(false);
      }
    },
    [workspaceId, shareId, token]
  );

  useEffect(() => {
    if (!authReady) return;
    void verifyShare();
  }, [authReady, firebaseUser?.uid, verifyShare]);

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordInput.trim()) return;
    await verifyShare(passwordInput);
  };

  const handleLoadItemPreview = async (item: EvidenceRecord) => {
    setPreviewStates((prev) => ({
      ...prev,
      [item.id]: { ...prev[item.id], loading: true, error: null },
    }));
    try {
      const authToken = await getOptionalBearerToken();
      const blob = await fetchSharedEvidenceBlob({
        workspaceId,
        shareId,
        token,
        evidenceId: item.id,
        disposition: 'inline',
        password: unlockedPassword,
        sessionGrant,
        authToken,
      });
      if (item.contentType === 'text/plain' || item.fileExtension === 'txt') {
        const text = await blob.slice(0, 262_144).text();
        setPreviewStates((prev) => ({
          ...prev,
          [item.id]: { loading: false, error: null, text },
        }));
      } else if (item.contentType === 'text/csv' || item.fileExtension === 'csv') {
        const text = await blob.slice(0, 262_144).text();
        setPreviewStates((prev) => ({
          ...prev,
          [item.id]: { loading: false, error: null, csv: parseCsvPreviewRows(text) },
        }));
      } else if (item.contentType === 'application/pdf' || item.fileExtension === 'pdf') {
        setPreviewStates((prev) => {
          const oldUrl = prev[item.id]?.blobUrl;
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          return {
            ...prev,
            [item.id]: { loading: false, error: null, blob },
          };
        });
      } else {
        const url = URL.createObjectURL(blob);
        previewBlobUrlsRef.current.push(url);
        setPreviewStates((prev) => {
          const oldUrl = prev[item.id]?.blobUrl;
          if (oldUrl) URL.revokeObjectURL(oldUrl);
          return {
            ...prev,
            [item.id]: { loading: false, error: null, blob, blobUrl: url },
          };
        });
      }
    } catch (err) {
      setPreviewStates((prev) => ({
        ...prev,
        [item.id]: {
          loading: false,
          error: err instanceof Error ? err.message : 'Unable to load shared preview.',
        },
      }));
    }
  };

  const handleDownloadItem = async (item: EvidenceRecord) => {
    if (!shareMeta?.allowDownload) return;
    setDownloadingId(item.id);
    setDownloadError(null);
    try {
      const authToken = await getOptionalBearerToken();
      const blob = await fetchSharedEvidenceBlob({
        workspaceId,
        shareId,
        token,
        evidenceId: item.id,
        disposition: 'attachment',
        password: unlockedPassword,
        sessionGrant,
        authToken,
      });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = item.safeFileName || item.originalFileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setDownloadError(
        err instanceof Error ? err.message : 'Unable to download shared evidence file.'
      );
    } finally {
      setDownloadingId(null);
    }
  };

  if (loading || !authReady) {
    return <LoadingIndicator fullPage label="Verifying secure share session..." />;
  }

  // Recipient Auth Required or Mismatch State
  if (
    !shareMeta &&
    (errorCode === 'SHARE_RECIPIENT_AUTH_REQUIRED' || errorCode === 'SHARE_RECIPIENT_MISMATCH')
  ) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-8 shadow-md space-y-4">
          <div className="flex items-center gap-2.5 text-ink">
            <MailCheck className="h-7 w-7 text-[#1C5332] shrink-0" aria-hidden="true" />
            <div>
              <h1 className="font-display text-lg font-semibold text-ink">
                Recipient Verification Required
              </h1>
              {lockedMeta?.title && (
                <p className="text-xs text-slate">{lockedMeta.title}</p>
              )}
            </div>
          </div>

          <p className="text-xs text-slate leading-relaxed">{errorMsg}</p>

          {lockedMeta?.recipientHint && (
            <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-ink">
              Authorized recipient hint:{' '}
              <span className="font-mono font-medium">{lockedMeta.recipientHint}</span>
            </div>
          )}

          {firebaseUser && (
            <div className="rounded-[4px] border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              Currently signed in as <span className="font-semibold">{firebaseUser.email}</span>.
            </div>
          )}

          <div className="flex flex-wrap gap-2.5 pt-2">
            <Link
              to={`/login?redirect=${encodeURIComponent(currentRelativeUrl)}`}
              className="inline-flex items-center justify-center rounded-[4px] bg-ink px-4 py-2 text-xs font-medium text-ivory hover:bg-charcoal"
            >
              {firebaseUser ? 'Switch Account & Sign In' : 'Sign In as Recipient'}
            </Link>
            <SecondaryButton size="sm" onClick={() => void verifyShare()}>
              Re-check Access
            </SecondaryButton>
          </div>
        </div>
      </div>
    );
  }

  // Password Challenge State
  if (
    !shareMeta &&
    (errorCode === 'SHARE_PASSWORD_REQUIRED' || errorCode === 'SHARE_PASSWORD_INVALID')
  ) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-8 shadow-md space-y-4">
          <div className="flex items-center gap-2.5">
            <Lock className="h-7 w-7 text-[#1C5332] shrink-0" aria-hidden="true" />
            <div>
              <h1 className="font-display text-lg font-semibold text-ink">
                Password-Protected Share
              </h1>
              {lockedMeta?.title && (
                <p className="text-xs text-slate">{lockedMeta.title}</p>
              )}
            </div>
          </div>

          <p className="text-xs text-slate leading-relaxed">
            Enter the share passcode provided by the workspace sender to inspect this scoped read-only record.
          </p>

          <form onSubmit={handlePasswordSubmit} className="space-y-4">
            <PasswordInput
              label="Share passcode"
              value={passwordInput}
              onChange={(e) => setPasswordInput(e.target.value)}
              error={passwordError || undefined}
              placeholder="Enter passcode"
              required
            />
            <PrimaryButton type="submit" loading={unlocking} size="sm" className="w-full">
              Unlock Shared Record
            </PrimaryButton>
          </form>
        </div>
      </div>
    );
  }

  if (errorMsg || !shareMeta) {
    return (
      <div className="min-h-screen bg-ivory flex items-center justify-center p-4">
        <div className="w-full max-w-md rounded-[6px] border border-neutral-border bg-white p-8 text-center shadow-md space-y-4">
          <AlertTriangle className="mx-auto h-10 w-10 text-amber-600" aria-hidden="true" />
          <h1 className="font-display text-lg font-semibold text-ink">Secure Share Unavailable</h1>
          <p className="text-xs text-slate leading-relaxed">{errorMsg}</p>
          <div className="pt-2 flex flex-wrap justify-center gap-2">
            <Link
              to="/login"
              className="inline-flex items-center justify-center rounded-[4px] border border-neutral-border bg-ivory px-3.5 py-2 text-xs font-medium text-ink hover:bg-neutral-border/30"
            >
              Sign In to Workspace
            </Link>
            <SecondaryButton to="/" size="sm">
              Return to PROOFLY
            </SecondaryButton>
          </div>
        </div>
      </div>
    );
  }

  const reviewedFindings = aiFindings.filter((f) => f.provenance === 'human_reviewed');
  const unverifiedAiSuggestions = aiFindings.filter((f) => f.provenance !== 'human_reviewed');

  return (
    <div className="min-h-screen bg-ivory text-ink flex flex-col">
      <header className="border-b border-neutral-border bg-white px-6 py-4 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-[4px] bg-[#1C5332] text-white font-display font-bold text-sm">
            P
          </div>
          <div>
            <span className="font-display font-bold text-ink">PROOFLY</span>
            <span className="ml-2 rounded-[3px] bg-brass/20 text-brass-text px-2 py-0.5 text-[10px] font-semibold">
              Read-Only External Verification Portal
            </span>
          </div>
        </div>
        <div className="flex items-center gap-1.5 text-xs text-slate">
          <ShieldCheck className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
          Scoped Cryptographic Share
        </div>
      </header>

      <main className="flex-1 max-w-4xl w-full mx-auto p-6 sm:p-8 space-y-6">
        {/* Metadata Summary */}
        <section className="rounded-[6px] border border-neutral-border bg-white p-6 shadow-sm space-y-3">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h1 className="font-display text-xl font-semibold text-ink">{shareMeta.title}</h1>
              {shareMeta.description && (
                <p className="mt-1 text-xs text-slate leading-relaxed">{shareMeta.description}</p>
              )}
            </div>
            <div className="flex flex-wrap gap-1.5">
              {shareMeta.recipientRestricted && (
                <span className="inline-flex items-center gap-1 rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-0.5 text-[10px] font-semibold">
                  <MailCheck className="h-3 w-3" aria-hidden="true" />
                  Recipient Verified
                </span>
              )}
              {shareMeta.requiresPassword && (
                <span className="inline-flex items-center gap-1 rounded-[3px] bg-brass/20 text-brass-text px-2 py-0.5 text-[10px] font-semibold">
                  <Lock className="h-3 w-3" aria-hidden="true" />
                  Password Unlocked
                </span>
              )}
              {shareMeta.redactedOnly && (
                <span className="inline-flex items-center gap-1 rounded-[3px] border border-[#9EC5B2] bg-[#E8F5EE] px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-[#134E2E]">
                  Redacted Derivatives Only Policy Enforced
                </span>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-t border-neutral-border pt-3 text-xs text-slate">
            <div>
              Resource scope:{' '}
              <span className="font-medium text-ink capitalize">
                {shareMeta.resourceType.replace('_', ' ')}
              </span>
            </div>
            <div>
              Expires:{' '}
              <span className="font-medium text-ink">
                {new Date(shareMeta.expiresAt).toLocaleDateString()}
              </span>
            </div>
            <div>
              Remaining views:{' '}
              <span className="font-medium text-ink">
                {typeof shareMeta.remainingViews === 'number' ? shareMeta.remainingViews : '—'}
              </span>
            </div>
            <div>
              Download policy:{' '}
              <span className="font-medium text-ink">
                {shareMeta.allowDownload ? 'Allowed' : 'Preview-only'}
              </span>
            </div>
          </div>

          {disclaimer && (
            <p className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-[11px] text-slate leading-relaxed">
              {disclaimer}
            </p>
          )}
        </section>

        {/* Reports Section (for resourceType === 'report') */}
        {reports.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <FileBarChart2 className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Shared Report Snapshots ({reports.length})
              </h2>
            </div>
            {reports.map((rep) => (
              <div
                key={rep.id}
                className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <div className="text-[11px] font-mono text-slate">
                      {rep.reportNumber} · {rep.reportType.replace(/_/g, ' ')}
                    </div>
                    <h3 className="font-display text-base font-semibold text-ink">{rep.title}</h3>
                  </div>
                  <span className="rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-0.5 text-[10px] font-semibold">
                    Recorded Report Snapshot
                  </span>
                </div>
                {rep.description && <p className="text-xs text-slate">{rep.description}</p>}
                {rep.summary ? (
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-ink whitespace-pre-wrap">
                    {rep.summary}
                  </div>
                ) : shareMeta.redactedOnly ? (
                  <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 text-xs text-slate italic">
                    Narrative report summary withheld under redacted-only sharing policy.
                  </div>
                ) : null}
                <div className="flex flex-wrap gap-4 text-[11px] text-slate">
                  <span>Generated: {new Date(rep.createdAt).toLocaleString()}</span>
                  {rep.recordCounts &&
                    Object.entries(rep.recordCounts).map(([k, v]) => (
                      <span key={k} className="capitalize">
                        {k.replace(/([A-Z])/g, ' $1')}: <strong className="text-ink">{v}</strong>
                      </span>
                    ))}
                </div>
              </div>
            ))}
          </section>
        )}

        {/* Scoped Transactions Section */}
        {transactions.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <ReceiptText className="h-4 w-4 text-[#1C5332]" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Recorded Transaction Facts ({transactions.length})
              </h2>
            </div>
            {transactions.map((tx) => (
              <div
                key={tx.id}
                className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-3"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="font-mono text-xs font-semibold text-ink">
                      {tx.transactionReference}
                    </div>
                    <div className="text-xs text-slate">
                      {tx.customerName} · {tx.productOrService} (Qty {tx.quantity})
                    </div>
                  </div>
                  <div className="text-right">
                    <div className="font-display text-base font-semibold text-ink">
                      {formatMinorCurrency(tx.totalAmountMinor, tx.currency)}
                    </div>
                    <span className="rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-0.5 text-[10px] font-semibold">
                      Recorded Fact
                    </span>
                  </div>
                </div>

                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 rounded-[4px] bg-ivory/70 p-3 text-[11px]">
                  <div>
                    <dt className="text-slate">Order Date</dt>
                    <dd className="font-medium text-ink">{tx.orderDate || '—'}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Payment Status</dt>
                    <dd className="font-medium capitalize text-ink">
                      {tx.paymentStatus.replace(/_/g, ' ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">Delivery Status</dt>
                    <dd className="font-medium capitalize text-ink">
                      {tx.deliveryStatus.replace(/_/g, ' ')}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">Workflow Status</dt>
                    <dd className="font-medium capitalize text-ink">
                      {tx.transactionStatus.replace(/_/g, ' ')}
                    </dd>
                  </div>
                  {tx.invoiceNumber && (
                    <div>
                      <dt className="text-slate">Invoice #</dt>
                      <dd className="font-mono text-ink">{tx.invoiceNumber}</dd>
                    </div>
                  )}
                  {tx.courierTrackingNumber && (
                    <div>
                      <dt className="text-slate">Tracking #</dt>
                      <dd className="font-mono text-ink">{tx.courierTrackingNumber}</dd>
                    </div>
                  )}
                </dl>

                {tx.notes && <p className="text-xs text-slate">{tx.notes}</p>}
              </div>
            ))}
          </section>
        )}

        {/* Complaints History (Dispute Packet) */}
        {complaints.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <MessageSquareWarning className="h-4 w-4 text-amber-700" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Recorded Customer Complaints ({complaints.length})
              </h2>
            </div>
            {complaints.map((cmp) => (
              <div
                key={cmp.id}
                className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-2"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="font-display text-sm font-semibold text-ink">{cmp.title}</div>
                  <div className="flex items-center gap-1.5 text-[10px]">
                    <span className="rounded-[3px] bg-amber-100 text-amber-900 px-2 py-0.5 font-semibold uppercase">
                      {cmp.priority}
                    </span>
                    <span className="rounded-[3px] bg-ivory border border-neutral-border px-2 py-0.5 capitalize text-ink">
                      {cmp.status.replace(/_/g, ' ')}
                    </span>
                  </div>
                </div>
                {cmp.description ? (
                  <p className="text-xs text-slate">{cmp.description}</p>
                ) : shareMeta.redactedOnly ? (
                  <p className="text-xs text-slate italic">
                    Complaint narrative withheld under redacted-only sharing policy.
                  </p>
                ) : null}
                {cmp.resolutionSummary && (
                  <div className="rounded-[4px] bg-ivory p-2.5 text-xs text-ink">
                    <span className="font-semibold">Recorded Resolution: </span>
                    {cmp.resolutionSummary}
                  </div>
                )}
              </div>
            ))}
          </section>
        )}

        {/* AI Suggestions vs Human-Reviewed Findings */}
        {aiFindings.length > 0 && (
          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles className="h-4 w-4 text-brass-text" aria-hidden="true" />
              <h2 className="font-display text-base font-semibold text-ink">
                Verification & Intelligence Findings ({aiFindings.length})
              </h2>
            </div>

            {reviewedFindings.map((f) => (
              <div
                key={f.id}
                className="rounded-[6px] border border-[#C6DEC9] bg-white p-4 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-slate">
                    Evidence {f.evidenceId} · Match Score {Math.round(f.deterministicScore * 100)}%
                  </span>
                  <span className="rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-0.5 text-[10px] font-semibold">
                    Human-Reviewed Finding ({f.matchingStatus})
                  </span>
                </div>
                <p className="text-xs text-ink">{f.explanation}</p>
              </div>
            ))}

            {unverifiedAiSuggestions.map((f) => (
              <div
                key={f.id}
                className="rounded-[6px] border border-amber-200 bg-amber-50/60 p-4 space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-mono text-amber-900">
                    Evidence {f.evidenceId} · Deterministic Score{' '}
                    {Math.round(f.deterministicScore * 100)}%
                  </span>
                  <span className="rounded-[3px] bg-amber-200/80 text-amber-950 px-2 py-0.5 text-[10px] font-semibold">
                    AI Suggestion — Pending Human Review
                  </span>
                </div>
                <p className="text-xs text-amber-950">{f.explanation}</p>
              </div>
            ))}
          </section>
        )}

        {downloadError && (
          <div
            role="alert"
            className="flex items-start gap-2 rounded-[6px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" aria-hidden="true" />
            <span>{downloadError}</span>
          </div>
        )}

        {/* Included Evidence Files */}
        {(evidenceItems.length > 0 ||
          shareMeta.resourceType === 'evidence' ||
          shareMeta.resourceType === 'bundle') && (
          <section className="space-y-4">
            <h2 className="font-display text-base font-semibold text-ink">
              Included Evidence Files ({evidenceItems.length})
            </h2>
            {evidenceItems.length === 0 ? (
              <div className="rounded-[6px] border border-neutral-border bg-white p-6 text-xs text-slate">
                No evidence records are attached to this share bundle.
              </div>
            ) : (
              evidenceItems.map((item) => {
                const integrity = describeIntegrityStatus(item.integrityStatus);
                const previewState = previewStates[item.id];
                const isImage = item.contentType.startsWith('image/');
                const isPdf = item.contentType === 'application/pdf';

                return (
                  <div
                    key={item.id}
                    className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div className="flex items-center gap-3">
                        <FileText className="h-5 w-5 text-[#1C5332] shrink-0" aria-hidden="true" />
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-display font-semibold text-ink text-sm">
                              {item.originalFileName}
                            </span>
                            <EvidenceArtifactOriginBadge
                              isRedactedDerivative={item.isRedactedDerivative}
                              redactionVersion={item.redactionVersion ?? undefined}
                            />
                            {item.isRedactedDerivative && item.redactionVerificationStatus && (
                              <RedactionVerificationBadge
                                status={item.redactionVerificationStatus}
                              />
                            )}
                          </div>
                          <div className="text-[11px] text-slate">
                            Category:{' '}
                            <span className="capitalize">{item.category.replace(/_/g, ' ')}</span> ·
                            Size: {Math.max(1, Math.round(item.fileSizeBytes / 1024))} KB · Uploaded
                            by {item.uploadedByName}
                            {item.isRedactedDerivative && item.originalEvidenceId
                              ? ` · Derived from original ${item.originalEvidenceId}`
                              : ''}
                          </div>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="inline-flex items-center gap-1 rounded-[3px] bg-[#1C5332]/10 text-[#1C5332] px-2 py-1 text-[11px] font-medium">
                          <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                          {integrity.label}
                        </span>
                        <PrimaryButton
                          size="sm"
                          loading={previewState?.loading}
                          onClick={() => void handleLoadItemPreview(item)}
                        >
                          <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                          Preview
                        </PrimaryButton>
                        {shareMeta.allowDownload && (
                          <SecondaryButton
                            size="sm"
                            loading={downloadingId === item.id}
                            onClick={() => void handleDownloadItem(item)}
                          >
                            <Download className="h-3.5 w-3.5" aria-hidden="true" />
                            Download
                          </SecondaryButton>
                        )}
                      </div>
                    </div>

                    {item.description && (
                      <p className="text-xs text-slate bg-ivory p-3 rounded-[4px]">
                        {item.description}
                      </p>
                    )}

                    {item.sha256 && (
                      <div className="text-[10px] font-mono text-slate bg-ivory-elevated px-3 py-1.5 rounded-[4px] break-all">
                        SHA-256 Digest: {item.sha256}
                      </div>
                    )}

                    {previewState?.error && (
                      <div
                        role="alert"
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] p-3 text-xs text-[#8C2323]"
                      >
                        <span>{previewState.error}</span>
                        <SecondaryButton
                          size="sm"
                          onClick={() => void handleLoadItemPreview(item)}
                        >
                          <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                          Retry
                        </SecondaryButton>
                      </div>
                    )}

                    {previewState?.blobUrl && isImage && (
                      <div className="rounded-[4px] border border-neutral-border bg-ivory p-3 space-y-2">
                        <div className="flex justify-end">
                          <button
                            type="button"
                            onClick={() =>
                              setLightboxImage({
                                src: previewState.blobUrl!,
                                alt: item.originalFileName,
                              })
                            }
                            aria-label={`Open full-screen zoom preview for ${item.originalFileName}`}
                            className="inline-flex items-center gap-1 rounded-[3px] border border-neutral-border bg-white px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-ivory-elevated cursor-pointer"
                          >
                            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                            Full Screen
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            setLightboxImage({
                              src: previewState.blobUrl!,
                              alt: item.originalFileName,
                            })
                          }
                          aria-label={`Zoom image ${item.originalFileName}`}
                          className="block w-full cursor-zoom-in"
                        >
                          <img
                            src={previewState.blobUrl}
                            alt={item.originalFileName}
                            onError={() =>
                              setPreviewStates((prev) => ({
                                ...prev,
                                [item.id]: {
                                  loading: false,
                                  error: `Browser could not decode image preview for ${item.originalFileName}.`,
                                },
                              }))
                            }
                            className="mx-auto max-h-[380px] w-auto object-contain rounded-[2px]"
                          />
                        </button>
                      </div>
                    )}

                    {previewState?.blob && isPdf && (
                      <PdfCanvasPreview
                        blob={previewState.blob}
                        fileName={item.originalFileName}
                        compact
                        onRetry={() => void handleLoadItemPreview(item)}
                      />
                    )}

                    {previewState?.text !== undefined && (
                      <pre className="max-h-[320px] overflow-auto rounded-[4px] border border-neutral-border bg-ivory p-4 font-mono text-xs text-ink whitespace-pre-wrap break-words">
                        {previewState.text}
                      </pre>
                    )}

                    {previewState?.csv && (
                      <div className="max-h-[320px] overflow-auto rounded-[4px] border border-neutral-border bg-white">
                        <table className="w-full border-collapse text-left text-xs">
                          <thead className="bg-ivory border-b border-neutral-border">
                            <tr>
                              {previewState.csv.headers.map((head, idx) => (
                                <th
                                  key={idx}
                                  className="px-3 py-2 font-semibold text-ink border-r border-neutral-border last:border-r-0"
                                >
                                  {head}
                                </th>
                              ))}
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-neutral-border">
                            {previewState.csv.rows.map((row, rIdx) => (
                              <tr key={rIdx}>
                                {row.map((cell, cIdx) => (
                                  <td
                                    key={cIdx}
                                    className="px-3 py-1.5 text-slate border-r border-neutral-border last:border-r-0"
                                  >
                                    {cell}
                                  </td>
                                ))}
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </section>
        )}
      </main>

      <footer className="border-t border-neutral-border bg-white px-6 py-4 text-center text-xs text-slate">
        PROOFLY — Every Transaction. Every Proof. One Trusted Record.
      </footer>

      {lightboxImage && (
        <ImageZoomLightbox
          open
          src={lightboxImage.src}
          alt={lightboxImage.alt}
          onClose={() => setLightboxImage(null)}
        />
      )}
    </div>
  );
};
