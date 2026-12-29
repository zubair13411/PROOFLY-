import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { SCATTERED_RECORDS } from '../../data/marketingData';
import { fadeSlideUp, fastTransition, staggerContainer, viewportRevealProps } from '../../lib/motion';

export const ProblemSection: React.FC = () => {
  const [activeId, setActiveId] = useState<string>(SCATTERED_RECORDS[0].id);
  const activeRecord =
    SCATTERED_RECORDS.find((r) => r.id === activeId) ?? SCATTERED_RECORDS[0];

  return (
    <Section tone="white" bordered spacing="spacious">
      <Container>
        <div className="grid gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5 lg:sticky lg:top-28">
            <SectionHeading
              eyebrow="01. The Fragmentation Problem"
              title="Business records scatter. Disputes punish the gaps."
              subtitle="When a buyer files a chargeback or a carrier loses a parcel, teams burn hours hunting across disconnected inboxes, phones, and folders."
            />

            <AnimatePresence mode="wait">
              <motion.div
                key={activeRecord.id}
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -4 }}
                transition={fastTransition}
                className="mt-10 border-t-2 border-crimson pt-6"
              >
                <p className="font-mono text-xs text-violet font-medium">
                  Selected failure point · {activeRecord.channel}
                </p>
                <h3 className="mt-2 font-display text-xl font-semibold text-ink hover-heading-sweep">
                  {activeRecord.title}
                </h3>
                <p className="mt-3 text-sm leading-[1.65] text-slate">
                  {activeRecord.missingContext}
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                  <p className="font-mono text-xs font-medium text-crimson">
                    Risk: {activeRecord.transactionTag}
                  </p>
                  <Link
                    to="/demo"
                    className="kinetic-link gap-1 font-mono text-xs font-semibold text-ink hover:text-crimson"
                  >
                    <span>See linked fix in Demo</span>
                    <ArrowUpRight className="h-3.5 w-3.5 text-crimson" aria-hidden="true" />
                  </Link>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <motion.div
            variants={staggerContainer}
            {...viewportRevealProps}
            className="lg:col-span-6 lg:col-start-7 divide-y divide-neutral-border border-y border-neutral-border"
          >
            {SCATTERED_RECORDS.map((item, idx) => {
              const selected = item.id === activeId;
              return (
                <motion.div
                  key={item.id}
                  variants={fadeSlideUp}
                  className={`relative transition-colors duration-150 ${
                    selected ? 'bg-crimson-tint/55' : 'bg-white hover:bg-ivory'
                  }`}
                >
                  {selected && (
                    <span
                      className="absolute inset-y-3 left-0 w-[2.5px] bg-crimson"
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveId(item.id)}
                    aria-expanded={selected}
                    className="group w-full py-6 px-4 text-left cursor-pointer"
                  >
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <div className="flex items-baseline gap-4">
                        <span
                          className={`font-mono text-xs font-tabular font-semibold transition-colors ${
                            selected ? 'text-crimson' : 'text-slate'
                          }`}
                        >
                          0{idx + 1}
                        </span>
                        <h3 className="font-display text-lg font-semibold text-ink transition-transform duration-150 group-hover:translate-x-1.5">
                          {item.title}
                        </h3>
                      </div>
                      <span className="font-mono text-xs text-slate">
                        {item.channel}
                      </span>
                    </div>

                    <div className="mt-2.5 pl-8 flex flex-wrap items-center justify-between gap-3">
                      <p className="font-mono text-xs text-slate truncate max-w-full">
                        {item.fragmentExample}
                      </p>
                      <span
                        className={`text-xs font-medium transition-colors ${
                          selected ? 'text-crimson font-semibold underline underline-offset-4' : 'text-slate group-hover:text-crimson'
                        }`}
                      >
                        {selected ? 'Expanded' : 'Inspect gap'}
                      </span>
                    </div>
                  </button>

                  <div className="smooth-drawer" data-open={selected}>
                    <div>
                      <div className="px-4 pb-6 pl-12 flex flex-wrap items-center justify-between gap-4 border-t border-crimson/15 pt-3">
                        <p className="text-xs leading-relaxed text-slate max-w-md">
                          {item.missingContext}
                        </p>
                        <Link
                          to="/solutions"
                          className="kinetic-link gap-1 text-xs font-semibold text-crimson shrink-0"
                        >
                          <span>Explore workflow solution</span>
                          <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                        </Link>
                      </div>
                    </div>
                  </div>
                </motion.div>
              );
            })}
          </motion.div>
        </div>
      </Container>
    </Section>
  );
};
