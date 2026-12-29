import React from 'react';

interface BrandMarkProps {
  className?: string;
  inverted?: boolean;
}

export const BrandMark: React.FC<BrandMarkProps> = ({ className = 'w-6 h-6', inverted = false }) => {
  const frameStroke = inverted ? '#FAFAFA' : '#09090B';
  const accentFill = inverted ? '#D4D4D8' : '#52525B';

  return (
    <svg
      viewBox="0 0 28 28"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <rect x="2.5" y="2.5" width="23" height="23" rx="2" stroke={frameStroke} strokeWidth="1.75" />
      <path d="M8.5 9.5H19.5" stroke={frameStroke} strokeWidth="1.75" strokeLinecap="square" />
      <path d="M8.5 14H15.5" stroke={frameStroke} strokeWidth="1.75" strokeLinecap="square" />
      <path d="M8.5 18.5H13.5" stroke={frameStroke} strokeWidth="1.75" strokeLinecap="square" />
      <rect x="16.5" y="16" width="4" height="4" rx="0.5" fill={accentFill} />
    </svg>
  );
};
