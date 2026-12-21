import React from 'react';
import { Link } from 'react-router-dom';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

export const PrivacyPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/privacy-policy'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/privacy-policy',
  });

  return (
    <MarketingLayout>
      <Section tone="ivory">
        <Container narrow>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Privacy Policy' }]} />
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-ink">
            Privacy Policy
          </h1>
          <p className="mt-3 text-xs font-mono text-slate">
            Effective Date: December 20, 2026 · Plain-Language Data &amp; Consent Summary
          </p>

          <div className="mt-8 space-y-7 text-sm leading-[1.7] text-ink">
            <section>
              <h2 className="font-display text-lg font-semibold">1. Overview &amp; Scope</h2>
              <p className="mt-2 text-slate">
                This Privacy Policy describes how PROOFLY processes information across its public
                website, interactive demonstration workspace, contact form, and authenticated
                business workspaces. It reflects the actual technical behavior of this application
                deployment.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">2. Workspace Records &amp; Ownership</h2>
              <p className="mt-2 text-slate">
                Each authenticated business workspace retains ownership of its transaction records,
                uploaded invoices, payment receipts, courier slips, customer complaints, and
                generated reports. Records are scoped to the workspace identifier and accessed only
                by authorized workspace members under role-based permissions.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">3. Private File Storage &amp; Integrity</h2>
              <p className="mt-2 text-slate">
                Evidence files uploaded to production workspaces are placed in private storage
                paths and served through server-authorized verification checks rather than open
                public directories. Original files are preserved unmodified alongside SHA-256
                integrity metadata calculated over stored file bytes.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">4. Contact Form Inquiries</h2>
              <p className="mt-2 text-slate">
                When you submit the public contact form, we collect the name, work email, subject,
                company or workspace name, approximate monthly transaction volume, and message you
                choose to enter. Requests are validated on the server, rate-limited using hashed
                client identifiers, and verified with Cloudflare Turnstile when configured to
                prevent automated abuse. Inquiry details are never placed in redirect URLs.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">5. Analytics &amp; Cookie Consent</h2>
              <p className="mt-2 text-slate">
                Optional Google Analytics 4 (GA4) measurement only loads on public marketing pages
                when both a valid measurement ID is configured by the site operator and you click
                &ldquo;Accept Analytics&rdquo; in the consent banner. Consent defaults to denied.
                You can update or withdraw your choice at any time using the{' '}
                <strong className="font-medium text-ink">Privacy &amp; Cookie Settings</strong>{' '}
                control in the footer. PROOFLY does not send authenticated workspace records,
                uploaded filenames, customer details, or VITTORE demo records to analytics.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">6. Optional AI Processing</h2>
              <p className="mt-2 text-slate">
                AI-assisted extraction and complaint analysis are disabled until explicitly enabled
                in workspace settings. Submitted document text is processed server-side solely for
                the requested operation and returned as draft suggestions requiring human review
                before updating official records.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">7. Third-Party Infrastructure Services</h2>
              <p className="mt-2 text-slate">
                Depending on deployment configuration, PROOFLY interacts with: Firebase
                Authentication, Cloud Firestore, and Firebase Storage (account sign-in, workspace
                data, and private files); Cloudflare Turnstile (optional bot protection on the
                public contact form); Google Analytics 4 (optional consented public-site usage
                measurement); Google Fonts (typography delivery); and Google Gemini API (opt-in
                server-side AI workspace features).
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">8. External Share Links &amp; Demo Isolation</h2>
              <p className="mt-2 text-slate">
                External read-only share links expose only the specific records selected by the
                workspace, require an expiration window, support optional passcodes, and can be
                revoked immediately. The public VITTORE demonstration workspace runs locally in
                memory with fictional sample data and never reads from or writes to production
                customer accounts.
              </p>
            </section>

            <section>
              <h2 className="font-display text-lg font-semibold">9. Data Requests &amp; Contact</h2>
              <p className="mt-2 text-slate">
                To request access, correction, export, or deletion of workspace records, workspace
                administrators can manage data inside the workspace or reach out via the{' '}
                <Link to="/contact" className="font-medium text-ink underline underline-offset-4 hover:text-brass-text">
                  Contact page
                </Link>
                . Operator legal entity name, registered postal address, and verified privacy email
                must be supplied by the site owner prior to public commercial launch.
              </p>
            </section>
          </div>
        </Container>
      </Section>
    </MarketingLayout>
  );
};

export const TermsPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/terms'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/terms',
  });

  return (
    <MarketingLayout>
      <Section tone="ivory">
        <Container narrow>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Terms of Service' }]} />
          <h1 className="font-display text-3xl sm:text-4xl font-semibold text-ink">
            Terms of Service
          </h1>
          <p className="mt-3 text-xs font-mono text-slate">
            Effective Date: December 20, 2026 · Operational Scope &amp; Limitations
          </p>

          <div className="mt-8 space-y-6 text-sm leading-[1.7] text-ink">
            <section>
              <h2 className="font-display text-lg font-semibold">1. Scope of Platform</h2>
              <p className="mt-2 text-slate">
                PROOFLY provides software tools to organize transaction records, attach supporting
                documentation, track missing checklist items, and compile structured dispute
                dossiers. PROOFLY is not a law firm, payment processor, or arbitrator.
              </p>
            </section>
            <section>
              <h2 className="font-display text-lg font-semibold">2. No Outcome Guarantees</h2>
              <p className="mt-2 text-slate">
                PROOFLY does not guarantee chargeback recoveries, payment verification, third-party
                document authenticity, or legal admissibility of compiled reports.
              </p>
            </section>
            <section>
              <h2 className="font-display text-lg font-semibold">3. Cryptographic Digest Meaning</h2>
              <p className="mt-2 text-slate">
                SHA-256 hashes recorded by PROOFLY reflect the exact byte content stored at the time
                of finalization and assist with internal file consistency checks.
              </p>
            </section>
            <section>
              <h2 className="font-display text-lg font-semibold">4. Workspace Responsibility</h2>
              <p className="mt-2 text-slate">
                Workspace administrators are responsible for managing team roles, reviewing
                AI-assisted suggestions before approval, and revoking external share links when no
                longer needed.
              </p>
            </section>
          </div>
        </Container>
      </Section>
    </MarketingLayout>
  );
};
