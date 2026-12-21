# PROOFLY — Production & Netlify Deployment Setup

This guide covers deploying PROOFLY cleanly on Netlify (target production domain: `https://prooflyyy.netlify.app`) with minimal manual environment configuration and zero secret exposure.

---

## 1. Auto-Resolved Settings (No Manual Entry Needed on Netlify)

PROOFLY automatically resolves the following non-secret settings at runtime:

| Setting | Source on Netlify | Value / Behavior |
|---|---|---|
| `FIREBASE_PROJECT_ID` | `firebase-applet-config.json` *(bundled via `netlify.toml`)* | `cohesive-listener-vt8c4` |
| `FIREBASE_FIRESTORE_DATABASE_ID` | `firebase-applet-config.json` | `ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d` |
| `FIREBASE_STORAGE_BUCKET` | `firebase-applet-config.json` | `cohesive-listener-vt8c4.firebasestorage.app` |
| `APP_URL` | Netlify `URL` (or `DEPLOY_PRIME_URL` in preview/branch deploys) | `https://prooflyyy.netlify.app` in production |
| `ALLOWED_ORIGINS` | Derived from verified Netlify `URL` (and preview origin only in preview contexts) | Strict HTTPS origin allowlist; no wildcards; `localhost` excluded |

> **Custom domain override**: Only set `APP_URL` and/or `ALLOWED_ORIGINS` in Netlify Dashboard if you attach an additional custom HTTPS domain beyond `https://prooflyyy.netlify.app`.

---

## 2. Owner-Required Environment Variables in Netlify Dashboard

Open **Netlify Site Configuration -> Environment variables** and configure these **server-only** variables (do **NOT** add a `VITE_` prefix to any secret):

1. **`RATE_LIMIT_HMAC_SECRET`** *(Required)*
   - Generate a persistent 32-byte (256-bit) secret locally on your machine (do not print it in shared logs):
     ```bash
     node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"
     ```
   - Store the same persistent value across production deploys so distributed rate-limit keys and share session grants remain consistent across serverless invocations. If unset or < 32 bytes, API rate limiting and production share grants fail closed with HTTP `503`.

2. **`FIREBASE_SERVICE_ACCOUNT_JSON`** *(Required for Admin SDK endpoints)*
   - In **Firebase Console -> Project Settings -> Service accounts -> Generate new private key**, download the service account JSON for project `cohesive-listener-vt8c4`.
   - Paste the JSON object directly into `FIREBASE_SERVICE_ACCOUNT_JSON` in Netlify Dashboard (scoped to Functions / Runtime).
   - Ensure the service account has access to Firestore (`roles/datastore.user`) and Storage (`roles/storage.objectAdmin`) on `cohesive-listener-vt8c4`.
   - *(Legacy `FIREBASE_CLIENT_EMAIL` + `FIREBASE_PRIVATE_KEY` remain supported if already provisioned, but `FIREBASE_SERVICE_ACCOUNT_JSON` is preferred.)*

3. **`GEMINI_API_KEY`** *(Required for `/api/ai/*` endpoints)*
   - Server-only Gemini API key. Never prefix with `VITE_`.
   - If omitted, core transaction, evidence, and admin routes continue working while `/api/ai/*` routes return HTTP `503`.

---

## 3. Firebase Console & App Check Rollout (`off` -> `monitor` -> `enforce`)

### A. Firebase Authentication Authorized Domains
In **Firebase Console -> Authentication -> Settings -> Authorized domains**, verify that your deployed origin is listed:
- `prooflyyy.netlify.app` *(and any custom domain)*

### B. Firebase App Check (Recommended Phased Rollout)
PROOFLY uses Firebase App Check with **reCAPTCHA v3** (`src/services/firebase/appCheck.ts` and `src/server/firebaseTokenVerifier.ts`).

1. **Before site key exists**:
   - Leave `VITE_FIREBASE_APP_CHECK_SITE_KEY` unset and `APP_CHECK_MODE="off"`.
   - PROOFLY never auto-enables `enforce` when `VITE_FIREBASE_APP_CHECK_SITE_KEY` is missing.
2. **Verify tokens safely (`monitor` mode)**:
   - Register your web app in **Firebase Console -> App Check** with **reCAPTCHA v3** (allowing `prooflyyy.netlify.app`).
   - Add `VITE_FIREBASE_APP_CHECK_SITE_KEY` (public reCAPTCHA v3 site key) in Netlify Dashboard and set `APP_CHECK_MODE="monitor"`.
   - Trigger a build/deploy on Netlify so Vite embeds the public site key into `dist/` and verify client requests attach `X-Firebase-AppCheck` headers without warnings in Netlify Function logs.
3. **Enforce (`enforce` mode)**:
   - Once verified in `monitor` mode, change `APP_CHECK_MODE="enforce"` in Netlify Dashboard.
   - `APP_CHECK_MODE` is the single authoritative setting (`off` | `monitor` | `enforce`). Do not set contradictory legacy `REQUIRE_APP_CHECK` flags alongside it.

---

## 4. Pre-Deployment Verification Checklist

Run locally before deploying:
```bash
npm ci
npm run config:check:prod   # Validates env readiness with strict production checks (requires prod env vars)
npm run lint
npm run lint:rules
npm test
npm run build
```

After deploying to Netlify, check sanitized readiness on:
`GET https://prooflyyy.netlify.app/api/health`
This returns boolean readiness flags and `APP_CHECK_MODE` status without exposing any credentials, secrets, or internal keys.
