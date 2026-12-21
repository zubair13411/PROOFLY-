import React from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';

export const NotFoundPage: React.FC = () => {
  useDocumentMeta({
    title: 'Page Not Found | PROOFLY',
    description: 'The requested PROOFLY page could not be found.',
    noindex: true,
  });

  return (
    <MarketingLayout>
      <Section tone="ivory" spacing="spacious">
        <Container narrow>
          <p className="font-mono text-xs text-brass-text">404 · Route Not Found</p>
          <h1 className="mt-3 font-display text-3xl sm:text-4xl font-semibold text-ink">
            This record path does not exist.
          </h1>
          <p className="mt-4 text-base text-slate leading-relaxed">
            The page you requested may have moved or the URL may be incomplete. Use the links
            below to return to the public overview or explore PROOFLY capabilities.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <PrimaryButton to="/">Return Home</PrimaryButton>
            <SecondaryButton to="/product">Explore Product</SecondaryButton>
          </div>
        </Container>
      </Section>
    </MarketingLayout>
  );
};
