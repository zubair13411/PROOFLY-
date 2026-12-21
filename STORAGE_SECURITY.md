# PROOFLY Firebase Storage Security (`storage.rules`)

## Firebase Project Configuration
- **Project ID**: `cohesive-listener-vt8c4`
- **Storage Bucket**: `cohesive-listener-vt8c4.firebasestorage.app`
- **Firestore Database ID**: `ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d`

## Security Rules Summary (`storage.rules`)
- **Zero Direct Client Access (Default Deny)**:
  - `match /workspaces/{workspaceId}/evidence/{evidenceId}/{fileName}` and `match /{allPaths=**}` both enforce `allow read, write: if false;`.
  - Why: Firebase Storage Rules' built-in `firestore.get()` helper only queries the `(default)` Firestore database and cannot read PROOFLY's named database (`ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d`). Blocking all direct browser Storage access prevents unverified or non-member reads/writes.
- **Server-Authorized File Gateway (`src/server/handlers/evidenceGateway.ts`, `netlify/functions/evidence-*.ts`)**:
  - All uploads (`POST /api/evidence/upload`), previews/downloads (`GET /api/evidence/file`), public share file transfers (`POST /api/public/share-file`), integrity re-checks (`POST /api/evidence/recheck-integrity`), and deletions (`DELETE` / `POST /api/evidence/delete`, `DELETE /api/evidence/file`) execute through Firebase Admin SDK after live membership, RBAC, and share-revocation validation against the named Firestore database.
- **Unified File Size & Content Enforcement (`src/utils/evidenceSizePolicy.ts`, `src/utils/evidenceValidation.ts`)**:
  - Individual evidence files and AI extraction payloads are strictly capped at **4,200,000 bytes (4.2 MB)** raw (`5,600,000` Base64 chars, `6,000,000` bytes JSON request body).
  - Both `/api/evidence/upload` and `/api/ai/extract` validate MIME/extension consistency and inspect binary magic bytes (`%PDF-`, PNG, JPEG, WebP, or NUL-free UTF-8 for TXT/CSV) before accepting or storing bytes.
  - Binary file responses set `X-Content-Type-Options: nosniff`, `Cache-Control: no-store`, and strict `Content-Security-Policy: default-src 'none'; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'`.

## Deployment Note
1. Deploy both Firestore and Storage rules via Firebase CLI when provisioning or updating rules:
   ```bash
   firebase deploy --only firestore,storage --project cohesive-listener-vt8c4
   ```
2. Verify Storage rules locally with the Firebase Emulator Suite (`npm run test:rules:storage` or `npm run test:rules:emulators`).
