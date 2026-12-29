import React, { useState } from 'react';
import { motion } from 'motion/react';
import { Check, AlertTriangle, Clock } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading, FeatureList } from '../ui/ContentComponents';
import { Tabs } from '../ui/Tabs';
import { fastTransition } from '../../lib/motion';

type ViewMode = 'scattered' | 'connected';

export const SolutionSection: React.FC = () => {
  const [mode, setMode] = useState<ViewMode>('connected');

  return (
    <Section tone="ivory" bordered spacing="spacious">
      <Container>
        <div className="flex flex-col gap-8 lg:flex-row lg:items-end lg:justify-between">
          <SectionHeading
            eyebrow="02. The Connected Ledger"
            title="Every supporting proof bound to one canonical transaction."
            subtitle="PROOFLY turns scattered receipts, courier slips, and buyer threads into a searchable dossier engineered for rapid verification."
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

        <div className="mt-14 grid gap-12 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5">
            <FeatureList
              items={[
                'Unified transaction anchor tracking amounts, counterparties, and dispute deadlines',
                'Direct evidence linking across invoices, payment receipts, waybills, and messages',
                'Instant lookup by order ID, tracking reference, or buyer name',
                'Deterministic checklist coverage computed against real linked uploads',
                'Exportable evidence packets with chronological timeline and SHA-256 manifest',
              ]}
            />
          </div>

          <div className="lg:col-span-6 lg:col-start-7">
            <motion.div
              key={mode}
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={fastTransition}
              className="border border-neutral-border bg-white p-6 sm:p-8"
            >
              {mode === 'scattered' ? (
                <div>
                  <div className="flex items-center justify-between border-b border-neutral-border pb-4">
                    <span className="text-xs font-semibold text-ink">
                      Fragmented Operational Folders
                    </span>
                    <span className="font-mono text-xs text-slate">Unlinked state</span>
                  </div>
                  <div className="mt-4 divide-y divide-neutral-border">
                    {[
                      ['Desktop / Scans', 'IMG_4920.png · Unlinked'],
                      ['WhatsApp Export', 'Thread_Oct14.txt · Missing order ID'],
                      ['Carrier Portal', 'Link expires after 14 days'],
                      ['Shared Drive', 'Invoice_v2_final.pdf'],
                    ].map(([folder, file]) => (
                      <div
                        key={folder}
                        className="flex flex-wrap items-center justify-between gap-2 py-4"
                      >
                        <div className="flex items-center gap-2.5 text-sm font-medium text-ink">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-crimson" aria-hidden="true" />
                          <span>{folder}</span>
                        </div>
                        <p className="font-mono text-xs text-slate">{file}</p>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <div>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border pb-4">
                    <div>
                      <span className="font-mono text-sm font-semibold text-ink">
                        TX-2026-0418
                      </span>
                      <span className="mx-2.5 text-slate" aria-hidden="true">
                        ·
                      </span>
                      <span className="text-sm text-slate">Maya Chen · $248.00 USD</span>
                    </div>
                    <span className="font-mono text-xs font-semibold text-violet font-tabular">
                      3 of 4 verified
                    </span>
                  </div>

                  <div className="mt-2 divide-y divide-neutral-border">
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
                        className="flex flex-wrap items-center justify-between gap-3 py-4 text-xs"
                      >
                        <div>
                          <span className="text-sm font-medium text-ink">{row.label}</span>
                          <span className="mx-2 text-slate" aria-hidden="true">
                            ·
                          </span>
                          <span className="font-mono text-slate">{row.file}</span>
                        </div>
                        <span
                          className={`inline-flex items-center gap-1.5 font-mono text-xs font-medium ${
                            row.complete ? 'text-violet' : 'text-crimson font-semibold'
                          }`}
                        >
                          {row.complete ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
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
