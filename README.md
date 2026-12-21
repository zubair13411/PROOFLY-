# PROOFLY — Transaction Evidence, Dispute Readiness & Audit Vault

PROOFLY is a multi-tenant web application for managing commercial transactions, cryptographic evidence vaults, customer complaint workflows, proof checklists, verifiable evidence manifests, PII redaction workflows, risk analytics, and operational deadline monitoring.

## Core Capabilities (Features A–J)
- **Workspace & RBAC Architecture**: Multi-tenant workspaces (`owner`, `admin`, `manager`, `member`, `viewer`) enforced by Firestore security rules and server-side RBAC checks.
- **Transactions Ledger & Lifecycle Monitoring (Feature J)**: Internal operational aging (`Normal` 0–6 days, `Warning` 7–13 days, `Overdue` 14+ days), dispute transition timestamps, desktop/mobile ledger views, checklists, and workspace notifications.
- **Cryptographic Evidence Vault & Server Gateway**: SHA-256 file integrity verification, Merkle manifest generation/comparison/proofs/export, PII redaction scanning & review, and offline validation helpers.
- **Gemini AI Assistants**: Server-side document extraction, cross-evidence consistency checks, transaction summaries, complaint triage, and evidence search powered by `@google/genai` (`gemini-3.5-flash-lite`) with strict input/output Zod validation.
- **External Evidence Sharing & Audit Logs**: Fragment-based share tokens (`#token=`), atomic `maxUses` enforcement, expiry/revocation controls, and immutable audit trails.
- **Risk Radar & Reporting (Feature I)**: Transaction risk radar, composite-indexed Firestore reporting queries, and sanitized CSV/PDF exports.

## Architecture & Identifiers
- **Frontend**: React 19, TypeScript, Vite 8, Tailwind CSS v4, React Router v7
- **Backend / Serverless Parity**: Express (`server.ts` / `src/server/expressApp.ts`) for Node hosts and 46 Netlify Functions (`netlify/functions/*`, `netlify.toml`) sharing unified handlers in `src/server/handlers/`
- **Firebase Project ID**: `cohesive-listener-vt8c4`
- **Firestore Database ID**: `ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d`
- **Storage Bucket**: `cohesive-listener-vt8c4.firebasestorage.app` *(auto-resolved from `firebase-applet-config.json`)*

## Quick Start
1. **Install dependencies**:
   ```bash
   npm ci
   ```
2. **Generate local HMAC secret** (writes a 32-byte random secret into gitignored `.env.local` without printing it):
   ```bash
   npm run env:init-local
   ```
3. **Add owner-required server secrets in `.env.local`** *(if testing live AI or Admin SDK routes locally)*:
   - `GEMINI_API_KEY`
   - `FIREBASE_SERVICE_ACCOUNT_JSON` *(single-variable service account JSON; legacy `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` also supported)*
4. **Verify configuration & run local dev server** (`http://localhost:3000`):
   ```bash
   npm run config:check
   npm run dev
   ```

## Verification Commands
```bash
npm run config:check          # Sanitized configuration validation report
npm run config:check:prod     # Strict production readiness validation
npm run lint                  # TypeScript typecheck (tsc --noEmit)
npm run lint:rules            # ESLint on DRAFT_firestore.rules & firestore.rules
npm test                      # Discovers & runs all unit/security tests (node --test via tsx)
npm run build                 # Cross-platform build: Vite client (dist/) + esbuild server (server-dist/api.mjs)
npm run test:rules:emulators  # Firebase Firestore & Storage Emulator tests (requires Java 21+)
```

## Netlify Deployment & App Check Notes
- Build command: `npm run build` via `scripts/build.mjs` (`publish = "dist"`, `functions = "netlify/functions"`). The standalone Node Express API bundle is written to `server-dist/api.mjs` outside `dist/`.
- `netlify.toml` bundles `firebase-applet-config.json`, maps all 46 `/api/*` endpoints to `/.netlify/functions/*`, sets strict CSP and security headers, and enforces `Cache-Control: no-store` on API routes.
- **Deployment-aware URL & CORS resolution**: `APP_URL` and `ALLOWED_ORIGINS` resolve automatically from Netlify's `URL` (and `DEPLOY_PRIME_URL` / `DEPLOY_URL` strictly in `deploy-preview` / `branch-deploy` contexts), excluding `localhost` in production and rejecting wildcards.
- Upload & AI extraction limits are standardized to **4,200,000 bytes (4.2 MB)** raw (`5,600,000` Base64 chars, `6,000,000` bytes JSON) to stay within Netlify's synchronous 6 MB buffered function limit.
- **Optional Firebase App Check**: Set `VITE_FIREBASE_APP_CHECK_SITE_KEY` (reCAPTCHA v3 public key from Firebase Console -> App Check) and roll out server verification via `APP_CHECK_MODE=monitor` before switching to `APP_CHECK_MODE=enforce`. See [Production Setup Guide](./PRODUCTION_SETUP.md).

## Security & Operations Documentation
- [Local Development & Env Vars](./LOCAL_DEVELOPMENT.md)
- [Production & Netlify Deployment Setup](./PRODUCTION_SETUP.md)
- [Firestore Security & Rules](./FIRESTORE_SECURITY.md)
- [Firebase Storage Gateway Security](./STORAGE_SECURITY.md)
- [Security Audit Walkthrough](./walkthrough.md)
