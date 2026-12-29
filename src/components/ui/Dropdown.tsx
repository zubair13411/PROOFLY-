import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import type { NavDropdownItem } from '../../types/marketing';
import { fastTransition } from '../../lib/motion';

interface DropdownProps {
  label: string;
  items: NavDropdownItem[];
  isActive?: boolean;
  inverted?: boolean;
}

export const Dropdown: React.FC<DropdownProps> = ({
  label,
  items,
  isActive = false,
  inverted = false,
}) => {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const handleClickOutside = (event: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setOpen(false);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [open]);

  return (
    <div ref={containerRef} className="relative inline-flex items-center">
      <button
        type="button"
        aria-expanded={open}
        aria-haspopup="menu"
        onClick={() => setOpen((prev) => !prev)}
        className={`relative inline-flex items-center gap-1 py-2 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          inverted
            ? isActive
              ? 'text-ivory'
              : 'text-ivory/80 hover:text-ivory'
            : isActive
              ? 'text-ink'
              : 'text-slate hover:text-ink'
        }`}
      >
        <span>{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
        {isActive && (
          <span
            className={`absolute inset-x-0 -bottom-0.5 h-[2px] ${
              inverted ? 'bg-ivory' : 'bg-gradient-to-r from-crimson to-violet'
            }`}
            aria-hidden="true"
          />
        )}
      </button>

      <AnimatePresence>
        {open && (
          <motion.div
            role="menu"
            initial={{ opacity: 0, y: 6 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 4 }}
            transition={fastTransition}
            className="absolute left-0 top-full z-40 mt-2.5 w-72 rounded-[6px] border border-neutral-border bg-white p-1.5 shadow-xl"
          >
            {items.map((item) => (
              <Link
                key={item.to + item.label}
                to={item.to}
                role="menuitem"
                onClick={() => setOpen(false)}
                className="group block rounded-[4px] px-3 py-2.5 transition-colors hover:bg-crimson-tint/60 focus-visible:bg-crimson-tint/60"
              >
                <span className="block text-sm font-medium text-ink transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-crimson">{item.label}</span>
                <span className="mt-0.5 block text-xs text-slate leading-relaxed">
                  {item.description}
                </span>
              </Link>
            ))}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
};
