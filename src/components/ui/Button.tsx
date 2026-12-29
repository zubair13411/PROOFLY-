import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { Loader2 } from 'lucide-react';
import { computeMagneticOffset } from '../three/transactionVaultMath';

type ButtonSize = 'sm' | 'md' | 'lg';
type ButtonTone = 'ink' | 'crimson' | 'violet';

interface SharedButtonProps {
  children: React.ReactNode;
  size?: ButtonSize;
  tone?: ButtonTone;
  loading?: boolean;
  disabled?: boolean;
  to?: string;
  onClick?: React.MouseEventHandler<HTMLButtonElement>;
  type?: 'button' | 'submit' | 'reset';
  className?: string;
  magnetic?: boolean;
  'aria-label'?: string;
  'aria-expanded'?: boolean;
  'aria-controls'?: string;
}

const sizeClasses: Record<ButtonSize, string> = {
  sm: 'h-9 px-4 text-xs',
  md: 'h-10 px-5 text-sm',
  lg: 'h-12 px-7 text-sm',
};

const baseClasses =
  'group relative overflow-hidden inline-flex items-center justify-center gap-2 font-medium rounded-[4px] whitespace-nowrap shrink-0 transition-[background-color,border-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-crimson focus-visible:ring-offset-2 active:scale-[0.97] disabled:opacity-55 disabled:cursor-not-allowed cursor-pointer';

function useButtonMicroInteraction(enabled: boolean, disabled: boolean) {
  const elRef = useRef<HTMLElement | null>(null);
  const sheenRef = useRef<HTMLSpanElement | null>(null);
  const rafRef = useRef(0);
  const [tapBurst, setTapBurst] = useState<{ id: number; x: number; y: number } | null>(null);

  useEffect(() => {
    return () => {
      if (rafRef.current) window.cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const onPointerMove = (e: React.PointerEvent<HTMLElement>) => {
    if (!enabled || disabled || e.pointerType === 'touch') return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const node = elRef.current;
    if (!node) return;
    const clientX = e.clientX;
    const clientY = e.clientY;
    if (rafRef.current) return;
    rafRef.current = window.requestAnimationFrame(() => {
      rafRef.current = 0;
      const target = elRef.current;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      const offset = computeMagneticOffset(clientX, clientY, rect, 6);
      target.style.transform = `translate3d(${offset.x}px, ${offset.y}px, 0)`;
      if (sheenRef.current) {
        const px = rect.width > 0 ? ((clientX - rect.left) / rect.width) * 100 : 50;
        const py = rect.height > 0 ? ((clientY - rect.top) / rect.height) * 100 : 50;
        sheenRef.current.style.background = `radial-gradient(130px circle at ${px.toFixed(1)}% ${py.toFixed(1)}%, rgba(251,113,133,0.26), rgba(167,139,250,0.12) 48%, transparent 72%)`;
      }
    });
  };

  const onPointerLeave = () => {
    if (rafRef.current) {
      window.cancelAnimationFrame(rafRef.current);
      rafRef.current = 0;
    }
    if (elRef.current) {
      elRef.current.style.transform = '';
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLElement>) => {
    if (disabled || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    const node = elRef.current;
    if (!node) return;
    const rect = node.getBoundingClientRect();
    const x = e.clientX ? e.clientX - rect.left : rect.width / 2;
    const y = e.clientY ? e.clientY - rect.top : rect.height / 2;
    setTapBurst({ id: Date.now(), x, y });
  };

  return {
    elRef,
    sheenRef,
    tapBurst,
    clearBurst: () => setTapBurst(null),
    onPointerMove,
    onPointerLeave,
    onPointerDown,
  };
}

const MagneticActionShell: React.FC<{
  variantClasses: string;
  shared: SharedButtonProps;
}> = ({ variantClasses, shared }) => {
  const {
    children,
    size = 'md',
    loading = false,
    disabled = false,
    to,
    onClick,
    type = 'button',
    className = '',
    magnetic = true,
    tone: _tone,
    ...aria
  } = shared;

  const micro = useButtonMicroInteraction(magnetic, disabled || loading);
  const combined = `${baseClasses} ${sizeClasses[size]} ${variantClasses} ${className}`;

  const interactiveOverlays = (
    <>
      <span
        ref={micro.sheenRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 opacity-0 transition-opacity duration-150 group-hover:opacity-100"
      />
      <AnimatePresence>
        {micro.tapBurst && (
          <motion.span
            key={micro.tapBurst.id}
            aria-hidden="true"
            initial={{ scale: 0, opacity: 0.45 }}
            animate={{ scale: 2.6, opacity: 0 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.36, ease: [0.16, 1, 0.3, 1] }}
            onAnimationComplete={micro.clearBurst}
            style={{
              left: micro.tapBurst.x - 36,
              top: micro.tapBurst.y - 36,
            }}
            className="pointer-events-none absolute h-[72px] w-[72px] rounded-full bg-current/25"
          />
        )}
      </AnimatePresence>
    </>
  );

  if (to && !disabled) {
    return (
      <Link
        ref={(node) => {
          micro.elRef.current = node;
        }}
        to={to}
        onPointerMove={micro.onPointerMove}
        onPointerLeave={micro.onPointerLeave}
        onPointerDown={micro.onPointerDown}
        className={combined}
        {...aria}
      >
        {interactiveOverlays}
        {loading && <Loader2 className="relative z-10 w-4 h-4 animate-spin" aria-hidden="true" />}
        <span className="relative z-10 inline-flex items-center gap-2 transition-transform duration-150 group-hover:translate-x-[1px]">
          {children}
        </span>
      </Link>
    );
  }

  return (
    <button
      ref={(node) => {
        micro.elRef.current = node;
      }}
      type={type}
      disabled={disabled || loading}
      aria-busy={loading || undefined}
      onClick={onClick}
      onPointerMove={micro.onPointerMove}
      onPointerLeave={micro.onPointerLeave}
      onPointerDown={micro.onPointerDown}
      className={combined}
      {...aria}
    >
      {interactiveOverlays}
      {loading && <Loader2 className="relative z-10 w-4 h-4 animate-spin" aria-hidden="true" />}
      <span className="relative z-10 inline-flex items-center gap-2 transition-transform duration-150 group-hover:translate-x-[1px]">
        {children}
      </span>
    </button>
  );
};

export const PrimaryButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  tone = 'ink',
  ...props
}) => {
  const style =
    tone === 'crimson'
      ? 'bg-crimson text-ivory hover:bg-crimson-deep'
      : tone === 'violet'
        ? 'bg-violet text-ivory hover:bg-violet-deep'
        : inverted
          ? 'bg-ivory text-ink hover:bg-white focus-visible:ring-ivory'
          : 'bg-ink text-ivory hover:bg-charcoal';
  return <MagneticActionShell variantClasses={style} shared={{ ...props, tone }} />;
};

export const SecondaryButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  ...props
}) => {
  const style = inverted
    ? 'border border-white/25 bg-transparent text-ivory hover:border-crimson-soft/60 hover:bg-white/10 focus-visible:ring-ivory'
    : 'border border-neutral-border bg-white text-ink hover:border-crimson/45 hover:bg-ivory-elevated';
  return <MagneticActionShell variantClasses={style} shared={props} />;
};

export const TextButton: React.FC<SharedButtonProps & { inverted?: boolean }> = ({
  inverted = false,
  ...props
}) => {
  const style = inverted
    ? 'bg-transparent text-ivory/90 hover:text-crimson-soft px-2'
    : 'bg-transparent text-ink hover:text-crimson px-2';
  return <MagneticActionShell variantClasses={style} shared={{ ...props, magnetic: false }} />;
};

export const IconButton: React.FC<
  Omit<SharedButtonProps, 'size'> & { inverted?: boolean; 'aria-label': string }
> = ({ inverted = false, children, className = '', ...props }) => {
  const style = inverted
    ? 'h-10 w-10 p-0 border border-white/20 text-ivory hover:border-crimson-soft/50 hover:bg-white/10'
    : 'h-10 w-10 p-0 border border-neutral-border bg-white text-ink hover:border-crimson/40 hover:bg-ivory-elevated';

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
