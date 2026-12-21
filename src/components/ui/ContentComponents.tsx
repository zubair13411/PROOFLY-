import React from 'react';
import { Check } from 'lucide-react';
import { PrimaryButton, SecondaryButton } from './Button';

export const EyebrowLabel: React.FC<{
  children: React.ReactNode;
  inverted?: boolean;
  className?: string;
}> = ({ children, inverted = false, className = '' }) => (
  <p
    className={`text-xs font-medium tracking-[0.06em] uppercase ${
      inverted ? 'text-brass' : 'text-brass-text'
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
  align = 'left',
  className = '',
}) => {
  const alignClass = align === 'center' ? 'text-center mx-auto max-w-2xl' : 'max-w-2xl';
  const HeadingTag = as;
  const headingSize =
    as === 'h1'
      ? 'text-3xl sm:text-4xl lg:text-[2.65rem] leading-[1.1]'
      : 'text-2xl sm:text-3xl lg:text-[2.25rem] leading-[1.15]';

  return (
    <div className={`${alignClass} ${className}`}>
      {eyebrow && <EyebrowLabel inverted={inverted} className="mb-3">{eyebrow}</EyebrowLabel>}
      <HeadingTag
        className={`font-display ${headingSize} font-semibold tracking-[-0.02em] ${
          inverted ? 'text-ivory' : 'text-ink'
        }`}
      >
        {title}
      </HeadingTag>
      {subtitle && (
        <p
          className={`mt-4 text-base leading-[1.6] ${
            inverted ? 'text-ivory/80' : 'text-slate'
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
  inverted?: boolean;
  className?: string;
}

export const FeatureCard: React.FC<FeatureCardProps> = ({
  index,
  title,
  description,
  meta,
  inverted = false,
  className = '',
}) => (
  <div
    className={`rounded-[6px] border p-6 transition-colors duration-200 ${
      inverted
        ? 'border-white/15 bg-charcoal/70 text-ivory'
        : 'border-neutral-border bg-white text-ink'
    } ${className}`}
  >
    {index && (
      <p className={`font-mono text-xs font-medium mb-3 ${inverted ? 'text-brass' : 'text-brass-text'}`}>
        {index}
      </p>
    )}
    <h3 className="font-display text-lg font-semibold leading-snug">{title}</h3>
    <p className={`mt-2.5 text-sm leading-[1.6] ${inverted ? 'text-ivory/80' : 'text-slate'}`}>
      {description}
    </p>
    {meta && (
      <p className={`mt-4 pt-3 border-t text-xs font-mono ${
        inverted ? 'border-white/10 text-ivory/65' : 'border-neutral-border text-slate'
      }`}>
        {meta}
      </p>
    )}
  </div>
);

export const FeatureList: React.FC<{
  items: string[];
  inverted?: boolean;
  className?: string;
}> = ({ items, inverted = false, className = '' }) => (
  <ul className={`space-y-2.5 ${className}`}>
    {items.map((item) => (
      <li key={item} className="flex items-start gap-2.5 text-sm leading-relaxed">
        <Check
          className={`w-4 h-4 mt-1 shrink-0 ${inverted ? 'text-brass' : 'text-brass-text'}`}
          aria-hidden="true"
        />
        <span className={inverted ? 'text-ivory/85' : 'text-ink'}>{item}</span>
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
    className={`rounded-[6px] border px-6 py-5 ${
      inverted
        ? 'border-white/15 bg-charcoal text-ivory'
        : 'border-neutral-border bg-ivory-elevated text-ink'
    }`}
  >
    <p className="font-editorial text-xl sm:text-2xl leading-snug tracking-[-0.01em]">
      “{statement}”
    </p>
    <p className={`mt-3 text-xs font-medium ${inverted ? 'text-brass' : 'text-slate'}`}>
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
    className={`border-t pt-4 ${inverted ? 'border-white/15' : 'border-neutral-border'}`}
  >
    <p className={`text-xs font-medium ${inverted ? 'text-ivory/70' : 'text-slate'}`}>{label}</p>
    <p className={`mt-1.5 font-display font-tabular text-2xl sm:text-3xl font-semibold ${inverted ? 'text-ivory' : 'text-ink'}`}>
      {value}
    </p>
    {caption && (
      <p className={`mt-1 text-xs ${inverted ? 'text-ivory/60' : 'text-slate'}`}>{caption}</p>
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
  <div className="rounded-[6px] bg-ink text-ivory px-6 py-12 sm:px-12 sm:py-16 border border-white/10">
    <div className="max-w-2xl">
      <EyebrowLabel inverted className="mb-3">
        Ready for connected records
      </EyebrowLabel>
      <h2 className="font-display text-3xl sm:text-4xl font-semibold leading-[1.12] text-ivory">
        {headline}
      </h2>
      <p className="mt-4 text-base text-ivory/80 leading-[1.6]">{subtitle}</p>
      <div className="mt-8 flex flex-wrap items-center gap-3">
        <PrimaryButton inverted size="lg" to={primaryTo}>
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
