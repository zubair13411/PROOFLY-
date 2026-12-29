import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Check, Eye } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { Tabs } from '../ui/Tabs';
import { AI_PREVIEW_SCENARIOS } from '../../data/marketingData';
import { fastTransition } from '../../lib/motion';
import type { AiPreviewScenario } from '../../types/marketing';

export const AiIntelligenceSection: React.FC = () => {
  const [activeTab, setActiveTab] = useState<AiPreviewScenario['id']>('extraction');
  const [reviewedIds, setReviewedIds] = useState<Record<string, boolean>>({});

  const scenario =
    AI_PREVIEW_SCENARIOS.find((item) => item.id === activeTab) ?? AI_PREVIEW_SCENARIOS[0];
  const isReviewed = Boolean(reviewedIds[scenario.id]);

  return (
    <Section tone="elevated" bordered spacing="spacious">
      <Container>
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            eyebrow="04. Human-Reviewed Intelligence"
            title="Opt-in reading that proposes structure—never unreviewed edits."
            subtitle="When enabled by workspace owners, AI reads receipts and complaints and surfaces candidate links strictly for operator approval."
          />

          <Tabs<AiPreviewScenario['id']>
            ariaLabel="AI capability previews"
            value={activeTab}
            onChange={setActiveTab}
            options={AI_PREVIEW_SCENARIOS.map((item) => ({
              id: item.id,
              label: item.shortLabel,
            }))}
          />
        </div>

        <motion.div
          key={scenario.id}
          initial={{ opacity: 0, y: 10 }}
          animate={{ opacity: 1, y: 0 }}
          transition={fastTransition}
          className="mt-12 grid gap-10 border-t border-neutral-border pt-10 lg:grid-cols-12"
        >
          <div className="lg:col-span-5 flex flex-col justify-between gap-8">
            <div>
              <h3 className="font-display text-2xl font-bold text-ink">{scenario.title}</h3>
              <p className="mt-3 text-sm leading-[1.7] text-slate">{scenario.summary}</p>

              <div className="mt-6 border border-neutral-border bg-white p-5">
                <p className="text-xs font-semibold text-ink">{scenario.inputTitle}</p>
                <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
                  {scenario.inputExcerpt}
                </p>
              </div>
            </div>

            <div className="border-t border-neutral-border pt-4 text-xs text-slate leading-relaxed">
              <span className="font-semibold text-ink">Human review rule: </span>
              {scenario.humanReviewNote}
            </div>
          </div>

          <div className="lg:col-span-6 lg:col-start-7 border border-neutral-border bg-white p-6 sm:p-8">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border pb-4">
              <span className="text-xs font-semibold text-ink">
                Proposed Output Queue
              </span>
              <span
                className={`font-mono text-xs font-medium ${
                  isReviewed ? 'text-violet' : 'text-crimson'
                }`}
              >
                {isReviewed ? 'Confirmed by reviewer (demo)' : 'Awaiting human review'}
              </span>
            </div>

            <div className="mt-2 divide-y divide-neutral-border">
              {scenario.suggestedFields.map((row) => (
                <div
                  key={row.field}
                  className="flex flex-wrap items-center justify-between gap-2 py-4 text-xs"
                >
                  <div>
                    <p className="text-slate">{row.field}</p>
                    <p className="mt-1 text-sm font-medium text-ink">{row.value}</p>
                  </div>
                  <span
                    className={`font-mono text-xs ${
                      isReviewed ? 'font-semibold text-violet' : 'text-crimson/85'
                    }`}
                  >
                    {isReviewed ? 'Verified' : row.reviewState}
                  </span>
                </div>
              ))}
            </div>

            <div className="mt-6 pt-5 border-t border-neutral-border flex flex-wrap items-center justify-between gap-4">
              <span className="inline-flex items-center gap-1.5 text-xs text-slate">
                <Eye className="h-3.5 w-3.5 text-violet" aria-hidden="true" />
                Illustrative product preview
              </span>
              <button
                type="button"
                onClick={() =>
                  setReviewedIds((prev) => ({
                    ...prev,
                    [scenario.id]: !prev[scenario.id],
                  }))
                }
                className={`inline-flex items-center gap-2 rounded-[4px] px-4 py-2.5 text-xs font-medium transition-colors duration-150 cursor-pointer ${
                  isReviewed
                    ? 'border border-violet bg-violet-tint/70 text-violet hover:bg-violet-tint'
                    : 'bg-ink text-ivory hover:bg-crimson'
                }`}
              >
                <Check className="h-3.5 w-3.5" aria-hidden="true" />
                {isReviewed ? 'Reset Review Preview' : 'Simulate Human Approval'}
              </button>
            </div>
          </div>
        </motion.div>
      </Container>
    </Section>
  );
};
