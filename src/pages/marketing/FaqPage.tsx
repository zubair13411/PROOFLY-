import React, { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { SectionHeading } from '../../components/ui/ContentComponents';
import { Accordion } from '../../components/ui/Accordion';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { PROOFLY_FAQS, ROUTE_SEO_BY_PATH, type FaqEntry } from '../../config/siteConfig';

const CATEGORIES: Array<'All' | FaqEntry['category']> = [
  'All',
  'Platform',
  'Security & Integrity',
  'AI & Review',
  'Demo & Access',
];

const FAQ_PAGE_SCHEMA = {
  '@context': 'https://schema.org',
  '@type': 'FAQPage',
  mainEntity: PROOFLY_FAQS.map((item) => ({
    '@type': 'Question',
    name: item.question,
    acceptedAnswer: {
      '@type': 'Answer',
      text: item.answer,
    },
  })),
};

export const FaqPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/faq'];
  const [selectedCategory, setSelectedCategory] = useState<'All' | FaqEntry['category']>('All');

  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/faq',
    jsonLd: FAQ_PAGE_SCHEMA,
  });

  const visibleItems = useMemo(() => {
    const filtered =
      selectedCategory === 'All'
        ? PROOFLY_FAQS
        : PROOFLY_FAQS.filter((item) => item.category === selectedCategory);
    return filtered.map((item) => ({
      id: item.id,
      question: item.question,
      answer: item.answer,
      linkLabel: item.linkLabel,
      linkTo: item.linkTo,
    }));
  }, [selectedCategory]);

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'FAQ' }]} />
          <SectionHeading
            as="h1"
            eyebrow="Frequently Asked Questions"
            title="Clear answers about how PROOFLY stores, checks, and organizes proof."
            subtitle="Straightforward explanations covering workspace isolation, SHA-256 verification, opt-in AI review, external sharing, and the public VITTORE demo."
          />

          <div
            className="mt-8 flex flex-wrap gap-2"
            role="tablist"
            aria-label="Filter questions by topic"
          >
            {CATEGORIES.map((category) => {
              const active = selectedCategory === category;
              return (
                <button
                  key={category}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setSelectedCategory(category)}
                  className={`rounded-[4px] border px-3.5 py-2 text-xs font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-ink bg-ink text-ivory'
                      : 'border-neutral-border bg-white text-ink hover:bg-ivory-elevated'
                  }`}
                >
                  {category}
                </button>
              );
            })}
          </div>
        </Container>
      </Section>

      <Section tone="elevated" bordered>
        <Container narrow>
          <Accordion
            items={visibleItems}
            defaultOpenId={visibleItems[0]?.id}
          />

          <div className="mt-10 rounded-[6px] border border-neutral-border bg-white p-6">
            <h2 className="font-display text-lg font-semibold text-ink">
              Still have a workflow or security question?
            </h2>
            <p className="mt-2 text-sm text-slate leading-relaxed">
              Explore the interactive{' '}
              <Link to="/demo" className="font-medium text-ink underline underline-offset-4 hover:text-brass-text">
                VITTORE demo workspace
              </Link>
              , review our{' '}
              <Link to="/security" className="font-medium text-ink underline underline-offset-4 hover:text-brass-text">
                Security &amp; Integrity overview
              </Link>
              , or send a note through our{' '}
              <Link to="/contact" className="font-medium text-ink underline underline-offset-4 hover:text-brass-text">
                Contact page
              </Link>
              .
            </p>
          </div>
        </Container>
      </Section>

      <FinalCtaSection />
    </MarketingLayout>
  );
};
