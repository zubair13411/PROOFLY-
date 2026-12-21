import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isStaleBundleError, shouldAttemptStaleReload } from './staleBundleRecovery';

function createMemoryStorage(): Pick<Storage, 'getItem' | 'setItem'> {
  const store = new Map<string, string>();
  return {
    getItem: (key) => store.get(key) ?? null,
    setItem: (key, value) => {
      store.set(key, value);
    },
  };
}

describe('staleBundleRecovery', () => {
  it('detects React duplicate-instance hook mismatches and outdated chunk errors', () => {
    assert.equal(
      isStaleBundleError(new TypeError("Cannot read properties of null (reading 'useState')")),
      true
    );
    assert.equal(
      isStaleBundleError(new TypeError("Cannot read properties of null (reading 'useCallback')")),
      true
    );
    assert.equal(
      isStaleBundleError(new TypeError("Cannot read properties of null (reading 'useRef')")),
      true
    );
    assert.equal(isStaleBundleError(new Error('Invalid hook call.')), true);
    assert.equal(
      isStaleBundleError(new Error('Failed to fetch dynamically imported module: /src/pages/app/RedactionPage.tsx')),
      true
    );
    assert.equal(isStaleBundleError(new Error('504 Outdated Optimize Dep')), true);
    assert.equal(isStaleBundleError(new Error('Missing or insufficient permissions.')), false);
    assert.equal(isStaleBundleError(null), false);
  });

  it('guards automatic reload with a cooldown window to prevent infinite loops', () => {
    const storage = createMemoryStorage();
    assert.equal(shouldAttemptStaleReload(storage, 1_000), true);
    assert.equal(shouldAttemptStaleReload(storage, 5_000), false);
    assert.equal(shouldAttemptStaleReload(storage, 15_999), false);
    assert.equal(shouldAttemptStaleReload(storage, 16_001), true);
    assert.equal(shouldAttemptStaleReload(null, 20_000), false);
  });
});
