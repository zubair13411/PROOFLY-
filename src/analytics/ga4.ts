export const ANALYTICS_CONSENT_STORAGE_KEY = 'proofly_analytics_consent_v1';

export type AnalyticsConsentState = 'unset' | 'granted' | 'denied';

const GA_MEASUREMENT_ID_PATTERN = /^G-[A-Z0-9]{4,20}$/i;

const PRIVATE_OR_DEMO_PREFIXES = [
  '/app',
  '/admin',
  '/demo',
  '/login',
  '/signup',
  '/forgot-password',
  '/verify-email',
  '/onboarding',
  '/share',
  '/invite',
  '/__dev',
];

export function isValidGaMeasurementId(raw: string | undefined | null): raw is string {
  if (!raw || typeof raw !== 'string') return false;
  return GA_MEASUREMENT_ID_PATTERN.test(raw.trim());
}

export function getConfiguredGaMeasurementId(overrideId?: string): string | null {
  const raw =
    overrideId ??
    (typeof import.meta !== 'undefined'
      ? (import.meta.env?.VITE_GA_MEASUREMENT_ID as string | undefined)
      : undefined);
  if (!isValidGaMeasurementId(raw)) return null;
  return raw.trim().toUpperCase();
}

export function isAnalyticsAllowedPath(pathname: string): boolean {
  const normalized = pathname.trim().toLowerCase() || '/';
  if (normalized === '/') return true;
  return !PRIVATE_OR_DEMO_PREFIXES.some(
    (prefix) => normalized === prefix || normalized.startsWith(`${prefix}/`)
  );
}

export function readStoredConsent(storage?: Pick<Storage, 'getItem'>): AnalyticsConsentState {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    const val = target?.getItem(ANALYTICS_CONSENT_STORAGE_KEY);
    if (val === 'granted' || val === 'denied') return val;
    return 'unset';
  } catch {
    return 'unset';
  }
}

export function writeStoredConsent(
  state: Exclude<AnalyticsConsentState, 'unset'>,
  storage?: Pick<Storage, 'setItem'>
): void {
  try {
    const target = storage ?? (typeof window !== 'undefined' ? window.localStorage : undefined);
    target?.setItem(ANALYTICS_CONSENT_STORAGE_KEY, state);
  } catch {
    // Storage unavailable (private mode); consent stays in memory for session
  }
}

declare global {
  interface Window {
    dataLayer?: unknown[];
    gtag?: (...args: unknown[]) => void;
    __prooflyGaInitialized?: boolean;
    __prooflyLastTrackedPath?: string;
  }
}

function ensureGtagStub(): void {
  if (typeof window === 'undefined') return;
  window.dataLayer = window.dataLayer || [];
  if (typeof window.gtag !== 'function') {
    window.gtag = function gtag(...args: unknown[]) {
      window.dataLayer?.push(args);
    };
  }
}

export function initConsentModeDefaults(): void {
  if (typeof window === 'undefined') return;
  ensureGtagStub();
  window.gtag?.('consent', 'default', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
  });
}

export function enableGa4AfterConsent(measurementId?: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const id = getConfiguredGaMeasurementId(measurementId);
  if (!id) return false;

  ensureGtagStub();
  window.gtag?.('consent', 'update', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'granted',
  });

  if (!window.__prooflyGaInitialized) {
    const scriptId = 'proofly-ga4-script';
    if (!document.getElementById(scriptId)) {
      const script = document.createElement('script');
      script.id = scriptId;
      script.async = true;
      script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
      document.head.appendChild(script);
    }
    window.gtag?.('js', new Date());
    window.gtag?.('config', id, {
      send_page_view: false,
      anonymize_ip: true,
      allow_google_signals: false,
      allow_ad_personalization_signals: false,
    });
    window.__prooflyGaInitialized = true;
  }

  return true;
}

export function revokeGa4Consent(): void {
  if (typeof window === 'undefined') return;
  ensureGtagStub();
  window.gtag?.('consent', 'update', {
    ad_storage: 'denied',
    ad_user_data: 'denied',
    ad_personalization: 'denied',
    analytics_storage: 'denied',
  });
}

export function trackPublicPageView(
  pathname: string,
  consent: AnalyticsConsentState,
  measurementId?: string
): boolean {
  if (consent !== 'granted') return false;
  const id = getConfiguredGaMeasurementId(measurementId);
  if (!id) return false;
  if (!isAnalyticsAllowedPath(pathname)) return false;

  const cleanPath =
    pathname === '/' ? '/' : pathname.split('?')[0].split('#')[0].replace(/\/+$/, '');
  if (typeof window === 'undefined' || !window.gtag) return false;
  if (window.__prooflyLastTrackedPath === cleanPath) return false;

  window.__prooflyLastTrackedPath = cleanPath;
  window.gtag('event', 'page_view', {
    page_path: cleanPath,
    page_title: typeof document !== 'undefined' ? document.title : 'PROOFLY',
    send_to: id,
  });
  return true;
}

export function trackVerifiedContactConversion(
  consent: AnalyticsConsentState,
  measurementId?: string
): boolean {
  if (consent !== 'granted') return false;
  const id = getConfiguredGaMeasurementId(measurementId);
  if (!id) return false;
  if (typeof window === 'undefined' || !window.gtag) return false;

  // Fires strictly on verified backend acceptance; zero PII or form values included
  window.gtag('event', 'contact_form_submit', {
    send_to: id,
    event_category: 'engagement',
    event_label: 'verified_contact_inquiry',
  });
  return true;
}
