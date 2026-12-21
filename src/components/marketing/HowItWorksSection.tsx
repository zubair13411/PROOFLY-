import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { WORKFLOW_STEPS } from '../../data/marketingData';
import { fastTransition } from '../../lib/motion';

export const HowItWorksSection: React.FC = () => {
  const [activeIndex, setActiveIndex] = useState(0);
  const activeStep = WORKFLOW_STEPS[activeIndex];

  return (
    <Section tone="ink" bordered>
      <Container>
        <SectionHeading
          inverted
          eyebrow="Six-Step Workflow"
          title="A calm, structured lifecycle from first order to final dossier."
          subtitle="Select any stage below to follow how PROOFLY keeps evidence organized without overwriting original documents."
        />

        <div className="mt-10 grid gap-6 lg:grid-cols-12">
          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-3">
            {WORKFLOW_STEPS.map((step, index) => {
              const selected = index === activeIndex;
              return (
                <button
                  key={step.number}
                  type="button"
                  onClick={() => setActiveIndex(index)}
                  aria-current={selected ? 'step' : undefined}
                  className={`rounded-[6px] border p-4 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-brass bg-charcoal text-ivory'
                      : 'border-white/12 bg-charcoal/40 text-ivory/80 hover:border-white/30 hover:text-ivory'
                  }`}
                >
                  <p className="font-mono text-xs font-medium text-brass">{step.number}.</p>
                  <h3 className="mt-1.5 font-display text-base font-semibold text-ivory">
                    {step.title}
                  </h3>
                  <p className="mt-1.5 text-xs leading-relaxed text-ivory/70">{step.summary}</p>
                </button>
              );
            })}
          </div>

          <div className="lg:col-span-5">
            <motion.div
              key={activeStep.number}
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              transition={fastTransition}
              className="h-full rounded-[6px] border border-white/15 bg-charcoal p-6 sm:p-8 flex flex-col justify-between"
            >
              <div>
                <p className="font-mono text-xs text-brass">
                  Step {activeStep.number} of 06
                </p>
                <h3 className="mt-2 font-display text-2xl font-semibold text-ivory">
                  {activeStep.title}
                </h3>
                <p className="mt-4 text-sm leading-[1.65] text-ivory/85">
                  {activeStep.detail}
                </p>
              </div>

              <div className="mt-8 space-y-4 border-t border-white/12 pt-5">
                <div>
                  <p className="text-[11px] uppercase tracking-[0.05em] text-ivory/55">
                    Workspace State
                  </p>
                  <p className="mt-1 font-mono text-xs text-brass">
                    {activeStep.artifactLabel}
                  </p>
                </div>
                <div>
                  <p className="text-[11px] uppercase tracking-[0.05em] text-ivory/55">
                    Operational Outcome
                  </p>
                  <p className="mt-1 text-xs text-ivory/85">{activeStep.outcomeNote}</p>
                </div>
              </div>
            </motion.div>
          </div>
        </div>
      </Container>
    </Section>
  );
};
