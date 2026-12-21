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
    <Section tone="ivory" bordered>
      <Container>
        <SectionHeading
          eyebrow="Built For Real Operations"
          title="Tailored to teams whose proof lives across chats, couriers, and invoices."
          subtitle="Select a business profile to inspect how PROOFLY adapts checklists and evidence workflows to everyday operational realities."
        />

        <div className="mt-8 flex flex-wrap gap-2" role="tablist" aria-label="Business use cases">
          {BUSINESS_USE_CASES.map((item) => {
            const active = item.id === current.id;
            return (
              <button
                key={item.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSelectedId(item.id)}
                className={`rounded-[4px] border px-3.5 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
                  active
                    ? 'border-ink bg-ink text-ivory'
                    : 'border-neutral-border bg-white text-ink hover:bg-ivory-elevated'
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
          className="mt-6 grid gap-8 rounded-[6px] border border-neutral-border bg-white p-6 sm:p-8 lg:grid-cols-12"
        >
          <div className="lg:col-span-7 space-y-6">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.05em] text-brass-text">
                {current.sector}
              </p>
              <h3 className="mt-2 font-display text-2xl font-semibold text-ink">
                {current.headline}
              </h3>
            </div>

            <div className="grid gap-5 sm:grid-cols-2">
              <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-4">
                <p className="text-xs font-semibold text-ink">Operational Problem</p>
                <p className="mt-2 text-xs leading-relaxed text-slate">{current.problem}</p>
              </div>
              <div className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-4">
                <p className="text-xs font-semibold text-ink">How PROOFLY Helps</p>
                <p className="mt-2 text-xs leading-relaxed text-slate">{current.howProoflyHelps}</p>
              </div>
            </div>

            <div>
              <p className="text-xs font-semibold text-ink">Relevant Evidence Types</p>
              <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-slate">
                {current.evidenceTypes.map((type, idx) => (
                  <span key={type} className="inline-flex items-center gap-2">
                    {idx > 0 && <span aria-hidden="true">·</span>}
                    <span className="font-medium text-ink">{type}</span>
                  </span>
                ))}
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between gap-5">
            <SafeImage
              src="/src/assets/images/logistics_dispatch_ledger_1796592829577.jpg"
              alt="Packaged shipment parcel and printed order confirmation on a fulfillment desk"
              aspectClass="aspect-[4/3]"
            />

            <div className="rounded-[4px] border border-neutral-border bg-ivory p-4">
              <p className="text-xs font-semibold text-ink">{current.scenarioTitle}</p>
              <p className="mt-1.5 text-xs leading-relaxed text-slate">{current.scenarioBody}</p>
            </div>
          </div>
        </motion.div>
      </Container>
    </Section>
  );
};
