import { describe, it, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  ADMIN_UNAVAILABLE_TTL_MS,
  isAdminApiUnavailableCached,
  markAdminApiUnavailable,
  resetAdminAvailabilityCache,
} from './adminApiClient';

describe('adminApiClient unavailability cache', () => {
  beforeEach(() => {
    resetAdminAvailabilityCache();
  });

  it('defaults to available when no 503 has been recorded', () => {
    assert.equal(isAdminApiUnavailableCached(1000), false);
  });

  it('caches unavailability for the configured TTL and expires cleanly afterward', () => {
    const start = 10_000;
    markAdminApiUnavailable(ADMIN_UNAVAILABLE_TTL_MS, start);

    assert.equal(isAdminApiUnavailableCached(start + 1), true);
    assert.equal(isAdminApiUnavailableCached(start + ADMIN_UNAVAILABLE_TTL_MS - 1), true);
    assert.equal(isAdminApiUnavailableCached(start + ADMIN_UNAVAILABLE_TTL_MS), false);
  });

  it('resets immediately when resetAdminAvailabilityCache is called', () => {
    const start = 50_000;
    markAdminApiUnavailable(60_000, start);
    assert.equal(isAdminApiUnavailableCached(start + 100), true);

    resetAdminAvailabilityCache();
    assert.equal(isAdminApiUnavailableCached(start + 100), false);
  });
});
