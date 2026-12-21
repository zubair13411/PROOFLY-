export enum OperationType {
  CREATE = 'create',
  UPDATE = 'update',
  DELETE = 'delete',
  LIST = 'list',
  GET = 'get',
  WRITE = 'write',
}

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationType;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function parseStructuredFirestoreError(err: unknown): FirestoreErrorInfo | null {
  if (!(err instanceof Error)) return null;
  try {
    const parsed = JSON.parse(err.message) as FirestoreErrorInfo;
    if (parsed && typeof parsed.error === 'string' && 'operationType' in parsed) {
      return parsed;
    }
  } catch {
    // not structured JSON
  }
  return null;
}

export function toFriendlyFirestoreMessage(err: unknown): string {
  const structured = parseStructuredFirestoreError(err);
  const raw = structured?.error ?? (err instanceof Error ? err.message : String(err));
  const lower = raw.toLowerCase();
  if (lower.includes('missing or insufficient permissions') || lower.includes('permission-denied')) {
    return 'Access denied for this workspace operation. Verify your email is confirmed and your workspace role permits this action.';
  }
  if (lower.includes('failed-precondition') && lower.includes('index')) {
    return 'A Firestore composite index is required for this filter or sort combination. See TRANSACTIONS.md for index setup.';
  }
  if (lower.includes('quota exceeded')) {
    return 'Firestore daily free-tier quota has been reached. Try again after quota reset or upgrade the database tier.';
  }
  if (lower.includes('offline') || lower.includes('unavailable')) {
    return 'Unable to reach Firestore right now. Check your network connection and retry.';
  }
  return raw || 'An unexpected database error occurred.';
}
