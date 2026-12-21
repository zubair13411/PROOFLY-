import React, { useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, Eye, Sparkles } from 'lucide-react';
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
    <Section tone="elevated" bordered>
      <Container>
        <div className="flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            eyebrow="Human-Reviewed Intelligence"
            title="Opt-in assistance that proposes structure—never blind automation."
            subtitle="When enabled by workspace administrators, AI helps extract metadata, match candidates, summarize complaints, and surface missing proof for human confirmation."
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
          className="mt-8 rounded-[6px] border border-neutral-border bg-white overflow-hidden shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-border bg-ivory px-5 py-3">
            <div className="flex items-center gap-2 text-xs font-medium text-ink">
              <Sparkles className="h-3.5 w-3.5 text-brass-text" aria-hidden="true" />
              <span>{scenario.title}</span>
            </div>
            <span className="font-mono text-[11px] font-medium text-[#7B4E00]">
              Illustrative product preview — not a live AI result.
            </span>
          </div>

          <div className="grid gap-6 p-5 sm:p-8 lg:grid-cols-12">
            <div className="lg:col-span-5 flex flex-col justify-between gap-6">
              <div>
                <h3 className="font-display text-xl font-semibold text-ink">{scenario.title}</h3>
                <p className="mt-2.5 text-sm leading-[1.6] text-slate">{scenario.summary}</p>

                <div className="mt-5 rounded-[4px] border border-neutral-border bg-ivory-elevated p-4">
                  <p className="text-xs font-semibold text-ink">{scenario.inputTitle}</p>
                  <p className="mt-2 font-mono text-xs leading-relaxed text-slate">
                    {scenario.inputExcerpt}
                  </p>
                </div>
              </div>

              <div className="border-t border-neutral-border pt-4 text-xs text-slate leading-relaxed">
                <span className="font-semibold text-ink">Human review principle: </span>
                {scenario.humanReviewNote}
              </div>
            </div>

            <div className="lg:col-span-7 rounded-[4px] border border-neutral-border bg-ivory-elevated p-5">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border pb-3">
                <span className="text-xs font-semibold text-ink">
                  Proposed Output Queue
                </span>
                <span className="text-xs font-medium text-slate">
                  {isReviewed ? 'Confirmed by reviewer (demo)' : 'Awaiting human review'}
                </span>
              </div>

              <div className="mt-4 divide-y divide-neutral-border rounded-[4px] border border-neutral-border bg-white">
                {scenario.suggestedFields.map((row) => (
                  <div
                    key={row.field}
                    className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 text-xs"
                  >
                    <div>
                      <p className="text-slate">{row.field}</p>
                      <p className="mt-0.5 font-medium text-ink">{row.value}</p>
                    </div>
                    <span
                      className={`font-mono text-[11px] ${
                        isReviewed ? 'text-[#1C5332]' : 'text-[#7B4E00]'
                      }`}
                    >
                      {isReviewed ? 'Verified' : row.reviewState}
                    </span>
                  </div>
                ))}
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
                <span className="inline-flex items-center gap-1.5 text-xs text-slate">
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  Illustrative product preview — not a live AI result.
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setReviewedIds((prev) => ({
                      ...prev,
                      [scenario.id]: !prev[scenario.id],
                    }))
                  }
                  className={`inline-flex items-center gap-1.5 rounded-[4px] px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    isReviewed
                      ? 'border border-[#C4DEC9] bg-[#EAF3ED] text-[#1C5332]'
                      : 'bg-ink text-ivory hover:bg-charcoal'
                  }`}
                >
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {isReviewed ? 'Reset Review Preview' : 'Simulate Human Approval'}
                </button>
              </div>
            </div>
          </div>
        </motion.div>
      </Container>
    </Section>
  );
};
