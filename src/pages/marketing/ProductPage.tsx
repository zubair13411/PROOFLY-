import React, { useState } from 'react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { FeatureCard, SectionHeading, StatDisplay } from '../../components/ui/ContentComponents';
import { PrimaryButton, SecondaryButton } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { CopyFeedback } from '../../components/ui/CopyFeedback';
import { ProductPreviewSection } from '../../components/marketing/ProductPreviewSection';
import { AiIntelligenceSection } from '../../components/marketing/AiIntelligenceSection';
import { FinalCtaSection } from '../../components/marketing/FinalCtaSection';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

const SAMPLE_PACKET_SHA = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

export const ProductPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/product'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/product',
  });

  const [manifestOpen, setManifestOpen] = useState(false);

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Product' }]} />
          <div className="grid gap-10 lg:grid-cols-12 lg:items-end">
            <div className="lg:col-span-8">
              <SectionHeading
                as="h1"
                eyebrow="Product Architecture"
                title="Six connected modules built around a single transaction record."
                subtitle="Rather than scattering documents across shared drives and inboxes, PROOFLY anchors every file, timeline event, and checklist item to the transaction it supports."
              />
            </div>
            <div className="lg:col-span-4 flex flex-wrap gap-3 lg:justify-end">
              <SecondaryButton onClick={() => setManifestOpen(true)}>
                Inspect Sample Dossier
              </SecondaryButton>
              <PrimaryButton to="/signup">Get Started</PrimaryButton>
            </div>
          </div>

          <div className="mt-10 grid grid-cols-2 md:grid-cols-4 gap-6">
            <StatDisplay
              label="Checklist Tracking"
              value="Category-based"
              caption="Tailored proof requirements"
            />
            <StatDisplay
              label="Original Files"
              value="Preserved"
              caption="Stored untouched in private buckets"
            />
            <StatDisplay
              label="Integrity Digest"
              value="SHA-256"
              caption="Recorded at finalization"
            />
            <StatDisplay
              label="AI Assistance"
              value="Opt-in"
              caption="Always subject to human review"
            />
          </div>
        </Container>
      </Section>

      <Section tone="elevated" bordered>
        <Container>
          <h2 className="sr-only">Core PROOFLY Product Modules</h2>
          <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
            <FeatureCard
              index="01"
              title="Transaction Ledger"
              description="Track order references, counterparties, amounts, currencies, statuses, and upcoming dispute deadlines in one searchable view."
              meta="Anchored by unique transaction ID"
            />
            <FeatureCard
              index="02"
              title="Private Evidence Vault"
              description="Upload invoices, receipts, courier slips, and customer threads into workspace-isolated storage served via expiring signed links."
              meta="Zero public bucket URLs"
            />
            <FeatureCard
              index="03"
              title="Evidence Matching & Checklists"
              description="Link vault files to required checklist items and immediately identify gaps before a customer claim escalates."
              meta="Deterministic completeness scoring"
            />
            <FeatureCard
              index="04"
              title="Complaint Intelligence"
              description="Log customer complaints from email, tickets, or payment processors alongside the supporting order timeline."
              meta="Severity and SLA tracking"
            />
            <FeatureCard
              index="05"
              title="Dispute Preparation Studio"
              description="Select verified records, edit your factual narrative, and compile an organized evidence packet with a file manifest."
              meta="Structured packet export"
            />
            <FeatureCard
              index="06"
              title="Permissioned External Sharing"
              description="Create time-limited, passcode-optional read-only share links for external reviewers and revoke access anytime."
              meta="Instant link revocation"
            />
          </div>
        </Container>
      </Section>

      <ProductPreviewSection />
      <AiIntelligenceSection />
      <FinalCtaSection />

      <Modal
        open={manifestOpen}
        onClose={() => setManifestOpen(false)}
        title="Sample Dispute Dossier Manifest"
        description="Demonstration layout illustrating how PROOFLY bundles linked records and SHA-256 metadata."
        footer={
          <PrimaryButton size="sm" onClick={() => setManifestOpen(false)}>
            Close Preview
          </PrimaryButton>
        }
      >
        <div className="space-y-4">
          <div className="rounded-[4px] border border-neutral-border bg-ivory p-3.5 text-xs">
            <p className="font-semibold text-ink">Transaction: TX-2026-0418 · $248.00 USD</p>
            <p className="mt-1 text-slate">
              Included records: INV-88412.pdf, PAY-90211.png, AWB-7731902.pdf, MSG-THREAD-19.txt
            </p>
          </div>
          <div>
            <p className="text-xs font-medium text-slate mb-1.5">
              Sample Packet SHA-256 Digest (Demonstration)
            </p>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-[4px] border border-neutral-border bg-ivory-elevated px-3 py-2">
              <code className="font-mono text-[11px] text-ink break-all">
                {SAMPLE_PACKET_SHA}
              </code>
              <CopyFeedback value={SAMPLE_PACKET_SHA} label="Copy Digest" />
            </div>
          </div>
        </div>
      </Modal>
    </MarketingLayout>
  );
};
