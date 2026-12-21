import React from 'react';
import { HelpCircle } from 'lucide-react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { SectionHeading } from '../../components/ui/ContentComponents';
import { Accordion } from '../../components/ui/Accordion';
import { Tooltip } from '../../components/ui/Tooltip';
import { CopyFeedback } from '../../components/ui/CopyFeedback';
import { SecuritySection } from '../../components/marketing/SecuritySection';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

const SAMPLE_SHA = '9f86d081884c7d659a2feaa0c55ad015a3bf4f1b2b0b822cd15d6c15b0f00a08';

const SECURITY_FAQS = [
  {
    id: 'sec-1',
    question: 'What does SHA-256 verification confirm—and what does it not confirm?',
    answer:
      'SHA-256 verification confirms that the bytes currently stored in your PROOFLY vault match the exact digest recorded when the file was finalized. It does not guarantee that an external third party created an authentic document prior to upload or guarantee legal admissibility in any jurisdiction.',
  },
  {
    id: 'sec-2',
    question: 'How is data isolated between different businesses?',
    answer:
      'Every transaction, document, complaint, checklist, and audit log is scoped inside its workspace path and enforced by server-side authorization checks and database security rules.',
  },
  {
    id: 'sec-3',
    question: 'How do external share links protect sensitive records?',
    answer:
      'External links grant read-only access solely to the designated packet, require an expiration window, optionally enforce a passcode, and can be revoked immediately by workspace managers or administrators.',
  },
];

const SECURITY_FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: SECURITY_FAQS.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: { '@type': 'Answer', text: item.answer },
  })),
};

export const SecurityPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/security'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/security',
    jsonLd: SECURITY_FAQ_SCHEMA,
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Security' }]} />
          <SectionHeading
            as="h1"
            eyebrow="Security & Privacy Posture"
            title="Clear, verifiable safeguards with honest technical boundaries."
            subtitle="PROOFLY protects business records through multi-tenant access controls, private storage, and cryptographic digests—without overpromising outcomes."
          />

          <div className="mt-8 rounded-[6px] border border-neutral-border bg-white p-5 sm:p-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-ink">
                <span>Example SHA-256 Integrity Digest Format</span>
                <Tooltip content="256-bit hexadecimal digest computed over stored file bytes">
                  <button
                    type="button"
                    aria-label="Learn about SHA-256 digest format"
                    className="text-slate hover:text-ink cursor-pointer"
                  >
                    <HelpCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </Tooltip>
              </div>
              <CopyFeedback value={SAMPLE_SHA} label="Copy Sample" />
            </div>
            <p className="mt-2 font-mono text-xs text-slate break-all">{SAMPLE_SHA}</p>
          </div>
        </Container>
      </Section>

      <SecuritySection />

      <Section tone="ivory" bordered>
        <Container narrow>
          <SectionHeading
            eyebrow="Technical Clarity"
            title="Security scope & integrity boundaries"
            className="mb-8"
          />
          <Accordion items={SECURITY_FAQS} defaultOpenId="sec-1" />
        </Container>
      </Section>

      <FinalCtaSection />
    </MarketingLayout>
  );
};
