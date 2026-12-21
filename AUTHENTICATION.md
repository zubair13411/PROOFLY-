# PROOFLY Authentication & Workspace Architecture

## Authentication (`src/context/AuthContext.tsx`, `src/services/firebase/authService.ts`)
- **Provider**: Firebase Authentication (`Google Sign-In` via `signInWithPopup` and `Email/Password` via `createUserWithEmailAndPassword` / `signInWithEmailAndPassword` / `sendPasswordResetEmail` / `sendEmailVerification`).
- **Note on Email/Password Provider**: Provisioning enables Google Sign-In by default. To enable Email/Password sign-ups and sign-ins in Firebase Console, open **Authentication -> Sign-in method -> Email/Password -> Enable**.
- **Email Verification Policy**: `firestore.rules` requires `request.auth.token.email_verified == true` for all workspace, profile, and transaction writes. Unverified users are routed to `/verify-email` via `ProtectedRoute`.
- **Open-Redirect Protection**: `sanitizeRedirectPath` in `src/utils/transactionValidation.ts` restricts post-login `?redirect=` parameters to internal paths.

## Multi-Tenant Workspace Model (`src/context/WorkspaceContext.tsx`)
- **Tenant Isolation**: All business records reside under `workspaces/{workspaceId}`.
- **Authoritative Membership**: `workspaces/{workspaceId}/members/{uid}` holds the canonical `role` (`owner | admin | manager | member | viewer`) and `status` (`active | invited | suspended`). Client-supplied roles or custom claims are never trusted.
- **User Membership Directory**: `users/{uid}/memberships/{workspaceId}` is written atomically inside the onboarding `writeBatch()` and enforced via `existsAfter()` / `getAfter()` in `firestore.rules`.
- **Onboarding (`/onboarding`)**: 5-step workspace provisioning wizard setting operator display name, business profile, ISO currency, timezone, transaction reference prefix, and human-review AI opt-in defaults.
