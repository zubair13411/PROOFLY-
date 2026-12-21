export const OG_IMAGE_PATH = '/og-proofly.png';
export const OG_IMAGE_WIDTH = '1200';
export const OG_IMAGE_HEIGHT = '630';
export const OG_IMAGE_TYPE = 'image/png';
export const OG_IMAGE_ALT =
  'PROOFLY — Every Transaction. Every Proof. One Trusted Record.';

export const SITE_NAME = 'PROOFLY';
export const SITE_TAGLINE = 'Every Transaction. Every Proof. One Trusted Record.';

/**
 * Resolves the canonical public base URL when explicitly configured via build env
 * or safely available from window.location.origin. Never fabricates a domain.
 */
export function resolveConfiguredSiteUrl(envSiteUrl?: string): string | null {
  const candidates = [
    envSiteUrl,
    typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_SITE_URL as string | undefined) : undefined,
    typeof import.meta !== 'undefined' ? (import.meta.env?.VITE_APP_URL as string | undefined) : undefined,
  ];
  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === 'https:' && !parsed.hostname.includes('localhost')) {
        return parsed.origin;
      }
      if (parsed.protocol === 'http:' && (parsed.hostname === 'localhost' || parsed.hostname === '127.0.0.1')) {
        return parsed.origin;
      }
    } catch {
      continue;
    }
  }
  if (typeof window !== 'undefined' && window.location?.origin) {
    try {
      const parsed = new URL(window.location.origin);
      if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
        return parsed.origin;
      }
    } catch {
      return null;
    }
  }
  return null;
}

export function buildCanonicalUrl(pathname: string, baseUrl?: string | null): string | null {
  const origin = baseUrl ?? resolveConfiguredSiteUrl();
  if (!origin) return null;
  const cleanPath =
    pathname === '/' ? '/' : pathname.startsWith('/') ? pathname.replace(/\/+$/, '') : `/${pathname}`;
  return `${origin}${cleanPath}`;
}

export function buildOgImageUrl(baseUrl?: string | null): string {
  const origin = baseUrl ?? resolveConfiguredSiteUrl();
  return origin ? `${origin}${OG_IMAGE_PATH}` : OG_IMAGE_PATH;
}

export interface PublicRouteSeoMeta {
  path: string;
  title: string;
  description: string;
  priority: string;
  changefreq: string;
}

export const PUBLIC_INDEXABLE_ROUTES: PublicRouteSeoMeta[] = [
  {
    path: '/',
    title: 'PROOFLY — Transaction Evidence & Dispute Record Workspace',
    description:
      'Keep invoices, payment receipts, courier slips, and customer complaints connected in one private workspace with SHA-256 checks and dispute dossiers.',
    priority: '1.0',
    changefreq: 'weekly',
  },
  {
    path: '/product',
    title: 'Product Features — Evidence Vault & Checklists | PROOFLY',
    description:
      'Explore PROOFLY modules: Transaction Ledger, Private Evidence Vault, Missing Evidence Checklists, Complaint Intelligence, and Dispute Dossier Studio.',
    priority: '0.9',
    changefreq: 'monthly',
  },
  {
    path: '/solutions',
    title: 'Solutions for Merchants, Agencies & Services | PROOFLY',
    description:
      'See how online sellers, apparel brands, electronics stores, distributors, freelancers, and agencies organize transaction proof and handle complaints.',
    priority: '0.9',
    changefreq: 'monthly',
  },
  {
    path: '/how-it-works',
    title: 'How It Works — Six-Step Evidence Workflow | PROOFLY',
    description:
      'Follow the six-step PROOFLY workflow from creating a transaction record and uploading files to spotting missing proof and exporting structured reports.',
    priority: '0.8',
    changefreq: 'monthly',
  },
  {
    path: '/security',
    title: 'Security, Privacy & SHA-256 File Integrity | PROOFLY',
    description:
      'Review how PROOFLY protects records with workspace isolation, role-based access, private storage, revocable share links, and SHA-256 file verification.',
    priority: '0.8',
    changefreq: 'monthly',
  },
  {
    path: '/about',
    title: 'About PROOFLY — Built for Clear Transaction Records',
    description:
      'Learn why PROOFLY helps merchants, distributors, and service teams keep original transaction records connected with honest boundaries and human review.',
    priority: '0.7',
    changefreq: 'monthly',
  },
  {
    path: '/faq',
    title: 'FAQ — Transaction Records, AI & Security | PROOFLY',
    description:
      'Find clear answers about PROOFLY transaction records, private evidence storage, SHA-256 verification, opt-in AI review, external sharing, and accounts.',
    priority: '0.8',
    changefreq: 'monthly',
  },
  {
    path: '/contact',
    title: 'Contact PROOFLY — Workspace, Security & Onboarding',
    description:
      'Reach the PROOFLY team with questions about workspace setup, security controls, evidence workflows, or onboarding your operations and finance team.',
    priority: '0.7',
    changefreq: 'monthly',
  },
  {
    path: '/privacy-policy',
    title: 'Privacy Policy — Data Handling & Consent | PROOFLY',
    description:
      'Read how PROOFLY handles workspace records, private storage, contact inquiries, Turnstile checks, optional analytics consent, and third-party services.',
    priority: '0.4',
    changefreq: 'yearly',
  },
  {
    path: '/terms',
    title: 'Terms of Service — Scope & Responsibilities | PROOFLY',
    description:
      'Review the Terms of Service governing PROOFLY workspaces, evidence organization tools, SHA-256 digest meaning, AI suggestions, and account obligations.',
    priority: '0.4',
    changefreq: 'yearly',
  },
];

export const ROUTE_SEO_BY_PATH: Record<string, PublicRouteSeoMeta> = Object.fromEntries(
  PUBLIC_INDEXABLE_ROUTES.map((item) => [item.path, item])
);

export interface FaqEntry {
  id: string;
  category: 'Platform' | 'Security & Integrity' | 'AI & Review' | 'Demo & Access';
  question: string;
  answer: string;
  linkLabel?: string;
  linkTo?: string;
}

export const PROOFLY_FAQS: FaqEntry[] = [
  {
    id: 'what-is-proofly',
    category: 'Platform',
    question: 'What does PROOFLY help my business organize?',
    answer:
      'PROOFLY keeps transaction records, invoices, payment receipts, courier waybills, delivery confirmations, and customer complaints linked inside one structured workspace so teams can check missing proof and prepare organized dispute packets without digging through scattered chats and folders.',
    linkLabel: 'Explore Product Modules',
    linkTo: '/product',
  },
  {
    id: 'does-proofly-guarantee-disputes',
    category: 'Platform',
    question: 'Does PROOFLY guarantee chargeback recoveries or legal outcomes?',
    answer:
      'No. PROOFLY is record-organization software, not a law firm, payment processor, or arbitrator. It helps your team maintain clearer, more complete documentation ahead of review deadlines, but it never guarantees dispute decisions, third-party authenticity, or legal admissibility.',
    linkLabel: 'Read Terms of Service',
    linkTo: '/terms',
  },
  {
    id: 'multiple-transactions',
    category: 'Platform',
    question: 'Can a single evidence file support more than one transaction?',
    answer:
      'Yes. Shared records such as a return policy snapshot, signed master services agreement, or bulk invoice can be stored once in your workspace Evidence Vault and linked to multiple transactions without duplicating files.',
  },
  {
    id: 'sha256-meaning',
    category: 'Security & Integrity',
    question: 'What does SHA-256 file verification confirm—and what does it not confirm?',
    answer:
      'SHA-256 verification confirms that the bytes currently stored in your PROOFLY vault match the exact cryptographic digest calculated when the file was recorded. It verifies internal file consistency inside the vault; it does not prove that a third-party document was genuine before upload.',
    linkLabel: 'Review Security Architecture',
    linkTo: '/security',
  },
  {
    id: 'private-storage-isolation',
    category: 'Security & Integrity',
    question: 'How are uploaded documents stored and isolated between businesses?',
    answer:
      'Documents uploaded to a production workspace are stored in private paths scoped to that workspace ID and accessed through server-authorized checks and role-based permissions. Direct unauthenticated public bucket browsing is blocked by storage security rules.',
  },
  {
    id: 'external-share-links',
    category: 'Security & Integrity',
    question: 'How do external share links work when sending a packet to a reviewer?',
    answer:
      'Authorized workspace members can create time-limited read-only share links scoped to selected records, with optional passcode protection, recipient restrictions, maximum view limits, and immediate revocation at any time.',
  },
  {
    id: 'ai-opt-in',
    category: 'AI & Review',
    question: 'Is AI document extraction mandatory, or can we use PROOFLY manually?',
    answer:
      'AI assistance is strictly opt-in at the workspace level. Teams can run transactions, checklists, complaint tracking, SHA-256 checks, and report exports manually without enabling AI. When enabled, extracted values and summaries remain flagged for human review before merging into official records.',
    linkLabel: 'See the Six-Step Workflow',
    linkTo: '/how-it-works',
  },
  {
    id: 'original-files-preserved',
    category: 'AI & Review',
    question: 'Does PROOFLY modify original PDFs or images during extraction or redaction?',
    answer:
      'No. Original uploaded files remain untouched in storage. Extracted metadata sits separately from the file, and privacy redactions generate separate derivative files linked to the original record.',
  },
  {
    id: 'public-demo-safety',
    category: 'Demo & Access',
    question: 'Does the public VITTORE demo contain real customer data or touch production records?',
    answer:
      'No. The VITTORE demonstration workspace runs completely in memory with fictional sample transactions, receipts, complaints, and PDFs. Visitors can explore all modules safely without creating an account or modifying any live business workspace.',
    linkLabel: 'Launch Interactive Demo',
    linkTo: '/demo',
  },
  {
    id: 'contact-support',
    category: 'Demo & Access',
    question: 'How can we ask questions about onboarding or security requirements?',
    answer:
      'Use our Contact page to send your workflow, security, or onboarding questions. Inquiries are validated on the server and protected against automated spam with Cloudflare Turnstile when configured.',
    linkLabel: 'Go to Contact Page',
    linkTo: '/contact',
  },
];
