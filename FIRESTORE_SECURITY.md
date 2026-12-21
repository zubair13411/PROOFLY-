# PROOFLY Security, Authorization & Rules Audit

## Hardened Firestore Rules (`firestore.rules`, `DRAFT_firestore.rules`, `firebase-blueprint.json`)
- **Database Target**: Named Firestore Enterprise database `ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d` in Firebase project `cohesive-listener-vt8c4`.
- **Global Default Deny**: First rule in `firestore.rules` denies all unmatched reads and writes (`match /{document=**} { allow read, write: if false; }`).
- **PII Isolation**: `users/{uid}` is readable and writable strictly by `request.auth.uid == uid`; no `list` queries are permitted on `/users`.
- **Master Gate RBAC**: Subcollection checks read `workspaces/{workspaceId}/members/{request.auth.uid}` and verify `status == 'active'` plus active parent workspace (`status == 'active'`).
- **Least Privilege Matrix (`src/utils/permissions.ts`)**:
  - `viewer`: read-only (`workspace:read`, `transactions:read`, `evidence:read`).
  - `member`: `viewer` + create/update active transactions + upload/link/recheck evidence & manage checklists.
  - `manager`: `member` permissions + soft archive & restore transactions and evidence files.
  - `admin` / `owner`: `manager` permissions + workspace settings updates & member management.
- **Invitations & Share Links (`workspaces/{wid}/invitations/{id}`, `workspaces/{wid}/shareLinks/{id}`)**:
  - Enforces 64-character SHA-256 `tokenHash` formatting, email-bound single-document invitation acceptance (`existing().email == request.auth.token.email` + `getAfter` membership binding), atomic cross-document role/suspension sync, and `allow delete: if false` immutability across audit/business records.
  - External share verification does not query `workspaces` from unauthenticated browsers; shares resolve via `POST /api/public/share-verify` using timing-safe SHA-256 verification and atomic Firestore `useCount` transactions.
- **Evidence Vault & Integrity Rules (`workspaces/{wid}/evidence/{evId}`)**:
  - Original file attributes (`storagePath`, `fileSizeBytes`, `contentType`, `fileExtension`, `uploadedBy`, `uploadedAt`) are immutable after creation.
  - Once `sha256` is recorded, `sha256` and `hashCalculatedAt` are locked immutable; re-checks can only update `integrityStatus` (`hash_matches | hash_mismatch | unavailable`) and `lastIntegrityCheckAt == request.time`.
  - Transaction `evidenceCount` changes are restricted to single-step (`+1` / `-1`) updates synchronized with `transactions/{txId}/evidenceLinks/{evId}`.
  - Checklist items enforce `linkedEvidenceIds.size() > 0` before entering `completed` or `linked_pending_review`.
- **Server API Bridge (`src/server/expressApp.ts`, `netlify/functions/*`)**:
  - Verifies Firebase ID tokens via `firebase-admin/auth` (`verifyIdToken(token)`), and supports optional Firebase App Check attestation (`firebase-admin/app-check` via `X-Firebase-AppCheck` with gradual `off` -> `monitor` -> `enforce` rollout via `APP_CHECK_MODE`).
  - Enforces strict production CORS allowlisting (`isOriginAllowed`: excludes `localhost`/`127.0.0.1` in production, requires normalized HTTPS URLs, and isolates Netlify `CONTEXT` preview origins), distributed Firestore-backed rate limiting with HMAC-SHA256 identity hashing (`rateLimiterService.ts`, failing closed `503` without `RATE_LIMIT_HMAC_SECRET` or valid caller IP in production), and Zod schema validation.

## ESLint & Rule Verification
- Rules are linted with `@firebase/eslint-plugin-security-rules` (`npm run lint:rules`) across both `DRAFT_firestore.rules` and `firestore.rules` and verified structurally (`firestore.rules.test.ts`).
- Full runtime rules verification runs against the Firebase Emulator Suite via `npm run test:rules:emulators` (requires Java 21+ and Firebase CLI, automated in `.github/workflows/firestore-emulator-tests.yml`).
