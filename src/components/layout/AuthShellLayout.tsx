import React from 'react';
import { Link } from 'react-router-dom';
import { ArrowLeft } from 'lucide-react';
import { Logo } from '../common/Logo';

interface AuthShellLayoutProps {
  title: string;
  subtitle: string;
  children: React.ReactNode;
}

export const AuthShellLayout: React.FC<AuthShellLayoutProps> = ({
  title,
  subtitle,
  children,
}) => {
  return (
    <div className="min-h-screen bg-ivory text-ink flex flex-col">
      <header className="border-b border-neutral-border bg-ivory px-4 sm:px-6 h-16 flex items-center justify-between">
        <Logo />
        <Link
          to="/"
          className="inline-flex items-center gap-1.5 text-xs font-medium text-slate hover:text-ink transition-colors"
        >
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Back to website</span>
        </Link>
      </header>

      <main className="flex-1 flex items-center justify-center px-4 py-12">
        <div className="w-full max-w-[440px] rounded-[6px] border border-neutral-border bg-white p-6 sm:p-8 shadow-sm">
          <div className="mb-6">
            <h1 className="font-display text-2xl font-semibold text-ink">{title}</h1>
            <p className="mt-1.5 text-sm text-slate leading-relaxed">{subtitle}</p>
          </div>
          {children}
        </div>
      </main>
    </div>
  );
};
