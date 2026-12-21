import React from 'react';
import { Link } from 'react-router-dom';
import { Loader2 } from 'lucide-react';

type ButtonSize = 'sm' | 'md' | 'lg';

interface SharedButtonProps {
  children: React.ReactNode;
  size?: ButtonSize;
  loading?: boolean;
  disabled?: boolean;
  to?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  type?: 'button' | 'submit' | 'reset';
  className?: string;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-9 px-3.5 text-xs',
  md: 'h-10 px-5 text-sm',
  lg: 'h-11 px-6 text-sm',
};

const baseClasses =
  'inline-flex items-center justify-center gap-2 font-medium rounded-[4px] whitespace-nowrap shrink-0 transition-colors duration-150 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2 disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer';

function renderButtonOrLink(
  variantClasses: string,
  {
    children,
    size = 'md',
    loading = false,
    disabled = false,
    to,
    onClick,
    type = 'button',
    className = '',
    ...aria
  }: SharedButtonProps
) {
  const combined = `${baseClasses} ${sizeClasses[size]} ${variantClasses} ${className}`;

  if (to && !disabled) {
    return (
      <Link to={to} className={combined} {...aria}>
        {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
        {children}
      </Link>
    );
  }

  return (
    <button
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={onClick}
      className={combined}
      {...aria}
    >
      {loading && <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />}
      {children}
    </button>
  );
}

export const PrimaryButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  ...props
}) => {
  const style = inverted
    ? 'bg-brass text-ink hover:bg-[#c2a87e]'
    : 'bg-ink text-ivory hover:bg-charcoal';
  return renderButtonOrLink(style, props);
};

export const SecondaryButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  ...props
}) => {
  const style = inverted
    ? 'border border-white/25 bg-transparent text-ivory hover:bg-white/10'
    : 'border border-neutral-border bg-white text-ink hover:bg-ivory-elevated';
  return renderButtonOrLink(style, props);
};

export const TextButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  ...props
}) => {
  const style = inverted
    ? 'bg-transparent text-ivory/90 hover:text-ivory underline-offset-4 hover:underline px-2'
    : 'bg-transparent text-ink hover:text-charcoal underline-offset-4 hover:underline px-2';
  return renderButtonOrLink(style, props);
};

export const IconButton: React.FC<
  Omit<SharedButtonProps, 'size'> & { inverted?: boolean; 'aria-label': string }
> = ({ inverted = false, children, className = '', ...props }) => {
  const style = inverted
    ? 'h-10 w-10 p-0 border border-white/20 text-ivory hover:bg-white/10'
    : 'h-10 w-10 p-0 border border-neutral-border bg-white text-ink hover:bg-ivory-elevated';

  return (
    <button
      type={props.type ?? 'button'}
      disabled={props.disabled || props.loading}
      onClick={props.onClick}
      aria-label={props['aria-label']}
      aria-expanded={props['aria-expanded']}
      aria-controls={props['aria-controls']}
      className={`${baseClasses} ${style} ${className}`}
    >
      {props.loading ? <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" /> : children}
    </button>
  );
};
