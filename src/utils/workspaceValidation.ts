import type {
  BusinessType,
  CreateWorkspaceInput,
  OnboardingDraft,
  TransactionCategory,
} from '../types/workspace';
import { isValidCurrencyCode } from './money';
import { BLUEPRINT_LIMITS, slugifyWorkspaceName } from './transactionValidation';

export const ALLOWED_BUSINESS_TYPES: readonly BusinessType[] = [
  'ecommerce',
  'clothing_brand',
  'electronics_retail',
  'distributor',
  'freelancer',
  'agency',
  'other',
];

export const ALLOWED_TRANSACTION_CATEGORIES: readonly TransactionCategory[] = [
  'physical_goods',
  'digital_goods',
  'service',
  'wholesale',
  'other',
];

export const UID_PATTERN = /^[a-zA-Z0-9_-]{6,128}$/;

export interface UserEmailSource {
  email?: string | null;
  providerData?: ReadonlyArray<{ email?: string | null } | null> | null;
}

export function resolveVerifiedUserEmail(user: UserEmailSource | null | undefined): string {
  if (!user) return '';
  const direct = typeof user.email === 'string' ? user.email.trim() : '';
  if (direct.length >= 3) {
    return direct.slice(0, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX);
  }
  const providerEmail =
    user.providerData?.find((p) => typeof p?.email === 'string' && p.email.trim().length >= 3)
      ?.email?.trim() ?? '';
  if (providerEmail.length >= 3) {
    return providerEmail.slice(0, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX);
  }
  return '';
}

export function normalizeOnboardingDraft(
  saved: Partial<OnboardingDraft> | null | undefined,
  defaults: OnboardingDraft
): OnboardingDraft {
  if (!saved || typeof saved !== 'object') {
    return defaults;
  }

  const rawStep = typeof saved.step === 'number' && Number.isFinite(saved.step) ? Math.trunc(saved.step) : defaults.step;
  const step = Math.min(5, Math.max(1, rawStep));

  const businessType = ALLOWED_BUSINESS_TYPES.includes(saved.businessType as BusinessType)
    ? (saved.businessType as BusinessType)
    : defaults.businessType;

  const defaultTransactionCategory = ALLOWED_TRANSACTION_CATEGORIES.includes(
    saved.defaultTransactionCategory as TransactionCategory
  )
    ? (saved.defaultTransactionCategory as TransactionCategory)
    : defaults.defaultTransactionCategory;

  const rawTimezone = typeof saved.timezone === 'string' ? saved.timezone.trim() : '';
  const timezone =
    rawTimezone.length >= 2 && rawTimezone.length <= 64 ? rawTimezone : defaults.timezone;

  const rawCurrency = typeof saved.currency === 'string' ? saved.currency.trim().toUpperCase() : '';
  const currency = isValidCurrencyCode(rawCurrency) ? rawCurrency : defaults.currency;

  return {
    step,
    displayName: typeof saved.displayName === 'string' ? saved.displayName : defaults.displayName,
    jobTitle: typeof saved.jobTitle === 'string' ? saved.jobTitle : defaults.jobTitle,
    workspaceName:
      typeof saved.workspaceName === 'string' ? saved.workspaceName : defaults.workspaceName,
    businessType,
    industry: typeof saved.industry === 'string' ? saved.industry : defaults.industry,
    country: typeof saved.country === 'string' ? saved.country : defaults.country,
    currency,
    timezone,
    referencePrefix:
      typeof saved.referencePrefix === 'string' ? saved.referencePrefix : defaults.referencePrefix,
    defaultTransactionCategory,
    aiAutoSuggestEnabled:
      typeof saved.aiAutoSuggestEnabled === 'boolean'
        ? saved.aiAutoSuggestEnabled
        : defaults.aiAutoSuggestEnabled,
  };
}

export interface NormalizedWorkspaceCreation {
  uid: string;
  email: string;
  displayName: string;
  jobTitle?: string;
  name: string;
  slug: string;
  businessType: BusinessType;
  industry?: string;
  country: string;
  currency: string;
  timezone: string;
  referencePrefix: string;
  defaultTransactionCategory: TransactionCategory;
  aiAutoSuggestEnabled: boolean;
}

export function validateAndNormalizeWorkspaceCreation(params: {
  uid: string;
  email: string;
  displayName: string;
  input: CreateWorkspaceInput;
}): NormalizedWorkspaceCreation {
  const uid = params.uid.trim();
  if (!UID_PATTERN.test(uid)) {
    throw new Error('Invalid authenticated user identifier.');
  }

  const email = params.email.trim().slice(0, BLUEPRINT_LIMITS.CUSTOMER_EMAIL_MAX);
  if (email.length < 3 || !email.includes('@')) {
    throw new Error(
      'A verified account email address is required to create a workspace. Please sign out and sign in again.'
    );
  }

  const { input } = params;
  const name = input.name.trim();
  if (
    name.length < BLUEPRINT_LIMITS.WORKSPACE_NAME_MIN ||
    name.length > BLUEPRINT_LIMITS.WORKSPACE_NAME_MAX
  ) {
    throw new Error('Business workspace name must be between 2 and 100 characters.');
  }

  const slug = slugifyWorkspaceName(name).slice(0, 80);
  if (slug.length < 2 || !BLUEPRINT_LIMITS.SLUG_PATTERN.test(slug)) {
    throw new Error('Workspace name must produce a valid identifier slug.');
  }

  if (!ALLOWED_BUSINESS_TYPES.includes(input.businessType)) {
    throw new Error('Select a valid primary business model.');
  }

  if (!ALLOWED_TRANSACTION_CATEGORIES.includes(input.defaultTransactionCategory)) {
    throw new Error('Select a valid default transaction category.');
  }

  const country = input.country.trim();
  if (country.length < 2 || country.length > 64) {
    throw new Error('Operating country must be between 2 and 64 characters.');
  }

  const currency = input.currency.trim().toUpperCase();
  if (!isValidCurrencyCode(currency)) {
    throw new Error('Select a valid 3-letter ISO currency code.');
  }

  const timezone = input.timezone.trim();
  if (timezone.length < 2 || timezone.length > 64) {
    throw new Error('Select a valid workspace timezone (2–64 characters).');
  }

  const referencePrefix = input.referencePrefix
    .trim()
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, BLUEPRINT_LIMITS.REFERENCE_PREFIX_MAX);
  if (
    referencePrefix.length < BLUEPRINT_LIMITS.REFERENCE_PREFIX_MIN ||
    !BLUEPRINT_LIMITS.REFERENCE_PREFIX_PATTERN.test(referencePrefix)
  ) {
    throw new Error('Reference prefix must be 2–8 alphanumeric uppercase characters.');
  }

  const rawDisplayName = (input.displayName?.trim() || params.displayName.trim() || 'Workspace Owner').slice(
    0,
    BLUEPRINT_LIMITS.DISPLAY_NAME_MAX
  );
  const displayName = rawDisplayName.length >= 2 ? rawDisplayName : 'Workspace Owner';

  const trimmedIndustry = input.industry?.trim().slice(0, 80);
  const trimmedJobTitle = input.jobTitle?.trim().slice(0, 80);

  return {
    uid,
    email,
    displayName,
    ...(trimmedJobTitle ? { jobTitle: trimmedJobTitle } : {}),
    name,
    slug,
    businessType: input.businessType,
    ...(trimmedIndustry ? { industry: trimmedIndustry } : {}),
    country,
    currency,
    timezone,
    referencePrefix,
    defaultTransactionCategory: input.defaultTransactionCategory,
    aiAutoSuggestEnabled: Boolean(input.aiAutoSuggestEnabled),
  };
}
