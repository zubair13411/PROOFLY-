import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import { auth } from '../services/firebase/firebase';
import {
  ensureVerifiedUserProfile,
  loginWithEmail,
  loginWithGoogle,
  logoutUser,
  reloadCurrentUser,
  requestPasswordReset,
  resendVerificationEmail,
  signupWithEmail,
  updateUserProfileDoc,
} from '../services/firebase/authService';
import type { AuthStatus, UserProfile } from '../types/auth';
import { clearRiskRadarCache } from '../services/intelligence/riskRadarCache';
import { clearDashboardSummaryCache } from '../services/transactions/dashboardCache';
import { useDemoMode } from '../demo/DemoModeContext';
import { getDemoActorForRole } from '../demo/fixtures/team';

interface AuthContextValue {
  status: AuthStatus;
  authReady: boolean;
  firebaseUser: User | null;
  userProfile: UserProfile | null;
  emailVerified: boolean;
  profileError: string | null;
  signInWithEmail: (email: string, password: string) => Promise<User>;
  signUpWithEmail: (fullName: string, email: string, password: string) => Promise<User>;
  signInWithGoogle: () => Promise<User>;
  logout: () => Promise<void>;
  sendPasswordReset: (email: string) => Promise<void>;
  resendVerification: () => Promise<void>;
  reloadSession: () => Promise<boolean>;
  updateProfile: (updates: { displayName: string; jobTitle?: string }) => Promise<UserProfile>;
  getIdToken: () => Promise<string | null>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const { isDemoMode, activeRole, exitDemo } = useDemoMode();
  const [status, setStatus] = useState<AuthStatus>('initializing');
  const [firebaseUser, setFirebaseUser] = useState<User | null>(null);
  const [userProfile, setUserProfile] = useState<UserProfile | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [profileError, setProfileError] = useState<string | null>(null);

  const syncProfileForUser = useCallback(async (user: User | null) => {
    if (!user) {
      setUserProfile(null);
      setEmailVerified(false);
      setProfileError(null);
      return;
    }

    setEmailVerified(Boolean(user.emailVerified));
    if (!user.emailVerified) {
      setUserProfile(null);
      setProfileError(null);
      return;
    }

    try {
      const profile = await ensureVerifiedUserProfile(user);
      setUserProfile(profile);
      setProfileError(null);
    } catch (err) {
      console.error('Failed to sync verified user profile:', err);
      setUserProfile(null);
      setProfileError(
        err instanceof Error ? err.message : 'Unable to load your account profile.'
      );
    }
  }, []);

  useEffect(() => {
    let previousUid: string | null = null;
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      const nextUid = user?.uid ?? null;
      if (previousUid && previousUid !== nextUid) {
        clearRiskRadarCache({ uid: previousUid });
        clearDashboardSummaryCache();
      }
      if (!user) {
        clearRiskRadarCache();
        clearDashboardSummaryCache();
      }
      previousUid = nextUid;

      setFirebaseUser(user);
      if (!user) {
        setUserProfile(null);
        setEmailVerified(false);
        setProfileError(null);
        setStatus('logged_out');
        return;
      }

      setEmailVerified(Boolean(user.emailVerified));
      // Unblock WorkspaceContext immediately so memberships fetch in parallel with profile sync.
      setStatus('authenticated');
      void syncProfileForUser(user);
    });

    return unsubscribe;
  }, [syncProfileForUser]);

  const signInWithEmailAction = useCallback(async (email: string, password: string) => {
    return loginWithEmail(email, password);
  }, []);

  const signUpWithEmailAction = useCallback(
    async (fullName: string, email: string, password: string) => {
      return signupWithEmail(fullName, email, password);
    },
    []
  );

  const signInWithGoogleAction = useCallback(async () => {
    return loginWithGoogle();
  }, []);

  const logoutAction = useCallback(async () => {
    if (isDemoMode) {
      exitDemo();
      return;
    }
    const activeUid = firebaseUser?.uid;
    await logoutUser();
    clearRiskRadarCache(activeUid ? { uid: activeUid } : undefined);
    clearRiskRadarCache();
    clearDashboardSummaryCache();
    setFirebaseUser(null);
    setUserProfile(null);
    setEmailVerified(false);
    setProfileError(null);
    setStatus('logged_out');
  }, [isDemoMode, exitDemo, firebaseUser?.uid]);

  const sendPasswordResetAction = useCallback(async (email: string) => {
    await requestPasswordReset(email);
  }, []);

  const resendVerificationAction = useCallback(async () => {
    if (!auth.currentUser) {
      throw new Error('Please sign in first to resend the verification email.');
    }
    await resendVerificationEmail(auth.currentUser);
  }, []);

  const reloadSessionAction = useCallback(async () => {
    const reloaded = await reloadCurrentUser();
    setFirebaseUser(reloaded);
    if (reloaded) {
      setEmailVerified(Boolean(reloaded.emailVerified));
      await syncProfileForUser(reloaded);
      return Boolean(reloaded.emailVerified);
    }
    return false;
  }, [syncProfileForUser]);

  const updateProfileAction = useCallback(
    async (updates: { displayName: string; jobTitle?: string }) => {
      if (isDemoMode) {
        const actor = getDemoActorForRole(activeRole);
        return {
          ...actor.userProfile,
          displayName: updates.displayName,
          jobTitle: updates.jobTitle ?? actor.userProfile.jobTitle,
          updatedAt: new Date().toISOString(),
        };
      }
      if (!firebaseUser) {
        throw new Error('Authentication required.');
      }
      const updated = await updateUserProfileDoc(firebaseUser.uid, updates);
      setUserProfile(updated);
      return updated;
    },
    [isDemoMode, activeRole, firebaseUser]
  );

  const getIdTokenAction = useCallback(async () => {
    if (isDemoMode) return null;
    if (!auth.currentUser) return null;
    return auth.currentUser.getIdToken();
  }, [isDemoMode]);

  const value = useMemo<AuthContextValue>(() => {
    if (isDemoMode) {
      const actor = getDemoActorForRole(activeRole);
      const demoUserStub = {
        uid: actor.uid,
        email: actor.email,
        displayName: actor.displayName,
        emailVerified: true,
        isAnonymous: false,
        getIdToken: async () => null,
      } as unknown as User;

      return {
        status: 'authenticated',
        authReady: true,
        firebaseUser: demoUserStub,
        userProfile: actor.userProfile,
        emailVerified: true,
        profileError: null,
        signInWithEmail: signInWithEmailAction,
        signUpWithEmail: signUpWithEmailAction,
        signInWithGoogle: signInWithGoogleAction,
        logout: logoutAction,
        sendPasswordReset: sendPasswordResetAction,
        resendVerification: resendVerificationAction,
        reloadSession: reloadSessionAction,
        updateProfile: updateProfileAction,
        getIdToken: getIdTokenAction,
      };
    }

    return {
      status,
      authReady: status !== 'initializing',
      firebaseUser,
      userProfile,
      emailVerified,
      profileError,
      signInWithEmail: signInWithEmailAction,
      signUpWithEmail: signUpWithEmailAction,
      signInWithGoogle: signInWithGoogleAction,
      logout: logoutAction,
      sendPasswordReset: sendPasswordResetAction,
      resendVerification: resendVerificationAction,
      reloadSession: reloadSessionAction,
      updateProfile: updateProfileAction,
      getIdToken: getIdTokenAction,
    };
  }, [
    isDemoMode,
    activeRole,
    status,
    firebaseUser,
    userProfile,
    emailVerified,
    profileError,
    signInWithEmailAction,
    signUpWithEmailAction,
    signInWithGoogleAction,
    logoutAction,
    sendPasswordResetAction,
    resendVerificationAction,
    reloadSessionAction,
    updateProfileAction,
    getIdTokenAction,
  ]);

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
};

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used inside AuthProvider');
  }
  return ctx;
}
