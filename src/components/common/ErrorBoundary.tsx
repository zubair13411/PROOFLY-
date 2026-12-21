import React from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { parseStructuredFirestoreError, toFriendlyFirestoreMessage } from '../../utils/firestoreErrors';
import {
  clearStaleCaches,
  isStaleBundleError,
  shouldAttemptStaleReload,
} from '../../utils/staleBundleRecovery';

interface ErrorBoundaryState {
  hasError: boolean;
  error: Error | null;
  recovering: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, error: null, recovering: false };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { hasError: true, error, recovering: false };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('PROOFLY ErrorBoundary caught:', error, info.componentStack);

    if (
      typeof window !== 'undefined' &&
      isStaleBundleError(error) &&
      shouldAttemptStaleReload(window.sessionStorage)
    ) {
      this.setState({ recovering: true });
      void clearStaleCaches({ unregisterServiceWorkers: import.meta.env.DEV }).finally(() => {
        window.location.reload();
      });
    }
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null, recovering: false });
  };

  handleHardReload = () => {
    this.setState({ recovering: true });
    void clearStaleCaches({ unregisterServiceWorkers: import.meta.env.DEV }).finally(() => {
      window.location.reload();
    });
  };

  render() {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const staleBundle = isStaleBundleError(this.state.error);
    const structured = parseStructuredFirestoreError(this.state.error);
    const friendlyMessage = staleBundle
      ? this.state.recovering
        ? 'Refreshing the application with the latest module bundle...'
        : 'A newer version of PROOFLY was loaded while this tab was open. Reload the page to synchronize modules.'
      : toFriendlyFirestoreMessage(this.state.error);

    return (
      <div className="min-h-screen bg-ivory text-ink flex items-center justify-center p-6">
        <div
          role="alert"
          className="w-full max-w-lg rounded-[6px] border border-neutral-border bg-white p-6 sm:p-8 shadow-sm"
        >
          <div className="flex items-start gap-3">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] text-[#8C2323]">
              <AlertTriangle className="h-5 w-5" aria-hidden="true" />
            </div>
            <div>
              <h1 className="font-display text-lg font-semibold text-ink">
                {staleBundle
                  ? 'Application update ready'
                  : 'Something interrupted this workspace view'}
              </h1>
              <p className="mt-1.5 text-sm text-slate leading-relaxed">{friendlyMessage}</p>
            </div>
          </div>

          {structured && (
            <div className="mt-4 rounded-[4px] border border-neutral-border bg-ivory-elevated p-3 text-xs text-slate font-mono">
              <div>Operation: {structured.operationType}</div>
              {structured.path && <div>Path: {structured.path}</div>}
            </div>
          )}

          <div className="mt-6 flex flex-wrap gap-2.5">
            {staleBundle ? (
              <PrimaryButton onClick={this.handleHardReload} loading={this.state.recovering}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Reload Application
              </PrimaryButton>
            ) : (
              <PrimaryButton onClick={this.handleReset}>
                <RotateCcw className="h-4 w-4" aria-hidden="true" />
                Try again
              </PrimaryButton>
            )}
            <SecondaryButton onClick={() => window.location.assign('/app')}>
              Return to Dashboard
            </SecondaryButton>
          </div>
        </div>
      </div>
    );
  }
}
