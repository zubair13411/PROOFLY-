import type { EvidenceIntegrityStatus } from '../types/evidence';

export interface Sha256DigestResult {
  integrityStatus: 'hash_recorded' | 'unavailable';
  sha256: string;
  hashAlgorithm: 'SHA-256';
  hashCalculatedAt: string | null;
}

export function bytesToLowerHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function computeSha256Hex(
  input: ArrayBuffer | Uint8Array
): Promise<Sha256DigestResult> {
  const subtle = globalThis.crypto?.subtle;
  if (!subtle || typeof subtle.digest !== 'function') {
    return {
      integrityStatus: 'unavailable',
      sha256: '',
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: null,
    };
  }

  try {
    const view = input instanceof Uint8Array ? input : new Uint8Array(input);
    const bufferCopy = new Uint8Array(view.byteLength);
    bufferCopy.set(view);
    const digestBuffer = await subtle.digest('SHA-256', bufferCopy.buffer);
    const sha256 = bytesToLowerHex(new Uint8Array(digestBuffer));
    return {
      integrityStatus: 'hash_recorded',
      sha256,
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: new Date().toISOString(),
    };
  } catch {
    return {
      integrityStatus: 'unavailable',
      sha256: '',
      hashAlgorithm: 'SHA-256',
      hashCalculatedAt: null,
    };
  }
}

export function compareSha256Digests(
  recordedSha256: string,
  recomputedSha256: string | null | undefined
): EvidenceIntegrityStatus {
  const recorded = recordedSha256.trim().toLowerCase();
  const recomputed = (recomputedSha256 ?? '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(recorded) || !/^[a-f0-9]{64}$/.test(recomputed)) {
    return 'unavailable';
  }
  return recorded === recomputed ? 'hash_matches' : 'hash_mismatch';
}

export function describeIntegrityStatus(status: EvidenceIntegrityStatus): {
  label: string;
  explanation: string;
} {
  switch (status) {
    case 'hash_recorded':
      return {
        label: 'Hash Recorded',
        explanation:
          'SHA-256 digest was recorded from the uploaded file bytes. This helps detect later file modification, not whether a document is truthful or authentic.',
      };
    case 'hash_matches':
      return {
        label: 'Hash Matches',
        explanation:
          'Stored file bytes match the previously recorded SHA-256 digest. This confirms byte consistency since upload, not document origin or legal authenticity.',
      };
    case 'hash_mismatch':
      return {
        label: 'Hash Mismatch',
        explanation:
          'Recomputed SHA-256 digest differs from the originally recorded digest. Inspect the stored file immediately before relying on it.',
      };
    case 'pending':
      return {
        label: 'Pending',
        explanation: 'File integrity digest has not been finalized yet.',
      };
    case 'unavailable':
    default:
      return {
        label: 'Unavailable',
        explanation:
          'A SHA-256 digest could not be calculated in this environment. No synthetic hash was recorded.',
      };
  }
}
