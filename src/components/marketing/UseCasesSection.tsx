import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SafeImage } from '../common/SafeImage';
import { SectionHeading } from '../ui/ContentComponents';
import { BUSINESS_USE_CASES } from '../../data/marketingData';
import { fastTransition } from '../../lib/motion';

export const UseCasesSection: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>(BUSINESS_USE_CASES[0].id);
  const current =
    BUSINESS_USE_CASES.find((item) => item.id === selectedId) ?? BUSINESS_USE_CASES[0];

  return (
    <Section tone="ivory" bordered spacing="spacious">
      <Container>
        <SectionHeading
          eyebrow="07. Built For Operations"
          title="Built for teams whose proof lives across chats, couriers, and invoices."
          subtitle="Select an operating profile to inspect how checklists adapt."
        />

        <div className="mt-10 flex flex-wrap gap-2" role="tablist" aria-label="Business use cases">
          {BUSINESS_USE_CASES.map((item) => {
            const active = item.id === current.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedId(item.id)}
                className={`rounded-[4px] border px-4 py-2 text-xs font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                  active
                    ? 'border-ink border-b-2 border-b-crimson bg-ink text-ivory'
                    : 'border-neutral-border bg-white text-ink hover:border-crimson/45 hover:text-crimson'
                }`}
              >
                {item.sector}
              </button>
            );
          })}
        </div>

        <motion.div
          key={current.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={fastTransition}
          className="mt-10 grid gap-12 border-t border-neutral-border pt-10 lg:grid-cols-12"
        >
          <div className="lg:col-span-6 space-y-8">
            <div>
              <p className="font-mono text-xs font-medium text-violet">{current.sector}</p>
              <h3 className="mt-2 font-display text-2xl sm:text-3xl font-bold text-ink leading-tight hover-heading-sweep">
                {current.headline}
              </h3>
            </div>

            <div className="grid gap-8 border-t border-neutral-border pt-6 sm:grid-cols-2">
              <div>
                <p className="text-xs font-semibold text-ink">Operational gap</p>
                <p className="mt-2 text-sm leading-relaxed text-slate">{current.problem}</p>
              </div>
              <div>
                <p className="text-xs font-semibold text-ink">PROOFLY workflow</p>
                <p className="mt-2 text-sm leading-relaxed text-slate">{current.howProoflyHelps}</p>
              </div>
            </div>

            <div className="border-t border-neutral-border pt-6">
              <p className="font-mono text-xs text-slate">Linked evidence types</p>
              <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-2 text-sm text-slate">
                {current.evidenceTypes.map((type, idx) => (
                  <span key={type} className="inline-flex items-center gap-2">
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className="font-medium text-ink">{type}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 lg:col-start-8 flex flex-col justify-between gap-6">
            <SafeImage
              src="/src/assets/images/logistics_dispatch_ledger_1796592829577.jpg"
              alt="Packaged shipment parcel and printed order confirmation on a fulfillment desk"
              aspectClass="aspect-[4/3]"
            />

            <div className="border-t border-neutral-border pt-4">
              <p className="text-xs font-semibold text-ink">{current.scenarioTitle}</p>
              <p className="mt-2 text-sm leading-relaxed text-slate">{current.scenarioBody}</p>
            </div>
          </div>
        </motion.div>
      </Container>
    </Section>
  );
};
