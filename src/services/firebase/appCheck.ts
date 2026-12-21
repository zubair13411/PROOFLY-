import {
  getToken,
  initializeAppCheck,
  ReCaptchaV3Provider,
  type AppCheck,
} from 'firebase/app-check';
import { firebaseApp, isFirebaseConfigured } from './firebase';

const metaEnv =
  typeof import.meta !== 'undefined' &&
  (import.meta as { env?: Record<string, string | undefined> }).env
    ? (import.meta as { env: Record<string, string | undefined> }).env
    : {};

function getConfiguredSiteKey(): string {
  return (metaEnv.VITE_FIREBASE_APP_CHECK_SITE_KEY || '').trim();
}

export function isAppCheckConfigured(): boolean {
  return Boolean(isFirebaseConfigured && getConfiguredSiteKey());
}

let cachedAppCheck: AppCheck | null = null;
let initAttempted = false;

export function getAppCheckInstance(): AppCheck | null {
  if (typeof window === 'undefined') {
    return null;
  }
  if (cachedAppCheck) {
    return cachedAppCheck;
  }
  if (initAttempted) {
    return null;
  }

  const siteKey = getConfiguredSiteKey();
  if (!isFirebaseConfigured || !siteKey) {
    return null;
  }

  initAttempted = true;
  try {
    cachedAppCheck = initializeAppCheck(firebaseApp, {
      provider: new ReCaptchaV3Provider(siteKey),
      isTokenAutoRefreshEnabled: true,
    });
    return cachedAppCheck;
  } catch (err) {
    console.warn(
      'Firebase App Check initialization failed:',
      err instanceof Error ? err.message : 'unknown error'
    );
    return null;
  }
}

export async function getOptionalAppCheckHeaders(): Promise<Record<string, string>> {
  const instance = getAppCheckInstance();
  if (!instance) {
    return {};
  }
  try {
    const result = await getToken(instance, false);
    if (result?.token) {
      return { 'X-Firebase-AppCheck': result.token };
    }
  } catch (err) {
    console.warn(
      'Unable to obtain Firebase App Check token:',
      err instanceof Error ? err.message : 'unknown error'
    );
  }
  return {};
}

// Initialize App Check eagerly on browser load only when VITE_FIREBASE_APP_CHECK_SITE_KEY is configured.
if (typeof window !== 'undefined' && isAppCheckConfigured()) {
  getAppCheckInstance();
}
