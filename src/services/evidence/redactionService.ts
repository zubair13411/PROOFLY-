import { auth } from '../firebase/firebase';
import { getOptionalAppCheckHeaders } from '../firebase/appCheck';
import {
  isAdminApiUnavailableCached,
  markAdminApiUnavailable,
} from '../workspace/adminApiClient';
import type { EvidenceRecord } from '../../types/evidence';
import type {
  GenerateRedactedInput,
  RedactionAuditRecord,
  RedactionDetectionRecord,
  RedactionJobRecord,
  RedactionPlanSummary,
  ReviewRedactionInput,
  ScanRedactionInput,
} from '../../types/redaction';
import {
  fetchEvidenceBlob,
  fetchLinkableWorkspaceEvidence,
  getEvidenceById,
} from './evidenceService';
import {
  getLocalEvidenceBlob,
  getLocalEvidenceById,
  isLocalEvidenceRecord,
  listLocalEvidenceForWorkspace,
} from './localEvidenceVault';
import {
  generateLocalRedactedDerivative,
  getLocalRedactionJobDetail,
  listLocalRedactionJobs,
  reviewLocalRedactionJob,
  scanLocalRedactionEvidence,
  type LocalRedactionContext,
} from './localRedactionVault';

export class RedactionClientError extends Error {
  readonly status: number;
  readonly code?: string;
  readonly details?: Record<string, unknown>;

  constructor(
    message: string,
    status: number,
    code?: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'RedactionClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export interface RedactionWorkspaceAdapter {
  mode: 'real' | 'demo';
  workspaceId: string;
  workspaceName: string;
  canScan: boolean;
  canApprove: boolean;
  scanEvidence(input: Omit<ScanRedactionInput, 'workspaceId'>): Promise<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditLogs: RedactionAuditRecord[];
  }>;
  listJobs(evidenceId?: string): Promise<{
    jobs: RedactionJobRecord[];
    auditLogs: RedactionAuditRecord[];
  }>;
  getJobDetail(jobId: string): Promise<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditLogs: RedactionAuditRecord[];
  }>;
  reviewJob(input: Omit<ReviewRedactionInput, 'workspaceId'>): Promise<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditEntry: RedactionAuditRecord;
  }>;
  generateDerivative(input: Omit<GenerateRedactedInput, 'workspaceId'>): Promise<{
    job: RedactionJobRecord;
    derivedEvidence: EvidenceRecord;
    originalEvidence?: EvidenceRecord;
    auditEntry?: RedactionAuditRecord;
    idempotentReplay: boolean;
  }>;
  loadPreviewBlob(evidence: EvidenceRecord): Promise<Blob>;
  downloadEvidenceBlob(evidence: EvidenceRecord): Promise<Blob>;
}

function isServerAdminUnavailableError(err: unknown): boolean {
  if (!(err instanceof RedactionClientError)) return false;
  return (
    err.status === 503 &&
    (err.code === 'ADMIN_CREDENTIALS_REQUIRED' || err.code === 'ADMIN_IAM_PERMISSION_DENIED')
  );
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new RedactionClientError(
      'Sign in with a verified account to run privacy redaction workflows.',
      401,
      'UNAUTHENTICATED'
    );
  }
  return user.getIdToken();
}

async function requestRedactionApi<T>(
  url: string,
  options: { method: 'GET' | 'POST'; body?: Record<string, unknown> }
): Promise<T> {
  const [token, appCheckHeaders] = await Promise.all([
    getBearerToken(),
    getOptionalAppCheckHeaders(),
  ]);
  const response = await fetch(url, {
    method: options.method,
    headers: {
      Authorization: `Bearer ${token}`,
      ...appCheckHeaders,
      ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(options.body ? { body: JSON.stringify(options.body) } : {}),
  });

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
    details?: Record<string, unknown>;
  } & T;

  if (!response.ok) {
    throw new RedactionClientError(
      payload.error || `Privacy redaction request failed (HTTP ${response.status}).`,
      response.status,
      payload.code,
      payload.details
    );
  }

  return payload;
}

export function generateRedactionClientRequestId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `redreq_${rand.slice(0, 28)}`;
}

export async function scanEvidenceForPrivacy(input: ScanRedactionInput) {
  return requestRedactionApi<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditLogs: RedactionAuditRecord[];
  }>('/api/evidence/redaction/scan', {
    method: 'POST',
    body: {
      workspaceId: input.workspaceId,
      evidenceId: input.evidenceId,
      ...(input.enabledCategories ? { enabledCategories: input.enabledCategories } : {}),
      ...(input.customRules ? { customRules: input.customRules } : {}),
    },
  });
}

export async function listRedactionJobs(params: {
  workspaceId: string;
  evidenceId?: string;
  limit?: number;
}) {
  const qs = new URLSearchParams({
    workspaceId: params.workspaceId,
    limit: String(params.limit ?? 30),
  });
  if (params.evidenceId) {
    qs.set('evidenceId', params.evidenceId);
  }
  return requestRedactionApi<{
    workspaceId: string;
    jobs: RedactionJobRecord[];
    auditLogs: RedactionAuditRecord[];
  }>(`/api/evidence/redaction/jobs?${qs.toString()}`, { method: 'GET' });
}

export async function getRedactionJobDetail(params: {
  workspaceId: string;
  jobId: string;
}) {
  const qs = new URLSearchParams({
    workspaceId: params.workspaceId,
    jobId: params.jobId,
  });
  return requestRedactionApi<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditLogs: RedactionAuditRecord[];
  }>(`/api/evidence/redaction/detail?${qs.toString()}`, { method: 'GET' });
}

export async function reviewRedactionJob(input: ReviewRedactionInput) {
  return requestRedactionApi<{
    job: RedactionJobRecord;
    detections: RedactionDetectionRecord[];
    planSummary: RedactionPlanSummary;
    auditEntry: RedactionAuditRecord;
  }>('/api/evidence/redaction/review', {
    method: 'POST',
    body: input as unknown as Record<string, unknown>,
  });
}

export async function generateRedactedDerivative(input: GenerateRedactedInput) {
  return requestRedactionApi<{
    job: RedactionJobRecord;
    derivedEvidence: EvidenceRecord;
    originalEvidence?: EvidenceRecord;
    auditEntry?: RedactionAuditRecord;
    idempotentReplay: boolean;
  }>('/api/evidence/redaction/generate', {
    method: 'POST',
    body: input as unknown as Record<string, unknown>,
  });
}

export interface RealRedactionAdapterTestDeps {
  scanRemote?: typeof scanEvidenceForPrivacy;
  listRemoteJobs?: typeof listRedactionJobs;
  getRemoteJobDetail?: typeof getRedactionJobDetail;
  reviewRemoteJob?: typeof reviewRedactionJob;
  generateRemoteDerivative?: typeof generateRedactedDerivative;
  getEvidence?: (evidenceId: string) => Promise<EvidenceRecord | null>;
  listWorkspaceEvidence?: () => Promise<EvidenceRecord[]>;
  loadEvidenceBytes?: (evidence: EvidenceRecord) => Promise<Uint8Array>;
  isAdminUnavailable?: () => boolean;
  markAdminUnavailable?: () => void;
}

export function createRealRedactionAdapter(
  params: {
    workspaceId: string;
    workspaceName: string;
    canScan: boolean;
    canApprove: boolean;
    actorUid?: string;
    actorName?: string;
    actorRole?: string;
  },
  testDeps?: RealRedactionAdapterTestDeps
): RedactionWorkspaceAdapter {
  const { workspaceId, workspaceName, canScan, canApprove } = params;

  const getLocalCtx = (): LocalRedactionContext => {
    const ownerUid = params.actorUid || auth.currentUser?.uid || '';
    return {
      workspaceId,
      ownerUid,
      actorName:
        params.actorName ||
        auth.currentUser?.displayName ||
        auth.currentUser?.email ||
        'Workspace Operator',
      actorRole: params.actorRole || 'member',
      canScan,
      canApprove,
      getEvidence:
        testDeps?.getEvidence ??
        (async (evidenceId) => {
          if (evidenceId.startsWith('ev_loc_')) {
            return getLocalEvidenceById(workspaceId, ownerUid, evidenceId);
          }
          return getEvidenceById(workspaceId, evidenceId);
        }),
      listWorkspaceEvidence:
        testDeps?.listWorkspaceEvidence ??
        (async () => {
          const local = await listLocalEvidenceForWorkspace(workspaceId, ownerUid);
          try {
            const remote = await fetchLinkableWorkspaceEvidence(workspaceId);
            const seen = new Set(local.map((i) => i.id));
            return [...local, ...remote.filter((i) => !seen.has(i.id))];
          } catch {
            return local;
          }
        }),
      loadEvidenceBytes:
        testDeps?.loadEvidenceBytes ??
        (async (evidence) => {
          const blob = isLocalEvidenceRecord(evidence)
            ? await getLocalEvidenceBlob(workspaceId, ownerUid, evidence.id)
            : await fetchEvidenceBlob(evidence, 'inline');
          return new Uint8Array(await blob.arrayBuffer());
        }),
    };
  };

  const adminUnavailable = () =>
    (testDeps?.isAdminUnavailable ?? isAdminApiUnavailableCached)();
  const flagAdminUnavailable = () => {
    (testDeps?.markAdminUnavailable ?? markAdminApiUnavailable)();
  };

  return {
    mode: 'real',
    workspaceId,
    workspaceName,
    canScan,
    canApprove,

    async scanEvidence(input) {
      if (input.evidenceId.startsWith('ev_loc_') || adminUnavailable()) {
        return scanLocalRedactionEvidence(getLocalCtx(), input);
      }
      try {
        return await (testDeps?.scanRemote ?? scanEvidenceForPrivacy)({
          ...input,
          workspaceId,
        });
      } catch (err) {
        if (isServerAdminUnavailableError(err)) {
          flagAdminUnavailable();
          return scanLocalRedactionEvidence(getLocalCtx(), input);
        }
        throw err;
      }
    },

    async listJobs(evidenceId) {
      if ((evidenceId && evidenceId.startsWith('ev_loc_')) || adminUnavailable()) {
        return listLocalRedactionJobs(getLocalCtx(), evidenceId);
      }
      try {
        return await (testDeps?.listRemoteJobs ?? listRedactionJobs)({
          workspaceId,
          evidenceId,
        });
      } catch (err) {
        if (isServerAdminUnavailableError(err)) {
          flagAdminUnavailable();
          return listLocalRedactionJobs(getLocalCtx(), evidenceId);
        }
        throw err;
      }
    },

    async getJobDetail(jobId) {
      if (jobId.startsWith('redjob_loc_') || adminUnavailable()) {
        return getLocalRedactionJobDetail(getLocalCtx(), jobId);
      }
      try {
        return await (testDeps?.getRemoteJobDetail ?? getRedactionJobDetail)({
          workspaceId,
          jobId,
        });
      } catch (err) {
        if (isServerAdminUnavailableError(err)) {
          flagAdminUnavailable();
          return getLocalRedactionJobDetail(getLocalCtx(), jobId);
        }
        throw err;
      }
    },

    async reviewJob(input) {
      if (input.jobId.startsWith('redjob_loc_') || adminUnavailable()) {
        return reviewLocalRedactionJob(getLocalCtx(), input);
      }
      try {
        return await (testDeps?.reviewRemoteJob ?? reviewRedactionJob)({
          ...input,
          workspaceId,
        });
      } catch (err) {
        if (isServerAdminUnavailableError(err)) {
          flagAdminUnavailable();
          return reviewLocalRedactionJob(getLocalCtx(), input);
        }
        throw err;
      }
    },

    async generateDerivative(input) {
      if (input.jobId.startsWith('redjob_loc_') || adminUnavailable()) {
        return generateLocalRedactedDerivative(getLocalCtx(), input);
      }
      try {
        return await (testDeps?.generateRemoteDerivative ?? generateRedactedDerivative)({
          ...input,
          workspaceId,
        });
      } catch (err) {
        if (isServerAdminUnavailableError(err)) {
          flagAdminUnavailable();
          return generateLocalRedactedDerivative(getLocalCtx(), input);
        }
        throw err;
      }
    },

    loadPreviewBlob(evidence) {
      return fetchEvidenceBlob(evidence, 'inline');
    },

    downloadEvidenceBlob(evidence) {
      return fetchEvidenceBlob(evidence, 'attachment');
    },
  };
}
