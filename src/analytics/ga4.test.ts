import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  isAnalyticsAllowedPath,
  isValidGaMeasurementId,
  trackPublicPageView,
  trackVerifiedContactConversion,
} from './ga4';

describe('GA4 privacy and consent safeguards', () => {
  it('validates GA4 measurement ID format strictly', () => {
    assert.equal(isValidGaMeasurementId('G-ABCD123456'), true);
    assert.equal(isValidGaMeasurementId(''), false);
    assert.equal(isValidGaMeasurementId('UA-12345-1'), false);
    assert.equal(isValidGaMeasurementId('G-123'), false);
    assert.equal(isValidGaMeasurementId('G-BAD ID!'), false);
  });

  it('blocks private workspace, auth, share, invite, and VITTORE demo paths from analytics', () => {
    assert.equal(isAnalyticsAllowedPath('/'), true);
    assert.equal(isAnalyticsAllowedPath('/product'), true);
    assert.equal(isAnalyticsAllowedPath('/faq'), true);
    assert.equal(isAnalyticsAllowedPath('/privacy-policy'), true);
    assert.equal(isAnalyticsAllowedPath('/app'), false);
    assert.equal(isAnalyticsAllowedPath('/app/evidence'), false);
    assert.equal(isAnalyticsAllowedPath('/demo'), false);
    assert.equal(isAnalyticsAllowedPath('/demo/transactions'), false);
    assert.equal(isAnalyticsAllowedPath('/login'), false);
    assert.equal(isAnalyticsAllowedPath('/signup'), false);
    assert.equal(isAnalyticsAllowedPath('/share/abc/123'), false);
    assert.equal(isAnalyticsAllowedPath('/invite/accept'), false);
    assert.equal(isAnalyticsAllowedPath('/admin/settings'), false);
  });

  it('never fires page_view or conversion events without granted consent', () => {
    assert.equal(trackPublicPageView('/', 'unset', 'G-TEST123456'), false);
    assert.equal(trackPublicPageView('/', 'denied', 'G-TEST123456'), false);
    assert.equal(trackVerifiedContactConversion('unset', 'G-TEST123456'), false);
    assert.equal(trackVerifiedContactConversion('denied', 'G-TEST123456'), false);
  });

  it('never fires events when measurement ID is missing or invalid', () => {
    assert.equal(trackPublicPageView('/', 'granted', ''), false);
    assert.equal(trackVerifiedContactConversion('granted', 'invalid'), false);
  });
});
