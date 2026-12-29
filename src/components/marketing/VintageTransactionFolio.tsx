import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { ArrowUpRight } from 'lucide-react';
import { fastTransition, PROOFLY_EASE } from '../../lib/motion';

interface VintageProofEntry {
  id: string;
  index: string;
  docType: string;
  code: string;
  timestamp: string;
  digest: string;
  detail: string;
}

const FOLIO_ENTRIES: VintageProofEntry[] = [
  {
    id: 'inv',
    index: 'I.',
    docType: 'Commercial Invoice',
    code: 'INV-88412.pdf',
    timestamp: '14 OCT · 09:15',
    digest: '8f3a91c4...e02d',
    detail: 'Line-item bill preserved in original PDF bytes with verified tax total ($248.00).',
  },
  {
    id: 'pay',
    index: 'II.',
    docType: 'Payment Settlement',
    code: 'PAY-90211.png',
    timestamp: '14 OCT · 09:16',
    digest: '4c77b209...11a8',
    detail: 'Authorized settlement capture anchored directly to order reference ORD-88412.',
  },
  {
    id: 'awb',
    index: 'III.',
    docType: 'Courier Waybill',
    code: 'AWB-7731902.pdf',
    timestamp: '16 OCT · 14:42',
    digest: 'd901ea54...77f3',
    detail: 'Signed dispatch manifest & drop-off confirmation stored before carrier links expire.',
  },
  {
    id: 'seal',
    index: 'IV.',
    docType: 'Integrity Manifest',
    code: 'SHA-256 SEAL',
    timestamp: '19 OCT · 11:08',
    digest: '2b56f918...c40e',
    detail: 'Cryptographic byte fingerprint verifying untouched vault archival state.',
  },
];

interface VintageTransactionFolioProps {
  reducedMotion?: boolean;
}

export const VintageTransactionFolio: React.FC<VintageTransactionFolioProps> = ({
  reducedMotion = false,
}) => {
  const [selectedId, setSelectedId] = useState<string>('inv');
  const active = FOLIO_ENTRIES.find((entry) => entry.id === selectedId) ?? FOLIO_ENTRIES[0];

  return (
    <motion.div
      initial={reducedMotion ? false : { opacity: 0, y: 16 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.42, delay: 0.2, ease: PROOFLY_EASE }}
      className="relative w-full max-w-[432px] border border-ink/25 bg-[#F5F4EF] p-5 text-ink shadow-[0_18px_40px_-24px_rgba(9,9,11,0.32)]"
      data-testid="vintage-transaction-folio"
    >
      {/* Engraved Corner Registration Crosshairs (Subtle Crimson Ink) */}
      <span className="pointer-events-none absolute -left-1.5 -top-1.5 font-mono text-[10px] leading-none text-crimson/65" aria-hidden="true">+</span>
      <span className="pointer-events-none absolute -right-1.5 -top-1.5 font-mono text-[10px] leading-none text-crimson/65" aria-hidden="true">+</span>
      <span className="pointer-events-none absolute -bottom-1.5 -left-1.5 font-mono text-[10px] leading-none text-violet/60" aria-hidden="true">+</span>
      <span className="pointer-events-none absolute -bottom-1.5 -right-1.5 font-mono text-[10px] leading-none text-violet/60" aria-hidden="true">+</span>

      {/* Double-rule archival border inset */}
      <div className="border border-ink/12 p-4">
        {/* Top Archival Folio Header with Rotating Crimson + Violet Notary Seal */}
        <div className="flex items-start justify-between gap-3 border-b border-ink/15 pb-3">
          <div>
            <p className="font-mono text-[10px] tracking-[0.08em] text-crimson font-medium">
              FOLIO NO. TX-2026-0418
            </p>
            <h2 className="mt-0.5 font-calligraphic italic text-xl font-semibold leading-tight text-ink hover-heading-sweep">
              Archival Transaction Dossier
            </h2>
          </div>

          <div
            className="relative flex h-11 w-11 shrink-0 items-center justify-center"
            aria-hidden="true"
          >
            <svg
              viewBox="0 0 48 48"
              className="h-11 w-11 animate-vintage-seal"
              style={
                reducedMotion
                  ? undefined
                  : { animationPlayState: 'running' }
              }
            >
              <circle
                cx="24"
                cy="24"
                r="21"
                fill="none"
                stroke="#9F1239"
                strokeWidth="1.05"
                strokeDasharray="2 2"
              />
              <circle
                cx="24"
                cy="24"
                r="15"
                fill="none"
                stroke="#5B21B6"
                strokeWidth="0.85"
              />
              <path
                d="M24 4v4M24 40v4M4 24h4M40 24h4"
                stroke="#9F1239"
                strokeWidth="1.1"
              />
            </svg>
            <span className="absolute font-mono text-[8px] font-bold tracking-tighter text-crimson">
              SHA
            </span>
          </div>
        </div>

        {/* Clickable & Hoverable Chronological Voucher Rows */}
        <div className="mt-2 divide-y divide-ink/12">
          {FOLIO_ENTRIES.map((entry) => {
            const isSelected = entry.id === selectedId;
            return (
              <button
                key={entry.id}
                type="button"
                onClick={() => setSelectedId(entry.id)}
                onMouseEnter={() => setSelectedId(entry.id)}
                aria-pressed={isSelected}
                className={`group relative flex w-full items-center justify-between gap-3 py-2.5 px-2 text-left transition-colors duration-150 cursor-pointer ${
                  isSelected ? 'bg-crimson-tint/65' : 'hover:bg-ink/[0.025]'
                }`}
              >
                {isSelected && (
                  <motion.span
                    layoutId="proofly-vintage-folio-bar"
                    transition={fastTransition}
                    className="absolute inset-y-1.5 left-0 w-[2.5px] bg-crimson"
                    aria-hidden="true"
                  />
                )}
                <div className="flex items-baseline gap-2.5 min-w-0 pl-1.5">
                  <span
                    className={`font-calligraphic italic text-sm font-semibold transition-colors ${
                      isSelected ? 'text-crimson' : 'text-slate'
                    }`}
                  >
                    {entry.index}
                  </span>
                  <span className="text-xs font-semibold text-ink truncate transition-transform duration-150 group-hover:translate-x-0.5">
                    {entry.docType}
                  </span>
                </div>
                <span className="font-mono text-[11px] font-tabular text-slate shrink-0">
                  {entry.code}
                </span>
              </button>
            );
          })}
        </div>

        {/* Animated Voucher Detail Readout & Direct Navigation */}
        <AnimatePresence mode="wait">
          <motion.div
            key={active.id}
            initial={reducedMotion ? false : { opacity: 0, y: 4 }}
            animate={{ opacity: 1, y: 0 }}
            exit={reducedMotion ? undefined : { opacity: 0, y: -4 }}
            transition={fastTransition}
            className="mt-3 border-t border-ink/15 pt-3"
          >
            <div className="flex items-center justify-between gap-2 font-mono text-[10px] font-tabular">
              <span className="text-slate">STAMPED {active.timestamp}</span>
              <span className="text-violet font-medium">#{active.digest}</span>
            </div>
            <p className="mt-1.5 text-xs leading-relaxed text-ink/85">
              {active.detail}
            </p>
            <div className="mt-2.5 flex items-center justify-between border-t border-ink/10 pt-2">
              <span className="font-calligraphic italic text-sm text-slate">
                Verified Counterparty: Maya Chen · $248.00
              </span>
              <Link
                to="/demo"
                className="kinetic-link gap-1 font-mono text-[11px] font-semibold text-crimson"
              >
                <span>Open dossier</span>
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </Link>
            </div>
          </motion.div>
        </AnimatePresence>
      </div>
    </motion.div>
  );
};
