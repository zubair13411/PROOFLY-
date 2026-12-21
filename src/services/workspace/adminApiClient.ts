import { auth } from '../firebase/firebase';
import { getOptionalAppCheckHeaders } from '../firebase/appCheck';

const ADMIN_UNAVAILABLE_STORAGE_KEY = 'proofly:adminApiUnavailableUntil';
export const ADMIN_UNAVAILABLE_TTL_MS = 5 * 60 * 1000;
const ADMIN_REQUEST_TIMEOUT_MS = 6000;

let adminUnavailableUntilMemory = 0;

export class AdminCredentialsUnavailableError extends Error {
  readonly code = 'ADMIN_CREDENTIALS_REQUIRED';
  readonly status = 503;
  constructor(message?: string) {
    super(
      message ||
        'Server-enforced admin and audit operations require Firebase Admin SDK IAM credentials.'
    );
    this.name = 'AdminCredentialsUnavailableError';
  }
}

export class AdminApiError extends Error {
  readonly status: number;
  readonly code?: string;
  constructor(status: number, message: string, code?: string) {
    super(message);
    this.name = 'AdminApiError';
    this.status = status;
    this.code = code;
  }
}

export function isAdminApiUnavailableCached(nowMs = Date.now()): boolean {
  if (adminUnavailableUntilMemory > nowMs) {
    return true;
  }
  if (typeof window !== 'undefined') {
    try {
      const raw = window.sessionStorage.getItem(ADMIN_UNAVAILABLE_STORAGE_KEY);
      const parsed = raw ? Number(raw) : 0;
      if (Number.isFinite(parsed) && parsed > nowMs) {
        adminUnavailableUntilMemory = parsed;
        return true;
      }
      if (raw) {
        window.sessionStorage.removeItem(ADMIN_UNAVAILABLE_STORAGE_KEY);
      }
    } catch {
      // ignore storage restrictions
    }
  }
  return false;
}

export function markAdminApiUnavailable(
  ttlMs = ADMIN_UNAVAILABLE_TTL_MS,
  nowMs = Date.now()
): void {
  const until = nowMs + Math.max(1000, ttlMs);
  adminUnavailableUntilMemory = until;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.setItem(ADMIN_UNAVAILABLE_STORAGE_KEY, String(until));
    } catch {
      // ignore storage restrictions
    }
  }
}

export function resetAdminAvailabilityCache(): void {
  adminUnavailableUntilMemory = 0;
  if (typeof window !== 'undefined') {
    try {
      window.sessionStorage.removeItem(ADMIN_UNAVAILABLE_STORAGE_KEY);
    } catch {
      // ignore storage restrictions
    }
  }
}

export async function getOptionalBearerToken(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function callAdminApi<T>(
  path: string,
  options: {
    method: 'GET' | 'POST';
    body?: unknown;
  }
): Promise<T> {
  const user = auth.currentUser;
  if (!user) {
    throw new AdminApiError(
      401,
      'Sign in with a verified account to perform workspace actions.',
      'UNAUTHENTICATED'
    );
  }

  // Fast-fail when this environment already reported missing Firebase Admin SDK IAM credentials
  // so subsequent workspace/team/sharing/audit actions fall back to Firestore immediately.
  if (isAdminApiUnavailableCached()) {
    throw new AdminCredentialsUnavailableError();
  }

  const [token, appCheckHeaders] = await Promise.all([
    user.getIdToken(),
    getOptionalAppCheckHeaders(),
  ]);

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), ADMIN_REQUEST_TIMEOUT_MS);

  let response: Response;
  try {
    response = await fetch(path, {
      method: options.method,
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${token}`,
        ...appCheckHeaders,
        ...(options.method === 'POST' ? { 'Content-Type': 'application/json' } : {}),
      },
      ...(options.method === 'POST' ? { body: JSON.stringify(options.body ?? {}) } : {}),
    });
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new AdminApiError(504, 'Server request timed out. Please try again.', 'REQUEST_TIMEOUT');
    }
    throw err;
  } finally {
    clearTimeout(timeoutId);
  }

  const payload = (await response.json().catch(() => ({}))) as {
    error?: string;
    code?: string;
  } & T;

  if (response.status === 503 && payload.code === 'ADMIN_CREDENTIALS_REQUIRED') {
    markAdminApiUnavailable();
    throw new AdminCredentialsUnavailableError(payload.error);
  }

  if (!response.ok) {
    throw new AdminApiError(
      response.status,
      payload.error || `Request failed (HTTP ${response.status}).`,
      payload.code
    );
  }

  return payload;
}
