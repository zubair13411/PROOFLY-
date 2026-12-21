import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ChevronDown } from 'lucide-react';
import { fastTransition } from '../../lib/motion';

export interface AccordionItem {
  id: string;
  question: string;
  answer: string;
  linkLabel?: string;
  linkTo?: string;
}

export const Accordion: React.FC<{
  items: AccordionItem[];
  defaultOpenId?: string;
  dark?: boolean;
}> = ({ items, defaultOpenId, dark = false }) => {
  const [openId, setOpenId] = useState<string | null>(defaultOpenId ?? null);

  return (
    <div
      className={`divide-y rounded-[6px] border ${
        dark
          ? 'divide-white/12 border-white/15 bg-charcoal/50'
          : 'divide-neutral-border border-neutral-border bg-white'
      }`}
    >
      {items.map((item) => {
        const isOpen = openId === item.id;
        const triggerId = `accordion-trigger-${item.id}`;
        const panelId = `accordion-panel-${item.id}`;
        return (
          <div key={item.id}>
            <button
              id={triggerId}
              type="button"
              aria-expanded={isOpen}
              aria-controls={panelId}
              onClick={() => setOpenId(isOpen ? null : item.id)}
              className={`flex w-full items-center justify-between gap-4 px-5 py-4 text-left text-sm font-medium transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brass ${
                dark ? 'text-ivory hover:bg-white/5' : 'text-ink hover:bg-ivory-elevated'
              }`}
            >
              <span>{item.question}</span>
              <ChevronDown
                className={`h-4 w-4 shrink-0 transition-transform duration-200 ${
                  isOpen ? 'rotate-180' : ''
                } ${dark ? 'text-brass' : 'text-slate'}`}
                aria-hidden="true"
              />
            </button>
            <AnimatePresence initial={false}>
              {isOpen && (
                <motion.div
                  id={panelId}
                  role="region"
                  aria-labelledby={triggerId}
                  initial={{ opacity: 0, height: 0 }}
                  animate={{ opacity: 1, height: 'auto' }}
                  exit={{ opacity: 0, height: 0 }}
                  transition={fastTransition}
                  className="overflow-hidden"
                >
                  <div
                    className={`px-5 pb-4 text-sm leading-[1.6] ${
                      dark ? 'text-ivory/80' : 'text-slate'
                    }`}
                  >
                    <p>{item.answer}</p>
                    {item.linkLabel && item.linkTo && (
                      <Link
                        to={item.linkTo}
                        className={`mt-2.5 inline-block text-xs font-semibold underline underline-offset-4 ${
                          dark ? 'text-brass hover:text-ivory' : 'text-ink hover:text-brass-text'
                        }`}
                      >
                        {item.linkLabel}
                      </Link>
                    )}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        );
      })}
    </div>
  );
};
