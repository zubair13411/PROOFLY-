import React from 'react';

type SectionTone = 'ivory' | 'elevated' | 'ink' | 'charcoal' | 'white';

interface SectionProps {
  id?: string;
  tone?: SectionTone;
  bordered?: boolean;
  spacing?: 'compact' | 'standard' | 'spacious';
  className?: string;
  children: React.ReactNode;
}

const toneClasses: Record<SectionTone, string> = {
  ivory: 'bg-ivory text-ink',
  elevated: 'bg-ivory-elevated text-ink',
  white: 'bg-white text-ink',
  ink: 'bg-ink text-ivory',
  charcoal: 'bg-charcoal text-ivory',
};

const spacingClasses: Record<'compact' | 'standard' | 'spacious', string> = {
  compact: 'py-12 md:py-16',
  standard: 'py-16 md:py-24',
  spacious: 'py-20 md:py-28',
};

export const Section: React.FC<SectionProps> = ({
  id,
  tone = 'ivory',
  bordered = false,
  spacing = 'standard',
  className = '',
  children,
}) => {
  const borderClass = bordered
    ? tone === 'ink' || tone === 'charcoal'
      ? 'border-b border-white/12'
      : 'border-b border-neutral-border'
    : '';

  return (
    <section
      id={id}
      className={`${toneClasses[tone]} ${spacingClasses[spacing]} ${borderClass} ${className}`}
    >
      {children}
    </section>
  );
};
