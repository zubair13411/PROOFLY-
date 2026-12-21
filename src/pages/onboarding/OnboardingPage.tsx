import React, { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowLeft, ArrowRight, Building2, CheckCircle2, ShieldCheck, Sparkles } from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import { useWorkspace } from '../../context/WorkspaceContext';
import { Logo } from '../../components/common/Logo';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Checkbox, Select, TextInput } from '../../components/ui/FormControls';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { SUPPORTED_CURRENCIES } from '../../utils/money';
import { BLUEPRINT_LIMITS, slugifyWorkspaceName } from '../../utils/transactionValidation';
import { normalizeOnboardingDraft } from '../../utils/workspaceValidation';
import { toFriendlyFirestoreMessage } from '../../services/firebase/firestore';
import { useToast } from '../../components/ui/Toast';
import type { BusinessType, OnboardingDraft, TransactionCategory } from '../../types/workspace';

const BUSINESS_TYPES: { value: BusinessType; label: string }[] = [
  { value: 'ecommerce', label: 'E-Commerce & Online Storefront' },
  { value: 'clothing_brand', label: 'Apparel & Clothing Brand' },
  { value: 'electronics_retail', label: 'Electronics & Hardware Retailer' },
  { value: 'distributor', label: 'Wholesale / B2B Distributor' },
  { value: 'freelancer', label: 'Freelancer / Independent Consultant' },
  { value: 'agency', label: 'Creative or Digital Agency' },
  { value: 'other', label: 'Other Commercial Operations' },
];

const CATEGORY_OPTIONS: { value: TransactionCategory; label: string }[] = [
  { value: 'physical_goods', label: 'Physical Goods (Invoice, Payment, Courier & Delivery)' },
  { value: 'digital_goods', label: 'Digital Goods & Licenses' },
  { value: 'service', label: 'Services & Milestones' },
  { value: 'wholesale', label: 'Wholesale / Purchase Orders' },
  { value: 'other', label: 'General Custom Record' },
];

const TIMEZONE_OPTIONS = [
  { value: 'UTC', label: 'UTC (Coordinated Universal Time)' },
  { value: 'America/New_York', label: 'America/New_York (Eastern Time)' },
  { value: 'America/Los_Angeles', label: 'America/Los_Angeles (Pacific Time)' },
  { value: 'Europe/London', label: 'Europe/London (GMT / BST)' },
  { value: 'Europe/Berlin', label: 'Europe/Berlin (CET)' },
  { value: 'Asia/Dhaka', label: 'Asia/Dhaka (BST)' },
  { value: 'Asia/Singapore', label: 'Asia/Singapore (SGT)' },
  { value: 'Asia/Tokyo', label: 'Asia/Tokyo (JST)' },
  { value: 'Asia/Dubai', label: 'Asia/Dubai (GST)' },
];

const DRAFT_KEY_PREFIX = 'proofly:onboardingDraft:';

export const OnboardingPage: React.FC = () => {
  useDocumentMeta({
    title: 'Workspace Onboarding | PROOFLY',
    description: 'Configure your isolated PROOFLY business workspace.',
    noindex: true,
  });

  const navigate = useNavigate();
  const { firebaseUser, userProfile, logout } = useAuth();
  const { workspaceState, createWorkspace } = useWorkspace();
  const { notify } = useToast();

  const uid = firebaseUser?.uid ?? 'anon';

  const initialDraft = useMemo<OnboardingDraft>(() => {
    const rawTz = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    const safeTz = rawTz.length >= 2 && rawTz.length <= 64 ? rawTz : 'UTC';
    const defaultDraft: OnboardingDraft = {
      step: 1,
      displayName: userProfile?.displayName || firebaseUser?.displayName || '',
      jobTitle: userProfile?.jobTitle || '',
      workspaceName: '',
      businessType: 'ecommerce',
      industry: '',
      country: 'United States',
      currency: 'USD',
      timezone: safeTz,
      referencePrefix: 'TX',
      defaultTransactionCategory: 'physical_goods',
      aiAutoSuggestEnabled: false,
    };

    try {
      const saved = window.sessionStorage.getItem(`${DRAFT_KEY_PREFIX}${uid}`);
      if (saved) {
        return normalizeOnboardingDraft(
          JSON.parse(saved) as Partial<OnboardingDraft>,
          defaultDraft
        );
      }
    } catch {
      // ignore storage issues
    }
    return defaultDraft;
  }, [uid, userProfile, firebaseUser]);

  const [draft, setDraft] = useState<OnboardingDraft>(initialDraft);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (workspaceState === 'workspace_ready') {
      navigate('/app/dashboard', { replace: true });
    }
  }, [workspaceState, navigate]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(`${DRAFT_KEY_PREFIX}${uid}`, JSON.stringify(draft));
    } catch {
      // ignore
    }
  }, [uid, draft]);

  const updateField = <K extends keyof OnboardingDraft>(key: K, val: OnboardingDraft[K]) => {
    setError(null);
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  const validateStep = (step: number): boolean => {
    if (step === 1) {
      if (draft.displayName.trim().length < BLUEPRINT_LIMITS.DISPLAY_NAME_MIN) {
        setError('Please enter your display name (at least 2 characters).');
        return false;
      }
    }
    if (step === 2) {
      if (draft.workspaceName.trim().length < BLUEPRINT_LIMITS.WORKSPACE_NAME_MIN) {
        setError('Please enter your business workspace name (at least 2 characters).');
        return false;
      }
      if (draft.country.trim().length < 2) {
        setError('Please enter your operating country.');
        return false;
      }
    }
    if (step === 3) {
      const cleanPrefix = draft.referencePrefix.trim().toUpperCase();
      if (
        cleanPrefix.length < BLUEPRINT_LIMITS.REFERENCE_PREFIX_MIN ||
        cleanPrefix.length > BLUEPRINT_LIMITS.REFERENCE_PREFIX_MAX ||
        !BLUEPRINT_LIMITS.REFERENCE_PREFIX_PATTERN.test(cleanPrefix)
      ) {
        setError('Reference prefix must be 2–8 uppercase letters or digits (e.g., TX or ORD).');
        return false;
      }
    }
    setError(null);
    return true;
  };

  const handleNext = () => {
    if (!validateStep(draft.step)) return;
    updateField('step', Math.min(5, draft.step + 1));
  };

  const handleBack = () => {
    setError(null);
    updateField('step', Math.max(1, draft.step - 1));
  };

  const handleCreateWorkspace = async () => {
    if (submitting) return;
    if (!validateStep(1) || !validateStep(2) || !validateStep(3)) return;

    setSubmitting(true);
    setError(null);
    try {
      const ws = await createWorkspace({
        name: draft.workspaceName,
        businessType: draft.businessType,
        industry: draft.industry,
        country: draft.country,
        currency: draft.currency,
        timezone: draft.timezone,
        referencePrefix: draft.referencePrefix,
        defaultTransactionCategory: draft.defaultTransactionCategory,
        aiAutoSuggestEnabled: draft.aiAutoSuggestEnabled,
        displayName: draft.displayName,
        jobTitle: draft.jobTitle,
      });
      try {
        window.sessionStorage.removeItem(`${DRAFT_KEY_PREFIX}${uid}`);
      } catch {
        // ignore
      }
      notify({
        variant: 'success',
        title: `Workspace "${ws.name}" is ready`,
        description: 'Multi-tenant isolation and ledger rules are active.',
      });
      navigate('/app/dashboard', { replace: true });
    } catch (err) {
      setError(toFriendlyFirestoreMessage(err));
    } finally {
      setSubmitting(false);
    }
  };

  const steps = [
    { num: 1, label: 'Operator' },
    { num: 2, label: 'Business' },
    { num: 3, label: 'Ledger Defaults' },
    { num: 4, label: 'Governance' },
    { num: 5, label: 'Confirm' },
  ];

  const timezoneOpts = useMemo(() => {
    if (TIMEZONE_OPTIONS.some((t) => t.value === draft.timezone)) return TIMEZONE_OPTIONS;
    return [{ value: draft.timezone, label: draft.timezone }, ...TIMEZONE_OPTIONS];
  }, [draft.timezone]);

  return (
    <div className="min-h-screen bg-ivory text-ink flex flex-col">
      <header className="border-b border-neutral-border bg-ivory px-4 sm:px-8 h-16 flex items-center justify-between">
        <Logo to="/" />
        <div className="flex items-center gap-4 text-xs text-slate">
          <span className="hidden sm:inline">{firebaseUser?.email}</span>
          <button
            type="button"
            onClick={() => void logout()}
            className="text-slate hover:text-ink underline underline-offset-4 cursor-pointer"
          >
            Sign out
          </button>
        </div>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-10">
        <div className="w-full max-w-2xl rounded-[6px] border border-neutral-border bg-white shadow-sm overflow-hidden">
          {/* Progress header */}
          <div className="border-b border-neutral-border bg-ivory-elevated px-6 py-4">
            <div className="flex items-center justify-between gap-4">
              <div>
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-brass-text">
                  Workspace Provisioning · Step {draft.step} of 5
                </p>
                <h1 className="mt-1 font-display text-xl font-semibold text-ink">
                  Configure your trusted record ledger
                </h1>
              </div>
              <Building2 className="h-5 w-5 text-slate shrink-0" aria-hidden="true" />
            </div>

            <nav aria-label="Onboarding steps" className="mt-4 grid grid-cols-5 gap-1.5">
              {steps.map((s) => {
                const active = s.num === draft.step;
                const done = s.num < draft.step;
                return (
                  <div key={s.num} className="space-y-1.5">
                    <div
                      className={`h-1 rounded-full transition-colors ${
                        active ? 'bg-ink' : done ? 'bg-brass' : 'bg-neutral-border'
                      }`}
                    />
                    <span
                      className={`block text-[11px] truncate ${
                        active ? 'font-semibold text-ink' : 'text-slate'
                      }`}
                    >
                      {s.label}
                    </span>
                  </div>
                );
              })}
            </nav>
          </div>

          <div className="p-6 sm:p-8">
            {draft.step === 1 && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Your identity inside the workspace
                  </h2>
                  <p className="mt-1 text-sm text-slate leading-relaxed">
                    Your name appears on audit entries when creating or updating transaction records.
                  </p>
                </div>
                <TextInput
                  label="Full name"
                  value={draft.displayName}
                  onChange={(e) => updateField('displayName', e.target.value)}
                  placeholder="Nadia Rahman"
                  required
                />
                <TextInput
                  label="Role or title (optional)"
                  value={draft.jobTitle}
                  onChange={(e) => updateField('jobTitle', e.target.value)}
                  placeholder="Operations Lead / Founder"
                />
              </div>
            )}

            {draft.step === 2 && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Business workspace profile
                  </h2>
                  <p className="mt-1 text-sm text-slate leading-relaxed">
                    Every workspace is tenant-isolated under strict Firestore security rules.
                  </p>
                </div>
                <TextInput
                  label="Business or team name"
                  value={draft.workspaceName}
                  onChange={(e) => updateField('workspaceName', e.target.value)}
                  placeholder="Harbor Atelier LLC"
                  hint={`Workspace identifier slug: ${slugifyWorkspaceName(draft.workspaceName)}`}
                  required
                />
                <Select
                  label="Primary business model"
                  value={draft.businessType}
                  onChange={(e) => updateField('businessType', e.target.value as BusinessType)}
                  options={BUSINESS_TYPES}
                  required
                />
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <TextInput
                    label="Operating country"
                    value={draft.country}
                    onChange={(e) => updateField('country', e.target.value)}
                    placeholder="United States"
                    required
                  />
                  <TextInput
                    label="Industry focus (optional)"
                    value={draft.industry}
                    onChange={(e) => updateField('industry', e.target.value)}
                    placeholder="Direct-to-consumer apparel"
                  />
                </div>
              </div>
            )}

            {draft.step === 3 && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Currency, timezone & transaction defaults
                  </h2>
                  <p className="mt-1 text-sm text-slate leading-relaxed">
                    All monetary values are stored in exact integer minor units for your selected
                    currency.
                  </p>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <Select
                    label="Default workspace currency"
                    value={draft.currency}
                    onChange={(e) => updateField('currency', e.target.value)}
                    options={SUPPORTED_CURRENCIES.map((c) => ({
                      value: c.code,
                      label: c.label,
                    }))}
                    required
                  />
                  <Select
                    label="Default timezone"
                    value={draft.timezone}
                    onChange={(e) => updateField('timezone', e.target.value)}
                    options={timezoneOpts}
                    required
                  />
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <TextInput
                    label="Transaction reference prefix"
                    value={draft.referencePrefix}
                    onChange={(e) => updateField('referencePrefix', e.target.value.toUpperCase())}
                    placeholder="TX"
                    hint={`Example: ${draft.referencePrefix || 'TX'}-2026-A81F2`}
                    required
                  />
                  <Select
                    label="Default transaction category"
                    value={draft.defaultTransactionCategory}
                    onChange={(e) =>
                      updateField(
                        'defaultTransactionCategory',
                        e.target.value as TransactionCategory
                      )
                    }
                    options={CATEGORY_OPTIONS}
                    required
                  />
                </div>
              </div>
            )}

            {draft.step === 4 && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Evidence governance & human-review AI policy
                  </h2>
                  <p className="mt-1 text-sm text-slate leading-relaxed">
                    PROOFLY keeps human verification mandatory before any AI suggestion alters
                    official transaction records.
                  </p>
                </div>

                <div className="rounded-[6px] border border-neutral-border bg-ivory-elevated p-4 space-y-2.5 text-xs text-slate">
                  <div className="flex items-start gap-2.5 text-ink font-medium">
                    <ShieldCheck className="h-4 w-4 text-[#1C5332] mt-0.5 shrink-0" aria-hidden="true" />
                    <span>Workspace isolation & soft-archive ledger protection enabled</span>
                  </div>
                  <p className="leading-relaxed pl-6">
                    Transaction records are scoped to verified workspace members and cannot be
                    permanently deleted from ordinary screens.
                  </p>
                </div>

                <div className="rounded-[6px] border border-neutral-border bg-white p-4">
                  <div className="flex items-start gap-2.5 mb-2">
                    <Sparkles className="h-4 w-4 text-brass-text mt-0.5 shrink-0" aria-hidden="true" />
                    <span className="text-xs font-semibold text-ink">
                      Opt-in Document & Complaint Intelligence (upcoming modules)
                    </span>
                  </div>
                  <Checkbox
                    label="Allow AI-assisted extraction & gap suggestions when documents are uploaded (always flagged for human approval)."
                    checked={draft.aiAutoSuggestEnabled}
                    onChange={(e) => updateField('aiAutoSuggestEnabled', e.target.checked)}
                  />
                </div>
              </div>
            )}

            {draft.step === 5 && (
              <div className="space-y-4">
                <div>
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Confirm & initialize workspace
                  </h2>
                  <p className="mt-1 text-sm text-slate leading-relaxed">
                    Review your configuration. You can update workspace defaults anytime in Settings.
                  </p>
                </div>

                <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 rounded-[6px] border border-neutral-border bg-ivory-elevated p-4 text-xs">
                  <div>
                    <dt className="text-slate">Workspace Name</dt>
                    <dd className="mt-0.5 font-semibold text-ink">{draft.workspaceName}</dd>
                  </div>
                  <div>
                    <dt className="text-slate">Owner</dt>
                    <dd className="mt-0.5 font-semibold text-ink">
                      {draft.displayName} ({firebaseUser?.email})
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">Business Model</dt>
                    <dd className="mt-0.5 font-medium text-ink">
                      {BUSINESS_TYPES.find((b) => b.value === draft.businessType)?.label}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">Currency & Timezone</dt>
                    <dd className="mt-0.5 font-medium text-ink font-mono">
                      {draft.currency} · {draft.timezone}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">Reference Prefix</dt>
                    <dd className="mt-0.5 font-medium text-ink font-mono">
                      {draft.referencePrefix}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-slate">AI Human Review</dt>
                    <dd className="mt-0.5 font-medium text-ink">
                      Always Required ({draft.aiAutoSuggestEnabled ? 'Suggestions Opt-in' : 'Manual Only'})
                    </dd>
                  </div>
                </dl>
              </div>
            )}

            {error && (
              <p
                role="alert"
                className="mt-4 rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] px-3.5 py-2.5 text-xs font-medium text-[#8C2323]"
              >
                {error}
              </p>
            )}

            <div className="mt-8 flex items-center justify-between gap-3 border-t border-neutral-border pt-5">
              {draft.step > 1 ? (
                <SecondaryButton onClick={handleBack} disabled={submitting}>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  Back
                </SecondaryButton>
              ) : (
                <div />
              )}

              {draft.step < 5 ? (
                <PrimaryButton onClick={handleNext}>
                  Continue
                  <ArrowRight className="h-4 w-4" aria-hidden="true" />
                </PrimaryButton>
              ) : (
                <PrimaryButton onClick={handleCreateWorkspace} loading={submitting}>
                  <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                  Create Trusted Workspace
                </PrimaryButton>
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
};
