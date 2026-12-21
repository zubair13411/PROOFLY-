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
    <Section tone="ivory" bordered>
      <Container>
        <SectionHeading
          eyebrow="Workspace Architecture Preview"
          title="Inside the operational workspace."
          subtitle="Explore a static demonstration layout of how transactions, missing evidence alerts, and activity logs sit together in one view."
        />

        <div className="mt-10 rounded-[6px] border border-neutral-border bg-white shadow-md overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-border bg-ink px-5 py-2.5 text-ivory">
            <span className="text-xs font-medium">
              PROOFLY Studio Preview · Northwind Apparel (Sample Workspace)
            </span>
            <span className="font-mono text-[11px] text-brass">
              Demonstration content · Fictional records only
            </span>
          </div>

          <div className="grid lg:grid-cols-12">
            {/* Sidebar Navigation */}
            <aside
              aria-label="Demo workspace navigation"
              className="lg:col-span-3 border-b lg:border-b-0 lg:border-r border-neutral-border bg-ivory-elevated p-4"
            >
              <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate">
                Workspace Views
              </p>
              <div className="mt-2.5 flex lg:flex-col gap-1 overflow-x-auto">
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
                      className={`flex items-center gap-2.5 rounded-[4px] px-3 py-2 text-xs font-medium whitespace-nowrap transition-colors cursor-pointer ${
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

              <div className="mt-6 hidden lg:block border-t border-neutral-border pt-4">
                <p className="px-2 text-[11px] font-semibold uppercase tracking-[0.05em] text-slate">
                  Recent Activity
                </p>
                <ul className="mt-2.5 space-y-2.5 px-2 text-xs text-slate">
                  <li>
                    <p className="text-ink font-medium">AWB-7731902.pdf stored</p>
                    <p className="font-mono text-[11px]">TX-2026-0418 · 19 Oct</p>
                  </li>
                  <li>
                    <p className="text-ink font-medium">Dispute checklist flagged</p>
                    <p className="font-mono text-[11px]">TX-2026-0421 · 21 Oct</p>
                  </li>
                  <li>
                    <p className="text-ink font-medium">SHA-256 digest recorded</p>
                    <p className="font-mono text-[11px]">TX-2026-0434 · 24 Oct</p>
                  </li>
                </ul>
              </div>
            </aside>

            {/* Main Demo Canvas */}
            <div className="lg:col-span-9 p-5 sm:p-6">
              {/* Summary Metrics */}
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 pb-6 border-b border-neutral-border">
                {[
                  { label: 'Sample Records', value: '4' },
                  { label: 'Ready Dossiers', value: '2' },
                  { label: 'Missing Proof Alerts', value: '2' },
                  { label: 'Sample Total', value: '$2,923.00' },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-[4px] border border-neutral-border bg-ivory-elevated p-3.5"
                  >
                    <p className="text-[11px] text-slate">{kpi.label}</p>
                    <p className="mt-1 font-display font-tabular text-lg font-semibold text-ink">
                      {kpi.value}
                    </p>
                  </div>
                ))}
              </div>

              <div className="mt-6 grid gap-6 xl:grid-cols-12">
                {/* Transaction Table */}
                <div className="xl:col-span-7 overflow-x-auto">
                  <h3 className="text-xs font-semibold uppercase tracking-[0.05em] text-slate mb-3">
                    {navTab === 'missing'
                      ? 'Transactions Missing Required Evidence'
                      : 'Sample Transaction Ledger (Select a row)'}
                  </h3>
                  <table className="w-full border-collapse text-left text-xs">
                    <thead>
                      <tr className="border-b border-neutral-border text-slate">
                        <th scope="col" className="py-2 pr-3 font-medium">Reference</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Counterparty</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Amount</th>
                        <th scope="col" className="py-2 pr-3 font-medium">Completeness</th>
                        <th scope="col" className="py-2 font-medium">Status</th>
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
                              isSelected ? 'bg-ivory' : 'hover:bg-ivory-elevated'
                            }`}
                          >
                            <td className="py-2.5 pr-3 font-mono font-medium text-ink">
                              <button
                                type="button"
                                onClick={() => setSelectedTxId(row.id)}
                                className="text-left underline-offset-2 hover:underline cursor-pointer"
                              >
                                {row.reference}
                              </button>
                            </td>
                            <td className="py-2.5 pr-3 text-ink">{row.customer}</td>
                            <td className="py-2.5 pr-3 font-mono font-tabular text-ink">
                              {row.amount}
                            </td>
                            <td className="py-2.5 pr-3 font-mono font-tabular text-slate">
                              {row.completeness}%
                            </td>
                            <td className="py-2.5">
                              <span
                                className={`inline-flex items-center gap-1 font-medium ${
                                  row.status === 'Ready' || row.status === 'Active'
                                    ? 'text-[#1C5332]'
                                    : row.status === 'Disputed'
                                      ? 'text-[#8C2323]'
                                      : 'text-[#7B4E00]'
                                }`}
                              >
                                {row.status === 'Ready' || row.status === 'Active' ? (
                                  <CheckCircle2 className="h-3 w-3" aria-hidden="true" />
                                ) : (
                                  <Clock className="h-3 w-3" aria-hidden="true" />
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

                {/* Missing Evidence & Transaction Preview Panel */}
                <div className="xl:col-span-5 rounded-[4px] border border-neutral-border bg-ivory-elevated p-4">
                  <div className="flex items-center justify-between border-b border-neutral-border pb-2.5">
                    <span className="font-mono text-xs font-semibold text-ink">
                      {selectedTx.reference}
                    </span>
                    <span className="text-xs text-slate">{selectedTx.updatedAt}</span>
                  </div>

                  <p className="mt-3 text-sm font-semibold text-ink">{selectedTx.customer}</p>
                  <p className="mt-0.5 font-mono text-xs font-tabular text-slate">
                    {selectedTx.amount} · {selectedTx.completeness}% evidence completeness
                  </p>

                  <div className="mt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-[0.05em] text-slate">
                      Missing Evidence Panel
                    </p>
                    {selectedTx.missingItems.length === 0 ? (
                      <div className="mt-2 flex items-center gap-2 rounded-[4px] border border-[#C4DEC9] bg-[#EAF3ED] px-3 py-2.5 text-xs text-[#1C5332]">
                        <ShieldCheck className="h-4 w-4 shrink-0" aria-hidden="true" />
                        <span>All required checklist items are linked.</span>
                      </div>
                    ) : (
                      <ul className="mt-2 space-y-1.5">
                        {selectedTx.missingItems.map((missing) => (
                          <li
                            key={missing}
                            className="flex items-center gap-2 rounded-[4px] border border-[#EAD5A6] bg-[#FCF4E3] px-3 py-2 text-xs text-[#7B4E00]"
                          >
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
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
