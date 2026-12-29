import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { WORKFLOW_STEPS } from '../../data/marketingData';
import { fastTransition } from '../../lib/motion';

export const HowItWorksSection: React.FC = () => {
  const [activeIndex, setActiveIndex] = useState(0);
  const activeStep = WORKFLOW_STEPS[activeIndex];

  return (
    <Section tone="ink" bordered spacing="spacious">
      <Container>
        <div className="grid gap-14 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5 lg:sticky lg:top-28">
            <SectionHeading
              inverted
              eyebrow="03. Six-Step Workflow"
              title="From first order to verifiable dossier."
              subtitle="Select any stage along the ledger to inspect how original evidence stays preserved without duplication."
            />

            <AnimatePresence mode="wait">
              <motion.div
                key={activeStep.number}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: -6 }}
                transition={fastTransition}
                className="mt-10 border-t-2 border-violet-soft/60 pt-7"
              >
                <p className="font-mono text-xs text-violet-soft font-tabular">
                  Step {activeStep.number} of 06
                </p>
                <h3 className="mt-2 font-display text-2xl font-bold text-ivory hover-heading-sweep">
                  {activeStep.title}
                </h3>
                <p className="mt-4 text-sm leading-[1.7] text-ivory/80">
                  {activeStep.detail}
                </p>

                <div className="mt-8 grid gap-4 border-t border-white/12 pt-5 sm:grid-cols-2">
                  <div>
                    <p className="text-xs text-ivory/50">Workspace state</p>
                    <p className="mt-1 font-mono text-xs text-crimson-soft">
                      {activeStep.artifactLabel}
                    </p>
                  </div>
                  <div>
                    <p className="text-xs text-ivory/50">Outcome</p>
                    <p className="mt-1 text-xs text-ivory/85">{activeStep.outcomeNote}</p>
                  </div>
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          <div className="lg:col-span-6 lg:col-start-7 divide-y divide-white/12 border-y border-white/12">
            {WORKFLOW_STEPS.map((step, index) => {
              const selected = index === activeIndex;
              return (
                <div
                  key={step.number}
                  className={`relative transition-colors duration-150 ${
                    selected
                      ? 'bg-charcoal text-ivory'
                      : 'bg-transparent text-ivory/75 hover:bg-white/[0.04] hover:text-ivory'
                  }`}
                >
                  {selected && (
                    <motion.span
                      layoutId="proofly-workflow-active-rail"
                      transition={fastTransition}
                      className="absolute inset-y-3 left-0 w-[2.5px] bg-gradient-to-b from-crimson-soft to-violet-soft"
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setActiveIndex(index)}
                    aria-current={selected ? 'step' : undefined}
                    aria-expanded={selected}
                    className="group w-full py-6 px-5 text-left cursor-pointer"
                  >
                    <div className="flex items-baseline gap-5">
                      <span
                        className={`font-mono text-xs font-tabular transition-colors ${
                          selected ? 'text-crimson-soft font-semibold' : 'text-ivory/55'
                        }`}
                      >
                        {step.number}.
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex items-baseline justify-between gap-2">
                          <h3 className="font-display text-lg font-semibold text-ivory transition-transform duration-150 group-hover:translate-x-1.5">
                            {step.title}
                          </h3>
                          <span
                            className={`font-mono text-[11px] transition-colors ${
                              selected ? 'text-violet-soft' : 'text-ivory/55 group-hover:text-ivory'
                            }`}
                          >
                            {selected ? 'Open' : 'Select'}
                          </span>
                        </div>
                        <p className="mt-2 text-sm leading-relaxed text-ivory/70">
                          {step.summary}
                        </p>
                      </div>
                    </div>
                  </button>

                  <div className="smooth-drawer" data-open={selected}>
                    <div>
                      <div className="px-5 pb-6 pl-14 flex flex-wrap items-center justify-between gap-4 border-t border-white/10 pt-3">
                        <span className="font-mono text-xs text-ivory/65">
                          {step.artifactLabel}
                        </span>
                        <div className="flex items-center gap-4">
                          <Link
                            to="/how-it-works"
                            className="kinetic-link gap-1 font-mono text-xs text-ivory/85 hover:text-ivory"
                          >
                            <span>Full workflow</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                          <Link
                            to="/demo"
                            className="kinetic-link gap-1 font-mono text-xs font-semibold text-crimson-soft"
                          >
                            <span>Try live</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Container>
    </Section>
  );
};
