import React from 'react';
import { Shield } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SafeImage } from '../common/SafeImage';
import { SectionHeading } from '../ui/ContentComponents';
import { SecondaryButton } from '../ui/Button';
import { SECURITY_PILLARS } from '../../data/marketingData';

export const SecuritySection: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  return (
    <Section tone="charcoal" bordered>
      <Container>
        <div className="grid gap-10 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5">
            <SectionHeading
              inverted
              eyebrow="Security & Record Integrity"
              title="Built for tenant isolation, private storage, and verifiable file digests."
              subtitle="PROOFLY uses technical controls that protect business records without making exaggerated security or legal promises."
            />

            <div className="mt-6 rounded-[6px] border border-white/15 bg-ink p-5">
              <div className="flex items-center gap-2 text-xs font-semibold text-brass">
                <Shield className="h-4 w-4" aria-hidden="true" />
                <span>How file hashing works in PROOFLY</span>
              </div>
              <p className="mt-2.5 text-xs leading-relaxed text-ivory/80">
                When an original document enters the private vault, the server calculates a SHA-256
                cryptographic digest of its exact bytes. Later verification checks confirm whether
                the stored file matches that original digest—demonstrating internal file consistency,
                not third-party legal admissibility or guaranteed dispute outcomes.
              </p>
            </div>

            {!compact && (
              <div className="mt-6">
                <SafeImage
                  src="/src/assets/images/editorial_operations_desk_1796592829611.jpg"
                  alt="Calm operations desk with neatly organized invoices and archival folders"
                  caption="Original invoices and receipts remain stored unmodified alongside their hash metadata."
                />
              </div>
            )}

            <div className="mt-6">
              <SecondaryButton inverted to="/security">
                Read Security Architecture
              </SecondaryButton>
            </div>
          </div>

          <div className="lg:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
            {SECURITY_PILLARS.map((pillar, idx) => (
              <div
                key={pillar.title}
                className="rounded-[6px] border border-white/15 bg-ink/80 p-5"
              >
                <p className="font-mono text-xs text-brass">0{idx + 1}.</p>
                <h3 className="mt-2 font-display text-base font-semibold text-ivory">
                  {pillar.title}
                </h3>
                <p className="mt-2 text-xs leading-[1.65] text-ivory/80">{pillar.detail}</p>
              </div>
            ))}
          </div>
        </div>
      </Container>
    </Section>
  );
};
