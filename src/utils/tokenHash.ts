function getCryptoOrThrow(): Crypto {
  const cryptoObj = globalThis.crypto;
  if (
    !cryptoObj ||
    typeof cryptoObj.getRandomValues !== 'function' ||
    !cryptoObj.subtle ||
    typeof cryptoObj.subtle.digest !== 'function'
  ) {
    throw new Error('Cryptographic Web Crypto API (getRandomValues + SHA-256) is unavailable.');
  }
  return cryptoObj;
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export async function computeTokenHashAsync(plainToken: string): Promise<string> {
  if (!plainToken || typeof plainToken !== 'string') {
    throw new Error('A non-empty token string is required for SHA-256 hashing.');
  }
  const cryptoObj = getCryptoOrThrow();
  const encoder = new TextEncoder();
  const data = encoder.encode(plainToken);
  const digestBuffer = await cryptoObj.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digestBuffer));
}

export async function generateSecureTokenAsync(): Promise<{ plainToken: string; tokenHash: string }> {
  const cryptoObj = getCryptoOrThrow();
  const array = new Uint8Array(32);
  cryptoObj.getRandomValues(array);
  const plainToken = bytesToHex(array);
  const tokenHash = await computeTokenHashAsync(plainToken);
  return { plainToken, tokenHash };
}

export function generateCryptographicId(prefix: string): string {
  const cryptoObj = globalThis.crypto;
  if (!cryptoObj || typeof cryptoObj.getRandomValues !== 'function') {
    throw new Error('Cryptographic random generator is unavailable.');
  }
  const cleanPrefix = prefix.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 24) || 'id';
  const bytes = new Uint8Array(12);
  cryptoObj.getRandomValues(bytes);
  return `${cleanPrefix}_${bytesToHex(bytes)}`;
}
