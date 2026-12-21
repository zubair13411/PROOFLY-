import React, { useState } from 'react';
import { motion } from 'motion/react';
import { CheckCircle2, AlertTriangle, Clock } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading, FeatureList } from '../ui/ContentComponents';
import { Tabs } from '../ui/Tabs';
import { fastTransition } from '../../lib/motion';

type ViewMode = 'scattered' | 'connected';

export const SolutionSection: React.FC = () => {
  const [mode, setMode] = useState<ViewMode>('connected');

  return (
    <Section tone="ivory" bordered>
      <Container>
        <div className="flex flex-col gap-6 md:flex-row md:items-end md:justify-between">
          <SectionHeading
            eyebrow="The Connected Workspace"
            title="Bring every piece of a transaction into one connected record."
            subtitle="PROOFLY turns fragmented receipts, screenshots, and messages into an organized workspace built for rapid lookup and dispute readiness."
          />

          <Tabs<ViewMode>
            ariaLabel="Comparison view mode"
            value={mode}
            onChange={setMode}
            options={[
              { id: 'scattered', label: 'Before: Scattered' },
              { id: 'connected', label: 'With PROOFLY' },
            ]}
          />
        </div>

        <div className="mt-10 grid gap-8 lg:grid-cols-12 lg:items-center">
          <div className="lg:col-span-5">
            <FeatureList
              items={[
                'Unified transaction workspace anchoring every amount, customer, and deadline',
                'Connected evidence across invoices, payments, courier slips, and chats',
                'Searchable records by order reference, tracking ID, or counterparty',
                'Missing evidence visibility calculated against transaction category checklists',
                'Chronological history recording uploads, reviews, and status changes',
                'Structured case preparation exporting organized evidence packets',
              ]}
            />
          </div>

          <div className="lg:col-span-7">
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={fastTransition}
              className="rounded-[6px] border border-neutral-border bg-white p-5 sm:p-6 shadow-sm"
            >
              {mode === 'scattered' ? (
                <div>
                  <div className="flex items-center justify-between border-b border-neutral-border pb-3">
                    <span className="text-xs font-semibold text-ink">
                      Fragmented Operational Folders
                    </span>
                    <span className="text-xs text-[#8C2323]">Disjointed context</span>
                  </div>
                  <div className="mt-4 grid gap-3 sm:grid-cols-2">
                    {[
                      ['Desktop / Scans', 'IMG_4920.png (unlinked)'],
                      ['WhatsApp Export', 'Thread_Oct14.txt (no invoice ID)'],
                      ['Carrier Portal', 'Link expires in 14 days'],
                      ['Shared Drive', 'Invoice_v2_final.pdf'],
                    ].map(([folder, file]) => (
                      <div
                        key={folder}
                        className="rounded-[4px] border border-neutral-border bg-ivory p-3.5"
                      >
                        <div className="flex items-center gap-2 text-xs font-medium text-[#7B4E00]">
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                          <span>{folder}</span>
                        </div>
                        <p className="mt-1.5 font-mono text-xs text-slate">{file}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border pb-3">
                    <div>
                      <span className="font-mono text-xs font-semibold text-ink">
                        TX-2026-0418
                      </span>
                      <span className="mx-2 text-slate" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-xs text-slate">Maya Chen · $248.00 USD</span>
                    </div>
                    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1C5332]">
                      <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                      3 of 4 checklist items verified
                    </span>
                  </div>

                  <div className="mt-4 space-y-2.5">
                    {[
                      {
                        label: 'Commercial Invoice',
                        file: 'INV-88412.pdf',
                        state: 'Linked',
                        complete: true,
                      },
                      {
                        label: 'Payment Settlement Receipt',
                        file: 'PAY-90211.png',
                        state: 'Linked',
                        complete: true,
                      },
                      {
                        label: 'Courier Dispatch & Waybill',
                        file: 'AWB-7731902.pdf',
                        state: 'Linked',
                        complete: true,
                      },
                      {
                        label: 'Signed Recipient Confirmation',
                        file: 'Awaiting upload before 28 Oct',
                        state: 'Missing',
                        complete: false,
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-neutral-border bg-ivory-elevated px-3.5 py-2.5 text-xs"
                      >
                        <div>
                          <span className="font-medium text-ink">{row.label}</span>
                          <span className="mx-2 text-slate" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-slate">{row.file}</span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            row.complete ? 'text-[#1C5332]' : 'text-[#7B4E00]'
                          }`}
                        >
                          {row.complete ? (
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                          )}
                          {row.state}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </motion.div>
          </div>
        </div>
      </Container>
    </Section>
  );
};
