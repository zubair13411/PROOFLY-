import { Timestamp } from 'firebase/firestore';
import { auth } from './firebase';
import {
  OperationType,
  type FirestoreErrorInfo,
  parseStructuredFirestoreError,
  toFriendlyFirestoreMessage,
} from '../../utils/firestoreErrors';

export {
  OperationType,
  type FirestoreErrorInfo,
  parseStructuredFirestoreError,
  toFriendlyFirestoreMessage,
};

export function handleFirestoreError(
  error: unknown,
  operationType: OperationType,
  path: string | null
): never {
  const currentUser = auth.currentUser;
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: currentUser?.uid ?? null,
      email: null,
      emailVerified: currentUser?.emailVerified ?? null,
      isAnonymous: currentUser?.isAnonymous ?? null,
      tenantId: currentUser?.tenantId ?? null,
      providerInfo:
        currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: null,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error: ', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

export function timestampToIso(value: unknown): string {
  if (value instanceof Timestamp) {
    return value.toDate().toISOString();
  }
  if (
    value &&
    typeof value === 'object' &&
    'toDate' in value &&
    typeof (value as { toDate: () => Date }).toDate === 'function'
  ) {
    return (value as { toDate: () => Date }).toDate().toISOString();
  }
  if (typeof value === 'string') return value;
  return new Date(0).toISOString();
}

export function nullableTimestampToIso(value: unknown): string | null {
  if (value === null || value === undefined) return null;
  return timestampToIso(value);
}
