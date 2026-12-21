import {
  GoogleAuthProvider,
  createUserWithEmailAndPassword,
  sendEmailVerification,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile as updateAuthProfile,
  type User,
} from 'firebase/auth';
import { doc, getDoc, serverTimestamp, setDoc, updateDoc } from 'firebase/firestore';
import { auth, db } from './firebase';
import { OperationType, handleFirestoreError, timestampToIso } from './firestore';
import { ensureFreshVerifiedIdToken } from './tokenSync';
import type { UserProfile } from '../../types/auth';
import { BLUEPRINT_LIMITS } from '../../utils/transactionValidation';

const googleProvider = new GoogleAuthProvider();
googleProvider.setCustomParameters({ prompt: 'select_account' });

export function mapFirebaseAuthError(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? String((error as { code: string }).code)
      : '';

  switch (code) {
    case 'auth/invalid-credential':
    case 'auth/wrong-password':
    case 'auth/user-not-found':
      return 'Invalid email or password. Please verify your credentials and try again.';
    case 'auth/email-already-in-use':
      return 'An account already exists with this email address. Please sign in instead.';
    case 'auth/weak-password':
      return 'Password does not meet minimum strength requirements (at least 8 characters).';
    case 'auth/invalid-email':
      return 'Please enter a valid work email address.';
    case 'auth/too-many-requests':
      return 'Too many attempts detected. Please wait a few minutes before trying again.';
    case 'auth/operation-not-allowed':
      return 'Email/Password sign-in is not yet enabled in Firebase Console (Authentication → Sign-in method → Email/Password). You can use Google Sign-In or enable Email/Password in Firebase Console.';
    case 'auth/popup-closed-by-user':
      return 'Google sign-in window was closed before completing authentication.';
    case 'auth/popup-blocked':
      return 'Sign-in popup was blocked by your browser. Please allow popups for this site and try again.';
    case 'auth/network-request-failed':
      return 'Network error while contacting authentication services. Check your connection.';
    default:
      return error instanceof Error
        ? error.message
        : 'Unable to complete authentication. Please try again.';
  }
}

export async function loginWithEmail(email: string, password: string): Promise<User> {
  const credential = await signInWithEmailAndPassword(auth, email.trim(), password);
  return credential.user;
}

export async function signupWithEmail(
  fullName: string,
  email: string,
  password: string
): Promise<User> {
  const trimmedName = fullName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  const credential = await createUserWithEmailAndPassword(auth, email.trim(), password);
  if (trimmedName) {
    await updateAuthProfile(credential.user, { displayName: trimmedName });
  }
  await sendEmailVerification(credential.user);
  return credential.user;
}

export async function loginWithGoogle(): Promise<User> {
  const credential = await signInWithPopup(auth, googleProvider);
  return credential.user;
}

export async function logoutUser(): Promise<void> {
  await signOut(auth);
}

export async function requestPasswordReset(email: string): Promise<void> {
  await sendPasswordResetEmail(auth, email.trim());
}

export async function resendVerificationEmail(user: User): Promise<void> {
  await sendEmailVerification(user);
}

export async function reloadCurrentUser(): Promise<User | null> {
  if (!auth.currentUser) return null;
  await auth.currentUser.reload();
  if (auth.currentUser.emailVerified) {
    await auth.currentUser.getIdToken(true);
  }
  return auth.currentUser;
}

function mapUserProfileDoc(uid: string, data: Record<string, unknown>): UserProfile {
  return {
    uid: String(data.uid ?? uid),
    email: String(data.email ?? ''),
    displayName: String(data.displayName ?? 'PROOFLY User'),
    jobTitle: typeof data.jobTitle === 'string' ? data.jobTitle : undefined,
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : undefined,
    status: data.status === 'suspended' ? 'suspended' : 'active',
    platformRole: data.platformRole === 'super_admin' ? 'super_admin' : 'user',
    defaultWorkspaceId:
      typeof data.defaultWorkspaceId === 'string' ? data.defaultWorkspaceId : undefined,
    createdAt: timestampToIso(data.createdAt),
    updatedAt: timestampToIso(data.updatedAt),
  };
}

export async function fetchUserProfile(uid: string): Promise<UserProfile | null> {
  const path = `users/${uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', uid));
    if (!snap.exists()) return null;
    return mapUserProfileDoc(uid, snap.data());
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, path);
  }
}

/**
 * Ensures the verified user's profile exists in users/{uid} without overwriting existing profiles.
 */
export async function ensureVerifiedUserProfile(user: User): Promise<UserProfile | null> {
  if (!user.emailVerified) return null;
  const path = `users/${user.uid}`;

  try {
    await ensureFreshVerifiedIdToken(user);
    const existing = await getDoc(doc(db, 'users', user.uid));
    if (existing.exists()) {
      return mapUserProfileDoc(user.uid, existing.data());
    }

    const fallbackName =
      user.displayName?.trim() ||
      user.email?.split('@')[0]?.replace(/[._-]+/g, ' ') ||
      'PROOFLY User';
    const displayName = fallbackName.slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
    const email = (user.email ?? '').trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX);

    const payload: Record<string, unknown> = {
      uid: user.uid,
      email,
      displayName: displayName.length >= 2 ? displayName : 'PROOFLY User',
      status: 'active',
      platformRole: 'user',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    };
    if (user.photoURL && user.photoURL.length <= 512) {
      payload.photoUrl = user.photoURL;
    }

    await setDoc(doc(db, 'users', user.uid), payload);
    const nowIso = new Date().toISOString();
    return {
      uid: user.uid,
      email,
      displayName: String(payload.displayName),
      photoUrl: typeof payload.photoUrl === 'string' ? payload.photoUrl : undefined,
      status: 'active',
      platformRole: 'user',
      createdAt: nowIso,
      updatedAt: nowIso,
    };
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function updateUserProfileDoc(
  uid: string,
  updates: { displayName: string; jobTitle?: string; defaultWorkspaceId?: string }
): Promise<UserProfile> {
  const path = `users/${uid}`;
  const cleanName = updates.displayName.trim().slice(0, BLUEPRINT_LIMITS.DISPLAY_NAME_MAX);
  if (cleanName.length < BLUEPRINT_LIMITS.DISPLAY_NAME_MIN) {
    throw new Error('Display name must be at least 2 characters.');
  }

  try {
    const payload: Record<string, unknown> = {
      displayName: cleanName,
      updatedAt: serverTimestamp(),
    };
    if (updates.jobTitle !== undefined) {
      payload.jobTitle = updates.jobTitle.trim().slice(0, 80);
    }
    if (updates.defaultWorkspaceId !== undefined) {
      payload.defaultWorkspaceId = updates.defaultWorkspaceId.trim().slice(0, 128);
    }

    await updateDoc(doc(db, 'users', uid), payload);
    if (auth.currentUser && auth.currentUser.uid === uid) {
      await updateAuthProfile(auth.currentUser, { displayName: cleanName });
    }
    const updated = await fetchUserProfile(uid);
    if (!updated) {
      throw new Error('Profile updated but could not be reloaded.');
    }
    return updated;
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, path);
  }
}
