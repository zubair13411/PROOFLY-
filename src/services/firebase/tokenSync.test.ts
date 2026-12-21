import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ensureFreshVerifiedIdToken } from './tokenSync';

describe('ensureFreshVerifiedIdToken', () => {
  it('returns false without refreshing when user is null or emailVerified is false', async () => {
    assert.equal(await ensureFreshVerifiedIdToken(null), false);

    let refreshed = false;
    const unverifiedUser = {
      emailVerified: false,
      getIdTokenResult: async () => ({ claims: { email_verified: false } }),
      getIdToken: async (force?: boolean) => {
        if (force) refreshed = true;
        return 'tok';
      },
    };
    assert.equal(await ensureFreshVerifiedIdToken(unverifiedUser), false);
    assert.equal(refreshed, false);
  });

  it('skips forced token refresh when JWT claims already have email_verified === true', async () => {
    let forcedCount = 0;
    const syncedUser = {
      emailVerified: true,
      getIdTokenResult: async () => ({ claims: { email_verified: true } }),
      getIdToken: async (force?: boolean) => {
        if (force) forcedCount += 1;
        return 'fresh_tok';
      },
    };
    assert.equal(await ensureFreshVerifiedIdToken(syncedUser), false);
    assert.equal(forcedCount, 0);
  });

  it('forces getIdToken(true) when user.emailVerified is true but JWT claims still report email_verified !== true', async () => {
    const calls: Array<boolean | undefined> = [];
    const staleTokenUser = {
      emailVerified: true,
      getIdTokenResult: async () => ({ claims: { email_verified: false } }),
      getIdToken: async (force?: boolean) => {
        calls.push(force);
        return 'refreshed_tok';
      },
    };
    assert.equal(await ensureFreshVerifiedIdToken(staleTokenUser), true);
    assert.deepEqual(calls, [true]);
  });

  it('forces getIdToken(true) if getIdTokenResult rejects for an email-verified user', async () => {
    let forced = false;
    const user = {
      emailVerified: true,
      getIdTokenResult: async () => {
        throw new Error('token cache unavailable');
      },
      getIdToken: async (force?: boolean) => {
        forced = Boolean(force);
        return 'refreshed_tok';
      },
    };
    assert.equal(await ensureFreshVerifiedIdToken(user), true);
    assert.equal(forced, true);
  });
});
