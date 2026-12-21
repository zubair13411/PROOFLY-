import React from 'react';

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
      className={`inline-flex flex-wrap gap-1 rounded-[6px] border p-1 ${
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
            className={`rounded-[4px] px-3.5 py-2 text-xs font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
              selected
                ? dark
                  ? 'bg-brass text-ink'
                  : 'bg-ink text-ivory'
                : dark
                  ? 'text-ivory/80 hover:text-ivory hover:bg-white/10'
                  : 'text-slate hover:text-ink hover:bg-white'
            }`}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
