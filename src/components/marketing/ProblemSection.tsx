import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { SCATTERED_RECORDS } from '../../data/marketingData';
import { fadeSlideUp, staggerContainer, viewportRevealProps } from '../../lib/motion';

export const ProblemSection: React.FC = () => {
  const [activeId, setActiveId] = useState<string>(SCATTERED_RECORDS[0].id);

  return (
    <Section tone="elevated" bordered>
      <Container>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5">
            <SectionHeading
              eyebrow="The Fragmentation Problem"
              title="Business records are everywhere. The complete story rarely is."
              subtitle="When a buyer disputes a charge or a courier misplaces a parcel, teams lose hours reconstructing what happened across disconnected tools."
            />

            <div className="mt-8 rounded-[6px] border border-neutral-border bg-white p-5">
              <p className="text-xs font-semibold uppercase tracking-[0.05em] text-brass-text">
                Why scattered proof fails
              </p>
              <p className="mt-2 text-sm text-slate leading-relaxed">
                Select any fragmented record to inspect why teams struggle to connect it back to a
                single transaction during a review or dispute window.
              </p>
              {SCATTERED_RECORDS.filter((r) => r.id === activeId).map((record) => (
                <div key={record.id} className="mt-4 border-t border-neutral-border pt-4">
                  <p className="text-sm font-semibold text-ink">{record.title}</p>
                  <p className="mt-1 font-mono text-xs text-slate">{record.channel}</p>
                  <p className="mt-2.5 text-sm text-ink leading-relaxed">
                    {record.missingContext}
                  </p>
                </div>
              ))}
            </div>
          </div>

          <motion.div
            variants={staggerContainer}
            {...viewportRevealProps}
            className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4"
          >
            {SCATTERED_RECORDS.map((item) => {
              const selected = item.id === activeId;
              return (
                <motion.button
                  key={item.id}
                  type="button"
                  variants={fadeSlideUp}
                  onClick={() => setActiveId(item.id)}
                  className={`rounded-[6px] border p-5 text-left transition-colors cursor-pointer ${
                    selected
                      ? 'border-ink bg-white shadow-sm'
                      : 'border-neutral-border bg-ivory/70 hover:bg-white'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2 text-xs text-slate">
                    <span className="truncate">{item.channel}</span>
                  </div>
                  <h3 className="mt-2 font-display text-base font-semibold text-ink">
                    {item.title}
                  </h3>
                  <p className="mt-2 font-mono text-xs text-slate truncate">
                    {item.fragmentExample}
                  </p>
                  <p className="mt-3 pt-2.5 border-t border-neutral-border text-xs text-[#7B4E00]">
                    {item.transactionTag}
                  </p>
                </motion.button>
              );
            })}
          </motion.div>
        </div>
      </Container>
    </Section>
  );
};
