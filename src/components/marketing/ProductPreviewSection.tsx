import React, { useState } from 'react';
import {
  LayoutDashboard,
  FileStack,
  AlertCircle,
  ShieldCheck,
  Clock,
  CheckCircle2,
} from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SectionHeading } from '../ui/ContentComponents';
import { DEMO_DASHBOARD_TRANSACTIONS } from '../../data/marketingData';

type DemoNavTab = 'overview' | 'transactions' | 'missing';

export const ProductPreviewSection: React.FC = () => {
  const [navTab, setNavTab] = useState<DemoNavTab>('overview');
  const [selectedTxId, setSelectedTxId] = useState<string>(DEMO_DASHBOARD_TRANSACTIONS[1].id);

  const selectedTx =
    DEMO_DASHBOARD_TRANSACTIONS.find((t) => t.id === selectedTxId) ??
    DEMO_DASHBOARD_TRANSACTIONS[0];

  const filteredRows =
    navTab === 'missing'
      ? DEMO_DASHBOARD_TRANSACTIONS.filter((t) => t.missingItems.length > 0)
      : DEMO_DASHBOARD_TRANSACTIONS;

  return (
    <Section tone="white" bordered spacing="spacious">
      <Container>
        <SectionHeading
          eyebrow="05. Workspace Preview"
          title="Transactions, evidence gaps, and timeline history in one ledger."
          subtitle="Select any sample row below to inspect missing checklist alerts alongside stored records."
        />

        <div className="mt-12 border border-neutral-border bg-white overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border border-t-2 border-t-crimson bg-ink px-6 py-3.5 text-ivory">
            <span className="text-xs font-medium">
              PROOFLY Studio Preview · Northwind Apparel
            </span>
            <span className="font-mono text-xs text-violet-soft/85">
              Fictional demonstration records
            </span>
          </div>

          <div className="grid lg:grid-cols-12">
            {/* Sidebar Navigation */}
            <aside
              aria-label="Demo workspace navigation"
              className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-neutral-border bg-ivory p-5"
            >
              <p className="px-2 font-mono text-xs text-slate">
                Workspace views
              </p>
              <div className="mt-3 flex lg:flex-col gap-1 overflow-x-auto">
                {[
                  { id: 'overview' as const, label: 'Dashboard Summary', icon: LayoutDashboard },
                  { id: 'transactions' as const, label: 'Transaction Ledger', icon: FileStack },
                  { id: 'missing' as const, label: 'Missing Evidence (2)', icon: AlertCircle },
                ].map(({ id, label, icon: Icon }) => {
                  const active = navTab === id;
                  return (
                    <button
                      key={id}
                      type="button"
                      onClick={() => setNavTab(id)}
                      className={`flex items-center gap-2.5 rounded-[4px] px-3 py-2.5 text-xs font-medium whitespace-nowrap transition-colors duration-150 cursor-pointer ${
                        active
                          ? 'bg-ink text-ivory'
                          : 'text-slate hover:bg-white hover:text-ink'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{label}</span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-8 hidden lg:block border-t border-neutral-border pt-5">
                <p className="px-2 font-mono text-xs text-slate">
                  Recent activity
                </p>
                <ul className="mt-3 space-y-3 px-2 text-xs text-slate">
                  <li>
                    <p className="text-ink font-medium">AWB-7731902.pdf stored</p>
                    <p className="font-mono text-[11px] font-tabular">TX-2026-0418 · 19 Oct</p>
                  </li>
                  <li>
                    <p className="text-ink font-medium">Dispute checklist flagged</p>
                    <p className="font-mono text-[11px] font-tabular">TX-2026-0421 · 21 Oct</p>
                  </li>
                  <li>
                    <p className="text-ink font-medium">SHA-256 digest recorded</p>
                    <p className="font-mono text-[11px] font-tabular">TX-2026-0434 · 24 Oct</p>
                  </li>
                </ul>
              </div>
            </aside>

            {/* Main Demo Canvas */}
            <div className="lg:col-span-9 p-6 sm:p-8">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-6 pb-6 border-b border-neutral-border">
                {[
                  { label: 'Sample Records', value: '4' },
                  { label: 'Ready Dossiers', value: '2' },
                  { label: 'Missing Proof Alerts', value: '2' },
                  { label: 'Sample Total', value: '$2,923.00' },
                ].map((kpi) => (
                  <div key={kpi.label}>
                    <p className="text-xs text-slate">{kpi.label}</p>
                    <p className="mt-1.5 font-display font-tabular text-2xl font-bold text-ink">
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-8 grid gap-8 xl:grid-cols-12">
                {/* Transaction Table */}
                <div className="xl:col-span-7 overflow-x-auto">
                  <h3 className="font-mono text-xs text-slate mb-4">
                    {navTab === 'missing'
                      ? 'Transactions missing required evidence'
                      : 'Sample transaction ledger'}
                  </h3>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-neutral-border text-slate">
                        <th scope="col" className="py-2.5 pr-3 font-medium">Reference</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Counterparty</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Amount</th>
                        <th scope="col" className="py-2.5 pr-3 font-medium">Completeness</th>
                        <th scope="col" className="py-2.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-border">
                      {filteredRows.map((row) => {
                        const isSelected = row.id === selectedTx.id;
                        return (
                          <tr
                            key={row.id}
                            onClick={() => setSelectedTxId(row.id)}
                            className={`cursor-pointer transition-colors ${
                              isSelected ? 'bg-ivory-elevated' : 'hover:bg-ivory'
                            }`}
                          >
                            <td className="py-3 pr-3 font-mono font-medium text-ink">
                              <button
                                type="button"
                                onClick={() => setSelectedTxId(row.id)}
                                className="text-left underline-offset-4 hover:underline cursor-pointer"
                              >
                                {row.reference}
                              </button>
                            </td>
                            <td className="py-3 pr-3 text-ink">{row.customer}</td>
                            <td className="py-3 pr-3 font-mono font-tabular text-ink">
                              {row.amount}
                            </td>
                            <td className="py-3 pr-3 font-mono font-tabular text-slate">
                              {row.completeness}%
                            </td>
                            <td className="py-3">
                              <span
                                className={`inline-flex items-center gap-1.5 font-mono text-xs ${
                                  row.status === 'Ready' || row.status === 'Active'
                                    ? 'font-semibold text-violet'
                                    : 'font-semibold text-crimson'
                                }`}
                              >
                                {row.status === 'Ready' || row.status === 'Active' ? (
                                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                                ) : (
                                  <Clock className="h-3.5 w-3.5" aria-hidden="true" />
                                )}
                                {row.status}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Missing Evidence Inspector Panel */}
                <div className="xl:col-span-5 border border-neutral-border bg-ivory p-5">
                  <div className="flex items-center justify-between border-b border-neutral-border pb-3">
                    <span className="font-mono text-xs font-semibold text-ink">
                      {selectedTx.reference}
                    </span>
                    <span className="font-mono text-xs text-slate font-tabular">
                      {selectedTx.updatedAt}
                    </span>
                  </div>

                  <p className="mt-4 text-sm font-semibold text-ink">{selectedTx.customer}</p>
                  <p className="mt-1 font-mono text-xs font-tabular text-slate">
                    {selectedTx.amount} · {selectedTx.completeness}% completeness
                  </p>

                  <div className="mt-5 border-t border-neutral-border pt-4">
                    <p className="font-mono text-xs text-slate">
                      Checklist status
                    </p>
                    {selectedTx.missingItems.length === 0 ? (
                      <div className="mt-2.5 flex items-center gap-2 border border-violet/30 bg-violet-tint/60 px-3.5 py-2.5 text-xs font-medium text-violet">
                        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>All required checklist items linked.</span>
                      </div>
                    ) : (
                      <ul className="mt-2.5 space-y-2">
                        {selectedTx.missingItems.map((missing) => (
                          <li
                            key={missing}
                            className="flex items-center gap-2 border border-crimson/25 bg-crimson-tint/60 px-3.5 py-2.5 text-xs font-medium text-crimson"
                          >
                            <AlertCircle className="h-3.5 w-3.5 shrink-0 text-crimson" aria-hidden="true" />
                            <span>Missing: {missing}</span>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      </Container>
    </Section>
  );
};
