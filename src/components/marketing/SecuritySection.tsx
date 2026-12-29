import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowUpRight, Shield } from 'lucide-react';
import { Container } from '../common/Container';
import { Section } from '../common/Section';
import { SafeImage } from '../common/SafeImage';
import { SectionHeading } from '../ui/ContentComponents';
import { SecondaryButton } from '../ui/Button';
import { SECURITY_PILLARS } from '../../data/marketingData';

export const SecuritySection: React.FC<{ compact?: boolean }> = ({ compact = false }) => {
  const [openPillarTitle, setOpenPillarTitle] = useState<string | null>(SECURITY_PILLARS[0].title);

  return (
    <Section tone="charcoal" bordered spacing="spacious">
      <Container>
        <div className="grid gap-14 lg:grid-cols-12 lg:items-start">
          <div className="lg:col-span-5">
            <SectionHeading
              inverted
              eyebrow="06. Security & Integrity"
              title="Tenant isolation, private storage, and SHA-256 verification."
              subtitle="Technical guarantees built into every upload without vague legal promises."
            />

            <div className="mt-8 border-t border-white/15 pt-6">
              <div className="flex items-center gap-2 text-xs font-medium text-ivory hover-steel-text">
                <Shield className="h-4 w-4 shrink-0 text-violet-soft" aria-hidden="true" />
                <span>How file hashing works</span>
              </div>
              <p className="mt-3 text-sm leading-[1.65] text-ivory/75">
                When an original file enters your private vault, the server computes a SHA-256
                digest of its exact bytes. Later checks verify internal byte consistency inside the
                vault.
              </p>
            </div>

            {!compact && (
              <div className="mt-8">
                <SafeImage
                  src="/src/assets/images/editorial_operations_desk_1796592829611.jpg"
                  alt="Calm operations desk with neatly organized invoices and archival folders"
                  caption="Original invoices and receipts remain stored unmodified alongside their hash metadata."
                />
              </div>
            )}

            <div className="mt-8">
              <SecondaryButton inverted to="/security">
                Read Security Architecture
              </SecondaryButton>
            </div>
          </div>

          <div className="lg:col-span-6 lg:col-start-7 divide-y divide-white/12 border-y border-white/12">
            {SECURITY_PILLARS.map((pillar, idx) => {
              const isOpen = openPillarTitle === pillar.title;
              return (
                <div
                  key={pillar.title}
                  className={`relative transition-colors duration-150 ${
                    isOpen ? 'bg-ink/80' : 'hover:bg-white/[0.03]'
                  }`}
                >
                  {isOpen && (
                    <span
                      className="absolute inset-y-3 left-0 w-[2.5px] bg-gradient-to-b from-crimson-soft to-violet-soft"
                      aria-hidden="true"
                    />
                  )}
                  <button
                    type="button"
                    onClick={() => setOpenPillarTitle(isOpen ? null : pillar.title)}
                    aria-expanded={isOpen}
                    className="group w-full py-6 px-4 text-left cursor-pointer"
                  >
                    <div className="flex items-baseline justify-between gap-4">
                      <div className="flex items-baseline gap-5">
                        <span
                          className={`font-mono text-xs font-tabular transition-colors ${
                            isOpen ? 'text-crimson-soft font-semibold' : 'text-ivory/50'
                          }`}
                        >
                          0{idx + 1}.
                        </span>
                        <h3 className="font-display text-lg font-semibold text-ivory transition-transform duration-150 group-hover:translate-x-1.5">
                          {pillar.title}
                        </h3>
                      </div>
                      <span
                        className={`font-mono text-[11px] shrink-0 transition-colors ${
                          isOpen ? 'text-violet-soft' : 'text-ivory/55 group-hover:text-ivory'
                        }`}
                      >
                        {isOpen ? 'Close' : 'Inspect'}
                      </span>
                    </div>
                  </button>

                  <div className="smooth-drawer" data-open={isOpen}>
                    <div>
                      <div className="px-4 pb-6 pl-14">
                        <p className="text-sm leading-[1.65] text-ivory/80">{pillar.detail}</p>
                        <div className="mt-4">
                          <Link
                            to="/security"
                            className="kinetic-link gap-1 font-mono text-xs font-medium text-crimson-soft"
                          >
                            <span>Inspect security control</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </Container>
    </Section>
  );
};
