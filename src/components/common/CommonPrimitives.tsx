import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';

export const Divider: React.FC<{ dark?: boolean; className?: string }> = ({
  dark = false,
  className = '',
}) => (
  <hr
    className={`border-0 border-t ${dark ? 'border-white/15' : 'border-neutral-border'} ${className}`}
  />
);

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export const Breadcrumbs: React.FC<{ items: BreadcrumbItem[]; dark?: boolean }> = ({
  items,
  dark = false,
}) => {
  return (
    <nav aria-label="Breadcrumb" className="mb-6">
      <ol className="flex flex-wrap items-center gap-1.5 text-xs">
        {items.map((item, idx) => {
          const isLast = idx === items.length - 1;
          return (
            <li key={`${item.label}-${idx}`} className="inline-flex items-center gap-1.5">
              {idx > 0 && (
                <ChevronRight
                  className={`w-3.5 h-3.5 ${dark ? 'text-ivory/45' : 'text-slate'}`}
                  aria-hidden="true"
                />
              )}
              {item.to && !isLast ? (
                <Link
                  to={item.to}
                  className={`hover:underline transition-colors ${
                    dark ? 'text-ivory/75 hover:text-ivory' : 'text-slate hover:text-ink'
                  }`}
                >
                  {item.label}
                </Link>
              ) : (
                <span
                  aria-current={isLast ? 'page' : undefined}
                  className={`font-medium ${dark ? 'text-ivory' : 'text-ink'}`}
                >
                  {item.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
};

export const LoadingIndicator: React.FC<{ label?: string; fullPage?: boolean }> = ({
  label = 'Loading view...',
  fullPage = false,
}) => {
  return (
    <div
      role="status"
      aria-live="polite"
      className={`flex flex-col items-center justify-center gap-3 ${
        fullPage ? 'min-h-[55vh]' : 'py-8'
      }`}
    >
      <div
        className="w-6 h-6 rounded-full border-2 border-neutral-border border-t-ink animate-spin"
        aria-hidden="true"
      />
      <span className="text-sm text-slate">{label}</span>
    </div>
  );
};
