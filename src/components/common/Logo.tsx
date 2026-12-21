import React from 'react';
import { Link } from 'react-router-dom';
import { BrandMark } from './BrandMark';

interface LogoProps {
  to?: string;
  inverted?: boolean;
  compact?: boolean;
}

export const Logo: React.FC<LogoProps> = ({ to = '/', inverted = false, compact = false }) => {
  const textColor = inverted ? 'text-ivory' : 'text-ink';

  return (
    <Link
      to={to}
      className={`inline-flex items-center gap-2.5 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass rounded-sm ${textColor}`}
      aria-label="PROOFLY Home"
    >
      <BrandMark className="w-6 h-6 shrink-0" inverted={inverted} />
      {!compact && (
        <span className="font-display font-bold text-base tracking-[-0.02em] whitespace-nowrap shrink-0">
          PROOFLY
        </span>
      )}
    </Link>
  );
};
