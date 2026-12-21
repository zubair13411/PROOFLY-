import React from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { SafeImage } from '../../components/common/SafeImage';
import { FeatureCard, SectionHeading, TrustStatement } from '../../components/ui/ContentComponents';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

export const AboutPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/about'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/about',
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'About' }]} />
          <div className="grid gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-6">
              <SectionHeading
                as="h1"
                eyebrow="About PROOFLY"
                title="Built on a simple conviction: good record-keeping shouldn’t require forensic reconstruction."
                subtitle="Most transaction disputes aren’t lost because a business failed to deliver—they’re lost because the invoice, payment confirmation, courier receipt, and customer conversation live in four separate places."
              />
              <div className="mt-8">
                <TrustStatement
                  statement="Every Transaction. Every Proof. One Trusted Record."
                  attribution="PROOFLY Product Standard — Original records preserved, intelligence human-reviewed."
                />
              </div>
            </div>

            <div className="lg:col-span-6">
              <SafeImage
                src="/src/assets/images/editorial_operations_desk_1796592829611.jpg"
                alt="Operations workspace organizing archival transaction folders and invoices"
                caption="Designed for calm operational clarity across finance, fulfillment, and support."
              />
            </div>
          </div>
        </Container>
      </Section>

      <Section tone="elevated" bordered>
        <Container>
          <SectionHeading
            eyebrow="Operating Principles"
            title="How we build software for high-stakes business records."
            className="mb-10"
          />
          <div className="grid gap-5 md:grid-cols-3">
            <FeatureCard
              index="01"
              title="Original files come first"
              description="Metadata, timelines, and AI suggestions sit alongside original files—never replacing or mutating the primary uploaded document."
            />
            <FeatureCard
              index="02"
              title="Honest technical boundaries"
              description="We describe SHA-256 digests, AI suggestions, and security controls accurately without inflating legal or compliance claims."
            />
            <FeatureCard
              index="03"
              title="Human accountability"
              description="Teams stay in control of approvals, checklists, and shared evidence packets at every step."
            />
          </div>
        </Container>
      </Section>

      <FinalCtaSection />
    </MarketingLayout>
  );
};
