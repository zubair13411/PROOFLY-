import fs from 'node:fs';
import path from 'node:path';

const PUBLIC_ROUTES = [
  { path: '/', priority: '1.0', changefreq: 'weekly', label: 'Home' },
  { path: '/product', priority: '0.9', changefreq: 'monthly', label: 'Product Features' },
  { path: '/solutions', priority: '0.9', changefreq: 'monthly', label: 'Solutions by Business Type' },
  { path: '/how-it-works', priority: '0.8', changefreq: 'monthly', label: 'Six-Step Evidence Workflow' },
  { path: '/security', priority: '0.8', changefreq: 'monthly', label: 'Security & SHA-256 Integrity' },
  { path: '/about', priority: '0.7', changefreq: 'monthly', label: 'About PROOFLY' },
  { path: '/faq', priority: '0.8', changefreq: 'monthly', label: 'Frequently Asked Questions' },
  { path: '/contact', priority: '0.7', changefreq: 'monthly', label: 'Contact & Inquiries' },
  { path: '/privacy-policy', priority: '0.4', changefreq: 'yearly', label: 'Privacy Policy' },
  { path: '/terms', priority: '0.4', changefreq: 'yearly', label: 'Terms of Service' },
];

const DISALLOW_PATHS = [
  '/app/',
  '/admin/',
  '/demo',
  '/login',
  '/signup',
  '/forgot-password',
  '/verify-email',
  '/onboarding',
  '/share/',
  '/invite/',
  '/thank-you',
  '/api/',
];

function resolveSiteOrigin(env = process.env) {
  const explicitPublic = (env.PUBLIC_SITE_URL || env.VITE_SITE_URL || '').trim();
  const candidates = explicitPublic
    ? [explicitPublic]
    : [env.APP_URL, env.URL];
  for (const raw of candidates) {
    const trimmed = (raw || '').trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed);
      const isEphemeralPreview =
        !explicitPublic && /^ais-(?:dev|pre)-[^.]+\.[^/]+\.run\.app$/i.test(parsed.hostname);
      if (isEphemeralPreview) continue;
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
  return null;
}

export function buildSitemapXml(siteOrigin) {
  const urls = PUBLIC_ROUTES.map((route) => {
    const loc = siteOrigin ? `${siteOrigin}${route.path}` : route.path;
    return `  <url>\n    <loc>${loc}</loc>\n    <changefreq>${route.changefreq}</changefreq>\n    <priority>${route.priority}</priority>\n  </url>`;
  }).join('\n');

  return `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n${urls}\n</urlset>\n`;
}

export function buildRobotsTxt(siteOrigin) {
  const lines = [
    'User-agent: *',
    'Allow: /',
    ...DISALLOW_PATHS.map((p) => `Disallow: ${p}`),
    '',
    `Sitemap: ${siteOrigin ? `${siteOrigin}/sitemap.xml` : '/sitemap.xml'}`,
    '',
  ];
  return lines.join('\n');
}

export function buildLlmsTxt(siteOrigin) {
  const link = (p) => (siteOrigin ? `${siteOrigin}${p}` : p);
  const lines = [
    '# PROOFLY',
    '',
    '> Every Transaction. Every Proof. One Trusted Record.',
    '',
    'PROOFLY is a business transaction record, private evidence vault, and dispute preparation workspace. It connects invoices, payment receipts, courier waybills, delivery confirmations, and customer complaints with deterministic checklists, SHA-256 file integrity metadata, and opt-in human-reviewed AI suggestions.',
    '',
    '## Key Limitations & Boundaries',
    '- PROOFLY is record-organization software, not a law firm, payment processor, or arbitrator.',
    '- SHA-256 hashes confirm byte consistency of stored files inside the vault, not third-party legal authenticity.',
    '- AI extraction and complaint summaries are opt-in and flagged for human review before updating official records.',
    '- The public VITTORE demo workspace uses fictional sample data isolated from production workspaces.',
    '',
    '## Public Pages',
    ...PUBLIC_ROUTES.map((r) => `- [${r.label}](${link(r.path)})`),
    '',
    '## Crawling Notes',
    '- Authenticated workspace routes (`/app/*`), demo routes (`/demo*`), auth screens (`/login`, `/signup`), shared packet links (`/share/*`), invitations (`/invite/*`), and `/thank-you` are excluded from indexing.',
    '',
  ];
  return lines.join('\n');
}

export function injectGscMetaAndBaseUrl(indexHtmlPath, siteOrigin, gscToken) {
  if (!fs.existsSync(indexHtmlPath)) return;
  let html = fs.readFileSync(indexHtmlPath, 'utf8');

  if (siteOrigin) {
    html = html.replaceAll('content="/og-proofly.png"', `content="${siteOrigin}/og-proofly.png"`);
    if (!html.includes('rel="canonical"')) {
      html = html.replace(
        '<meta name="robots" content="index, follow" />',
        `<meta name="robots" content="index, follow" />\n    <link rel="canonical" href="${siteOrigin}/" />\n    <meta property="og:url" content="${siteOrigin}/" />`
      );
    }
    html = html.replace(
      '"@type": "Organization",',
      `"@type": "Organization",\n            "url": "${siteOrigin}",`
    );
    html = html.replace(
      '"@type": "WebSite",',
      `"@type": "WebSite",\n            "url": "${siteOrigin}",`
    );
  }

  const cleanToken = (gscToken || '').trim();
  if (cleanToken && /^[A-Za-z0-9_-]{10,128}$/.test(cleanToken) && !html.includes('google-site-verification')) {
    html = html.replace(
      '</head>',
      `    <meta name="google-site-verification" content="${cleanToken}" />\n  </head>`
    );
  }

  fs.writeFileSync(indexHtmlPath, html, 'utf8');
}

export function writeSeoFiles({ targetDir, siteOrigin = resolveSiteOrigin(), updateIndexHtml = false }) {
  fs.mkdirSync(targetDir, { recursive: true });
  fs.writeFileSync(path.join(targetDir, 'sitemap.xml'), buildSitemapXml(siteOrigin), 'utf8');
  fs.writeFileSync(path.join(targetDir, 'robots.txt'), buildRobotsTxt(siteOrigin), 'utf8');
  fs.writeFileSync(path.join(targetDir, 'llms.txt'), buildLlmsTxt(siteOrigin), 'utf8');

  if (updateIndexHtml) {
    const gscToken = process.env.VITE_GSC_VERIFICATION || process.env.GOOGLE_SITE_VERIFICATION || '';
    injectGscMetaAndBaseUrl(path.join(targetDir, 'index.html'), siteOrigin, gscToken);
  }
}

const isMain =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (isMain) {
  const siteOrigin = resolveSiteOrigin();
  const targetDir = path.resolve(process.cwd(), process.argv[2] || 'public');
  writeSeoFiles({ targetDir, siteOrigin, updateIndexHtml: targetDir.endsWith('dist') });
  console.log(
    `[SEO] Wrote sitemap.xml, robots.txt, and llms.txt to ${path.relative(process.cwd(), targetDir)} (origin=${siteOrigin ?? 'relative-unset'})`
  );
}
