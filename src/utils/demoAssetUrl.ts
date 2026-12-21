import {
  EXTENSION_TO_CANONICAL_MIME,
  extractFileExtension,
  validateEvidenceMagicBytes,
} from './evidenceValidation';

function getViteBaseUrl(): string {
  try {
    const meta = import.meta as unknown as { env?: { BASE_URL?: string } };
    const base = meta?.env?.BASE_URL;
    if (typeof base === 'string' && base.length > 0) {
      return base;
    }
  } catch {
    // Node.js test environments may not expose import.meta.env
  }
  return '/';
}

/**
 * Resolves a same-origin root-relative asset path (e.g. "/demo-assets/...")
 * against the configured Vite BASE_URL without hardcoding deployment hosts.
 * Rejects protocol-relative or external URLs.
 */
export function resolveDemoAssetUrl(assetPath: string, baseUrl?: string): string | null {
  const trimmed = assetPath.trim();
  if (!trimmed || trimmed === '__UNAVAILABLE_COLD_ARCHIVE__') return null;
  if (trimmed.startsWith('//') || /^[a-zA-Z][a-zA-Z\d+\-.]*:/.test(trimmed)) {
    return null;
  }
  if (!trimmed.startsWith('/')) {
    return null;
  }
  const normalizedBase = (baseUrl ?? getViteBaseUrl()).trim() || '/';
  if (normalizedBase === '/' || normalizedBase === './') {
    return trimmed;
  }
  const prefix = normalizedBase.replace(/\/+$/, '');
  if (!prefix.startsWith('/')) {
    return trimmed;
  }
  if (trimmed === prefix || trimmed.startsWith(`${prefix}/`)) {
    return trimmed;
  }
  return `${prefix}${trimmed}`;
}

export function inferContentTypeFromPath(assetPath: string): string {
  const ext = extractFileExtension(assetPath.split('?')[0] ?? assetPath);
  if (ext && EXTENSION_TO_CANONICAL_MIME[ext]) {
    return EXTENSION_TO_CANONICAL_MIME[ext];
  }
  return 'application/octet-stream';
}

export interface BinaryAssetValidationResult {
  valid: boolean;
  canonicalContentType: string;
  error?: string;
}

const NON_BINARY_FALLBACK_MIMES = new Set([
  'text/html',
  'application/xhtml+xml',
  'application/json',
  'application/problem+json',
]);

/**
 * Validates fetched bytes and HTTP Content-Type before creating Blob previews or downloads.
 * Explicitly rejects SPA HTML fallbacks (text/html served with HTTP 200), JSON errors,
 * zero-byte payloads, and files whose magic bytes do not match their declared format.
 */
export function validateBinaryAssetResponse(params: {
  contentType: string | null | undefined;
  bytes: Uint8Array;
  expectedExtension?: string;
  expectedContentType?: string;
  fileName?: string;
}): BinaryAssetValidationResult {
  const ext = (
    params.expectedExtension ||
    (params.fileName ? extractFileExtension(params.fileName) : '')
  )
    .trim()
    .toLowerCase()
    .replace(/^\./, '');

  const expectedMime =
    params.expectedContentType?.split(';')[0].trim().toLowerCase() ||
    (ext ? EXTENSION_TO_CANONICAL_MIME[ext] : '') ||
    '';

  const headerMime = (params.contentType ?? '').split(';')[0].trim().toLowerCase();

  if (!params.bytes || params.bytes.byteLength === 0) {
    return {
      valid: false,
      canonicalContentType: expectedMime || 'application/octet-stream',
      error: 'Received an empty (0-byte) asset response.',
    };
  }

  // Detect SPA index.html or JSON error responses masquerading as media/documents
  if (
    headerMime &&
    NON_BINARY_FALLBACK_MIMES.has(headerMime) &&
    expectedMime !== 'text/plain' &&
    ext !== 'txt' &&
    ext !== 'csv'
  ) {
    return {
      valid: false,
      canonicalContentType: expectedMime || 'application/octet-stream',
      error: `Expected ${expectedMime || 'a binary evidence file'} but received ${headerMime}. The file may be missing or blocked.`,
    };
  }

  // Sniff leading bytes even if server misconfigured Content-Type
  const sniffLen = Math.min(params.bytes.byteLength, 64);
  const headText = new TextDecoder('utf-8', { fatal: false })
    .decode(params.bytes.subarray(0, sniffLen))
    .trimStart()
    .toLowerCase();

  if (
    ext !== 'txt' &&
    ext !== 'csv' &&
    (headText.startsWith('<!doctype html') ||
      headText.startsWith('<html') ||
      headText.startsWith('<head') ||
      headText.startsWith('<script'))
  ) {
    return {
      valid: false,
      canonicalContentType: expectedMime || 'application/octet-stream',
      error: 'Server returned an HTML page instead of the requested evidence file.',
    };
  }

  if (ext) {
    const magic = validateEvidenceMagicBytes({ bytes: params.bytes, extension: ext });
    if (!magic.valid) {
      return {
        valid: false,
        canonicalContentType: expectedMime || headerMime || 'application/octet-stream',
        error: magic.error || `File bytes do not match .${ext} format.`,
      };
    }
  }

  return {
    valid: true,
    canonicalContentType:
      expectedMime ||
      (headerMime && !NON_BINARY_FALLBACK_MIMES.has(headerMime) ? headerMime : '') ||
      'application/octet-stream',
  };
}
