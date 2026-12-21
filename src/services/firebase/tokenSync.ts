export interface VerifiedTokenUserLike {
  emailVerified: boolean;
  getIdTokenResult: () => Promise<{ claims?: Record<string, unknown> }>;
  getIdToken: (forceRefresh?: boolean) => Promise<string>;
}

/**
 * Ensures the active Firebase ID token carries `email_verified: true` in its JWT claims.
 * Calling `user.reload()` updates `user.emailVerified` on the client object without
 * minting a fresh JWT, which otherwise causes Firestore rules (`request.auth.token.email_verified == true`)
 * to reject immediate writes with PERMISSION_DENIED.
 */
export async function ensureFreshVerifiedIdToken(
  user: VerifiedTokenUserLike | null | undefined
): Promise<boolean> {
  if (!user || !user.emailVerified) {
    return false;
  }

  try {
    const tokenResult = await user.getIdTokenResult();
    if (tokenResult?.claims?.email_verified === true) {
      return false;
    }
  } catch {
    // Fall through to forced refresh when cached token inspection fails.
  }

  await user.getIdToken(true);
  return true;
}
