import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  normalizeOnboardingDraft,
  resolveVerifiedUserEmail,
  validateAndNormalizeWorkspaceCreation,
} from './workspaceValidation';
import type { OnboardingDraft } from '../types/workspace';

const DEFAULT_DRAFT: OnboardingDraft = {
  step: 1,
  displayName: 'Nadia Rahman',
  jobTitle: 'Founder',
  workspaceName: '',
  businessType: 'ecommerce',
  industry: '',
  country: 'United States',
  currency: 'USD',
  timezone: 'UTC',
  referencePrefix: 'TX',
  defaultTransactionCategory: 'physical_goods',
  aiAutoSuggestEnabled: false,
};

describe('workspaceValidation', () => {
  it('resolves verified user email from top-level email or providerData fallback', () => {
    assert.equal(resolveVerifiedUserEmail({ email: '  founder@proofly.test  ' }), 'founder@proofly.test');
    assert.equal(
      resolveVerifiedUserEmail({
        email: null,
        providerData: [{ email: null }, { email: ' backup@proofly.test ' }],
      }),
      'backup@proofly.test'
    );
    assert.equal(resolveVerifiedUserEmail({ email: '', providerData: [] }), '');
    assert.equal(resolveVerifiedUserEmail(null), '');
  });

  it('sanitizes corrupted or out-of-range onboarding drafts restored from sessionStorage', () => {
    const normalized = normalizeOnboardingDraft(
      {
        step: 99,
        businessType: 'invalid_type' as OnboardingDraft['businessType'],
        defaultTransactionCategory: 'bad_cat' as OnboardingDraft['defaultTransactionCategory'],
        timezone: 'X',
        currency: 'bad',
        workspaceName: 'Harbor Atelier',
        aiAutoSuggestEnabled: true,
      },
      DEFAULT_DRAFT
    );

    assert.equal(normalized.step, 5);
    assert.equal(normalized.businessType, 'ecommerce');
    assert.equal(normalized.defaultTransactionCategory, 'physical_goods');
    assert.equal(normalized.timezone, 'UTC');
    assert.equal(normalized.currency, 'USD');
    assert.equal(normalized.workspaceName, 'Harbor Atelier');
    assert.equal(normalized.aiAutoSuggestEnabled, true);
  });

  it('validates and normalizes valid workspace creation inputs matching firestore.rules blueprint', () => {
    const result = validateAndNormalizeWorkspaceCreation({
      uid: 'YxTaoIws34bheVWa1aABMmUXWCd2',
      email: ' founder@harbor.com ',
      displayName: 'Nadia Rahman',
      input: {
        name: '  Harbor Atelier LLC  ',
        businessType: 'clothing_brand',
        industry: '  Apparel & Retail  ',
        country: ' United States ',
        currency: 'usd',
        timezone: 'America/New_York',
        referencePrefix: 'hb-01',
        defaultTransactionCategory: 'physical_goods',
        aiAutoSuggestEnabled: true,
        displayName: ' Nadia R. ',
        jobTitle: ' Operations Lead ',
      },
    });

    assert.equal(result.uid, 'YxTaoIws34bheVWa1aABMmUXWCd2');
    assert.equal(result.email, 'founder@harbor.com');
    assert.equal(result.name, 'Harbor Atelier LLC');
    assert.equal(result.slug, 'harbor-atelier-llc');
    assert.equal(result.businessType, 'clothing_brand');
    assert.equal(result.industry, 'Apparel & Retail');
    assert.equal(result.country, 'United States');
    assert.equal(result.currency, 'USD');
    assert.equal(result.timezone, 'America/New_York');
    assert.equal(result.referencePrefix, 'HB01');
    assert.equal(result.defaultTransactionCategory, 'physical_goods');
    assert.equal(result.displayName, 'Nadia R.');
    assert.equal(result.jobTitle, 'Operations Lead');
  });

  it('rejects missing email, invalid uid, short country, or invalid businessType before Firestore write', () => {
    assert.throws(
      () =>
        validateAndNormalizeWorkspaceCreation({
          uid: 'YxTaoIws34bheVWa1aABMmUXWCd2',
          email: '',
          displayName: 'Owner',
          input: {
            name: 'Harbor Atelier',
            businessType: 'ecommerce',
            country: 'United States',
            currency: 'USD',
            timezone: 'UTC',
            referencePrefix: 'TX',
            defaultTransactionCategory: 'physical_goods',
            aiAutoSuggestEnabled: false,
          },
        }),
      /verified account email/i
    );

    assert.throws(
      () =>
        validateAndNormalizeWorkspaceCreation({
          uid: 'bad',
          email: 'owner@example.com',
          displayName: 'Owner',
          input: {
            name: 'Harbor Atelier',
            businessType: 'ecommerce',
            country: 'US',
            currency: 'USD',
            timezone: 'UTC',
            referencePrefix: 'TX',
            defaultTransactionCategory: 'physical_goods',
            aiAutoSuggestEnabled: false,
          },
        }),
      /Invalid authenticated user/i
    );

    assert.throws(
      () =>
        validateAndNormalizeWorkspaceCreation({
          uid: 'YxTaoIws34bheVWa1aABMmUXWCd2',
          email: 'owner@example.com',
          displayName: 'Owner',
          input: {
            name: 'Harbor Atelier',
            businessType: 'ecommerce',
            country: 'U',
            currency: 'USD',
            timezone: 'UTC',
            referencePrefix: 'TX',
            defaultTransactionCategory: 'physical_goods',
            aiAutoSuggestEnabled: false,
          },
        }),
      /Operating country/i
    );

    assert.throws(
      () =>
        validateAndNormalizeWorkspaceCreation({
          uid: 'YxTaoIws34bheVWa1aABMmUXWCd2',
          email: 'owner@example.com',
          displayName: 'Owner',
          input: {
            name: 'Harbor Atelier',
            businessType: 'bad_type' as OnboardingDraft['businessType'],
            country: 'US',
            currency: 'USD',
            timezone: 'UTC',
            referencePrefix: 'TX',
            defaultTransactionCategory: 'physical_goods',
            aiAutoSuggestEnabled: false,
          },
        }),
      /primary business model/i
    );
  });
});
