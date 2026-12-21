import { after, before, beforeEach, describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';

const PROJECT_ID = 'cohesive-listener-vt8c4';
const BUCKET_URL = 'gs://cohesive-listener-vt8c4.firebasestorage.app';

let testEnv: RulesTestEnvironment;

async function clearStoragePrefix(
  ref: {
    listAll: () => Promise<{
      items: Array<{ delete: () => Promise<void> }>;
      prefixes: Array<any>;
    }>;
  }
): Promise<void> {
  const { items, prefixes } = await ref.listAll();
  await Promise.all([
    ...items.map((item) => item.delete()),
    ...prefixes.map((prefix) => clearStoragePrefix(prefix)),
  ]);
}

describe('Firebase Storage Emulator Security Rules (storage.rules)', () => {
  before(async () => {
    const rules = fs.readFileSync(path.resolve(process.cwd(), 'storage.rules'), 'utf8');
    testEnv = await initializeTestEnvironment({
      projectId: PROJECT_ID,
      storage: { rules },
    });
  });

  beforeEach(async () => {
    await testEnv.clearStorage();
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminStorage = ctx.storage(BUCKET_URL);
      await clearStoragePrefix(adminStorage.ref());
      await Promise.resolve(
        adminStorage
          .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
          .put(new TextEncoder().encode('%PDF-1.4 seeded alpha evidence'), {
            contentType: 'application/pdf',
          })
      );
      await Promise.resolve(
        adminStorage
          .ref('workspaces/ws_beta/evidence/ev_beta1/secret_beta.pdf')
          .put(new TextEncoder().encode('%PDF-1.4 seeded beta evidence'), {
            contentType: 'application/pdf',
          })
      );
    });
  });

  after(async () => {
    if (testEnv) {
      await testEnv.cleanup();
    }
  });

  it('denies direct client uploads for unauthenticated, authenticated own-workspace, cross-workspace, and arbitrary paths', async () => {
    const unauthStorage = testEnv.unauthenticatedContext().storage(BUCKET_URL);
    const ownerStorage = testEnv
      .authenticatedContext('user_owner1', {
        email: 'user_owner1@example.com',
        email_verified: true,
      })
      .storage(BUCKET_URL);
    const crossTenantStorage = testEnv
      .authenticatedContext('user_other1', {
        email: 'user_other1@example.com',
        email_verified: true,
      })
      .storage(BUCKET_URL);

    const sampleBytes = new TextEncoder().encode('%PDF-1.4 direct upload attempt');

    await assertFails(
      Promise.resolve(
        unauthStorage
          .ref('workspaces/ws_alpha/evidence/ev_unauth1/test.pdf')
          .put(sampleBytes, { contentType: 'application/pdf' })
      )
    );
    await assertFails(
      Promise.resolve(
        ownerStorage
          .ref('workspaces/ws_alpha/evidence/ev_owner1/test.pdf')
          .put(sampleBytes, { contentType: 'application/pdf' })
      )
    );
    await assertFails(
      Promise.resolve(
        crossTenantStorage
          .ref('workspaces/ws_alpha/evidence/ev_cross1/test.pdf')
          .put(sampleBytes, { contentType: 'application/pdf' })
      )
    );
    await assertFails(
      Promise.resolve(
        ownerStorage
          .ref('public/unscoped_upload.txt')
          .put(new TextEncoder().encode('arbitrary path'))
      )
    );
  });

  it('denies direct client reads, metadata access, download URLs, deletes, and listings across own and foreign workspace paths', async () => {
    const unauthStorage = testEnv.unauthenticatedContext().storage(BUCKET_URL);
    const memberStorage = testEnv
      .authenticatedContext('user_member1', {
        email: 'user_member1@example.com',
        email_verified: true,
      })
      .storage(BUCKET_URL);
    const crossTenantStorage = testEnv
      .authenticatedContext('user_other1', {
        email: 'user_other1@example.com',
        email_verified: true,
      })
      .storage(BUCKET_URL);

    await assertFails(
      unauthStorage
        .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
        .getMetadata()
    );
    await assertFails(
      memberStorage
        .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
        .getDownloadURL()
    );
    await assertFails(
      memberStorage
        .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
        .getMetadata()
    );
    await assertFails(
      memberStorage
        .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
        .delete()
    );
    await assertFails(
      crossTenantStorage
        .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
        .getDownloadURL()
    );
    await assertFails(
      memberStorage
        .ref('workspaces/ws_beta/evidence/ev_beta1/secret_beta.pdf')
        .getMetadata()
    );
    await assertFails(
      memberStorage.ref('workspaces/ws_alpha/evidence').listAll()
    );
  });

  it('preserves rules-disabled server Admin storage seeding/reading inside the Storage Emulator', async () => {
    await testEnv.withSecurityRulesDisabled(async (ctx) => {
      const adminStorage = ctx.storage(BUCKET_URL);
      const metadata = await assertSucceeds(
        adminStorage
          .ref('workspaces/ws_alpha/evidence/ev_alpha1/invoice_001.pdf')
          .getMetadata()
      );
      assert.equal(metadata.contentType, 'application/pdf');
      assert.equal(metadata.name, 'invoice_001.pdf');
    });
  });
});
