# Local Development & Environment Variables

## Prerequisites
- **Node.js**: `24.x` (`engines.node` is `>=24.12.0 <25`; see `.nvmrc`)
- **Java 21+** *(optional, required only for local Firebase Firestore & Storage emulator tests)*
- **Firebase CLI** *(optional, for local emulator runs or deploying rules/indexes)*

## Quick Local Setup
1. **Install dependencies from lockfile**:
   ```bash
   npm ci
   ```
2. **Generate your persistent local `RATE_LIMIT_HMAC_SECRET`** (creates/updates gitignored `.env.local` using Node.js `crypto.randomBytes(32)` without printing secrets):
   ```bash
   npm run env:init-local
   ```
3. **Add owner-required server secrets to `.env.local`** *(only for features you want to exercise locally against live Google/Firebase services)*:
   - `GEMINI_API_KEY` — required only to call live Gemini AI endpoints (`/api/ai/*`).
   - `FIREBASE_SERVICE_ACCOUNT_JSON` — required only for live Admin SDK operations (server Evidence Vault gateway, server PII redaction, workspace invitations/shares, server AI membership checks) outside the Firebase Emulator.
4. **Validate resolved configuration (sanitized, never prints secrets)**:
   ```bash
   npm run config:check
   ```
5. **Start the dev server (`http://localhost:3000`)**:
   ```bash
   npm run dev
   ```

## Auto-Resolved vs. Owner-Required Variables
- **Auto-resolved from `firebase-applet-config.json`** (no manual copying needed):
  - `FIREBASE_PROJECT_ID` (`cohesive-listener-vt8c4`)
  - `FIREBASE_FIRESTORE_DATABASE_ID` (`ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d`)
  - `FIREBASE_STORAGE_BUCKET` (`cohesive-listener-vt8c4.firebasestorage.app`)
  - All Firebase client Web SDK keys (`src/services/firebase/firebase.ts`)
- **Auto-resolved URLs & CORS**:
  - `APP_URL` resolves automatically to `http://localhost:3000` (or `http://localhost:$PORT`) in development.
  - `ALLOWED_ORIGINS` allows `http://localhost:3000` and `http://127.0.0.1:3000` locally and excludes localhost in production.
- **Firebase App Check**:
  - `APP_CHECK_MODE` defaults to `off` locally and `VITE_FIREBASE_APP_CHECK_SITE_KEY` is optional in development. `APP_CHECK_MODE` is the single authoritative setting (`off` | `monitor` | `enforce`); avoid setting legacy `REQUIRE_APP_CHECK` alongside it.
- **Legacy Firebase Admin credentials**:
  - Separate `FIREBASE_CLIENT_EMAIL` and `FIREBASE_PRIVATE_KEY` variables remain supported for backward compatibility, though single-variable `FIREBASE_SERVICE_ACCOUNT_JSON` is preferred. Never prefix server credentials with `VITE_`.

## Verification Commands
```bash
npm run config:check          # Sanitized configuration validation report
npm run lint                  # TypeScript typecheck (tsc --noEmit)
npm run lint:rules            # ESLint on DRAFT_firestore.rules & firestore.rules
npm test                      # Discovers & runs all unit/security tests (node --test via tsx)
npm run test:rules:emulators  # Firebase Firestore & Storage Emulator tests (requires Java 21+)
npm run build                 # Production client (dist/) + server API bundle (server-dist/api.mjs)
npm start                     # Run production build locally
```

## Upload & Payload Caps
- Individual Evidence Vault files and AI extraction payloads are strictly capped at **4,200,000 bytes (4.2 MB)** raw (`5,600,000` Base64 chars, `6,000,000` bytes JSON request body) in `src/utils/evidenceSizePolicy.ts` to match Netlify's synchronous 6 MB buffered function limit.
