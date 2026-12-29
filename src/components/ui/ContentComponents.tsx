import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Check, ChevronDown } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from './Button';

export const EyebrowLabel: React.FC<{
  children: React.ReactNode;
  inverted?: boolean;
  className?: string;
}> = ({ children, inverted = false, className = '' }) => (
  <p
    className={`font-mono text-xs font-medium tracking-[0.04em] hover-steel-text ${
      inverted ? 'text-crimson-soft/90 hover:text-ivory' : 'text-crimson hover:text-crimson-deep'
    } ${className}`}
  >
    {children}
  </p>
);

interface SectionHeadingProps {
  eyebrow?: string;
  title: string;
  subtitle?: string;
  as?: 'h1' | 'h2';
  inverted?: boolean;
  align?: 'left' | 'center';
  className?: string;
}

export const SectionHeading: React.FC<SectionHeadingProps> = ({
  eyebrow,
  title,
  subtitle,
  as = 'h2',
  inverted = false,
  className = '',
}) => {
  const HeadingTag = as;
  const headingSize =
    as === 'h1'
      ? 'text-4xl sm:text-5xl lg:text-[3.5rem] leading-[1.03]'
      : 'text-3xl sm:text-4xl lg:text-[2.75rem] leading-[1.08]';

  return (
    <div className={`max-w-2xl ${className}`}>
      {eyebrow && <EyebrowLabel inverted={inverted} className="mb-4">{eyebrow}</EyebrowLabel>}
      <HeadingTag
        className={`font-display ${headingSize} font-bold tracking-[-0.03em] hover-heading-sweep ${
          inverted ? 'text-ivory' : 'text-ink'
        }`}
      >
        {title}
      </HeadingTag>
      {subtitle && (
        <p
          className={`mt-5 text-base sm:text-lg leading-[1.6] transition-colors duration-150 ${
            inverted ? 'text-ivory/75 hover:text-ivory/95' : 'text-slate hover:text-ink'
          }`}
        >
          {subtitle}
        </p>
      )}
    </div>
  );
};

interface FeatureCardProps {
  index?: string;
  title: string;
  description: string;
  meta?: string;
  to?: string;
  actionLabel?: string;
  inverted?: boolean;
  className?: string;
}

export const FeatureCard: React.FC<FeatureCardProps> = ({
  index,
  title,
  description,
  meta,
  to = '/demo',
  actionLabel = 'Inspect in Live Workspace',
  inverted = false,
  className = '',
}) => {
  const [expanded, setExpanded] = useState(false);

  return (
    <div
      className={`group border-t pt-6 transition-colors duration-150 ${
        expanded
          ? inverted
            ? 'border-crimson-soft/60 text-ivory'
            : 'border-crimson/60 text-ink'
          : inverted
            ? 'border-white/15 text-ivory'
            : 'border-neutral-border text-ink'
      } ${className}`}
    >
      <button
        type="button"
        onClick={() => setExpanded((prev) => !prev)}
        aria-expanded={expanded}
        className="w-full text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson rounded-[2px]"
      >
        <div className="flex items-start justify-between gap-4">
          <div>
            {index && (
              <p
                className={`font-mono text-xs font-medium mb-3 transition-colors ${
                  expanded
                    ? inverted
                      ? 'text-crimson-soft'
                      : 'text-crimson'
                    : inverted
                      ? 'text-violet-soft/80'
                      : 'text-violet'
                }`}
              >
                {index}
              </p>
            )}
            <h3 className="font-display text-lg font-semibold leading-snug hover-steel-text group-hover:translate-x-1 transition-transform duration-150">
              {title}
            </h3>
          </div>
          <ChevronDown
            className={`mt-1 h-4 w-4 shrink-0 transition-transform duration-200 ${
              expanded ? 'rotate-180 text-crimson' : inverted ? 'text-ivory/60' : 'text-slate'
            }`}
            aria-hidden="true"
          />
        </div>
        <p className={`mt-2.5 text-sm leading-[1.65] ${inverted ? 'text-ivory/75' : 'text-slate'}`}>
          {description}
        </p>
      </button>

      <div className="smooth-drawer" data-open={expanded}>
        <div>
          <div
            className={`mt-4 border-t pt-4 flex flex-wrap items-center justify-between gap-3 ${
              inverted ? 'border-white/10' : 'border-neutral-border'
            }`}
          >
            <span className={`font-mono text-xs ${inverted ? 'text-ivory/65' : 'text-slate'}`}>
              {meta ?? 'Available inside PROOFLY'}
            </span>
            <Link
              to={to}
              className={`kinetic-link gap-1.5 text-xs font-semibold ${
                inverted ? 'text-crimson-soft' : 'text-crimson'
              }`}
            >
              <span>{actionLabel}</span>
              <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </div>
      </div>

      {!expanded && meta && (
        <p
          className={`mt-4 pt-3 border-t text-xs font-mono ${
            inverted ? 'border-white/10 text-ivory/60' : 'border-neutral-border text-slate'
          }`}
        >
          {meta}
        </p>
      )}
    </div>
  );
};

export const FeatureList: React.FC<{
  items: string[];
  inverted?: boolean;
  className?: string;
}> = ({ items, inverted = false, className = '' }) => (
  <ul className={`divide-y ${inverted ? 'divide-white/12 border-y border-white/12' : 'divide-neutral-border border-y border-neutral-border'} ${className}`}>
    {items.map((item) => (
      <li
        key={item}
        className="group flex items-start gap-3 py-4 text-sm leading-relaxed transition-transform duration-150 hover:translate-x-1"
      >
        <Check
          className={`w-4 h-4 mt-0.5 shrink-0 ${inverted ? 'text-crimson-soft' : 'text-crimson'}`}
          aria-hidden="true"
        />
        <span className={`${inverted ? 'text-ivory/85 group-hover:text-ivory' : 'text-ink'}`}>{item}</span>
      </li>
    ))}
  </ul>
);

export const TrustStatement: React.FC<{
  statement: string;
  attribution: string;
  inverted?: boolean;
}> = ({ statement, attribution, inverted = false }) => (
  <div
    className={`border-t pt-6 ${
      inverted ? 'border-white/15 text-ivory' : 'border-neutral-border text-ink'
    }`}
  >
    <p className="font-calligraphic italic text-2xl sm:text-3xl font-semibold leading-snug tracking-[-0.015em] hover-heading-sweep">
      “{statement}”
    </p>
    <p className={`mt-3 text-xs font-mono ${inverted ? 'text-violet-soft/80' : 'text-violet'}`}>
      {attribution}
    </p>
  </div>
);

export const StatDisplay: React.FC<{
  label: string;
  value: string;
  caption?: string;
  inverted?: boolean;
}> = ({ label, value, caption, inverted = false }) => (
  <div
    className={`group border-t pt-5 ${inverted ? 'border-white/15' : 'border-neutral-border'}`}
  >
    <p className={`text-xs font-medium ${inverted ? 'text-ivory/70' : 'text-slate'}`}>{label}</p>
    <p className={`mt-2 font-display font-tabular text-3xl sm:text-4xl font-bold tracking-[-0.03em] transition-transform duration-150 group-hover:translate-x-1 ${inverted ? 'text-ivory' : 'text-ink'}`}>
      {value}
    </p>
    {caption && (
      <p className={`mt-1.5 text-xs ${inverted ? 'text-ivory/60' : 'text-slate'}`}>{caption}</p>
    )}
  </div>
);

interface CTASectionProps {
  headline: string;
  subtitle: string;
  primaryLabel: string;
  primaryTo: string;
  secondaryLabel?: string;
  secondaryTo?: string;
}

export const CTASection: React.FC<CTASectionProps> = ({
  headline,
  subtitle,
  primaryLabel,
  primaryTo,
  secondaryLabel,
  secondaryTo,
}) => (
  <div className="border-t border-b border-white/15 bg-ink text-ivory py-14 sm:py-20">
    <div className="max-w-3xl">
      <EyebrowLabel inverted className="mb-4">
        Ready for connected records
      </EyebrowLabel>
      <h2 className="font-display text-3xl sm:text-5xl font-bold tracking-[-0.03em] leading-[1.06] text-ivory hover-heading-sweep">
        {headline}
      </h2>
      <p className="mt-5 max-w-xl text-base sm:text-lg text-ivory/75 leading-[1.6]">{subtitle}</p>
      <div className="mt-10 flex flex-wrap items-center gap-4">
        <PrimaryButton tone="crimson" size="lg" to={primaryTo}>
          {primaryLabel}
        </PrimaryButton>
        {secondaryLabel && secondaryTo && (
          <SecondaryButton inverted size="lg" to={secondaryTo}>
            {secondaryLabel}
          </SecondaryButton>
        )}
      </div>
    </div>
  </div>
);
