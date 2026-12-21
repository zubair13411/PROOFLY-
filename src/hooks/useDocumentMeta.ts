import { useEffect } from 'react';
import {
  buildCanonicalUrl,
  buildOgImageUrl,
  OG_IMAGE_ALT,
  OG_IMAGE_HEIGHT,
  OG_IMAGE_TYPE,
  OG_IMAGE_WIDTH,
} from '../config/siteConfig';

export interface DocumentMetaOptions {
  title: string;
  description: string;
  canonicalPath?: string;
  noindex?: boolean;
  ogType?: 'website' | 'article';
  jsonLd?: Record<string, unknown> | Record<string, unknown>[] | null;
}

function upsertMeta(attr: 'name' | 'property', key: string, content: string): void {
  let el = document.querySelector(`meta[${attr}="${key}"]`);
  if (!el) {
    el = document.createElement('meta');
    el.setAttribute(attr, key);
    document.head.appendChild(el);
  }
  el.setAttribute('content', content);
}

function upsertLink(rel: string, href: string): void {
  let el = document.querySelector(`link[rel="${rel}"]`);
  if (!el) {
    el = document.createElement('link');
    el.setAttribute('rel', rel);
    document.head.appendChild(el);
  }
  el.setAttribute('href', href);
}

function upsertPageJsonLd(payload: Record<string, unknown> | Record<string, unknown>[] | null | undefined): void {
  const existing = document.querySelector('script[data-proofly-seo="page"]');
  if (!payload) {
    existing?.remove();
    return;
  }
  const script = existing ?? document.createElement('script');
  script.setAttribute('type', 'application/ld+json');
  script.setAttribute('data-proofly-seo', 'page');
  script.textContent = JSON.stringify(payload);
  if (!existing) {
    document.head.appendChild(script);
  }
}

export function useDocumentMeta({
  title,
  description,
  canonicalPath,
  noindex = false,
  ogType = 'website',
  jsonLd = null,
}: DocumentMetaOptions) {
  useEffect(() => {
    document.title = title;

    const currentPath =
      canonicalPath ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
    const canonicalUrl = buildCanonicalUrl(currentPath);
    const ogImageUrl = buildOgImageUrl();

    upsertMeta('name', 'description', description);
    upsertMeta('name', 'robots', noindex ? 'noindex, nofollow' : 'index, follow');

    upsertMeta('property', 'og:type', ogType);
    upsertMeta('property', 'og:title', title);
    upsertMeta('property', 'og:description', description);
    upsertMeta('property', 'og:image', ogImageUrl);
    upsertMeta('property', 'og:image:type', OG_IMAGE_TYPE);
    upsertMeta('property', 'og:image:width', OG_IMAGE_WIDTH);
    upsertMeta('property', 'og:image:height', OG_IMAGE_HEIGHT);
    upsertMeta('property', 'og:image:alt', OG_IMAGE_ALT);

    if (canonicalUrl && !noindex) {
      upsertMeta('property', 'og:url', canonicalUrl);
      upsertLink('canonical', canonicalUrl);
    } else {
      document.querySelector('meta[property="og:url"]')?.remove();
      document.querySelector('link[rel="canonical"]')?.remove();
    }

    upsertMeta('name', 'twitter:card', 'summary_large_image');
    upsertMeta('name', 'twitter:title', title);
    upsertMeta('name', 'twitter:description', description);
    upsertMeta('name', 'twitter:image', ogImageUrl);
    upsertMeta('name', 'twitter:image:alt', OG_IMAGE_ALT);

    const gscToken =
      typeof import.meta !== 'undefined'
        ? ((import.meta.env?.VITE_GSC_VERIFICATION as string | undefined) || '').trim()
        : '';
    if (gscToken && /^[A-Za-z0-9_-]{10,128}$/.test(gscToken)) {
      upsertMeta('name', 'google-site-verification', gscToken);
    }

    upsertPageJsonLd(jsonLd);

    return () => {
      // Remove page-specific JSON-LD on unmount so navigating away never leaves stale schema
      if (jsonLd) {
        document.querySelector('script[data-proofly-seo="page"]')?.remove();
      }
    };
  }, [title, description, canonicalPath, noindex, ogType, jsonLd]);
}
