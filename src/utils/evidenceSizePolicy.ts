/**
 * Shared Evidence Vault file-size policy (frontend + server + Netlify Functions).
 *
 * Hosting platform: Netlify synchronous buffered functions (AWS Lambda) impose a strict
 * 6 MB (6,291,456-byte) HTTP request/response payload limit. Because JSON + Base64 encoding
 * expands binary payloads by ~33%, raw individual evidence files are strictly capped at
 * 4,200,000 bytes (4.2 MB decimal -> 5,600,000 Base64 chars, keeping full JSON envelopes
 * under 6,000,000 bytes).
 */
export const MAX_EVIDENCE_FILE_BYTES = 4_200_000;
export const MAX_EVIDENCE_FILE_LABEL = '4.2 MB';

/** Base64 character length of a 4,200,000-byte binary file. */
export const MAX_EVIDENCE_BASE64_CHARS = Math.ceil(MAX_EVIDENCE_FILE_BYTES / 3) * 4; // 5,600,000

/** Bounded JSON request body ceiling for evidence upload endpoints (< 6 MiB Netlify cap). */
export const MAX_EVIDENCE_UPLOAD_JSON_BODY_BYTES = 6_000_000;

export const EVIDENCE_FILE_TOO_LARGE_CODE = 'EVIDENCE_FILE_TOO_LARGE';

export function formatEvidenceFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1000) return `${bytes} B`;
  if (bytes < 1_000_000) return `${(bytes / 1000).toFixed(1)} KB`;
  return `${(bytes / 1_000_000).toFixed(2)} MB`;
}
