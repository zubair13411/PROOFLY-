import { useCallback, useEffect, useState } from 'react';

interface BeforeInstallPromptEvent extends Event {
  prompt(): Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export interface PWAUpdateState {
  updateAvailable: boolean;
  offlineShellReady: boolean;
  applyUpdate: () => void;
}

let registeredSwRegistration: ServiceWorkerRegistration | null = null;
const swListeners = new Set<(state: { updateAvailable: boolean; offlineShellReady: boolean }) => void>();
let swState = { updateAvailable: false, offlineShellReady: false };

function emitSwState(next: Partial<typeof swState>) {
  swState = { ...swState, ...next };
  for (const listener of swListeners) {
    listener(swState);
  }
}

export async function registerProoflyServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) {
    return null;
  }

  try {
    const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
    registeredSwRegistration = registration;

    if (registration.waiting) {
      emitSwState({ updateAvailable: true });
    }
    if (registration.active) {
      emitSwState({ offlineShellReady: true });
    }

    registration.addEventListener('updatefound', () => {
      const installing = registration.installing;
      if (!installing) return;
      installing.addEventListener('statechange', () => {
        if (installing.state === 'installed') {
          if (navigator.serviceWorker.controller) {
            emitSwState({ updateAvailable: true });
          } else {
            emitSwState({ offlineShellReady: true });
          }
        }
      });
    });

    return registration;
  } catch (err) {
    console.warn('Service Worker registration skipped:', err);
    return null;
  }
}

export function useOnlineStatus(): boolean {
  const [isOnline, setIsOnline] = useState<boolean>(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);

    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);

    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  return isOnline;
}

export function usePWAUpdate(): PWAUpdateState {
  const [state, setState] = useState(swState);

  useEffect(() => {
    const listener = (next: typeof swState) => setState(next);
    swListeners.add(listener);
    return () => {
      swListeners.delete(listener);
    };
  }, []);

  const applyUpdate = useCallback(() => {
    if (registeredSwRegistration?.waiting) {
      registeredSwRegistration.waiting.postMessage({ type: 'SKIP_WAITING' });
      window.location.reload();
    }
  }, []);

  return {
    updateAvailable: state.updateAvailable,
    offlineShellReady: state.offlineShellReady,
    applyUpdate,
  };
}

export function usePWAInstall() {
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState<boolean>(() =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(display-mode: standalone)').matches
  );
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const iosCheck =
      typeof navigator !== 'undefined' &&
      /iPad|iPhone|iPod/.test(navigator.userAgent) &&
      !('MSStream' in window);
    setIsIOS(iosCheck);

    const handleBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };

    const handleAppInstalled = () => {
      setIsInstalled(true);
      setInstallPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstall);
    window.addEventListener('appinstalled', handleAppInstalled);

    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstall);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const promptInstall = useCallback(async () => {
    if (!installPrompt) return false;
    await installPrompt.prompt();
    const { outcome } = await installPrompt.userChoice;
    if (outcome === 'accepted') {
      setInstallPrompt(null);
    }
    return outcome === 'accepted';
  }, [installPrompt]);

  return {
    isInstallable: Boolean(installPrompt) && !isInstalled,
    isInstalled,
    isIOS,
    promptInstall,
  };
}
