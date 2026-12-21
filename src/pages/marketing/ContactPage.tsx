import React, { useMemo, useState } from 'react';
import { Mail } from 'lucide-react';
import { MarketingLayout } from '../../components/layout/MarketingLayout';
import { Container } from '../../components/common/Container';
import { Section } from '../../components/common/Section';
import { Breadcrumbs } from '../../components/common/CommonPrimitives';
import { TextAreaInput, TextInput } from '../../components/ui/FormControls';
import { useDocumentMeta } from '../../hooks/useDocumentMeta';
import { ROUTE_SEO_BY_PATH } from '../../config/siteConfig';

const DIRECT_CONTACT_EMAIL = 'smzubair02@gmail.com';

interface SimpleContactForm {
  email: string;
  name: string;
  businessName: string;
  details: string;
}

const INITIAL_FORM: SimpleContactForm = {
  email: '',
  name: '',
  businessName: '',
  details: '',
};

function sanitizeHeaderValue(value: string): string {
  return value.replace(/[\r\n]+/g, ' ').trim();
}

function buildMailtoHref(form: SimpleContactForm): string {
  const email = sanitizeHeaderValue(form.email);
  const name = sanitizeHeaderValue(form.name);
  const businessName = sanitizeHeaderValue(form.businessName);
  const details = form.details.trim();

  const subjectParts = ['PROOFLY Inquiry'];
  if (businessName) subjectParts.push(businessName);
  else if (name) subjectParts.push(name);
  const subject = subjectParts.join(' — ');

  const bodyLines = [
    name ? `Name: ${name}` : null,
    email ? `Email: ${email}` : null,
    businessName ? `Business Name: ${businessName}` : null,
    details ? `\nDetails:\n${details}` : null,
  ].filter((line): line is string => Boolean(line));

  const body = bodyLines.join('\n').slice(0, 1800);
  const params: string[] = [`subject=${encodeURIComponent(subject)}`];
  if (body) {
    params.push(`body=${encodeURIComponent(body)}`);
  }

  return `mailto:${DIRECT_CONTACT_EMAIL}?${params.join('&')}`;
}

export const ContactPage: React.FC = () => {
  const seo = ROUTE_SEO_BY_PATH['/contact'];
  useDocumentMeta({
    title: seo.title,
    description: seo.description,
    canonicalPath: '/contact',
  });

  const [form, setForm] = useState<SimpleContactForm>(INITIAL_FORM);

  const mailtoHref = useMemo(() => buildMailtoHref(form), [form]);

  return (
    <MarketingLayout>
      <Section tone="ivory" bordered>
        <Container>
          <Breadcrumbs items={[{ label: 'Home', to: '/' }, { label: 'Contact' }]} />
          <div className="mx-auto max-w-xl">
            <h1 className="font-display text-3xl font-semibold tracking-[-0.02em] text-ink sm:text-4xl">
              Contact
            </h1>

            <div className="mt-6 rounded-[6px] border border-neutral-border bg-white p-6 sm:p-8">
              <div className="space-y-4">
                <TextInput
                  label="Email address"
                  type="email"
                  value={form.email}
                  onChange={(e) => setForm({ ...form, email: e.target.value })}
                  placeholder="you@example.com"
                  autoComplete="email"
                />

                <TextInput
                  label="Name"
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  placeholder="Your full name"
                  autoComplete="name"
                />

                <TextInput
                  label="Business name"
                  value={form.businessName}
                  onChange={(e) => setForm({ ...form, businessName: e.target.value })}
                  placeholder="Your business name"
                  autoComplete="organization"
                />

                <TextAreaInput
                  label="Details"
                  value={form.details}
                  onChange={(e) => setForm({ ...form, details: e.target.value })}
                  placeholder="Write your message details here..."
                  rows={6}
                />

                <div className="pt-2">
                  <a
                    href={mailtoHref}
                    className="inline-flex w-full items-center justify-center gap-2 rounded-[4px] bg-ink px-5 py-3 text-sm font-medium text-ivory transition-colors hover:bg-ink/90 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brass focus-visible:ring-offset-2"
                  >
                    <Mail className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Email: {DIRECT_CONTACT_EMAIL}</span>
                  </a>
                </div>
              </div>
            </div>
          </div>
        </Container>
      </Section>
    </MarketingLayout>
  );
};
