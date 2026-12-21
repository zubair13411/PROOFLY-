import React, { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { CheckCircle2, MailCheck, RefreshCw, ShieldCheck } from 'lucide-react';
import { AuthShellLayout } from '../../components/layout/AuthShellLayout';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Checkbox, PasswordInput, TextInput } from '../../components/ui/FormControls';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { useAuth } from '../../context/AuthContext';
import { mapFirebaseAuthError } from '../../services/firebase/authService';
import { isValidEmail } from '../../utils/validation';
import { sanitizeRedirectPath } from '../../utils/transactionValidation';
import { useToast } from '../../components/ui/Toast';

const GoogleAuthButton: React.FC<{
  label: string;
  loading: boolean;
  onClick: () => void;
}> = ({ label, loading, onClick }) => (
  <button
    type="button"
    disabled={loading}
    onClick={onClick}
    className="inline-flex h-10 w-full items-center justify-center gap-2.5 rounded-[4px] border border-neutral-border bg-white px-4 text-sm font-medium text-ink transition-colors hover:bg-ivory-elevated focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass disabled:opacity-55 cursor-pointer"
  >
    <svg className="h-4 w-4" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.7-.06-1.4-.19-2.07H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-9.17Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
    <span>{label}</span>
  </button>
);

export const LoginPage: React.FC = () => {
  useDocumentMeta({
    title: 'Sign In | PROOFLY',
    description: 'Sign in to your PROOFLY business workspace.',
    noindex: true,
  });

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signInWithEmail, signInWithGoogle } = useAuth();
  const { notify } = useToast();

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const redirectTarget = sanitizeRedirectPath(searchParams.get('redirect'));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(email)) {
      setError('Enter a valid work email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      const user = await signInWithEmail(email, password);
      notify({
        variant: 'success',
        title: 'Signed in to PROOFLY',
        description: user.emailVerified
          ? 'Resolving your workspace access.'
          : 'Confirm your email address to unlock workspace writes.',
      });
      navigate(
        user.emailVerified
          ? redirectTarget
          : searchParams.get('redirect')
            ? `/verify-email?redirect=${encodeURIComponent(redirectTarget)}`
            : '/verify-email',
        { replace: true }
      );
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
      notify({
        variant: 'success',
        title: 'Signed in with Google',
      });
      navigate(redirectTarget, { replace: true });
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShellLayout
      title="Sign in to PROOFLY"
      subtitle="Access your business transaction records, evidence vault, and dispute studio."
    >
      <div className="space-y-4">
        <GoogleAuthButton
          label="Continue with Google"
          loading={submitting}
          onClick={handleGoogleSignIn}
        />

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-neutral-border" />
          <span className="mx-3 shrink-0 text-[11px] uppercase tracking-wider text-slate">
            or work email
          </span>
          <div className="flex-grow border-t border-neutral-border" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <TextInput
            label="Work email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            required
          />
          <PasswordInput
            label="Password"
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Enter your password"
            required
          />
          {error && (
            <p
              role="alert"
              className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] px-3 py-2 text-xs font-medium text-[#8C2323]"
            >
              {error}
            </p>
          )}
          <div className="flex items-center justify-between text-xs">
            <Link
              to="/forgot-password"
              className="text-slate hover:text-ink underline underline-offset-4"
            >
              Forgot password?
            </Link>
            <Link
              to="/verify-email"
              className="text-slate hover:text-ink underline underline-offset-4"
            >
              Verification status
            </Link>
          </div>
          <PrimaryButton type="submit" loading={submitting} className="w-full">
            Continue to Workspace
          </PrimaryButton>
        </form>
      </div>

      <div className="mt-6 border-t border-neutral-border pt-5 text-center text-xs text-slate">
        New to PROOFLY?{' '}
        <Link
          to={
            searchParams.get('redirect')
              ? `/signup?redirect=${encodeURIComponent(redirectTarget)}`
              : '/signup'
          }
          className="font-medium text-ink underline underline-offset-4"
        >
          Create your workspace
        </Link>
      </div>
    </AuthShellLayout>
  );
};

export const SignupPage: React.FC = () => {
  useDocumentMeta({
    title: 'Create Account | PROOFLY',
    description: 'Create your PROOFLY account and prepare your first transaction workspace.',
    noindex: true,
  });

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { signUpWithEmail, signInWithGoogle } = useAuth();
  const { notify } = useToast();

  const rawRedirect = searchParams.get('redirect');
  const redirectTarget = sanitizeRedirectPath(rawRedirect);

  const [fullName, setFullName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [acceptedTerms, setAcceptedTerms] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (fullName.trim().length < 2) {
      setError('Please enter your full name (at least 2 characters).');
      return;
    }
    if (!isValidEmail(email)) {
      setError('Enter a valid work email address.');
      return;
    }
    if (password.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (!acceptedTerms) {
      setError('Please acknowledge the Terms of Service and Privacy Policy.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await signUpWithEmail(fullName, email, password);
      notify({
        variant: 'success',
        title: 'Account created',
        description: 'We sent a verification link to your email address.',
      });
      navigate(
        rawRedirect
          ? `/verify-email?redirect=${encodeURIComponent(redirectTarget)}`
          : '/verify-email',
        { replace: true }
      );
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  const handleGoogleSignup = async () => {
    setError(null);
    setSubmitting(true);
    try {
      await signInWithGoogle();
      notify({
        variant: 'success',
        title: 'Signed in with Google',
        description: rawRedirect
          ? 'Resolving your destination.'
          : 'Continue configuring your business workspace.',
      });
      navigate(rawRedirect ? redirectTarget : '/onboarding', { replace: true });
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShellLayout
      title="Create your PROOFLY account"
      subtitle="Verify your identity first, then configure your isolated business workspace."
    >
      <div className="space-y-4">
        <GoogleAuthButton
          label="Sign up with Google"
          loading={submitting}
          onClick={handleGoogleSignup}
        />

        <div className="relative flex items-center py-1">
          <div className="flex-grow border-t border-neutral-border" />
          <span className="mx-3 shrink-0 text-[11px] uppercase tracking-wider text-slate">
            or register with email
          </span>
          <div className="flex-grow border-t border-neutral-border" />
        </div>

        <form onSubmit={handleSubmit} noValidate className="space-y-4">
          <TextInput
            label="Full name"
            autoComplete="name"
            value={fullName}
            onChange={(e) => setFullName(e.target.value)}
            placeholder="Nadia Rahman"
            required
          />
          <TextInput
            label="Work email"
            type="email"
            autoComplete="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="you@company.com"
            required
          />
          <PasswordInput
            label="Password"
            autoComplete="new-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimum 8 characters"
            required
          />
          <Checkbox
            label="I agree to the PROOFLY Terms of Service and Privacy Policy."
            checked={acceptedTerms}
            onChange={(e) => setAcceptedTerms(e.target.checked)}
          />
          {error && (
            <p
              role="alert"
              className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] px-3 py-2 text-xs font-medium text-[#8C2323]"
            >
              {error}
            </p>
          )}
          <PrimaryButton type="submit" loading={submitting} className="w-full">
            Create Account
          </PrimaryButton>
        </form>
      </div>

      <div className="mt-6 border-t border-neutral-border pt-5 text-center text-xs text-slate">
        Already have an account?{' '}
        <Link
          to={
            rawRedirect ? `/login?redirect=${encodeURIComponent(redirectTarget)}` : '/login'
          }
          className="font-medium text-ink underline underline-offset-4"
        >
          Sign In
        </Link>
      </div>
    </AuthShellLayout>
  );
};

export const ForgotPasswordPage: React.FC = () => {
  useDocumentMeta({
    title: 'Reset Password | PROOFLY',
    description: 'Request a password reset email for your PROOFLY account.',
    noindex: true,
  });

  const { sendPasswordReset } = useAuth();
  const [email, setEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [submitted, setSubmitted] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isValidEmail(email)) {
      setError('Enter a valid email address.');
      return;
    }
    setError(null);
    setSubmitting(true);
    try {
      await sendPasswordReset(email);
      // Privacy-safe non-revealing confirmation regardless of account existence
      setSubmitted(true);
    } catch (err) {
      const code =
        err && typeof err === 'object' && 'code' in err
          ? String((err as { code: string }).code)
          : '';
      if (code === 'auth/user-not-found') {
        setSubmitted(true);
      } else {
        setError(mapFirebaseAuthError(err));
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <AuthShellLayout
      title="Reset your password"
      subtitle="Enter your account email and we will send recovery instructions if an account matches."
    >
      <form onSubmit={handleSubmit} noValidate className="space-y-4">
        <TextInput
          label="Account email"
          type="email"
          autoComplete="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@company.com"
          error={error ?? undefined}
          required
        />
        {submitted && (
          <div
            role="status"
            className="flex items-start gap-2.5 rounded-[4px] border border-[#C4DEC9] bg-[#EAF3ED] px-3.5 py-3 text-xs text-[#1C5332]"
          >
            <CheckCircle2 className="h-4 w-4 mt-0.5 shrink-0" aria-hidden="true" />
            <p className="leading-relaxed">
              If an account exists for that email address, password reset instructions have been
              sent. Check your inbox and spam folder.
            </p>
          </div>
        )}
        <PrimaryButton type="submit" loading={submitting} className="w-full">
          Send Reset Instructions
        </PrimaryButton>
      </form>
      <div className="mt-5 text-center">
        <SecondaryButton to="/login" size="sm">
          Return to Sign In
        </SecondaryButton>
      </div>
    </AuthShellLayout>
  );
};

export const VerifyEmailPage: React.FC = () => {
  useDocumentMeta({
    title: 'Verify Email | PROOFLY',
    description: 'Confirm your email address before creating or accessing a PROOFLY workspace.',
    noindex: true,
  });

  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { status, firebaseUser, emailVerified, resendVerification, reloadSession, logout } =
    useAuth();
  const { notify } = useToast();

  const redirectTarget = sanitizeRedirectPath(searchParams.get('redirect'));

  const [checking, setChecking] = useState(false);
  const [resending, setResending] = useState(false);
  const [cooldownSeconds, setCooldownSeconds] = useState(0);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (cooldownSeconds <= 0) return;
    const timer = window.setTimeout(() => setCooldownSeconds((c) => c - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [cooldownSeconds]);

  useEffect(() => {
    if (status === 'authenticated' && emailVerified) {
      navigate(redirectTarget, { replace: true });
    }
  }, [status, emailVerified, navigate, redirectTarget]);

  const handleRefreshVerification = async () => {
    setError(null);
    setStatusMessage(null);
    setChecking(true);
    try {
      const verified = await reloadSession();
      if (verified) {
        notify({
          variant: 'success',
          title: 'Email verified',
          description: 'Opening your workspace setup.',
        });
        navigate(redirectTarget, { replace: true });
      } else {
        setStatusMessage(
          'Your email is still marked unverified. Open the verification link in your inbox, then click Refresh Status.'
        );
      }
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setChecking(false);
    }
  };

  const handleResend = async () => {
    setError(null);
    setStatusMessage(null);
    setResending(true);
    try {
      await resendVerification();
      setCooldownSeconds(45);
      setStatusMessage('Verification email sent. Please check your inbox.');
    } catch (err) {
      setError(mapFirebaseAuthError(err));
    } finally {
      setResending(false);
    }
  };

  return (
    <AuthShellLayout
      title="Verify your email address"
      subtitle="Email verification is required before creating workspaces or managing transaction records."
    >
      {status === 'logged_out' ? (
        <div className="space-y-4">
          <p className="text-sm text-slate leading-relaxed">
            Sign in to view your email verification status or request a fresh confirmation email.
          </p>
          <div className="flex gap-2.5">
            <PrimaryButton to="/login" className="flex-1">
              Go to Sign In
            </PrimaryButton>
            <SecondaryButton to="/signup" className="flex-1">
              Create Account
            </SecondaryButton>
          </div>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="flex items-start gap-3 rounded-[4px] border border-neutral-border bg-ivory-elevated p-4">
            <MailCheck className="h-5 w-5 text-brass-text mt-0.5 shrink-0" aria-hidden="true" />
            <div className="text-xs leading-relaxed">
              <p className="font-semibold text-ink">
                Verification pending for {firebaseUser?.email ?? 'your account'}
              </p>
              <p className="mt-1 text-slate">
                PROOFLY security rules strictly enforce verified email identity for workspace
                ownership and ledger writes.
              </p>
            </div>
          </div>

          {statusMessage && (
            <p
              role="status"
              className="rounded-[4px] border border-neutral-border bg-ivory px-3 py-2 text-xs text-ink"
            >
              {statusMessage}
            </p>
          )}
          {error && (
            <p
              role="alert"
              className="rounded-[4px] border border-[#E8C1C1] bg-[#FBECEC] px-3 py-2 text-xs text-[#8C2323]"
            >
              {error}
            </p>
          )}

          <PrimaryButton
            onClick={handleRefreshVerification}
            loading={checking}
            className="w-full"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
            I&apos;ve Verified — Refresh Status
          </PrimaryButton>

          <SecondaryButton
            onClick={handleResend}
            loading={resending}
            disabled={cooldownSeconds > 0}
            className="w-full"
          >
            <ShieldCheck className="h-4 w-4" aria-hidden="true" />
            {cooldownSeconds > 0
              ? `Resend available in ${cooldownSeconds}s`
              : 'Resend Verification Email'}
          </SecondaryButton>

          <div className="pt-2 text-center">
            <button
              type="button"
              onClick={() => void logout()}
              className="text-xs text-slate hover:text-ink underline underline-offset-4 cursor-pointer"
            >
              Sign out and switch account
            </button>
          </div>
        </div>
      )}
    </AuthShellLayout>
  );
};
