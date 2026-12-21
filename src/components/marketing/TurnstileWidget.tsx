import React, { useEffect, useRef, useState } from 'react';
import { AlertCircle, RefreshCw } from 'lucide-react';

declare global {
  interface Window {
    turnstile?: {
      render: (
        container: HTMLElement,
        options: {
          sitekey: string;
          theme?: 'light' | 'dark' | 'auto';
          callback?: (token: string) => void;
          'expired-callback'?: () => void;
          'error-callback'?: () => void;
        }
      ) => string;
      reset: (widgetId: string) => void;
      remove: (widgetId: string) => void;
    };
  }
}

interface TurnstileWidgetProps {
  siteKey: string | null;
  resetSignal: number;
  onToken: (token: string) => void;
  onError?: (message: string) => void;
}

const TURNSTILE_SCRIPT_ID = 'cf-turnstile-api-script';
const TURNSTILE_SCRIPT_SRC =
  'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit';

export const TurnstileWidget: React.FC<TurnstileWidgetProps> = ({
  siteKey,
  resetSignal,
  onToken,
  onError,
}) => {
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetIdRef = useRef<string | null>(null);
  const [status, setStatus] = useState<'loading' | 'ready' | 'expired' | 'error'>('loading');

  useEffect(() => {
    if (!siteKey) return;
    let active = true;

    const renderWidget = () => {
      if (!active || !containerRef.current || !window.turnstile) return;
      if (widgetIdRef.current) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore cleanup failure
        }
        widgetIdRef.current = null;
      }

      try {
        widgetIdRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          theme: 'light',
          callback: (token: string) => {
            if (!active) return;
            setStatus('ready');
            onToken(token);
          },
          'expired-callback': () => {
            if (!active) return;
            setStatus('expired');
            onToken('');
          },
          'error-callback': () => {
            if (!active) return;
            setStatus('error');
            onToken('');
            onError?.('Spam verification challenge failed to load. Please retry.');
          },
        });
        setStatus('ready');
      } catch {
        if (!active) return;
        setStatus('error');
        onError?.('Unable to initialize spam verification widget.');
      }
    };

    if (window.turnstile) {
      renderWidget();
      return () => {
        active = false;
        if (widgetIdRef.current && window.turnstile) {
          try {
            window.turnstile.remove(widgetIdRef.current);
          } catch {
            // ignore
          }
          widgetIdRef.current = null;
        }
      };
    }

    let script = document.getElementById(TURNSTILE_SCRIPT_ID) as HTMLScriptElement | null;
    if (!script) {
      script = document.createElement('script');
      script.id = TURNSTILE_SCRIPT_ID;
      script.src = TURNSTILE_SCRIPT_SRC;
      script.async = true;
      script.defer = true;
      document.head.appendChild(script);
    }

    const handleLoad = () => renderWidget();
    const handleScriptError = () => {
      if (!active) return;
      setStatus('error');
      onError?.('Unable to load Cloudflare Turnstile script. Check network or content blockers.');
    };

    script.addEventListener('load', handleLoad);
    script.addEventListener('error', handleScriptError);

    return () => {
      active = false;
      script?.removeEventListener('load', handleLoad);
      script?.removeEventListener('error', handleScriptError);
      if (widgetIdRef.current && window.turnstile) {
        try {
          window.turnstile.remove(widgetIdRef.current);
        } catch {
          // ignore
        }
        widgetIdRef.current = null;
      }
    };
  }, [siteKey, onToken, onError]);

  useEffect(() => {
    if (resetSignal > 0 && widgetIdRef.current && window.turnstile) {
      try {
        window.turnstile.reset(widgetIdRef.current);
        setStatus('ready');
        onToken('');
      } catch {
        // ignore
      }
    }
  }, [resetSignal, onToken]);

  if (!siteKey) {
    return (
      <div
        role="status"
        className="flex items-start gap-2.5 rounded-[4px] border border-amber-300 bg-amber-50 px-3.5 py-3 text-xs text-amber-900"
      >
        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
        <p>
          Spam verification is not configured on this environment (missing{' '}
          <code className="font-mono">VITE_CLOUDFLARE_TURNSTILE_SITE_KEY</code>). Live submissions
          require server-side Turnstile verification and backend storage.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-2">
      <div ref={containerRef} className="min-h-[65px]" />
      {status === 'loading' && (
        <p className="text-xs text-slate">Loading spam verification…</p>
      )}
      {(status === 'expired' || status === 'error') && (
        <div className="flex items-center gap-2 text-xs text-[#8C2323]" role="alert">
          <span>
            {status === 'expired'
              ? 'Verification expired. Please retry.'
              : 'Verification could not complete. Please retry.'}
          </span>
          <button
            type="button"
            onClick={() => {
              if (widgetIdRef.current && window.turnstile) {
                window.turnstile.reset(widgetIdRef.current);
                setStatus('ready');
                onToken('');
              }
            }}
            className="inline-flex items-center gap-1 font-medium underline underline-offset-2 cursor-pointer"
          >
            <RefreshCw className="h-3 w-3" aria-hidden="true" />
            Retry
          </button>
        </div>
      )}
    </div>
  );
};
