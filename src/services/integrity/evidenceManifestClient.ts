import { auth } from '../firebase/firebase';
import { getOptionalAppCheckHeaders } from '../firebase/appCheck';
import type {
  EvidenceChainHeadState,
  EvidenceManifestLeafRecord,
  EvidenceManifestRecord,
  EvidenceManifestVerificationResult,
  EvidenceMerkleProof,
  EvidenceVaultComparisonResult,
  LocalPackageVerificationReport,
  PortableVerificationPackageV1,
} from '../../types/evidenceManifest';
import {
  MAX_PORTABLE_PACKAGE_BYTES,
  verifyPortableVerificationPackageLocally,
} from '../../utils/evidenceMerkleTree';

export class ManifestClientError extends Error {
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
    this.name = 'ManifestClientError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

async function getBearerToken(): Promise<string> {
  const user = auth.currentUser;
  if (!user) {
    throw new ManifestClientError(
      'Sign in with a verified account to access evidence integrity manifests.',
      401,
      'UNAUTHENTICATED'
    );
  }
  return user.getIdToken();
}

async function requestManifestApi<T>(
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
    throw new ManifestClientError(
      payload.error || `Evidence manifest request failed (HTTP ${response.status}).`,
      response.status,
      payload.code,
      payload.details
    );
  }

  return payload;
}

export function generateManifestClientRequestId(): string {
  const rand =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '')
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 14)}`;
  return `mreq_${rand.slice(0, 32)}`;
}

export async function listEvidenceManifests(
  workspaceId: string,
  limit = 25
): Promise<{
  workspaceId: string;
  head: EvidenceChainHeadState | null;
  manifests: EvidenceManifestRecord[];
}> {
  const url = `/api/evidence/manifests?workspaceId=${encodeURIComponent(workspaceId)}&limit=${encodeURIComponent(String(limit))}`;
  return requestManifestApi(url, { method: 'GET' });
}

export async function createEvidenceManifest(params: {
  workspaceId: string;
  includesArchived: boolean;
  clientRequestId: string;
  label?: string;
  notes?: string;
}): Promise<{
  manifest: EvidenceManifestRecord;
  head: EvidenceChainHeadState;
  idempotentReplay: boolean;
}> {
  return requestManifestApi('/api/evidence/manifests/create', {
    method: 'POST',
    body: {
      workspaceId: params.workspaceId,
      includesArchived: params.includesArchived,
      clientRequestId: params.clientRequestId,
      ...(params.label?.trim() ? { label: params.label.trim() } : {}),
      ...(params.notes?.trim() ? { notes: params.notes.trim() } : {}),
    },
  });
}

export async function getEvidenceManifestDetail(params: {
  workspaceId: string;
  manifestId: string;
  includeLeaves?: boolean;
}): Promise<{
  manifest: EvidenceManifestRecord;
  head: EvidenceChainHeadState | null;
  leaves: EvidenceManifestLeafRecord[];
  leavesTruncated: boolean;
}> {
  const url = `/api/evidence/manifests/detail?workspaceId=${encodeURIComponent(
    params.workspaceId
  )}&manifestId=${encodeURIComponent(params.manifestId)}&includeLeaves=${
    params.includeLeaves === false ? 'false' : 'true'
  }`;
  return requestManifestApi(url, { method: 'GET' });
}

export async function verifyEvidenceManifest(params: {
  workspaceId: string;
  manifestId: string;
}): Promise<{
  manifest: EvidenceManifestRecord;
  verification: EvidenceManifestVerificationResult;
}> {
  return requestManifestApi('/api/evidence/manifests/verify', {
    method: 'POST',
    body: {
      workspaceId: params.workspaceId,
      manifestId: params.manifestId,
    },
  });
}

export async function compareEvidenceManifestToVault(params: {
  workspaceId: string;
  manifestId: string;
}): Promise<{
  comparison: EvidenceVaultComparisonResult;
}> {
  return requestManifestApi('/api/evidence/manifests/compare', {
    method: 'POST',
    body: {
      workspaceId: params.workspaceId,
      manifestId: params.manifestId,
    },
  });
}

export async function getEvidenceMerkleProof(params: {
  workspaceId: string;
  manifestId: string;
  evidenceId: string;
}): Promise<{
  proof: EvidenceMerkleProof;
}> {
  const url = `/api/evidence/manifests/proof?workspaceId=${encodeURIComponent(
    params.workspaceId
  )}&manifestId=${encodeURIComponent(params.manifestId)}&evidenceId=${encodeURIComponent(
    params.evidenceId
  )}`;
  return requestManifestApi(url, { method: 'GET' });
}

export async function exportEvidenceManifestPackage(params: {
  workspaceId: string;
  manifestId: string;
}): Promise<{
  package: PortableVerificationPackageV1;
}> {
  const url = `/api/evidence/manifests/export?workspaceId=${encodeURIComponent(
    params.workspaceId
  )}&manifestId=${encodeURIComponent(params.manifestId)}`;
  return requestManifestApi(url, { method: 'GET' });
}

export function sanitizeManifestDownloadSlug(raw: string): string {
  const cleaned = raw
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'workspace';
}

export function downloadJsonFile(data: unknown, fileName: string): void {
  const jsonText = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonText], { type: 'application/json;charset=utf-8' });
  const objectUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objectUrl;
  link.download = fileName;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
}

export function downloadPortableVerificationPackage(
  pkg: PortableVerificationPackageV1,
  workspaceName: string
): string {
  const slug = sanitizeManifestDownloadSlug(workspaceName);
  const fileName = `proofly-evidence-manifest-${slug}-seq${pkg.manifest.sequenceNumber}.json`;
  downloadJsonFile(pkg, fileName);
  return fileName;
}

export async function parseAndVerifyPortablePackageFile(file: File): Promise<{
  pkg: PortableVerificationPackageV1 | null;
  report: LocalPackageVerificationReport;
}> {
  if (file.size > MAX_PORTABLE_PACKAGE_BYTES) {
    throw new Error(
      `Verification package exceeds the ${Math.round(MAX_PORTABLE_PACKAGE_BYTES / (1024 * 1024))} MB local verification limit.`
    );
  }
  const text = await file.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }

  const report = verifyPortableVerificationPackageLocally(parsed);
  return {
    pkg: report.validFormat ? (parsed as PortableVerificationPackageV1) : null,
    report,
  };
}
