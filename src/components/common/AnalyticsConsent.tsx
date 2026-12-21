import React, { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import {
  enableGa4AfterConsent,
  getConfiguredGaMeasurementId,
  initConsentModeDefaults,
  isAnalyticsAllowedPath,
  readStoredConsent,
  revokeGa4Consent,
  trackPublicPageView,
  writeStoredConsent,
  type AnalyticsConsentState,
} from '../../analytics/ga4';

interface AnalyticsConsentContextValue {
  consent: AnalyticsConsentState;
  analyticsConfigured: boolean;
  acceptAnalytics: () => void;
  declineAnalytics: () => void;
  openPreferences: () => void;
}

const AnalyticsConsentContext = createContext<AnalyticsConsentContextValue>({
  consent: 'unset',
  analyticsConfigured: false,
  acceptAnalytics: () => {},
  declineAnalytics: () => {},
  openPreferences: () => {},
});

export const useAnalyticsConsent = () => useContext(AnalyticsConsentContext);

export const AnalyticsConsentProvider: React.FC<{ children: React.ReactNode }> = ({
  children,
}) => {
  const { pathname } = useLocation();
  const [consent, setConsent] = useState<AnalyticsConsentState>(() => readStoredConsent());
  const [preferencesOpen, setPreferencesOpen] = useState(false);
  const measurementId = getConfiguredGaMeasurementId();
  const analyticsConfigured = Boolean(measurementId);

  useEffect(() => {
    initConsentModeDefaults();
  }, []);

  useEffect(() => {
    if (!analyticsConfigured) return;
    if (consent === 'granted' && isAnalyticsAllowedPath(pathname)) {
      enableGa4AfterConsent();
      trackPublicPageView(pathname, consent);
    } else if (consent === 'denied') {
      revokeGa4Consent();
    }
  }, [analyticsConfigured, consent, pathname]);

  const acceptAnalytics = useCallback(() => {
    writeStoredConsent('granted');
    setConsent('granted');
    setPreferencesOpen(false);
    if (analyticsConfigured) {
      enableGa4AfterConsent();
      if (isAnalyticsAllowedPath(pathname)) {
        trackPublicPageView(pathname, 'granted');
      }
    }
  }, [analyticsConfigured, pathname]);

  const declineAnalytics = useCallback(() => {
    writeStoredConsent('denied');
    setConsent('denied');
    setPreferencesOpen(false);
    revokeGa4Consent();
  }, []);

  const openPreferences = useCallback(() => {
    setPreferencesOpen(true);
  }, []);

  const showBanner =
    isAnalyticsAllowedPath(pathname) &&
    (preferencesOpen || (analyticsConfigured && consent === 'unset'));

  return (
    <AnalyticsConsentContext.Provider
      value={{
        consent,
        analyticsConfigured,
        acceptAnalytics,
        declineAnalytics,
        openPreferences,
      }}
    >
      {children}

      {showBanner && (
        <div
          role="dialog"
          aria-label="Privacy and analytics preferences"
          aria-live="polite"
          className="fixed bottom-4 left-4 right-4 z-50 mx-auto max-w-3xl rounded-[6px] border border-neutral-border bg-ink px-5 py-4 text-ivory shadow-xl"
        >
          <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="text-xs leading-relaxed text-ivory/85">
              <p className="font-semibold text-ivory">Privacy &amp; Analytics Preferences</p>
              <p className="mt-1">
                {analyticsConfigured
                  ? 'Optional analytics stay off until you choose to accept. We never send private workspace files, customer details, or demo records to analytics.'
                  : 'Optional analytics are not currently configured on this deployment. You can review or save your preference at any time.'}{' '}
                <Link
                  to="/privacy-policy"
                  className="font-medium text-brass underline underline-offset-4 hover:text-ivory"
                >
                  Privacy Policy
                </Link>
              </p>
            </div>

            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={declineAnalytics}
                className="rounded-[4px] border border-white/25 bg-transparent px-3.5 py-2 text-xs font-medium text-ivory hover:bg-white/10 transition-colors cursor-pointer"
              >
                Decline
              </button>
              <button
                type="button"
                onClick={acceptAnalytics}
                className="rounded-[4px] bg-brass px-3.5 py-2 text-xs font-semibold text-ink hover:bg-brass/90 transition-colors cursor-pointer"
              >
                Accept Analytics
              </button>
            </div>
          </div>
        </div>
      )}
    </AnalyticsConsentContext.Provider>
  );
};
