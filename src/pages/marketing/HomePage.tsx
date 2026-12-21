import React from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { HeroSection } from '../../components/marketing/HeroSection';
import { ProblemSection } from '../../components/marketing/ProblemSection';
import { SolutionSection } from '../../components/marketing/SolutionSection';
import { HowItWorksSection } from '../../components/marketing/HowItWorksSection';
import { AiIntelligenceSection } from '../../components/marketing/AiIntelligenceSection';
import { ProductPreviewSection } from '../../components/marketing/ProductPreviewSection';
import { SecuritySection } from '../../components/marketing/SecuritySection';
import { UseCasesSection } from '../../components/marketing/UseCasesSection';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

export const HomePage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/',
  });

  return (
    <MarketingLayout>
      <HeroSection />
      <ProblemSection />
      <SolutionSection />
      <HowItWorksSection />
      <AiIntelligenceSection />
      <ProductPreviewSection />
      <SecuritySection compact />
      <UseCasesSection />
      <FinalCtaSection />
    </MarketingLayout>
  );
};
