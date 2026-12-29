import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, it } from 'node:test';
import {
  formatSanitizedConfigSummaryLines,
  getSanitizedConfigHealth,
  parseFirebaseServiceAccountJson,
  resolveAllowedOrigins,
  resolveAppCheckConfig,
  resolveAppUrl,
  resolveFirebaseAdminCredential,
  resolveFirebaseProjectId,
  resolveFirestoreDatabaseId,
  resolveStorageBucket,
  validateServerConfiguration,
} from './envConfig';
import {
  getAdminStorageBucket,
  getAppCheckMode,
  hasFirestoreAdminCredentials,
  hasServiceAccountCredentials,
  hasStorageAdminCredentials,
} from './firebaseTokenVerifier';
import { handleHealthCheck } from './handlers/apiHandlers';
import { ensureLocalHmacSecret } from '../../scripts/setup-local-env.mjs';

const PEM_HEADER = ['-----BEGIN', 'PRIVATE', 'KEY-----'].join(' ');
const PEM_FOOTER = ['-----END', 'PRIVATE', 'KEY-----'].join(' ');
const FAKE_PEM_KEY = [
  PEM_HEADER,
  'MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtestonly00000',
  'testonlynotarealkey000000000000000000000000000000000000000000000',
  PEM_FOOTER,
].join('\\n');

describe('Centralized Environment Configuration & Validation', () => {
  it('auto-resolves Firebase projectId, firestoreDatabaseId, and exact storageBucket from firebase-applet-config.json', () => {
    const emptyEnv: NodeJS.ProcessEnv = {};
    const projectRes = resolveFirebaseProjectId(emptyEnv);
    const dbRes = resolveFirestoreDatabaseId(emptyEnv);
    const bucketRes = resolveStorageBucket(emptyEnv);

    assert.equal(projectRes.value, 'cohesive-listener-vt8c4');
    assert.equal(projectRes.source, 'firebase-applet-config.json');
    assert.equal(
      dbRes.value,
      'ai-studio-proofly-20060b5b-b2db-462d-8f3e-7a180c77a69d'
    );
    assert.equal(dbRes.reliable, true);
    assert.equal(bucketRes.value, 'cohesive-listener-vt8c4.firebasestorage.app');
    assert.equal(bucketRes.source, 'firebase-applet-config.json');
  });

  it('fails explicitly when storageBucket cannot be resolved instead of guessing, and rejects mismatched buckets', () => {
    const noBucketOpts = {
      appletConfig: {
        projectId: 'cohesive-listener-vt8c4',
        firestoreDatabaseId: 'db_1',
      },
    };
    const missingBucket = resolveStorageBucket({}, noBucketOpts);
    assert.equal(missingBucket.value, '');

    const report = validateServerConfiguration({}, noBucketOpts);
    const bucketItem = report.items.find((i) => i.key === 'FIREBASE_STORAGE_BUCKET');
    assert.equal(bucketItem?.status, 'INVALID');
    assert.equal(bucketItem?.configured, false);

    // Mismatched project bucket is rejected as INVALID
    const wrongBucket = resolveStorageBucket({
      FIREBASE_PROJECT_ID: 'cohesive-listener-vt8c4',
      FIREBASE_STORAGE_BUCKET: 'other-project.firebasestorage.app',
    });
    assert.equal(wrongBucket.value, '');
    assert.ok(wrongBucket.invalidReason);

    // Malformed gs:// prefix is rejected
    const gsPrefix = resolveStorageBucket({
      FIREBASE_PROJECT_ID: 'cohesive-listener-vt8c4',
      FIREBASE_STORAGE_BUCKET: 'gs://cohesive-listener-vt8c4.firebasestorage.app',
    });
    assert.equal(gsPrefix.value, '');
    assert.ok(gsPrefix.invalidReason);

    // Runtime getAdminStorageBucket fails explicitly if bucket is unresolvable
    const prevBucket = process.env.FIREBASE_STORAGE_BUCKET;
    const prevViteBucket = process.env.VITE_FIREBASE_STORAGE_BUCKET;
    const origCwd = process.cwd();
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofly-nobucket-'));
    try {
      delete process.env.FIREBASE_STORAGE_BUCKET;
      delete process.env.VITE_FIREBASE_STORAGE_BUCKET;
      process.chdir(tmpDir);
      assert.throws(
        () => getAdminStorageBucket(),
        /FIREBASE_STORAGE_BUCKET could not be resolved/
      );
    } finally {
      process.chdir(origCwd);
      fs.rmSync(tmpDir, { recursive: true, force: true });
      if (prevBucket !== undefined) process.env.FIREBASE_STORAGE_BUCKET = prevBucket;
      if (prevViteBucket !== undefined) process.env.VITE_FIREBASE_STORAGE_BUCKET = prevViteBucket;
    }
  });

  it('parses and validates single-variable FIREBASE_SERVICE_ACCOUNT_JSON without leaking secret contents', () => {
    const validJson = JSON.stringify({
      type: 'service_account',
      project_id: 'cohesive-listener-vt8c4',
      client_email: 'firebase-adminsdk@cohesive-listener-vt8c4.iam.gserviceaccount.com',
      private_key: FAKE_PEM_KEY,
    });

    const ok = parseFirebaseServiceAccountJson(validJson, 'cohesive-listener-vt8c4');
    assert.equal(ok.valid, true);
    if (ok.valid) {
      assert.equal(ok.credential.projectId, 'cohesive-listener-vt8c4');
      assert.equal(
        ok.credential.clientEmail,
        'firebase-adminsdk@cohesive-listener-vt8c4.iam.gserviceaccount.com'
      );
      assert.equal(ok.credential.privateKey.includes('\n'), true);
    }

    // Supports matching outer quotes, double-encoded JSON, base64-encoded JSON, and raw PEM newlines
    const singleQuoted = `'${validJson}'`;
    assert.equal(parseFirebaseServiceAccountJson(singleQuoted, 'cohesive-listener-vt8c4').valid, true);

    const doubleEncoded = JSON.stringify(validJson);
    assert.equal(parseFirebaseServiceAccountJson(doubleEncoded, 'cohesive-listener-vt8c4').valid, true);

    const base64Encoded = Buffer.from(validJson, 'utf8').toString('base64');
    assert.equal(parseFirebaseServiceAccountJson(base64Encoded, 'cohesive-listener-vt8c4').valid, true);

    const rawNewlineJson = `{
      "type": "service_account",
      "project_id": "cohesive-listener-vt8c4",
      "client_email": "firebase-adminsdk@cohesive-listener-vt8c4.iam.gserviceaccount.com",
      "private_key": "${PEM_HEADER}\nMIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQCtestonly00000\n${PEM_FOOTER}"
    }`;
    assert.equal(parseFirebaseServiceAccountJson(rawNewlineJson, 'cohesive-listener-vt8c4').valid, true);

    // Wrong project_id rejected
    const wrongProject = parseFirebaseServiceAccountJson(validJson, 'other-project-id');
    assert.equal(wrongProject.valid, false);

    // Malformed JSON or plain email strings rejected without leaking input string
    const badJson = parseFirebaseServiceAccountJson('{"private_key":"SECRET_SHOULD_NOT_LEAK"');
    assert.equal(badJson.valid, false);
    if (!badJson.valid) {
      assert.equal(badJson.error.includes('SECRET_SHOULD_NOT_LEAK'), false);
    }
    const emailInput = parseFirebaseServiceAccountJson('operator@example.com');
    assert.equal(emailInput.valid, false);
    if (!emailInput.valid) {
      assert.equal(emailInput.error.includes('operator@example.com'), false);
    }

    // Partial split credential pair rejected
    const partial = resolveFirebaseAdminCredential({
      FIREBASE_CLIENT_EMAIL: 'svc@cohesive-listener-vt8c4.iam.gserviceaccount.com',
    });
    assert.equal(partial.configured, false);
    assert.ok(partial.invalidReason);

    // Verifier helpers honor FIREBASE_SERVICE_ACCOUNT_JSON and fail closed when invalid
    const prevJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
    const prevNodeEnv = process.env.NODE_ENV;
    try {
      process.env.NODE_ENV = 'production';
      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = validJson;
      assert.equal(hasServiceAccountCredentials(), true);
      assert.equal(hasFirestoreAdminCredentials(), true);
      assert.equal(hasStorageAdminCredentials(), true);

      process.env.FIREBASE_SERVICE_ACCOUNT_JSON = '{"broken":true}';
      assert.equal(hasServiceAccountCredentials(), false);
      assert.equal(hasFirestoreAdminCredentials(), false);
    } finally {
      if (prevJson === undefined) delete process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
      else process.env.FIREBASE_SERVICE_ACCOUNT_JSON = prevJson;
      if (prevNodeEnv === undefined) delete process.env.NODE_ENV;
      else process.env.NODE_ENV = prevNodeEnv;
    }
  });

  it('resolves APP_URL and ALLOWED_ORIGINS cleanly across local dev, Netlify production, and deploy previews', () => {
    // 1. Local dev defaults to http://localhost:3000
    const localUrl = resolveAppUrl({ NODE_ENV: 'development' });
    assert.equal(localUrl.appUrl, 'http://localhost:3000');
    assert.equal(localUrl.classification, 'AUTO_RESOLVED');

    // 2. Netlify production auto-resolves primary domain from URL without inheriting localhost
    const prodEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      NETLIFY: 'true',
      CONTEXT: 'production',
      URL: 'https://prooflyyy.netlify.app/',
      DEPLOY_PRIME_URL: 'https://deploy-preview-12--prooflyyy.netlify.app',
    };
    const prodAppUrl = resolveAppUrl(prodEnv);
    assert.equal(prodAppUrl.appUrl, 'https://prooflyyy.netlify.app');
    assert.equal(prodAppUrl.classification, 'AUTO_RESOLVED');

    const prodOrigins = resolveAllowedOrigins(prodEnv);
    assert.deepEqual(prodOrigins.origins, ['https://prooflyyy.netlify.app']);

    // 3. Netlify deploy-preview resolves DEPLOY_PRIME_URL
    const previewEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      NETLIFY: 'true',
      CONTEXT: 'deploy-preview',
      URL: 'https://prooflyyy.netlify.app',
      DEPLOY_PRIME_URL: 'https://deploy-preview-12--prooflyyy.netlify.app/',
    };
    const previewAppUrl = resolveAppUrl(previewEnv);
    assert.equal(previewAppUrl.appUrl, 'https://deploy-preview-12--prooflyyy.netlify.app');
    assert.equal(previewAppUrl.classification, 'AUTO_RESOLVED');

    const previewOrigins = resolveAllowedOrigins(previewEnv);
    assert.deepEqual(previewOrigins.origins, [
      'https://prooflyyy.netlify.app',
      'https://deploy-preview-12--prooflyyy.netlify.app',
    ]);

    // 4. Rejects non-HTTPS or path-containing APP_URL in production
    const badProdUrl = resolveAppUrl({
      NODE_ENV: 'production',
      APP_URL: 'http://prooflyyy.netlify.app',
    });
    assert.equal(badProdUrl.classification, 'INVALID');
    assert.equal(badProdUrl.appUrl, null);
  });

  it('prevents contradictory App Check config and refuses to auto-enforce when site key is missing', () => {
    // Missing site key in production does NOT auto-enable enforcement
    const prodDefault = resolveAppCheckConfig({ NODE_ENV: 'production', NETLIFY: 'true' });
    assert.equal(prodDefault.mode, 'off');
    assert.equal(prodDefault.siteKeyConfigured, false);

    // Contradiction: APP_CHECK_MODE=off + REQUIRE_APP_CHECK=true is flagged INVALID and fails closed
    const conflict = resolveAppCheckConfig({
      APP_CHECK_MODE: 'off',
      REQUIRE_APP_CHECK: 'true',
    });
    assert.ok(conflict.requireAppCheckConflictReason);
    assert.equal(conflict.mode, 'enforce');
    assert.equal(
      getAppCheckMode({ APP_CHECK_MODE: 'off', REQUIRE_APP_CHECK: 'true' }),
      'enforce'
    );

    const conflictReport = validateServerConfiguration({
      APP_CHECK_MODE: 'off',
      REQUIRE_APP_CHECK: 'true',
    });
    assert.equal(
      conflictReport.items.find((i) => i.key === 'REQUIRE_APP_CHECK')?.status,
      'INVALID'
    );

    // APP_CHECK_MODE=enforce without VITE_FIREBASE_APP_CHECK_SITE_KEY is flagged INVALID
    const enforceMissingKey = validateServerConfiguration({
      NODE_ENV: 'production',
      APP_CHECK_MODE: 'enforce',
    });
    assert.equal(
      enforceMissingKey.items.find((i) => i.key === 'VITE_FIREBASE_APP_CHECK_SITE_KEY')?.status,
      'INVALID'
    );
    assert.equal(enforceMissingKey.validForProduction, false);
  });

  it('generates persistent 32-byte RATE_LIMIT_HMAC_SECRET locally via CSPRNG without overwriting existing valid secrets', () => {
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proofly-env-setup-'));
    const envLocalPath = path.join(tmpDir, '.env.local');
    try {
      const created = ensureLocalHmacSecret({ targetFile: envLocalPath });
      assert.equal(created.status, 'created');
      assert.equal(fs.existsSync(envLocalPath), true);

      const content1 = fs.readFileSync(envLocalPath, 'utf8');
      const match1 = content1.match(/RATE_LIMIT_HMAC_SECRET="([a-f0-9]+)"/);
      assert.ok(match1, 'Expected 64-char hex HMAC secret in .env.local');
      assert.equal(match1[1].length, 64);

      // Re-running leaves existing valid secret untouched
      const unchanged = ensureLocalHmacSecret({ targetFile: envLocalPath });
      assert.equal(unchanged.status, 'unchanged');
      const content2 = fs.readFileSync(envLocalPath, 'utf8');
      assert.equal(content2, content1);
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  it('never leaks actual secret values in validation reports, formatted logs, or /api/health', () => {
    const secretHmac = 'super-secret-hmac-value-never-leak-this-in-health-or-logs-001122';
    const secretGemini = ['AIza', 'FakeSecretGeminiKeyNeverLeakThis0011223344'].join('');
    const secretSaJson = JSON.stringify({
      type: 'service_account',
      project_id: 'cohesive-listener-vt8c4',
      client_email: 'secret-svc@cohesive-listener-vt8c4.iam.gserviceaccount.com',
      private_key: FAKE_PEM_KEY,
    });

    const prodEnv: NodeJS.ProcessEnv = {
      NODE_ENV: 'production',
      NETLIFY: 'true',
      CONTEXT: 'production',
      URL: 'https://prooflyyy.netlify.app',
      RATE_LIMIT_HMAC_SECRET: secretHmac,
      GEMINI_API_KEY: secretGemini,
      FIREBASE_SERVICE_ACCOUNT_JSON: secretSaJson,
      APP_CHECK_MODE: 'monitor',
      VITE_FIREBASE_APP_CHECK_SITE_KEY: '6LeTestPublicSiteKey1234567890',
    };

    const report = validateServerConfiguration(prodEnv);
    assert.equal(report.validForProduction, true);
    assert.equal(report.resolved.appUrl, 'https://prooflyyy.netlify.app');
    assert.equal(report.resolved.firebaseStorageBucket, 'cohesive-listener-vt8c4.firebasestorage.app');

    const serializedReport = JSON.stringify(report);
    const serializedHealth = JSON.stringify(getSanitizedConfigHealth(prodEnv));
    const formattedLogs = formatSanitizedConfigSummaryLines(report).join('\n');

    for (const haystack of [serializedReport, serializedHealth, formattedLogs]) {
      assert.equal(haystack.includes(secretHmac), false);
      assert.equal(haystack.includes(secretGemini), false);
      assert.equal(haystack.includes('MIIEvQIBADANBgkqhkiG9w0BAQE'), false);
      assert.equal(haystack.includes('secret-svc@'), false);
    }

    const healthResponse = handleHealthCheck();
    assert.equal(healthResponse.status, 200);
    assert.equal(healthResponse.body.ok, true);
    assert.ok(healthResponse.body.config && typeof healthResponse.body.config === 'object');
  });
});
