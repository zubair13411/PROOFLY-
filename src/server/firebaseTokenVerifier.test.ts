import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import {
  hasApplicationDefaultCredentialsRuntime,
  hasAuthRevocationCredentials,
  hasFirestoreAdminCredentials,
  hasStorageAdminCredentials,
  isAdminPermissionDeniedError,
  verifyFirebaseBearerToken,
} from './firebaseTokenVerifier';

const ENV_KEYS = [
  'NODE_ENV',
  'FIRESTORE_EMULATOR_HOST',
  'FIREBASE_STORAGE_EMULATOR_HOST',
  'FIREBASE_AUTH_EMULATOR_HOST',
  'FIREBASE_CLIENT_EMAIL',
  'FIREBASE_PRIVATE_KEY',
  'GOOGLE_APPLICATION_CREDENTIALS',
  'K_SERVICE',
  'FUNCTION_TARGET',
  'GOOGLE_CLOUD_PROJECT',
  'GCP_PROJECT',
  'GCE_METADATA_HOST',
  'FIREBASE_PROJECT_ID',
  'FIREBASE_STORAGE_BUCKET',
] as const;

function withEnv(
  overrides: Partial<Record<(typeof ENV_KEYS)[number], string | undefined>>,
  fn: () => void
): void {
  const snapshot = new Map<string, string | undefined>();
  for (const key of ENV_KEYS) {
    snapshot.set(key, process.env[key]);
    delete process.env[key];
  }
  try {
    for (const [key, value] of Object.entries(overrides)) {
      if (value !== undefined) {
        process.env[key] = value;
      }
    }
    fn();
  } finally {
    for (const key of ENV_KEYS) {
      const prev = snapshot.get(key);
      if (prev === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = prev;
      }
    }
  }
}

describe('firebaseTokenVerifier credential gating and IAM error classification', () => {
  it('returns false on Starter Tier / K_SERVICE when no explicit Admin credentials are set', () => {
    withEnv(
      {
        NODE_ENV: 'development',
        K_SERVICE: 'proofly-preview',
        FIREBASE_PROJECT_ID: 'demo-project',
        FIREBASE_STORAGE_BUCKET: 'demo-project.firebasestorage.app',
      },
      () => {
        assert.equal(hasApplicationDefaultCredentialsRuntime(), true);
        assert.equal(hasFirestoreAdminCredentials(), false);
        assert.equal(hasStorageAdminCredentials(), false);
      }
    );
  });

  it('returns true when explicit GOOGLE_APPLICATION_CREDENTIALS or service account env vars are set', () => {
    withEnv(
      {
        NODE_ENV: 'production',
        GOOGLE_APPLICATION_CREDENTIALS: '/secrets/service-account.json',
        FIREBASE_PROJECT_ID: 'demo-project',
        FIREBASE_STORAGE_BUCKET: 'demo-project.firebasestorage.app',
      },
      () => {
        assert.equal(hasFirestoreAdminCredentials(), true);
        assert.equal(hasStorageAdminCredentials(), true);
      }
    );

    const { privateKey: ephemeralPem } = crypto.generateKeyPairSync('ed25519');
    const validSplitPem = ephemeralPem.export({ type: 'pkcs8', format: 'pem' }).toString();

    withEnv(
      {
        NODE_ENV: 'production',
        FIREBASE_CLIENT_EMAIL: 'svc@demo-project.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: validSplitPem,
        FIREBASE_PROJECT_ID: 'demo-project',
        FIREBASE_STORAGE_BUCKET: 'demo-project.firebasestorage.app',
      },
      () => {
        assert.equal(hasFirestoreAdminCredentials(), true);
        assert.equal(hasStorageAdminCredentials(), true);
      }
    );

    withEnv(
      {
        NODE_ENV: 'production',
        FIREBASE_CLIENT_EMAIL: 'svc@demo-project.iam.gserviceaccount.com',
        FIREBASE_PRIVATE_KEY: '---TEST-KEY---',
        FIREBASE_PROJECT_ID: 'demo-project',
        FIREBASE_STORAGE_BUCKET: 'demo-project.firebasestorage.app',
      },
      () => {
        assert.equal(hasFirestoreAdminCredentials(), false);
        assert.equal(hasStorageAdminCredentials(), false);
      }
    );
  });

  it('classifies Firestore/Storage IAM permission-denied errors accurately', () => {
    assert.equal(
      isAdminPermissionDeniedError({
        code: 7,
        message: '7 PERMISSION_DENIED: Missing or insufficient permissions.',
      }),
      true
    );
    assert.equal(isAdminPermissionDeniedError({ code: 'permission-denied' }), true);
    assert.equal(isAdminPermissionDeniedError({ code: 403 }), true);
    assert.equal(isAdminPermissionDeniedError({ response: { statusCode: 403 } }), true);
    assert.equal(
      isAdminPermissionDeniedError(
        new Error('Caller does not have storage.objects.create permission')
      ),
      true
    );
    assert.equal(
      isAdminPermissionDeniedError(new Error('Could not load the default credentials.')),
      true
    );
    assert.equal(isAdminPermissionDeniedError({ code: 404, message: 'Not found' }), false);
    assert.equal(isAdminPermissionDeniedError({ code: 412, message: 'Precondition failed' }), false);
    assert.equal(isAdminPermissionDeniedError(null), false);
  });

  it('gates Firebase ID token revocation checks on Admin credentials and fails closed when required without them', async () => {
    withEnv(
      {
        NODE_ENV: 'development',
        K_SERVICE: 'proofly-preview',
        FIREBASE_PROJECT_ID: 'demo-project',
      },
      () => {
        assert.equal(hasAuthRevocationCredentials(), false);
      }
    );

    withEnv(
      {
        NODE_ENV: 'production',
        GOOGLE_APPLICATION_CREDENTIALS: '/secrets/service-account.json',
        FIREBASE_PROJECT_ID: 'demo-project',
      },
      () => {
        assert.equal(hasAuthRevocationCredentials(), true);
      }
    );

    const prevEnv = process.env.NODE_ENV;
    const prevGac = process.env.GOOGLE_APPLICATION_CREDENTIALS;
    const prevEmail = process.env.FIREBASE_CLIENT_EMAIL;
    const prevKey = process.env.FIREBASE_PRIVATE_KEY;
    const prevJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    process.env.NODE_ENV = 'development';
    delete process.env.GOOGLE_APPLICATION_CREDENTIALS;
    delete process.env.FIREBASE_CLIENT_EMAIL;
    delete process.env.FIREBASE_PRIVATE_KEY;
    delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    try {
      await assert.rejects(
        () =>
          verifyFirebaseBearerToken('Bearer fake-valid-length-token-000000000000', {
            requireRevocationCheck: true,
          }),
        /REVOCATION_CHECK_UNAVAILABLE/
      );
    } finally {
      if (prevEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevEnv;
      if (prevGac !== undefined) process.env.GOOGLE_APPLICATION_CREDENTIALS = prevGac;
      if (prevEmail !== undefined) process.env.FIREBASE_CLIENT_EMAIL = prevEmail;
      if (prevKey !== undefined) process.env.FIREBASE_PRIVATE_KEY = prevKey;
      if (prevJson !== undefined) process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevJson;
    }
  });
});
