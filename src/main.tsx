import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

const scheduleSwRegistration = () => {
  const register = () => {
    void import('./services/offline/swRegistration').then(({ registerProoflyServiceWorker }) =>
      registerProoflyServiceWorker()
    );
  };

  if (typeof window === 'undefined') return;
  const w = window as Window & {
    requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
  };
  if (typeof w.requestIdleCallback === 'function') {
    w.requestIdleCallback(register, { timeout: 2500 });
  } else {
    window.setTimeout(register, 1200);
  }
};

if (typeof window !== 'undefined') {
  if (import.meta.env.PROD) {
    if (document.readyState === 'complete') {
      scheduleSwRegistration();
    } else {
      window.addEventListener('load', scheduleSwRegistration, { once: true });
    }
  } else {
    void (async () => {
      try {
        if ('serviceWorker' in navigator) {
          const regs = await navigator.serviceWorker.getRegistrations();
          await Promise.all(regs.map((reg) => reg.unregister()));
        }
        if ('caches' in window) {
          const keys = await window.caches.keys();
          await Promise.all(
            keys
              .filter((k) => k.startsWith('proofly-'))
              .map((k) => window.caches.delete(k))
          );
        }
      } catch {
        // Ignore cleanup restrictions in private/sandboxed browsing contexts
      }
    })();
  }
}
