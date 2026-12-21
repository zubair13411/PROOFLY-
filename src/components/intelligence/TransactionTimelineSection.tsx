import React, { useMemo, useState } from 'react';
import { ArrowDownUp, Clock } from 'lucide-react';
import type { TimelineCategory, TimelineEvent } from '../../types/intelligence';
import { filterAndPaginateTimeline } from '../../utils/transactionTimeline';
import { SecondaryButton } from '../ui/Button';

interface TransactionTimelineSectionProps {
  events: TimelineEvent[];
  loading?: boolean;
  transactionReference?: string;
}

const CATEGORY_TABS: { value: TimelineCategory | 'all'; label: string }[] = [
  { value: 'all', label: 'All Events' },
  { value: 'transaction', label: 'Transaction' },
  { value: 'payment', label: 'Payment' },
  { value: 'delivery', label: 'Delivery' },
  { value: 'evidence', label: 'Evidence' },
  { value: 'checklist', label: 'Checklist' },
  { value: 'complaint', label: 'Complaints' },
  { value: 'activity', label: 'Activity Log' },
];

const CATEGORY_LABEL: Record<TimelineCategory, string> = {
  transaction: 'Transaction',
  payment: 'Payment',
  delivery: 'Delivery',
  evidence: 'Evidence',
  checklist: 'Checklist',
  complaint: 'Complaint',
  activity: 'Activity',
};

function formatDisplayTimestamp(iso: string | null): string {
  if (!iso) return 'Not specified';
  if (/^\d{4}-\d{2}-\d{2}$/.test(iso)) return iso;
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

export const TransactionTimelineSection: React.FC<TransactionTimelineSectionProps> = ({
  events,
  loading = false,
  transactionReference,
}) => {
  const [category, setCategory] = useState<TimelineCategory | 'all'>('all');
  const [sortDirection, setSortDirection] = useState<'desc' | 'asc'>('desc');
  const [limitCount, setLimitCount] = useState(12);

  const result = useMemo(
    () =>
      filterAndPaginateTimeline({
        events,
        category,
        limitCount,
        sortDirection,
      }),
    [events, category, limitCount, sortDirection]
  );

  return (
    <section className="rounded-[6px] border border-neutral-border bg-white p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <Clock className="h-4 w-4 text-brass-text" aria-hidden="true" />
            <h3 className="text-xs font-semibold uppercase tracking-wider text-ink">
              Unified Transaction Timeline ({result.totalFiltered})
            </h3>
          </div>
          <p className="mt-1 text-xs text-slate leading-relaxed">
            Chronological record for{' '}
            <span className="font-mono font-medium text-ink">
              {transactionReference ?? 'transaction'}
            </span>
            . Only explicitly recorded events and source dates appear—upload dates are never
            substituted for missing document dates.
          </p>
        </div>

        <SecondaryButton
          size="sm"
          onClick={() => setSortDirection((d) => (d === 'desc' ? 'asc' : 'desc'))}
        >
          <ArrowDownUp className="h-3.5 w-3.5" aria-hidden="true" />
          {sortDirection === 'desc' ? 'Newest First' : 'Oldest First'}
        </SecondaryButton>
      </div>

      {/* Category filter buttons */}
      <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Timeline category filter">
        {CATEGORY_TABS.map((tab) => {
          const active = category === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              onClick={() => {
                setCategory(tab.value);
                setLimitCount(12);
              }}
              className={`rounded-[4px] border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                active
                  ? 'border-ink bg-ink text-ivory'
                  : 'border-neutral-border bg-ivory text-slate hover:text-ink hover:bg-ivory-elevated'
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {loading ? (
        <p className="text-xs text-slate">Building unified timeline...</p>
      ) : result.visibleEvents.length === 0 ? (
        <div className="rounded-[4px] border border-dashed border-neutral-border bg-ivory-elevated p-4 text-xs text-slate">
          No recorded events match this timeline filter.
        </div>
      ) : (
        <ol className="divide-y divide-neutral-border">
          {result.visibleEvents.map((evt) => (
            <li key={evt.eventId} className="py-3.5 first:pt-1 last:pb-1 space-y-1.5 text-xs">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex flex-wrap items-center gap-2 text-[11px] text-slate">
                    <span className="font-mono font-medium text-brass-text uppercase">
                      {CATEGORY_LABEL[evt.category]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono">{evt.sourceType}</span>
                    {evt.actorName && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span>{evt.actorName}</span>
                      </>
                    )}
                  </div>
                  <p className="font-medium text-ink">{evt.title}</p>
                  <p className="text-slate">{evt.description}</p>
                </div>

                <div className="text-left sm:text-right font-mono text-[11px] text-slate shrink-0 space-y-0.5 font-tabular">
                  <div>
                    <span className="text-ink font-medium">Recorded:</span>{' '}
                    {formatDisplayTimestamp(evt.recordedAt)}
                  </div>
                  {evt.occurredAt && (
                    <div>
                      <span className="text-ink font-medium">Occurred:</span>{' '}
                      {formatDisplayTimestamp(evt.occurredAt)}
                    </div>
                  )}
                  {evt.modifiedAt && (
                    <div>
                      <span className="text-ink font-medium">Modified:</span>{' '}
                      {formatDisplayTimestamp(evt.modifiedAt)}
                    </div>
                  )}
                </div>
              </div>
            </li>
          ))}
        </ol>
      )}

      {result.hasMore && (
        <div className="border-t border-neutral-border pt-3 text-center">
          <SecondaryButton size="sm" onClick={() => setLimitCount((c) => c + 12)}>
            Load More Events ({result.totalFiltered - result.visibleEvents.length} remaining)
          </SecondaryButton>
        </div>
      )}
    </section>
  );
};
