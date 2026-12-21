import React from 'react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { CTASection } from '../ui/ContentComponents';

export const FinalCtaSection: React.FC = () => {
  return (
    <Section tone="elevated" spacing="spacious">
      <Container>
        <CTASection
          headline="Bring every transaction into clearer focus."
          subtitle="Start organizing invoices, payment confirmations, delivery records, and customer threads inside one structured business workspace."
          primaryLabel="Create Your Workspace"
          primaryTo="/signup"
          secondaryLabel="Sign In"
          secondaryTo="/login"
        />
      </Container>
    </Section>
  );
};
