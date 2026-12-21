import React, { useState } from 'react';
import { motion } from 'motion/react';
import {
  FileText,
  CreditCard,
  Truck,
  MessageSquare,
  FolderKanban,
  ArrowRight,
  Link2,
} from 'lucide-react';
import { Container } from '../common/Container';
import { PrimaryButton, SecondaryButton } from '../ui/Button';
import { EyebrowLabel } from '../ui/ContentComponents';
import { HERO_DEMO_NODES } from '../../data/marketingData';
import { settleTransition } from '../../lib/motion';
import type { EvidenceRecordKind } from '../../types/marketing';

const kindIcons: Record<EvidenceRecordKind, React.ComponentType<{ className?: string }>> = {
  transaction: FolderKanban,
  invoice: FileText,
  payment: CreditCard,
  courier: Truck,
  communication: MessageSquare,
};

export const HeroSection: React.FC = () => {
  const [selectedId, setSelectedId] = useState<string>('node-tx');
  const [hoveredId, setHoveredId] = useState<string | null>(null);

  const activeNode =
    HERO_DEMO_NODES.find((node) => node.id === (hoveredId ?? selectedId)) ?? HERO_DEMO_NODES[0];
  const anchorNode = HERO_DEMO_NODES[0];
  const evidenceNodes = HERO_DEMO_NODES.slice(1);

  return (
    <section className="border-b border-neutral-border bg-ivory pt-12 pb-16 sm:pt-16 sm:pb-24">
      <Container>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-center lg:gap-12">
          <motion.div
            initial={false}
            animate={{ opacity: 1, y: 0 }}
            transition={settleTransition}
            className="lg:col-span-6"
          >
            <EyebrowLabel className="mb-4">
              Every Transaction · Every Proof · One Trusted Record
            </EyebrowLabel>

            <h1 className="font-display text-[2.25rem] sm:text-[3rem] xl:text-[3.4rem] font-semibold leading-[1.08] tracking-[-0.025em] text-ink">
              Every transaction has a story. Keep every part of it connected.
            </h1>

            <p className="mt-5 max-w-xl text-base sm:text-lg leading-[1.6] text-slate">
              One intelligent workspace for business records, evidence and transaction clarity.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3">
              <PrimaryButton size="lg" to="/product">
                Explore PROOFLY
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </PrimaryButton>
              <SecondaryButton size="lg" to="/how-it-works">
                See How It Works
              </SecondaryButton>
              {import.meta.env.DEV && (
                <SecondaryButton size="lg" to="/__dev/feature-c-preview">
                  Dev Preview: Feature C Merkle Chain
                </SecondaryButton>
              )}
            </div>

            <div className="mt-10 grid grid-cols-1 sm:grid-cols-3 gap-5 sm:gap-4 border-t border-neutral-border pt-6 max-w-lg">
              <div>
                <p className="font-display text-sm font-semibold text-ink">Connected Ledger</p>
                <p className="mt-1 text-xs text-slate leading-relaxed">
                  Orders, receipts, and courier slips linked to one anchor.
                </p>
              </div>
              <div>
                <p className="font-display text-sm font-semibold text-ink">Checklist Clarity</p>
                <p className="mt-1 text-xs text-slate leading-relaxed">
                  Spot missing proof before processor deadlines arrive.
                </p>
              </div>
              <div>
                <p className="font-display text-sm font-semibold text-ink">Human-Reviewed</p>
                <p className="mt-1 text-xs text-slate leading-relaxed">
                  Original files preserved with SHA-256 integrity records.
                </p>
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0, y: 18 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ ...settleTransition, delay: 0.08 }}
            className="lg:col-span-6"
          >
            <div className="rounded-[6px] border border-neutral-border bg-ink text-ivory shadow-xl overflow-hidden">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/12 bg-charcoal px-5 py-3">
                <span className="text-xs font-medium text-ivory">
                  Interactive Evidence Relationship Preview
                </span>
                <span className="text-[11px] text-brass">
                  Sample demonstration record · Fictional data
                </span>
              </div>

              <div className="p-5 sm:p-6">
                <button
                  type="button"
                  onClick={() => setSelectedId(anchorNode.id)}
                  onMouseEnter={() => setHoveredId(anchorNode.id)}
                  onMouseLeave={() => setHoveredId(null)}
                  className={`w-full rounded-[4px] border p-4 text-left transition-colors cursor-pointer ${
                    activeNode.id === anchorNode.id
                      ? 'border-brass bg-charcoal'
                      : 'border-white/15 bg-charcoal/50 hover:border-white/30'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <FolderKanban className="h-4 w-4 text-brass shrink-0" aria-hidden="true" />
                      <span className="font-display text-sm font-semibold text-ivory">
                        {anchorNode.label}
                      </span>
                    </div>
                    <span className="font-mono text-xs font-tabular text-brass">
                      {anchorNode.reference}
                    </span>
                  </div>
                  <p className="mt-2 text-xs text-ivory/80">{anchorNode.summary}</p>
                </button>

                <div className="my-3 flex items-center justify-center gap-2 text-[11px] text-ivory/60">
                  <span className="h-px flex-1 bg-white/12" aria-hidden="true" />
                  <Link2 className="h-3.5 w-3.5 text-brass" aria-hidden="true" />
                  <span>4 connected supporting records</span>
                  <span className="h-px flex-1 bg-white/12" aria-hidden="true" />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  {evidenceNodes.map((node) => {
                    const Icon = kindIcons[node.kind];
                    const isActive = activeNode.id === node.id || activeNode.id === anchorNode.id;
                    const isFocused = activeNode.id === node.id;

                    return (
                      <button
                        key={node.id}
                        type="button"
                        onClick={() => setSelectedId(node.id)}
                        onMouseEnter={() => setHoveredId(node.id)}
                        onMouseLeave={() => setHoveredId(null)}
                        className={`rounded-[4px] border p-3 text-left transition-all cursor-pointer ${
                          isFocused
                            ? 'border-brass bg-charcoal'
                            : isActive
                              ? 'border-white/25 bg-charcoal/60 hover:border-brass/70'
                              : 'border-white/10 bg-charcoal/30 opacity-75 hover:opacity-100'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-2 text-xs font-medium text-ivory">
                            <Icon className="h-3.5 w-3.5 text-brass shrink-0" aria-hidden="true" />
                            {node.label}
                          </span>
                        </div>
                        <p className="mt-1.5 font-mono text-[11px] text-ivory/65 truncate">
                          {node.reference}
                        </p>
                      </button>
                    );
                  })}
                </div>

                <div
                  aria-live="polite"
                  className="mt-4 rounded-[4px] border border-white/15 bg-charcoal/80 p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2.5">
                    <span className="text-xs font-semibold text-ivory">
                      Inspector: {activeNode.label}
                    </span>
                    <span className="font-mono text-[11px] font-tabular text-ivory/65">
                      {activeNode.timestamp}
                    </span>
                  </div>

                  <p className="mt-2.5 text-xs text-ivory/85 leading-relaxed">
                    {activeNode.summary}
                  </p>

                  <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
                    {activeNode.linkedFields.map((field) => (
                      <div key={field.key}>
                        <dt className="text-[11px] text-ivory/55">{field.key}</dt>
                        <dd className="font-mono text-[11px] font-tabular text-ivory mt-0.5 truncate">
                          {field.value}
                        </dd>
                      </div>
                    ))}
                  </dl>

                  <p className="mt-3 pt-2.5 border-t border-white/10 text-[11px] text-brass">
                    {activeNode.integrityNote}
                  </p>
                </div>
              </div>
            </div>
          </motion.div>
        </div>
      </Container>
    </section>
  );
};
