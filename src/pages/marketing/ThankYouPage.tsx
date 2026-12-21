import React from 'react';
import { useLocation } from 'react-router-dom';
import { CheckCircle2, Info } from 'lucide-react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';

interface ThankYouLocationState {
  contactSubmissionAccepted?: boolean;
  submissionId?: string;
}

export const ThankYouPage: React.FC = () => {
  const location = useLocation();
  const state = (location.state ?? {}) as ThankYouLocationState;
  const accepted =
    state.contactSubmissionAccepted === true &&
    typeof state.submissionId === 'string' &&
    /^[A-Za-z0-9_-]{6,64}$/.test(state.submissionId);

  useDocumentMeta({
    title: accepted ? 'Inquiry Received | PROOFLY' : 'Submission Status | PROOFLY',
    description: 'Confirmation status for submitted PROOFLY contact inquiries.',
    noindex: true,
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" spacing="spacious">
        <Container narrow>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Thank You' }]} />

          {accepted ? (
            <div className="rounded-[6px] border border-neutral-border bg-white p-8" role="status">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-[4px] bg-[#EAF3ED] text-[#1C5332]">
                <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1 className="mt-5 font-display text-3xl font-semibold text-ink">
                Thank you — your inquiry has been received.
              </h1>
              <p className="mt-3 text-base text-slate leading-relaxed">
                Our server verified your request and recorded your inquiry safely. No personal
                details are stored in this page URL.
              </p>
              <p className="mt-4 font-mono text-xs text-slate">
                Reference ID: <span className="font-semibold text-ink">{state.submissionId}</span>
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <PrimaryButton to="/">Return Home</PrimaryButton>
                <SecondaryButton to="/faq">Browse FAQ</SecondaryButton>
              </div>
            </div>
          ) : (
            <div className="rounded-[6px] border border-neutral-border bg-white p-8" role="status">
              <div className="inline-flex h-11 w-11 items-center justify-center rounded-[4px] bg-ivory-elevated text-ink">
                <Info className="h-5 w-5" aria-hidden="true" />
              </div>
              <h1 className="mt-5 font-display text-3xl font-semibold text-ink">
                No recent inquiry submission found.
              </h1>
              <p className="mt-3 text-base text-slate leading-relaxed">
                This confirmation page only activates immediately after a verified contact form
                submission. Direct visits do not record a submission or trigger conversion events.
              </p>
              <div className="mt-8 flex flex-wrap gap-3">
                <PrimaryButton to="/contact">Go to Contact Form</PrimaryButton>
                <SecondaryButton to="/">Return Home</SecondaryButton>
              </div>
            </div>
          )}
        </Container>
      </Section>
    </MarketingLayout>
  );
};
