import React, { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown } from 'lucide-react';
import type { NavDropdownItem } from '../../types/marketing';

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
        className={`inline-flex items-center gap-1 py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
          inverted
            ? isActive
              ? 'text-brass'
              : 'text-ivory/85 hover:text-ivory'
            : isActive
              ? 'text-ink underline underline-offset-8 decoration-brass decoration-2'
              : 'text-slate hover:text-ink'
        }`}
      >
        <span>{label}</span>
        <ChevronDown
          className={`h-3.5 w-3.5 transition-transform duration-150 ${open ? 'rotate-180' : ''}`}
          aria-hidden="true"
        />
      </button>

      {open && (
        <div
          role="menu"
          className="absolute left-0 top-full z-40 mt-2.5 w-72 rounded-[6px] border border-neutral-border bg-white p-1.5 shadow-xl"
        >
          {items.map((item) => (
            <Link
              key={item.to + item.label}
              to={item.to}
              role="menuitem"
              onClick={() => setOpen(false)}
              className="block rounded-[4px] px-3 py-2.5 transition-colors hover:bg-ivory-elevated focus-visible:bg-ivory-elevated"
            >
              <span className="block text-sm font-medium text-ink">{item.label}</span>
              <span className="mt-0.5 block text-xs text-slate leading-relaxed">
                {item.description}
              </span>
            </Link>
          ))}
        </div>
      )}
    </div>
  );
};
