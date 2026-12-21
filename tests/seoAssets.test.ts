import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { describe, it } from 'node:test';
import { PUBLIC_INDEXABLE_ROUTES, PROOFLY_FAQS } from '../src/config/siteConfig';
import { buildLlmsTxt, buildRobotsTxt, buildSitemapXml } from '../scripts/generate-seo-files.mjs';

describe('SEO configuration and generated artifacts', () => {
  it('assigns unique titles and descriptions to every indexable public route', () => {
    const titles = new Set<string>();
    const descriptions = new Set<string>();
    for (const route of PUBLIC_INDEXABLE_ROUTES) {
      assert.ok(route.title.length >= 40 && route.title.length <= 65, `Title length for ${route.path}: ${route.title.length}`);
      assert.ok(
        route.description.length >= 120 && route.description.length <= 165,
        `Description length for ${route.path}: ${route.description.length}`
      );
      assert.equal(titles.has(route.title), false, `Duplicate title: ${route.title}`);
      assert.equal(descriptions.has(route.description), false, `Duplicate description: ${route.description}`);
      titles.add(route.title);
      descriptions.add(route.description);
    }
    assert.equal(PUBLIC_INDEXABLE_ROUTES.some((r) => r.path === '/thank-you'), false);
    assert.equal(PUBLIC_INDEXABLE_ROUTES.some((r) => r.path === '/privacy-policy'), true);
    assert.equal(PUBLIC_INDEXABLE_ROUTES.some((r) => r.path === '/faq'), true);
  });

  it('ships valid FAQ entries without empty questions or answers', () => {
    assert.ok(PROOFLY_FAQS.length >= 8);
    const ids = new Set<string>();
    for (const item of PROOFLY_FAQS) {
      assert.equal(ids.has(item.id), false);
      ids.add(item.id);
      assert.ok(item.question.trim().length > 10);
      assert.ok(item.answer.trim().length > 30);
    }
  });

  it('generates valid sitemap.xml, robots.txt, and llms.txt excluding private routes', () => {
    const origin = 'https://proofly.example';
    const sitemap = buildSitemapXml(origin);
    assert.ok(sitemap.includes('https://proofly.example/'));
    assert.ok(sitemap.includes('https://proofly.example/faq'));
    assert.ok(sitemap.includes('https://proofly.example/privacy-policy'));
    assert.equal(sitemap.includes('/thank-you'), false);
    assert.equal(sitemap.includes('/app/'), false);
    assert.equal(sitemap.includes('/demo'), false);

    const robots = buildRobotsTxt(origin);
    assert.ok(robots.includes('Disallow: /app/'));
    assert.ok(robots.includes('Disallow: /demo'));
    assert.ok(robots.includes('Disallow: /thank-you'));
    assert.ok(robots.includes(`Sitemap: ${origin}/sitemap.xml`));

    const llms = buildLlmsTxt(origin);
    assert.ok(llms.includes('# PROOFLY'));
    assert.ok(llms.includes(`${origin}/security`));
    assert.ok(llms.includes('record-organization software'));
  });

  it('includes a genuine 1200x630 PNG social preview image in public/', () => {
    const ogPath = path.resolve(process.cwd(), 'public/og-proofly.png');
    assert.equal(fs.existsSync(ogPath), true);
    const buf = fs.readFileSync(ogPath);
    assert.equal(buf.readUInt32BE(0), 0x89504e47);
    assert.equal(buf.readUInt32BE(16), 1200);
    assert.equal(buf.readUInt32BE(20), 630);
    assert.ok(buf.length > 50_000);
  });
});
