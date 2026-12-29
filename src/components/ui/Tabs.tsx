import React from 'react';
import { motion } from 'motion/react';
import { fastTransition } from '../../lib/motion';

export interface TabOption<T extends string = string> {
  id: T;
  label: string;
}

interface TabsProps<T extends string = string> {
  options: TabOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  dark?: boolean;
}

export function Tabs<T extends string = string>({
  options,
  value,
  onChange,
  ariaLabel,
  dark = false,
}: TabsProps<T>) {
  return (
    <div
      role="tablist"
      aria-label={ariaLabel}
      className={`inline-flex flex-wrap gap-1 rounded-[4px] border p-1 ${
        dark
          ? 'border-white/15 bg-charcoal'
          : 'border-neutral-border bg-ivory-elevated'
      }`}
    >
      {options.map((option) => {
        const selected = option.id === value;
        return (
          <button
            key={option.id}
            type="button"
            role="tab"
            aria-selected={selected}
            onClick={() => onChange(option.id)}
            className={`relative rounded-[3px] px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selected
                ? dark
                  ? 'text-ink'
                  : 'text-ivory'
                : dark
                  ? 'text-ivory/80 hover:text-ivory'
                  : 'text-slate hover:text-ink'
            }`}
          >
            {selected && (
              <motion.span
                layoutId={`proofly-tabs-${ariaLabel.replace(/\s+/g, '-')}`}
                transition={fastTransition}
                className={`absolute inset-0 rounded-[3px] border-b-2 border-crimson ${
                  dark ? 'bg-ivory' : 'bg-ink'
                }`}
                aria-hidden="true"
              />
            )}
            <span className="relative z-10">{option.label}</span>
          </button>
        );
      })}
    </div>
  );
}
