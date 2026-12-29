import fs from 'node:fs';
import path from 'node:path';

export interface AppletConfigFile {
  projectId?: string;
  appId?: string;
  apiKey?: string;
  authDomain?: string;
  firestoreDatabaseId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  measurementId?: string;
  oAuthClientId?: string;
  recaptchaSiteKey?: string;
}

export type AppCheckEnforcementMode = 'off' | 'monitor' | 'enforce';

export type ConfigSettingClassification =
  | 'AUTO_RESOLVED'
  | 'OWNER_REQUIRED'
  | 'OPTIONAL'
  | 'INVALID';

export type FirebaseAdminCredentialMode =
  | 'service_account_json'
  | 'split_env_vars'
  | 'application_default_credentials'
  | 'emulator'
  | 'none';

export interface ValidatedServiceAccountCredential {
  projectId: string;
  clientEmail: string;
  privateKey: string;
}

export interface EnvResolutionOptions {
  appletConfig?: AppletConfigFile | null;
  appletConfigPath?: string;
}

export interface ConfigItemDiagnostic {
  key: string;
  status: ConfigSettingClassification;
  configured: boolean;
  requiredInProduction: boolean;
  secret: boolean;
  source: string;
  summary: string;
}

export interface SanitizedConfigHealth {
  environment: 'development' | 'production' | 'test';
  isProduction: boolean;
  isNetlify: boolean;
  firebaseProjectResolved: boolean;
  firestoreDatabaseResolved: boolean;
  storageBucketResolved: boolean;
  firebaseAdminConfigured: boolean;
  firebaseAdminMode: FirebaseAdminCredentialMode;
  geminiConfigured: boolean;
  rateLimitSecretConfigured: boolean;
  appUrlResolved: boolean;
  appCheckMode: AppCheckEnforcementMode;
  appCheckSiteKeyConfigured: boolean;
  productionReady: boolean;
  developmentReady: boolean;
  counts: {
    autoResolved: number;
    ownerRequired: number;
    optional: number;
    invalid: number;
  };
}

export interface ConfigValidationReport {
  environment: 'development' | 'production' | 'test';
  isProduction: boolean;
  isNetlify: boolean;
  netlifyContext: string | null;
  validForDevelopment: boolean;
  validForProduction: boolean;
  resolved: {
    firebaseProjectId: string | null;
    firestoreDatabaseId: string | null;
    firebaseStorageBucket: string | null;
    appUrl: string | null;
    allowedOrigins: string[];
    appCheckMode: AppCheckEnforcementMode;
    appCheckSiteKeyConfigured: boolean;
    geminiConfigured: boolean;
    rateLimitHmacConfigured: boolean;
    firebaseAdminCredentialMode: FirebaseAdminCredentialMode;
  };
  items: ConfigItemDiagnostic[];
  warnings: string[];
  errors: string[];
}

export const MIN_HMAC_SECRET_BYTES = 32;

const PLACEHOLDER_EXACT_VALUES = new Set([
  'MY_GEMINI_API_KEY',
  'YOUR_GEMINI_API_KEY',
  'MY_APP_URL',
  'YOUR_APP_URL',
  'MY_RATE_LIMIT_HMAC_SECRET',
  'YOUR_RATE_LIMIT_HMAC_SECRET',
  'MY_FIREBASE_CLIENT_EMAIL',
  'MY_FIREBASE_PRIVATE_KEY',
  'MY_FIREBASE_PROJECT_ID',
  'MY_FIREBASE_STORAGE_BUCKET',
  'REMIXED-PROJECT-ID',
  'CHANGEME',
  'REPLACE_ME',
  'TODO',
]);

export function isPlaceholderConfigValue(raw: string | undefined): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  const upper = trimmed.toUpperCase();
  if (PLACEHOLDER_EXACT_VALUES.has(upper)) {
    return true;
  }
  if (/^MY_[A-Z0-9_]+$/.test(upper) || /^YOUR_[A-Z0-9_]+$/.test(upper)) {
    return true;
  }
  if (/^<[^>]+>$/.test(trimmed)) {
    return true;
  }
  return false;
}

export function isLoopbackHost(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return (
    lower === 'localhost' ||
    lower === '127.0.0.1' ||
    lower === '::1' ||
    lower === '[::1]' ||
    lower === '0.0.0.0'
  );
}

export function isProductionEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const context = (env.CONTEXT || '').trim().toLowerCase();
  if (context === 'dev') {
    return env.NODE_ENV === 'production';
  }
  if (context === 'production' || context === 'deploy-preview' || context === 'branch-deploy') {
    return true;
  }
  return env.NODE_ENV === 'production' || env.NETLIFY === 'true';
}

export function isNetlifyEnvironment(env: NodeJS.ProcessEnv = process.env): boolean {
  const context = (env.CONTEXT || '').trim().toLowerCase();
  return (
    env.NETLIFY === 'true' ||
    context === 'production' ||
    context === 'deploy-preview' ||
    context === 'branch-deploy'
  );
}

export function isEmulatorActiveEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return Boolean(
    env.FIRESTORE_EMULATOR_HOST ||
      env.FIREBASE_STORAGE_EMULATOR_HOST ||
      env.FIREBASE_AUTH_EMULATOR_HOST ||
      env.NODE_ENV === 'test'
  );
}

export function normalizeStrictOrigin(
  rawUrl: string | undefined,
  options: { allowLocalHttp?: boolean } = {}
): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed === 'null' || trimmed.includes('*') || isPlaceholderConfigValue(trimmed)) {
    return null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.username || parsed.password) {
      return null;
    }
    if (parsed.search || parsed.hash) {
      return null;
    }
    if (parsed.pathname !== '/' && parsed.pathname !== '') {
      return null;
    }

    const local = isLoopbackHost(parsed.hostname);
    if (parsed.protocol === 'https:') {
      if (!options.allowLocalHttp && local) {
        return null;
      }
      return parsed.origin;
    }

    if (options.allowLocalHttp && parsed.protocol === 'http:' && local) {
      return parsed.origin;
    }

    return null;
  } catch {
    return null;
  }
}

export function readAppletConfigFile(options?: EnvResolutionOptions): AppletConfigFile {
  if (options && 'appletConfig' in options) {
    return options.appletConfig ?? {};
  }

  const candidatePaths = options?.appletConfigPath
    ? [options.appletConfigPath]
    : [
        path.resolve(process.cwd(), 'firebase-applet-config.json'),
        path.resolve(process.cwd(), '..', 'firebase-applet-config.json'),
      ];

  for (const candidate of candidatePaths) {
    if (fs.existsSync(candidate)) {
      try {
        const parsed = JSON.parse(fs.readFileSync(candidate, 'utf-8')) as unknown;
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          return parsed as AppletConfigFile;
        }
      } catch {
        return {};
      }
    }
  }

  return {};
}

export function resolveFirebaseProjectId(
  env: NodeJS.ProcessEnv = process.env,
  options?: EnvResolutionOptions
): { value: string; source: string; invalidReason?: string } {
  const explicit = (env.FIREBASE_PROJECT_ID || '').trim();
  if (explicit) {
    if (isPlaceholderConfigValue(explicit) || explicit === 'remixed-project-id' || !/^[a-z0-9-]{4,64}$/.test(explicit)) {
      return {
        value: '',
        source: 'env:FIREBASE_PROJECT_ID',
        invalidReason: 'FIREBASE_PROJECT_ID has an invalid format or placeholder value.',
      };
    }
    return { value: explicit, source: 'env:FIREBASE_PROJECT_ID' };
  }

  const viteProjectId = (env.VITE_FIREBASE_PROJECT_ID || '').trim();
  if (viteProjectId) {
    if (
      isPlaceholderConfigValue(viteProjectId) ||
      viteProjectId === 'remixed-project-id' ||
      !/^[a-z0-9-]{4,64}$/.test(viteProjectId)
    ) {
      return {
        value: '',
        source: 'env:VITE_FIREBASE_PROJECT_ID',
        invalidReason: 'VITE_FIREBASE_PROJECT_ID has an invalid format or placeholder value.',
      };
    }
    return { value: viteProjectId, source: 'env:VITE_FIREBASE_PROJECT_ID' };
  }

  const applet = readAppletConfigFile(options);
  const appletId = (applet.projectId || '').trim();
  if (appletId && appletId !== 'remixed-project-id') {
    return { value: appletId, source: 'firebase-applet-config.json' };
  }

  return { value: '', source: 'unset' };
}

export function resolveFirestoreDatabaseId(
  env: NodeJS.ProcessEnv = process.env,
  options?: EnvResolutionOptions
): { value: string; source: string; reliable: boolean; invalidReason?: string } {
  const candidates: Array<{ raw: string | undefined; source: string }> = [
    { raw: env.FIREBASE_FIRESTORE_DATABASE_ID, source: 'env:FIREBASE_FIRESTORE_DATABASE_ID' },
    { raw: env.FIREBASE_DATABASE_ID, source: 'env:FIREBASE_DATABASE_ID' },
    { raw: env.VITE_FIREBASE_FIRESTORE_DATABASE_ID, source: 'env:VITE_FIREBASE_FIRESTORE_DATABASE_ID' },
  ];

  for (const item of candidates) {
    const trimmed = (item.raw || '').trim();
    if (trimmed) {
      if (isPlaceholderConfigValue(trimmed) || /[\s/\\]/.test(trimmed)) {
        return {
          value: '',
          source: item.source,
          reliable: false,
          invalidReason: `${item.source.replace('env:', '')} contains invalid characters or a placeholder value.`,
        };
      }
      return { value: trimmed, source: item.source, reliable: true };
    }
  }

  const applet = readAppletConfigFile(options);
  const appletDb = (applet.firestoreDatabaseId || '').trim();
  if (appletDb) {
    return {
      value: appletDb,
      source: 'firebase-applet-config.json',
      reliable: true,
    };
  }

  return {
    value: '',
    source: 'unset',
    reliable: false,
  };
}

export function isValidStorageBucketFormat(bucket: string): boolean {
  const trimmed = bucket.trim();
  if (!trimmed || isPlaceholderConfigValue(trimmed)) return false;
  if (
    trimmed.includes('://') ||
    trimmed.includes('/') ||
    trimmed.includes('*') ||
    /\s/.test(trimmed)
  ) {
    return false;
  }
  return /^[a-z0-9][a-z0-9._-]{1,220}[a-z0-9]$/.test(trimmed) && trimmed.includes('.');
}

export function resolveStorageBucket(
  env: NodeJS.ProcessEnv = process.env,
  options?: EnvResolutionOptions
): { value: string; source: string; invalidReason?: string } {
  const projectRes = resolveFirebaseProjectId(env, options);
  const applet = readAppletConfigFile(options);
  const appletBucket = (applet.storageBucket || '').trim();
  const appletProjectId = (applet.projectId || '').trim();

  const candidates: Array<{ raw: string | undefined; source: string }> = [
    { raw: env.FIREBASE_STORAGE_BUCKET, source: 'env:FIREBASE_STORAGE_BUCKET' },
    { raw: env.VITE_FIREBASE_STORAGE_BUCKET, source: 'env:VITE_FIREBASE_STORAGE_BUCKET' },
  ];

  for (const candidate of candidates) {
    const trimmed = (candidate.raw || '').trim();
    if (!trimmed) continue;

    if (!isValidStorageBucketFormat(trimmed)) {
      return {
        value: '',
        source: candidate.source,
        invalidReason: `${candidate.source.replace('env:', '')} is malformed (use bucket name only without gs:// or slashes).`,
      };
    }

    if (
      projectRes.value &&
      (trimmed.endsWith('.firebasestorage.app') || trimmed.endsWith('.appspot.com'))
    ) {
      const prefix = trimmed.replace(/\.(?:firebasestorage\.app|appspot\.com)$/, '');
      if (prefix !== projectRes.value) {
        return {
          value: '',
          source: candidate.source,
          invalidReason: `${candidate.source.replace('env:', '')} targets a different Firebase project than resolved FIREBASE_PROJECT_ID.`,
        };
      }
    }

    if (
      appletBucket &&
      appletProjectId &&
      projectRes.value === appletProjectId &&
      trimmed !== appletBucket &&
      !trimmed.startsWith(`${appletProjectId}.`)
    ) {
      return {
        value: '',
        source: candidate.source,
        invalidReason: `${candidate.source.replace('env:', '')} does not match the configured storageBucket in firebase-applet-config.json.`,
      };
    }

    return { value: trimmed, source: candidate.source };
  }

  if (appletBucket) {
    if (!isValidStorageBucketFormat(appletBucket)) {
      return {
        value: '',
        source: 'firebase-applet-config.json',
        invalidReason: 'storageBucket in firebase-applet-config.json is malformed.',
      };
    }
    return { value: appletBucket, source: 'firebase-applet-config.json' };
  }

  return { value: '', source: 'unset' };
}

function isValidEmailSyntax(email: string): boolean {
  const trimmed = email.trim();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmed) && !isPlaceholderConfigValue(trimmed);
}

function normalizePrivateKeyPem(raw: string): string {
  return raw.replace(/\\n/g, '\n').trim();
}

function isValidPemPrivateKey(raw: string): boolean {
  if (!raw || isPlaceholderConfigValue(raw)) return false;
  const normalized = normalizePrivateKeyPem(raw);
  const hasPkcs8 =
    normalized.includes('-----BEGIN PRIVATE KEY-----') &&
    normalized.includes('-----END PRIVATE KEY-----');
  const hasRsa =
    normalized.includes('-----BEGIN RSA PRIVATE KEY-----') &&
    normalized.includes('-----END RSA PRIVATE KEY-----');
  return (hasPkcs8 || hasRsa) && normalized.length >= 64;
}

function escapeRawNewlinesInJsonStrings(input: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < input.length; i += 1) {
    const ch = input[i];
    if (escaped) {
      out += ch;
      escaped = false;
      continue;
    }
    if (ch === '\\' && inString) {
      out += ch;
      escaped = true;
      continue;
    }
    if (ch === '"') {
      inString = !inString;
      out += ch;
      continue;
    }
    if (inString && (ch === '\n' || ch === '\r')) {
      if (ch === '\r' && input[i + 1] === '\n') {
        i += 1;
      }
      out += '\\n';
      continue;
    }
    out += ch;
  }
  return out;
}

function tryParseServiceAccountJson(trimmed: string): { ok: true; value: unknown } | { ok: false } {
  const candidates: string[] = [trimmed];

  if (
    (trimmed.startsWith("'") && trimmed.endsWith("'")) ||
    (trimmed.startsWith('"') && trimmed.endsWith('"'))
  ) {
    const inner = trimmed.slice(1, -1).trim();
    if (inner) {
      candidates.push(inner);
    }
  }

  if (!trimmed.startsWith('{') && /^[A-Za-z0-9+/=_-]{32,}$/.test(trimmed)) {
    try {
      const normalizedB64 = trimmed.replace(/-/g, '+').replace(/_/g, '/');
      const decoded = Buffer.from(normalizedB64, 'base64').toString('utf8').trim();
      if (decoded.startsWith('{')) {
        candidates.push(decoded);
      }
    } catch {
      // Ignore non-base64 strings
    }
  }

  for (const candidate of candidates) {
    try {
      const parsed = JSON.parse(candidate) as unknown;
      if (typeof parsed === 'string') {
        try {
          return { ok: true, value: JSON.parse(parsed) as unknown };
        } catch {
          return { ok: true, value: parsed };
        }
      }
      return { ok: true, value: parsed };
    } catch {
      if (candidate.startsWith('{') && /[\r\n]/.test(candidate)) {
        try {
          const parsed = JSON.parse(escapeRawNewlinesInJsonStrings(candidate)) as unknown;
          return { ok: true, value: parsed };
        } catch {
          // Try remaining candidates
        }
      }
    }
  }

  return { ok: false };
}

export function parseFirebaseServiceAccountJson(
  rawJson: string | undefined,
  expectedProjectId?: string
):
  | { valid: true; credential: ValidatedServiceAccountCredential }
  | { valid: false; empty?: boolean; error: string } {
  const trimmed = (rawJson || '').trim();
  if (!trimmed) {
    return { valid: false, empty: true, error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not set.' };
  }
  if (isPlaceholderConfigValue(trimmed)) {
    return { valid: false, error: 'FIREBASE_SERVICE_ACCOUNT_JSON contains a placeholder value.' };
  }

  const parsedResult = tryParseServiceAccountJson(trimmed);
  if (!parsedResult.ok) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is not valid JSON.',
    };
  }
  const parsed = parsedResult.value;

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON must be a JSON object.',
    };
  }

  const record = parsed as Record<string, unknown>;
  const projectId = typeof record.project_id === 'string' ? record.project_id.trim() : '';
  const clientEmail = typeof record.client_email === 'string' ? record.client_email.trim() : '';
  const rawPrivateKey = typeof record.private_key === 'string' ? record.private_key : '';

  if (!projectId || isPlaceholderConfigValue(projectId)) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid project_id field.',
    };
  }

  if (expectedProjectId && projectId !== expectedProjectId) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON project_id does not match the resolved Firebase projectId.',
    };
  }

  if (!clientEmail || !isValidEmailSyntax(clientEmail)) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid client_email field.',
    };
  }

  if (!isValidPemPrivateKey(rawPrivateKey)) {
    return {
      valid: false,
      error: 'FIREBASE_SERVICE_ACCOUNT_JSON is missing a valid PEM private_key field.',
    };
  }

  return {
    valid: true,
    credential: {
      projectId,
      clientEmail,
      privateKey: normalizePrivateKeyPem(rawPrivateKey),
    },
  };
}

export function resolveFirebaseAdminCredential(
  env: NodeJS.ProcessEnv = process.env,
  expectedProjectId?: string
): {
  mode: FirebaseAdminCredentialMode;
  configured: boolean;
  credential: ValidatedServiceAccountCredential | null;
  source: string;
  invalidReason?: string;
} {
  const rawJson = (env.FIREBASE_SERVICE_ACCOUNT_JSON || '').trim();
  if (rawJson) {
    const parsed = parseFirebaseServiceAccountJson(rawJson, expectedProjectId);
    if (!parsed.valid) {
      return {
        mode: 'none',
        configured: false,
        credential: null,
        source: 'env:FIREBASE_SERVICE_ACCOUNT_JSON',
        invalidReason: parsed.error,
      };
    }
    return {
      mode: 'service_account_json',
      configured: true,
      credential: parsed.credential,
      source: 'env:FIREBASE_SERVICE_ACCOUNT_JSON',
    };
  }

  const clientEmail = (env.FIREBASE_CLIENT_EMAIL || '').trim();
  const privateKeyRaw = (env.FIREBASE_PRIVATE_KEY || '').trim();
  if (clientEmail || privateKeyRaw) {
    if (!clientEmail || !privateKeyRaw) {
      return {
        mode: 'none',
        configured: false,
        credential: null,
        source: 'env:FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY',
        invalidReason:
          'Both FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY must be set together (or use FIREBASE_SERVICE_ACCOUNT_JSON).',
      };
    }
    if (!isValidEmailSyntax(clientEmail)) {
      return {
        mode: 'none',
        configured: false,
        credential: null,
        source: 'env:FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY',
        invalidReason: 'FIREBASE_CLIENT_EMAIL is malformed or a placeholder value.',
      };
    }
    if (!isValidPemPrivateKey(privateKeyRaw)) {
      return {
        mode: 'none',
        configured: false,
        credential: null,
        source: 'env:FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY',
        invalidReason: 'FIREBASE_PRIVATE_KEY is malformed or missing PEM private key headers.',
      };
    }
    return {
      mode: 'split_env_vars',
      configured: true,
      credential: {
        projectId: expectedProjectId || '',
        clientEmail,
        privateKey: normalizePrivateKeyPem(privateKeyRaw),
      },
      source: 'env:FIREBASE_CLIENT_EMAIL+FIREBASE_PRIVATE_KEY',
    };
  }

  const adcPath = (env.GOOGLE_APPLICATION_CREDENTIALS || '').trim();
  if (adcPath && !isPlaceholderConfigValue(adcPath)) {
    return {
      mode: 'application_default_credentials',
      configured: true,
      credential: null,
      source: 'env:GOOGLE_APPLICATION_CREDENTIALS',
    };
  }

  if (isEmulatorActiveEnv(env)) {
    return {
      mode: 'emulator',
      configured: true,
      credential: null,
      source: 'firebase-emulator',
    };
  }

  return {
    mode: 'none',
    configured: false,
    credential: null,
    source: 'unset',
  };
}

export function resolveLocalDevAppUrl(env: NodeJS.ProcessEnv = process.env): string {
  const envPort = Number(env.PORT);
  const port = !Number.isNaN(envPort) && envPort > 0 && envPort !== 8080 ? envPort : 3000;
  return `http://localhost:${port}`;
}

export function resolveAppUrl(env: NodeJS.ProcessEnv = process.env): {
  appUrl: string | null;
  source: string;
  classification: ConfigSettingClassification;
  invalidReason?: string;
} {
  const isProd = isProductionEnvironment(env);
  const allowLocalHttp = !isProd;
  const netlifyContext = (env.CONTEXT || '').trim().toLowerCase();
  const isNetlifyPreview =
    netlifyContext === 'deploy-preview' || netlifyContext === 'branch-deploy';

  const explicitAppUrl = (env.APP_URL || '').trim();
  if (explicitAppUrl && !isPlaceholderConfigValue(explicitAppUrl)) {
    const normalized = normalizeStrictOrigin(explicitAppUrl, { allowLocalHttp });
    if (!normalized) {
      return {
        appUrl: null,
        source: 'env:APP_URL',
        classification: 'INVALID',
        invalidReason: isProd
          ? 'APP_URL must be a valid non-local https:// origin without paths, query strings, wildcards, or credentials.'
          : 'APP_URL must be a valid origin (https:// or http://localhost) without paths, query strings, wildcards, or credentials.',
      };
    }
    return {
      appUrl: normalized,
      source: 'env:APP_URL',
      classification: 'OPTIONAL',
    };
  }

  if (explicitAppUrl && isPlaceholderConfigValue(explicitAppUrl)) {
    return {
      appUrl: null,
      source: 'env:APP_URL',
      classification: 'INVALID',
      invalidReason: 'APP_URL is still set to a placeholder value.',
    };
  }

  if (isNetlifyPreview) {
    const previewCandidates: Array<{ raw: string | undefined; source: string }> = [
      { raw: env.DEPLOY_PRIME_URL, source: 'netlify:DEPLOY_PRIME_URL' },
      { raw: env.DEPLOY_URL, source: 'netlify:DEPLOY_URL' },
      { raw: env.URL, source: 'netlify:URL' },
    ];
    for (const candidate of previewCandidates) {
      const trimmed = (candidate.raw || '').trim();
      if (!trimmed) continue;
      const normalized = normalizeStrictOrigin(trimmed, { allowLocalHttp: false });
      if (normalized) {
        return {
          appUrl: normalized,
          source: candidate.source,
          classification: 'AUTO_RESOLVED',
        };
      }
      return {
        appUrl: null,
        source: candidate.source,
        classification: 'INVALID',
        invalidReason: `${candidate.source} is not a valid HTTPS origin.`,
      };
    }
  }

  const netlifyUrl = (env.URL || '').trim();
  if (netlifyUrl) {
    const normalized = normalizeStrictOrigin(netlifyUrl, { allowLocalHttp });
    if (normalized) {
      return {
        appUrl: normalized,
        source: 'netlify:URL',
        classification: 'AUTO_RESOLVED',
      };
    }
    return {
      appUrl: null,
      source: 'netlify:URL',
      classification: 'INVALID',
      invalidReason: 'URL environment variable is not a valid origin for this environment.',
    };
  }

  if (!isProd) {
    return {
      appUrl: resolveLocalDevAppUrl(env),
      source: 'local-default',
      classification: 'AUTO_RESOLVED',
    };
  }

  return {
    appUrl: null,
    source: 'unset',
    classification: 'OWNER_REQUIRED',
  };
}

export function resolveAllowedOrigins(env: NodeJS.ProcessEnv = process.env): {
  origins: string[];
  invalidEntries: string[];
  derivedFromNetlifyOrAppUrl: boolean;
} {
  const isProd = isProductionEnvironment(env);
  const allowLocalHttp = !isProd;
  const origins = new Set<string>();
  const invalidEntries: string[] = [];

  if (!isProd) {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }

  const netlifyContext = (env.CONTEXT || '').trim().toLowerCase();
  const isNetlifyPreviewContext =
    netlifyContext === 'deploy-preview' || netlifyContext === 'branch-deploy';

  const candidateUrls: Array<string | undefined> = [env.APP_URL, env.URL];
  if (isNetlifyPreviewContext) {
    candidateUrls.push(env.DEPLOY_PRIME_URL, env.DEPLOY_URL);
  } else if (!isProd && netlifyContext !== 'production') {
    candidateUrls.push(env.DEPLOY_PRIME_URL, env.DEPLOY_URL);
  }

  let derivedFromNetlifyOrAppUrl = false;
  for (const rawUrl of candidateUrls) {
    const clean = normalizeStrictOrigin(rawUrl, { allowLocalHttp });
    if (clean) {
      origins.add(clean);
      derivedFromNetlifyOrAppUrl = true;
    }
  }

  if (env.ALLOWED_ORIGINS) {
    for (const rawEntry of env.ALLOWED_ORIGINS.split(',')) {
      const trimmed = rawEntry.trim();
      if (!trimmed) continue;
      const clean = normalizeStrictOrigin(trimmed, { allowLocalHttp });
      if (clean) {
        origins.add(clean);
      } else {
        invalidEntries.push(trimmed);
      }
    }
  }

  return {
    origins: Array.from(origins),
    invalidEntries,
    derivedFromNetlifyOrAppUrl,
  };
}

export function resolveAppCheckConfig(env: NodeJS.ProcessEnv = process.env): {
  mode: AppCheckEnforcementMode;
  modeExplicit: boolean;
  modeInvalidReason?: string;
  requireAppCheckConflictReason?: string;
  siteKeyConfigured: boolean;
  siteKeyInvalidReason?: string;
} {
  const rawMode = (env.APP_CHECK_MODE || '').trim().toLowerCase();
  const rawRequire = (env.REQUIRE_APP_CHECK || '').trim().toLowerCase();
  const rawSiteKey = (env.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim();

  let siteKeyConfigured = false;
  let siteKeyInvalidReason: string | undefined;
  if (rawSiteKey) {
    if (isPlaceholderConfigValue(rawSiteKey) || /\s/.test(rawSiteKey) || rawSiteKey.length < 16) {
      siteKeyInvalidReason =
        'VITE_FIREBASE_APP_CHECK_SITE_KEY appears malformed or uses a placeholder value.';
    } else {
      siteKeyConfigured = true;
    }
  }

  let mode: AppCheckEnforcementMode = 'off';
  let modeInvalidReason: string | undefined;
  let modeExplicit = false;

  if (rawMode) {
    modeExplicit = true;
    if (rawMode === 'off' || rawMode === 'disabled' || rawMode === 'false') {
      mode = 'off';
    } else if (rawMode === 'monitor' || rawMode === 'log' || rawMode === 'audit') {
      mode = 'monitor';
    } else if (rawMode === 'enforce' || rawMode === 'required' || rawMode === 'true') {
      mode = 'enforce';
    } else {
      // Fail closed at runtime on unrecognized APP_CHECK_MODE values.
      mode = 'enforce';
      modeInvalidReason =
        'APP_CHECK_MODE must be one of: off, monitor, or enforce.';
    }
  } else if (rawRequire === 'true') {
    mode = 'enforce';
  } else {
    mode = 'off';
  }

  let requireAppCheckConflictReason: string | undefined;
  if (rawRequire) {
    if (rawRequire !== 'true' && rawRequire !== 'false') {
      requireAppCheckConflictReason =
        'REQUIRE_APP_CHECK is a legacy boolean alias and must be true or false if set; prefer APP_CHECK_MODE alone.';
    } else if (rawMode && !modeInvalidReason) {
      if (rawRequire === 'true' && (mode === 'off' || mode === 'monitor')) {
        requireAppCheckConflictReason =
          'Contradictory configuration: REQUIRE_APP_CHECK=true conflicts with APP_CHECK_MODE=' +
          mode +
          '. Remove REQUIRE_APP_CHECK and use APP_CHECK_MODE as the single authoritative setting.';
        // Never silently bypass a required production check on contradictory flags.
        mode = 'enforce';
      } else if (rawRequire === 'false' && mode === 'enforce') {
        requireAppCheckConflictReason =
          'Contradictory configuration: REQUIRE_APP_CHECK=false conflicts with APP_CHECK_MODE=enforce. Remove REQUIRE_APP_CHECK and use APP_CHECK_MODE alone.';
      }
    }
  }

  return {
    mode,
    modeExplicit,
    modeInvalidReason,
    requireAppCheckConflictReason,
    siteKeyConfigured,
    siteKeyInvalidReason,
  };
}

export function validateGeminiApiKeyConfig(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  invalidReason?: string;
} {
  const raw = (env.GEMINI_API_KEY || '').trim();
  if (!raw) {
    return { configured: false };
  }
  if (isPlaceholderConfigValue(raw) || /\s/.test(raw) || raw.length < 16) {
    return {
      configured: false,
      invalidReason: 'GEMINI_API_KEY is malformed or still set to a placeholder value.',
    };
  }
  return { configured: true };
}

export function validateRateLimitHmacSecretConfig(env: NodeJS.ProcessEnv = process.env): {
  configured: boolean;
  invalidReason?: string;
} {
  const raw = (env.RATE_LIMIT_HMAC_SECRET || '').trim();
  if (!raw) {
    return { configured: false };
  }
  if (isPlaceholderConfigValue(raw)) {
    return {
      configured: false,
      invalidReason: 'RATE_LIMIT_HMAC_SECRET is set to a placeholder value.',
    };
  }
  const byteLength = Buffer.byteLength(raw, 'utf8');
  if (byteLength < MIN_HMAC_SECRET_BYTES) {
    return {
      configured: false,
      invalidReason: `RATE_LIMIT_HMAC_SECRET must be at least ${MIN_HMAC_SECRET_BYTES} bytes (got ${byteLength}).`,
    };
  }
  return { configured: true };
}

export function validateServerConfiguration(
  env: NodeJS.ProcessEnv = process.env,
  options?: EnvResolutionOptions
): ConfigValidationReport {
  const isProd = isProductionEnvironment(env);
  const isNetlify = isNetlifyEnvironment(env);
  const netlifyContext = (env.CONTEXT || '').trim().toLowerCase() || null;
  const environment: 'development' | 'production' | 'test' =
    env.NODE_ENV === 'test' ? 'test' : isProd ? 'production' : 'development';

  const items: ConfigItemDiagnostic[] = [];
  const warnings: string[] = [];
  const errors: string[] = [];

  // 1. Firebase Public Config
  const projectRes = resolveFirebaseProjectId(env, options);
  if (projectRes.invalidReason) {
    items.push({
      key: 'FIREBASE_PROJECT_ID',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: projectRes.source,
      summary: projectRes.invalidReason,
    });
    errors.push(projectRes.invalidReason);
  } else if (projectRes.value) {
    items.push({
      key: 'FIREBASE_PROJECT_ID',
      status:
        projectRes.source === 'firebase-applet-config.json' ? 'AUTO_RESOLVED' : 'OPTIONAL',
      configured: true,
      requiredInProduction: true,
      secret: false,
      source: projectRes.source,
      summary:
        projectRes.source === 'firebase-applet-config.json'
          ? `Auto-resolved (${projectRes.value}) from firebase-applet-config.json.`
          : `Explicitly configured (${projectRes.value}) via ${projectRes.source}.`,
    });
  } else {
    items.push({
      key: 'FIREBASE_PROJECT_ID',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: 'unset',
      summary: 'Unable to resolve Firebase project ID from firebase-applet-config.json or environment.',
    });
    errors.push('FIREBASE_PROJECT_ID could not be resolved.');
  }

  const dbRes = resolveFirestoreDatabaseId(env, options);
  if (dbRes.invalidReason) {
    items.push({
      key: 'FIREBASE_FIRESTORE_DATABASE_ID',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: dbRes.source,
      summary: dbRes.invalidReason,
    });
    errors.push(dbRes.invalidReason);
  } else if (dbRes.reliable && dbRes.value) {
    items.push({
      key: 'FIREBASE_FIRESTORE_DATABASE_ID',
      status:
        dbRes.source === 'firebase-applet-config.json' ? 'AUTO_RESOLVED' : 'OPTIONAL',
      configured: true,
      requiredInProduction: true,
      secret: false,
      source: dbRes.source,
      summary:
        dbRes.source === 'firebase-applet-config.json'
          ? `Auto-resolved (${dbRes.value}) from firebase-applet-config.json.`
          : `Explicitly configured (${dbRes.value}).`,
    });
  } else {
    items.push({
      key: 'FIREBASE_FIRESTORE_DATABASE_ID',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: 'unset',
      summary:
        'Firestore database ID could not be reliably determined from firebase-applet-config.json or environment.',
    });
    if (isProd) {
      errors.push('FIREBASE_FIRESTORE_DATABASE_ID could not be reliably determined.');
    } else {
      warnings.push('FIREBASE_FIRESTORE_DATABASE_ID is not set in firebase-applet-config.json or environment.');
    }
  }

  const bucketRes = resolveStorageBucket(env, options);
  if (bucketRes.invalidReason) {
    items.push({
      key: 'FIREBASE_STORAGE_BUCKET',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: bucketRes.source,
      summary: bucketRes.invalidReason,
    });
    errors.push(bucketRes.invalidReason);
  } else if (bucketRes.value) {
    items.push({
      key: 'FIREBASE_STORAGE_BUCKET',
      status:
        bucketRes.source === 'firebase-applet-config.json' ? 'AUTO_RESOLVED' : 'OPTIONAL',
      configured: true,
      requiredInProduction: true,
      secret: false,
      source: bucketRes.source,
      summary:
        bucketRes.source === 'firebase-applet-config.json'
          ? `Auto-resolved (${bucketRes.value}) from firebase-applet-config.json.`
          : `Explicitly configured (${bucketRes.value}).`,
    });
  } else {
    const msg =
      'FIREBASE_STORAGE_BUCKET could not be resolved from environment variables or firebase-applet-config.json.';
    items.push({
      key: 'FIREBASE_STORAGE_BUCKET',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: 'unset',
      summary: msg,
    });
    errors.push(msg);
  }

  // 2. Firebase Admin Credentials
  const adminRes = resolveFirebaseAdminCredential(env, projectRes.value || undefined);
  if (adminRes.invalidReason) {
    items.push({
      key: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: adminRes.source,
      summary: adminRes.invalidReason,
    });
    errors.push(adminRes.invalidReason);
  } else if (adminRes.configured) {
    items.push({
      key: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      status: adminRes.mode === 'service_account_json' ? 'OWNER_REQUIRED' : 'OPTIONAL',
      configured: true,
      requiredInProduction: true,
      secret: true,
      source: adminRes.source,
      summary:
        adminRes.mode === 'service_account_json'
          ? 'Configured via FIREBASE_SERVICE_ACCOUNT_JSON.'
          : adminRes.mode === 'split_env_vars'
            ? 'Configured via legacy FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.'
            : adminRes.mode === 'emulator'
              ? 'Firebase emulator runtime active.'
              : 'Configured via GOOGLE_APPLICATION_CREDENTIALS.',
    });
  } else {
    const msg =
      'OWNER ACTION REQUIRED: Set FIREBASE_SERVICE_ACCOUNT_JSON (recommended) or FIREBASE_CLIENT_EMAIL + FIREBASE_PRIVATE_KEY for server Firestore & Storage Admin access.';
    items.push({
      key: 'FIREBASE_SERVICE_ACCOUNT_JSON',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: 'unset',
      summary: msg,
    });
    if (isProd) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  // 3. APP_URL
  const appUrlRes = resolveAppUrl(env);
  if (appUrlRes.classification === 'INVALID') {
    items.push({
      key: 'APP_URL',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: appUrlRes.source,
      summary: appUrlRes.invalidReason || 'APP_URL is invalid.',
    });
    errors.push(appUrlRes.invalidReason || 'APP_URL is invalid.');
  } else if (appUrlRes.appUrl) {
    items.push({
      key: 'APP_URL',
      status: appUrlRes.classification,
      configured: true,
      requiredInProduction: true,
      secret: false,
      source: appUrlRes.source,
      summary:
        appUrlRes.classification === 'AUTO_RESOLVED'
          ? `Auto-resolved (${appUrlRes.appUrl}) from ${appUrlRes.source}.`
          : `Configured custom override (${appUrlRes.appUrl}).`,
    });
  } else {
    const msg =
      'Production APP_URL could not be auto-resolved (Netlify URL unset). Set APP_URL in production.';
    items.push({
      key: 'APP_URL',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: 'unset',
      summary: msg,
    });
    errors.push(msg);
  }

  // 4. ALLOWED_ORIGINS
  const corsRes = resolveAllowedOrigins(env);
  if (corsRes.invalidEntries.length > 0) {
    const msg = `ALLOWED_ORIGINS contains ${corsRes.invalidEntries.length} rejected entry(s) (wildcards, paths, non-HTTPS, or local origins disallowed in this environment).`;
    items.push({
      key: 'ALLOWED_ORIGINS',
      status: 'INVALID',
      configured: false,
      requiredInProduction: false,
      secret: false,
      source: 'env:ALLOWED_ORIGINS',
      summary: msg,
    });
    errors.push(msg);
  } else if (env.ALLOWED_ORIGINS && env.ALLOWED_ORIGINS.trim()) {
    items.push({
      key: 'ALLOWED_ORIGINS',
      status: 'OPTIONAL',
      configured: true,
      requiredInProduction: false,
      secret: false,
      source: 'env:ALLOWED_ORIGINS',
      summary: `Configured (${corsRes.origins.length} total trusted origin(s)).`,
    });
  } else {
    items.push({
      key: 'ALLOWED_ORIGINS',
      status: 'AUTO_RESOLVED',
      configured: corsRes.origins.length > 0,
      requiredInProduction: false,
      secret: false,
      source: corsRes.derivedFromNetlifyOrAppUrl ? 'derived-from-site-url' : 'local-default',
      summary:
        corsRes.origins.length > 0
          ? `Auto-resolved (${corsRes.origins.join(', ')}) without wildcard CORS.`
          : 'No trusted origins resolved yet.',
    });
  }

  // 5. RATE_LIMIT_HMAC_SECRET
  const hmacRes = validateRateLimitHmacSecretConfig(env);
  if (hmacRes.invalidReason) {
    items.push({
      key: 'RATE_LIMIT_HMAC_SECRET',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: 'env:RATE_LIMIT_HMAC_SECRET',
      summary: hmacRes.invalidReason,
    });
    errors.push(hmacRes.invalidReason);
  } else if (hmacRes.configured) {
    items.push({
      key: 'RATE_LIMIT_HMAC_SECRET',
      status: 'OWNER_REQUIRED',
      configured: true,
      requiredInProduction: true,
      secret: true,
      source: 'env:RATE_LIMIT_HMAC_SECRET',
      summary: 'Configured (>= 32 bytes server HMAC secret).',
    });
  } else {
    const msg = isProd
      ? 'RATE_LIMIT_HMAC_SECRET is required in production (at least 32 bytes). Set a persistent random secret in Netlify Dashboard.'
      : 'RATE_LIMIT_HMAC_SECRET is not set locally. Run "npm run env:init-local" to generate a 32-byte secret in .env.local.';
    items.push({
      key: 'RATE_LIMIT_HMAC_SECRET',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: 'unset',
      summary: msg,
    });
    if (isProd) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  // 6. GEMINI_API_KEY
  const geminiRes = validateGeminiApiKeyConfig(env);
  if (geminiRes.invalidReason) {
    items.push({
      key: 'GEMINI_API_KEY',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: 'env:GEMINI_API_KEY',
      summary: geminiRes.invalidReason,
    });
    errors.push(geminiRes.invalidReason);
  } else if (geminiRes.configured) {
    items.push({
      key: 'GEMINI_API_KEY',
      status: 'OWNER_REQUIRED',
      configured: true,
      requiredInProduction: true,
      secret: true,
      source: 'env:GEMINI_API_KEY',
      summary: 'Configured via server-only GEMINI_API_KEY.',
    });
  } else {
    const msg = 'GEMINI_API_KEY is not configured; server-side Gemini AI endpoints will return 503 until set.';
    items.push({
      key: 'GEMINI_API_KEY',
      status: 'OWNER_REQUIRED',
      configured: false,
      requiredInProduction: true,
      secret: true,
      source: 'unset',
      summary: msg,
    });
    if (isProd) {
      errors.push(msg);
    } else {
      warnings.push(msg);
    }
  }

  // 7. Firebase App Check (SITE_KEY + APP_CHECK_MODE + legacy REQUIRE_APP_CHECK)
  const appCheckRes = resolveAppCheckConfig(env);
  if (appCheckRes.modeInvalidReason) {
    items.push({
      key: 'APP_CHECK_MODE',
      status: 'INVALID',
      configured: false,
      requiredInProduction: false,
      secret: false,
      source: 'env:APP_CHECK_MODE',
      summary: appCheckRes.modeInvalidReason,
    });
    errors.push(appCheckRes.modeInvalidReason);
  } else {
    items.push({
      key: 'APP_CHECK_MODE',
      status: appCheckRes.modeExplicit ? 'OPTIONAL' : 'AUTO_RESOLVED',
      configured: true,
      requiredInProduction: false,
      secret: false,
      source: appCheckRes.modeExplicit ? 'env:APP_CHECK_MODE' : 'default',
      summary: `App Check verification mode is '${appCheckRes.mode}'.`,
    });
  }

  if (appCheckRes.requireAppCheckConflictReason) {
    items.push({
      key: 'REQUIRE_APP_CHECK',
      status: 'INVALID',
      configured: false,
      requiredInProduction: false,
      secret: false,
      source: 'env:REQUIRE_APP_CHECK',
      summary: appCheckRes.requireAppCheckConflictReason,
    });
    errors.push(appCheckRes.requireAppCheckConflictReason);
  } else if (env.REQUIRE_APP_CHECK && env.REQUIRE_APP_CHECK.trim()) {
    items.push({
      key: 'REQUIRE_APP_CHECK',
      status: 'OPTIONAL',
      configured: true,
      requiredInProduction: false,
      secret: false,
      source: 'env:REQUIRE_APP_CHECK',
      summary: 'Legacy alias is set; prefer APP_CHECK_MODE as the single authoritative setting.',
    });
    warnings.push('REQUIRE_APP_CHECK is a legacy alias; prefer APP_CHECK_MODE alone.');
  }

  if (appCheckRes.siteKeyInvalidReason) {
    items.push({
      key: 'VITE_FIREBASE_APP_CHECK_SITE_KEY',
      status: 'INVALID',
      configured: false,
      requiredInProduction: appCheckRes.mode === 'enforce',
      secret: false,
      source: 'env:VITE_FIREBASE_APP_CHECK_SITE_KEY',
      summary: appCheckRes.siteKeyInvalidReason,
    });
    errors.push(appCheckRes.siteKeyInvalidReason);
  } else if (appCheckRes.mode === 'enforce' && !appCheckRes.siteKeyConfigured) {
    const msg =
      'APP_CHECK_MODE is enforce, but VITE_FIREBASE_APP_CHECK_SITE_KEY is missing. Browsers cannot mint App Check tokens.';
    items.push({
      key: 'VITE_FIREBASE_APP_CHECK_SITE_KEY',
      status: 'INVALID',
      configured: false,
      requiredInProduction: true,
      secret: false,
      source: 'unset',
      summary: msg,
    });
    errors.push(msg);
  } else if (appCheckRes.siteKeyConfigured) {
    items.push({
      key: 'VITE_FIREBASE_APP_CHECK_SITE_KEY',
      status: 'OPTIONAL',
      configured: true,
      requiredInProduction: false,
      secret: false,
      source: 'env:VITE_FIREBASE_APP_CHECK_SITE_KEY',
      summary: 'Configured reCAPTCHA v3 App Check site key.',
    });
    if (isProd && appCheckRes.mode === 'off') {
      warnings.push(
        'VITE_FIREBASE_APP_CHECK_SITE_KEY is configured while APP_CHECK_MODE=off; consider APP_CHECK_MODE=monitor first to verify tokens before enforce.'
      );
    }
  } else {
    items.push({
      key: 'VITE_FIREBASE_APP_CHECK_SITE_KEY',
      status: isProd ? 'OWNER_REQUIRED' : 'OPTIONAL',
      configured: false,
      requiredInProduction: false,
      secret: false,
      source: 'unset',
      summary: isProd
        ? 'Missing reCAPTCHA v3 App Check site key from Firebase Console -> App Check. Keep APP_CHECK_MODE=off or monitor until configured.'
        : 'Not set (App Check safely inactive in local development).',
    });
    if (isProd) {
      warnings.push(
        'VITE_FIREBASE_APP_CHECK_SITE_KEY is missing; App Check enforcement must remain disabled until a genuine site key is configured and verified in monitor mode.'
      );
    }
  }

  const hasInvalid = items.some((i) => i.status === 'INVALID');
  const missingProdRequired = items.some(
    (i) => i.requiredInProduction && !i.configured
  );

  return {
    environment,
    isProduction: isProd,
    isNetlify,
    netlifyContext,
    validForDevelopment: !hasInvalid && Boolean(projectRes.value) && Boolean(bucketRes.value),
    validForProduction: !hasInvalid && !missingProdRequired && Boolean(appUrlRes.appUrl),
    resolved: {
      firebaseProjectId: projectRes.value || null,
      firestoreDatabaseId: dbRes.value || null,
      firebaseStorageBucket: bucketRes.value || null,
      appUrl: appUrlRes.appUrl,
      allowedOrigins: corsRes.origins,
      appCheckMode: appCheckRes.mode,
      appCheckSiteKeyConfigured: appCheckRes.siteKeyConfigured,
      geminiConfigured: geminiRes.configured,
      rateLimitHmacConfigured: hmacRes.configured,
      firebaseAdminCredentialMode: adminRes.mode,
    },
    items,
    warnings,
    errors,
  };
}

export function getSanitizedConfigHealth(
  env: NodeJS.ProcessEnv = process.env,
  options?: EnvResolutionOptions
): SanitizedConfigHealth {
  const report = validateServerConfiguration(env, options);
  const counts = {
    autoResolved: 0,
    ownerRequired: 0,
    optional: 0,
    invalid: 0,
  };

  for (const item of report.items) {
    if (item.status === 'AUTO_RESOLVED') counts.autoResolved += 1;
    else if (item.status === 'OWNER_REQUIRED') counts.ownerRequired += 1;
    else if (item.status === 'OPTIONAL') counts.optional += 1;
    else counts.invalid += 1;
  }

  return {
    environment: report.environment,
    isProduction: report.isProduction,
    isNetlify: report.isNetlify,
    firebaseProjectResolved: Boolean(report.resolved.firebaseProjectId),
    firestoreDatabaseResolved: Boolean(report.resolved.firestoreDatabaseId),
    storageBucketResolved: Boolean(report.resolved.firebaseStorageBucket),
    firebaseAdminConfigured: report.resolved.firebaseAdminCredentialMode !== 'none',
    firebaseAdminMode: report.resolved.firebaseAdminCredentialMode,
    geminiConfigured: report.resolved.geminiConfigured,
    rateLimitSecretConfigured: report.resolved.rateLimitHmacConfigured,
    appUrlResolved: Boolean(report.resolved.appUrl),
    appCheckMode: report.resolved.appCheckMode,
    appCheckSiteKeyConfigured: report.resolved.appCheckSiteKeyConfigured,
    productionReady: report.validForProduction,
    developmentReady: report.validForDevelopment,
    counts,
  };
}

export function formatSanitizedConfigSummaryLines(
  report: ConfigValidationReport
): string[] {
  const lines: string[] = [
    `[PROOFLY Config] env=${report.environment} netlify=${report.isNetlify} context=${report.netlifyContext ?? 'none'} prodReady=${report.validForProduction}`,
  ];
  for (const item of report.items) {
    lines.push(
      `  - ${item.key}: ${item.status} (configured=${item.configured}, source=${item.source}) — ${item.summary}`
    );
  }
  if (report.warnings.length > 0) {
    for (const w of report.warnings) {
      lines.push(`  [WARN] ${w}`);
    }
  }
  if (report.errors.length > 0) {
    for (const e of report.errors) {
      lines.push(`  [ERROR] ${e}`);
    }
  }
  return lines;
}
