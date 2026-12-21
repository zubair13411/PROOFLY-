import { VITTORE_EVIDENCE_URL_MAP } from './fixtures/evidence';
import {
  inferContentTypeFromPath,
  resolveDemoAssetUrl,
  validateBinaryAssetResponse,
} from '../utils/demoAssetUrl';
import { extractFileExtension } from '../utils/evidenceValidation';

export interface StoredDemoAsset {
  evidenceId: string;
  fileName: string;
  contentType: string;
  bytes: Uint8Array;
  sha256: string;
  fileSizeBytes: number;
}

export async function computeBytesSha256Hex(bytes: Uint8Array): Promise<string> {
  if (typeof globalThis.crypto !== 'undefined' && globalThis.crypto.subtle) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const digest = await globalThis.crypto.subtle.digest('SHA-256', copy.buffer);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  throw new Error('Web Crypto SHA-256 is unavailable in this environment.');
}

class DemoAssetRepositoryImpl {
  private sessionBlobs = new Map<string, StoredDemoAsset>();
  private urlOverrides = new Map<string, string>();
  private activeObjectUrls = new Set<string>();

  registerSessionAsset(asset: StoredDemoAsset): void {
    this.sessionBlobs.set(asset.evidenceId, asset);
  }

  getSessionAsset(evidenceId: string): StoredDemoAsset | null {
    return this.sessionBlobs.get(evidenceId) ?? null;
  }

  setUrlOverride(evidenceId: string, url: string): void {
    this.urlOverrides.set(evidenceId, url);
  }

  getAssetUrl(evidenceId: string, fallbackStoragePath?: string): string | null {
    const overridden = this.urlOverrides.get(evidenceId);
    if (overridden) {
      if (overridden === '__UNAVAILABLE_COLD_ARCHIVE__') return overridden;
      return resolveDemoAssetUrl(overridden) ?? overridden;
    }
    const mapped = VITTORE_EVIDENCE_URL_MAP[evidenceId];
    if (mapped) {
      if (mapped === '__UNAVAILABLE_COLD_ARCHIVE__') return mapped;
      return resolveDemoAssetUrl(mapped) ?? mapped;
    }
    if (fallbackStoragePath && fallbackStoragePath.startsWith('/demo-assets/')) {
      return resolveDemoAssetUrl(fallbackStoragePath) ?? fallbackStoragePath;
    }
    return null;
  }

  async readEvidenceBytes(
    evidenceId: string,
    fallbackStoragePath?: string
  ): Promise<{ bytes: Uint8Array; contentType: string } | null> {
    const inMemory = this.sessionBlobs.get(evidenceId);
    if (inMemory) {
      return {
        bytes: inMemory.bytes,
        contentType: inMemory.contentType,
      };
    }

    const url = this.getAssetUrl(evidenceId, fallbackStoragePath);
    if (!url || url === '__UNAVAILABLE_COLD_ARCHIVE__') {
      return null;
    }

    const expectedExt = extractFileExtension(url.split('?')[0] ?? url);
    const expectedMime = inferContentTypeFromPath(url);

    if (typeof fetch !== 'undefined' && typeof window !== 'undefined') {
      const response = await fetch(url, { credentials: 'same-origin' });
      if (!response.ok) return null;
      const ab = await response.arrayBuffer();
      const bytes = new Uint8Array(ab);
      const validation = validateBinaryAssetResponse({
        contentType: response.headers.get('content-type'),
        bytes,
        expectedExtension: expectedExt,
        expectedContentType: expectedMime,
        fileName: url,
      });
      if (!validation.valid) {
        throw new Error(validation.error || 'Demo asset validation failed.');
      }
      return {
        bytes,
        contentType: validation.canonicalContentType,
      };
    }

    // Node.js fallback for deterministic unit testing against public/demo-assets/...
    if (url.startsWith('/demo-assets/')) {
      const fs = await import('node:fs');
      const path = await import('node:path');
      const diskPath = path.join(process.cwd(), 'public', url.replace(/^\/+/, ''));
      if (!fs.existsSync(diskPath)) return null;
      const buf = fs.readFileSync(diskPath);
      const bytes = new Uint8Array(buf);
      const validation = validateBinaryAssetResponse({
        contentType: expectedMime,
        bytes,
        expectedExtension: expectedExt,
        expectedContentType: expectedMime,
        fileName: diskPath,
      });
      if (!validation.valid) {
        throw new Error(validation.error || 'Demo asset validation failed.');
      }
      return {
        bytes,
        contentType: validation.canonicalContentType,
      };
    }

    return null;
  }

  async getBlobForPreviewOrDownload(
    evidenceId: string,
    fallbackStoragePath?: string
  ): Promise<Blob | null> {
    const data = await this.readEvidenceBytes(evidenceId, fallbackStoragePath);
    if (!data) return null;
    const copy = new Uint8Array(data.bytes.byteLength);
    copy.set(data.bytes);
    return new Blob([copy.buffer], { type: data.contentType });
  }

  registerObjectUrl(url: string): string {
    this.activeObjectUrls.add(url);
    return url;
  }

  reset(): void {
    this.sessionBlobs.clear();
    this.urlOverrides.clear();
    if (typeof URL !== 'undefined' && typeof URL.revokeObjectURL === 'function') {
      for (const url of this.activeObjectUrls) {
        try {
          URL.revokeObjectURL(url);
        } catch {
          // ignore
        }
      }
    }
    this.activeObjectUrls.clear();
  }
}

export const demoAssetRepository = new DemoAssetRepositoryImpl();
