import React from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { SectionHeading } from '../../components/ui/ContentComponents';
import { Accordion } from '../../components/ui/Accordion';
import { HowItWorksSection } from '../../components/marketing/HowItWorksSection';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

const WORKFLOW_FAQS = [
  {
    id: 'faq-1',
    question: 'Does PROOFLY alter uploaded PDFs or screenshots when extracting data?',
    answer:
      'No. Original uploaded files remain completely untouched in private storage. Extracted fields and summaries are stored separately as metadata for human review.',
  },
  {
    id: 'faq-2',
    question: 'Can a single evidence document support multiple transactions?',
    answer:
      'Yes. Shared documents—such as a return policy snapshot or master service agreement—can be stored once in the Evidence Vault and linked to multiple transactions.',
  },
  {
    id: 'faq-3',
    question: 'Is AI processing mandatory?',
    answer:
      'No. AI extraction and summarization are strictly opt-in at the workspace level. Teams can run the entire transaction ledger, checklist engine, SHA-256 verification, and Dispute Studio manually without enabling AI.',
  },
];

const WORKFLOW_FAQ_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: WORKFLOW_FAQS.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: { '@type': 'Answer', text: item.answer },
  })),
};

export const HowItWorksPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/how-it-works'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/how-it-works',
    jsonLd: WORKFLOW_FAQ_SCHEMA,
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'How It Works' }]} />
          <SectionHeading
            as="h1"
            eyebrow="Operational Workflow"
            title="From scattered receipts to a structured dispute dossier in six clear steps."
            subtitle="Designed so operations, support, and finance teams follow a repeatable record-keeping sequence without learning complex legal tooling."
          />
        </Container>
      </Section>

      <HowItWorksSection />

      <Section tone="ivory" bordered>
        <Container narrow>
          <SectionHeading
            eyebrow="Workflow Questions"
            title="Frequently asked workflow questions"
            className="mb-8"
          />
          <Accordion items={WORKFLOW_FAQS} defaultOpenId="faq-1" />
        </Container>
      </Section>

      <FinalCtaSection />
    </MarketingLayout>
  );
};
