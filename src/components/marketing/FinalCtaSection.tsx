import React from 'react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { CTASection } from '../ui/ContentComponents';

export const FinalCtaSection: React.FC = () => {
  return (
    <Section tone="ink" spacing="spacious">
      <Container>
        <CTASection
          headline="Bring every transaction into focus."
          subtitle="Start linking invoices, payment confirmations, delivery slips, and customer threads in one workspace."
          primaryLabel="Create Your Workspace"
          primaryTo="/signup"
          secondaryLabel="Open Live Demo"
          secondaryTo="/demo"
        />
      </Container>
    </Section>
  );
};
