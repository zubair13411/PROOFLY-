import { cert, getApp, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAppCheck } from 'firebase-admin/app-check';
import { getAuth, type DecodedIdToken } from 'firebase-admin/auth';
import { getFirestore, type Firestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';
import {
  isEmulatorActiveEnv,
  parseFirebaseServiceAccountJson,
  resolveAppCheckConfig,
  resolveFirebaseAdminCredential,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
  resolveStorageBucket,
  type AppCheckEnforcementMode,
} from './envConfig';

export type { AppCheckEnforcementMode };

function loadProjectId(): string {
  return resolveFirebaseProjectId().value;
}

export function loadFirestoreDatabaseId(): string {
  return resolveFirestoreDatabaseId().value || '(default)';
}

export function loadStorageBucket(): string {
  return resolveStorageBucket().value;
}

export function hasServiceAccountCredentials(): boolean {
  const projectId = loadProjectId();
  const resolved = resolveFirebaseAdminCredential(process.env, projectId || undefined);
  return resolved.mode === 'service_account_json' || resolved.mode === 'split_env_vars';
}

export function hasApplicationDefaultCredentialsRuntime(): boolean {
  return Boolean(
    process.env.GOOGLE_APPLICATION_CREDENTIALS ||
      process.env.K_SERVICE ||
      process.env.FUNCTION_TARGET ||
      process.env.GOOGLE_CLOUD_PROJECT ||
      process.env.GCP_PROJECT ||
      process.env.GCE_METADATA_HOST
  );
}

export function isAdminPermissionDeniedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const candidate = err as {
    code?: unknown;
    status?: unknown;
    statusCode?: unknown;
    message?: unknown;
    response?: { statusCode?: unknown };
  };
  if (
    candidate.code === 7 ||
    candidate.code === '7' ||
    candidate.code === 'permission-denied' ||
    candidate.code === 'PERMISSION_DENIED' ||
    candidate.code === 403 ||
    candidate.code === '403' ||
    candidate.status === 403 ||
    candidate.statusCode === 403 ||
    candidate.response?.statusCode === 403
  ) {
    return true;
  }
  const message = typeof candidate.message === 'string' ? candidate.message : '';
  return /\bPERMISSION_DENIED\b|permission denied|does not have .* permission|insufficient permission|Could not load the default credentials/i.test(
    message
  );
}

export function isEmulatorActive(): boolean {
  return isEmulatorActiveEnv(process.env);
}

export function hasFirestoreAdminCredentials(): boolean {
  const projectId = loadProjectId();
  if (!projectId) return false;
  if (isEmulatorActive()) return true;
  return hasServiceAccountCredentials() || Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
}

export function hasStorageAdminCredentials(): boolean {
  const projectId = loadProjectId();
  const bucket = loadStorageBucket();
  if (!projectId || !bucket) return false;
  if (isEmulatorActive()) return true;
  return hasServiceAccountCredentials() || Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS);
}

export function getAdminApp(): App {
  if (getApps().length > 0) {
    return getApp();
  }

  const projectRes = resolveFirebaseProjectId();
  if (projectRes.invalidReason) {
    throw new Error(projectRes.invalidReason);
  }
  const projectId = projectRes.value;
  if (!projectId) {
    throw new Error('Firebase projectId is not configured.');
  }

  const bucketRes = resolveStorageBucket();
  if (bucketRes.invalidReason) {
    throw new Error(bucketRes.invalidReason);
  }
  const storageBucket = bucketRes.value;

  const rawServiceAccountJson = (process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawServiceAccountJson) {
    const parsed = parseFirebaseServiceAccountJson(rawServiceAccountJson, projectId);
    if (!parsed.valid) {
      throw new Error(parsed.error);
    }
    return initializeApp({
      credential: cert({
        projectId: parsed.credential.projectId,
        clientEmail: parsed.credential.clientEmail,
        privateKey: parsed.credential.privateKey,
      }),
      projectId,
      ...(storageBucket ? { storageBucket } : {}),
    });
  }

  const adminCredRes = resolveFirebaseAdminCredential(process.env, projectId);
  if (adminCredRes.invalidReason && (process.env.FIREBASE_CLIENT_EMAIL || process.env.FIREBASE_PRIVATE_KEY)) {
    throw new Error(adminCredRes.invalidReason);
  }
  if (adminCredRes.mode === 'split_env_vars' && adminCredRes.credential) {
    return initializeApp({
      credential: cert({
        projectId,
        clientEmail: adminCredRes.credential.clientEmail,
        privateKey: adminCredRes.credential.privateKey,
      }),
      projectId,
      ...(storageBucket ? { storageBucket } : {}),
    });
  }

  // Project-scoped initialization: verifyIdToken(token) works without IAM; Firestore/Storage Admin requires credentials.
  return initializeApp({
    projectId,
    ...(storageBucket ? { storageBucket } : {}),
  });
}

export function getNamedAdminFirestore(): Firestore {
  const app = getAdminApp();
  const dbId = loadFirestoreDatabaseId();
  return dbId === '(default)' ? getFirestore(app) : getFirestore(app, dbId);
}

export function getAdminStorageBucket() {
  const bucketRes = resolveStorageBucket();
  if (bucketRes.invalidReason) {
    throw new Error(bucketRes.invalidReason);
  }
  const bucketName = bucketRes.value;
  if (!bucketName) {
    throw new Error(
      'FIREBASE_STORAGE_BUCKET could not be resolved from environment variables or firebase-applet-config.json.'
    );
  }
  if (!hasStorageAdminCredentials()) {
    throw new Error('Server Firebase Storage Admin credentials or bucket are not configured.');
  }
  const app = getAdminApp();
  return getStorage(app).bucket(bucketName);
}

export function hasAuthRevocationCredentials(): boolean {
  return (
    isEmulatorActive() ||
    hasServiceAccountCredentials() ||
    Boolean(process.env.GOOGLE_APPLICATION_CREDENTIALS)
  );
}

export interface VerifiedCaller {
  uid: string;
  email: string | null;
  emailVerified: boolean;
  revocationChecked?: boolean;
}

export interface VerifyBearerTokenOptions {
  requireRevocationCheck?: boolean;
  checkRevoked?: boolean;
}

export async function verifyFirebaseBearerToken(
  authHeader: string | undefined,
  options?: VerifyBearerTokenOptions
): Promise<VerifiedCaller> {
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    throw new Error('UNAUTHORIZED: Missing Bearer authorization header.');
  }
  const token = authHeader.slice('Bearer '.length).trim();
  if (!token || token.length < 20) {
    throw new Error('UNAUTHORIZED: Malformed Bearer token.');
  }

  const canCheckRevocation = hasAuthRevocationCredentials();
  const requireRevocation =
    Boolean(options?.requireRevocationCheck) ||
    process.env.AUTH_REQUIRE_REVOCATION_CHECK === 'true';

  if (requireRevocation && !canCheckRevocation) {
    throw new Error(
      'REVOCATION_CHECK_UNAVAILABLE: Server Firebase Admin credentials are required for token revocation checking.'
    );
  }

  const shouldCheckRevoked =
    options?.checkRevoked !== undefined ? options.checkRevoked : canCheckRevocation;

  const app = getAdminApp();
  let decoded: DecodedIdToken;
  try {
    decoded = await getAuth(app).verifyIdToken(token, shouldCheckRevoked);
  } catch (err) {
    const code =
      err && typeof err === 'object' && 'code' in err
        ? String((err as { code?: unknown }).code ?? '')
        : '';
    if (code === 'auth/id-token-revoked') {
      throw new Error('UNAUTHORIZED: Session token has been revoked. Please sign in again.');
    }
    if (code === 'auth/user-disabled') {
      throw new Error('UNAUTHORIZED: User account has been disabled.');
    }
    throw err;
  }

  return {
    uid: decoded.uid,
    email: decoded.email ?? null,
    emailVerified: Boolean(decoded.email_verified),
    revocationChecked: shouldCheckRevoked,
  };
}

export function getAppCheckMode(env: NodeJS.ProcessEnv = process.env): AppCheckEnforcementMode {
  return resolveAppCheckConfig(env).mode;
}

export interface VerifiedAppCheckClaims {
  appId: string;
}

export type AppCheckTokenVerifierFn = (token: string) => Promise<VerifiedAppCheckClaims>;

export async function verifyFirebaseAppCheckToken(
  token: string
): Promise<VerifiedAppCheckClaims> {
  const trimmed = token.trim();
  if (!trimmed || trimmed.length < 20 || /\s/.test(trimmed)) {
    throw new Error('APP_CHECK_INVALID: Malformed App Check token.');
  }
  const app = getAdminApp();
  const response = await getAppCheck(app).verifyToken(trimmed);
  return {
    appId: response.appId,
  };
}

export interface AppCheckEvaluationResult {
  allowed: boolean;
  mode: AppCheckEnforcementMode;
  verified: boolean;
  status?: 401 | 503;
  code?: 'APP_CHECK_REQUIRED' | 'APP_CHECK_INVALID' | 'APP_CHECK_UNAVAILABLE';
  error?: string;
}

export async function evaluateAppCheckRequest(options: {
  appCheckHeader: string | undefined;
  routeKey: string;
  env?: NodeJS.ProcessEnv;
  verifyToken?: AppCheckTokenVerifierFn;
}): Promise<AppCheckEvaluationResult> {
  const mode = getAppCheckMode(options.env);
  if (mode === 'off') {
    return { allowed: true, mode, verified: false };
  }

  // Keep /api/health callable for uptime monitors while still isolating it from data/mutations.
  if (options.routeKey === '/api/health') {
    return { allowed: true, mode, verified: false };
  }

  const rawToken = typeof options.appCheckHeader === 'string' ? options.appCheckHeader.trim() : '';
  if (!rawToken) {
    if (mode === 'monitor') {
      console.warn(`[AppCheck:monitor] Missing X-Firebase-AppCheck header for ${options.routeKey}`);
      return { allowed: true, mode, verified: false };
    }
    return {
      allowed: false,
      mode,
      verified: false,
      status: 401,
      code: 'APP_CHECK_REQUIRED',
      error: 'App Check verification required.',
    };
  }

  const verifier = options.verifyToken ?? verifyFirebaseAppCheckToken;
  try {
    await verifier(rawToken);
    return { allowed: true, mode, verified: true };
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isConfigMissing =
      message.includes('projectId is not configured') ||
      message.includes('APP_CHECK_UNAVAILABLE');

    if (mode === 'monitor') {
      console.warn(`[AppCheck:monitor] Invalid App Check token for ${options.routeKey}`);
      return { allowed: true, mode, verified: false };
    }

    if (isConfigMissing) {
      return {
        allowed: false,
        mode,
        verified: false,
        status: 503,
        code: 'APP_CHECK_UNAVAILABLE',
        error: 'App Check verification service is unavailable.',
      };
    }

    return {
      allowed: false,
      mode,
      verified: false,
      status: 401,
      code: 'APP_CHECK_INVALID',
      error: 'Invalid or expired App Check token.',
    };
  }
}

