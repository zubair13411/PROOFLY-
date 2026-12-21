import React from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { SectionHeading } from '../../components/ui/ContentComponents';
import { UseCasesSection } from '../../components/marketing/UseCasesSection';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

export const SolutionsPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/solutions'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/solutions',
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Solutions' }]} />
          <SectionHeading
            as="h1"
            eyebrow="Solutions by Business Model"
            title="Every industry handles different proof. The need for one connected record is universal."
            subtitle="Whether you ship physical parcels or deliver client milestones, PROOFLY adapts checklist requirements to match how your business operates."
          />
        </Container>
      </Section>

      <UseCasesSection />
      <FinalCtaSection />
    </MarketingLayout>
  );
};
