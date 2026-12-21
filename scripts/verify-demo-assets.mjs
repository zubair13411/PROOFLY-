import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import webpDecMod from '@jsquash/webp/codec/dec/webp_dec.js';

const checkDist = process.argv.includes('--dist');
const rootDir = process.cwd();
const manifestPath = path.join(rootDir, 'src', 'demo', 'fixtures', 'generatedAssetManifest.ts');
const manifestText = fs.readFileSync(manifestPath, 'utf8');

function extractSection(name) {
  const regex = new RegExp(`export const ${name}[^=]*=\\s*(\\{[\\s\\S]*?\\n\\});`);
  const match = manifestText.match(regex);
  if (!match) {
    throw new Error(`Could not locate ${name} in generatedAssetManifest.ts`);
  }
  return JSON.parse(match[1]);
}

const evidenceAssets = extractSection('GENERATED_EVIDENCE_ASSETS');
const redactedAssets = extractSection('GENERATED_REDACTED_ASSETS');
const tamperedAssets = extractSection('GENERATED_TAMPERED_ASSETS');
const importAssets = extractSection('GENERATED_IMPORT_ASSETS');

const allEntries = [
  ...Object.values(evidenceAssets).map((e) => ({ section: 'evidence', ...e })),
  ...Object.values(redactedAssets).map((e) => ({ section: 'redacted', ...e })),
  ...Object.values(tamperedAssets).map((e) => ({ section: 'tampered', ...e })),
  ...Object.values(importAssets).map((e) => ({ section: 'import', id: e.fileName, ...e })),
];

const decWasm = fs.readFileSync(
  path.join(rootDir, 'node_modules', '@jsquash', 'webp', 'codec', 'dec', 'webp_dec.wasm')
);
const webpDec = await webpDecMod({ wasmBinary: decWasm });

function startsWith(buf, sig, offset = 0) {
  if (buf.length < offset + sig.length) return false;
  return sig.every((b, i) => buf[offset + i] === b);
}

function validateFile(baseDir, label, entry) {
  const issues = [];
  const rel = entry.publicUrl.replace(/^\/+/, '');
  const fullPath = path.join(baseDir, rel);

  if (!fs.existsSync(fullPath)) {
    issues.push(`[${label}] MISSING file: ${entry.publicUrl}`);
    return issues;
  }

  const bytes = fs.readFileSync(fullPath);
  if (bytes.byteLength === 0) {
    issues.push(`[${label}] ZERO-BYTE file: ${entry.publicUrl}`);
    return issues;
  }

  if (bytes.byteLength !== entry.fileSizeBytes) {
    issues.push(
      `[${label}] SIZE mismatch for ${entry.id}: actual=${bytes.byteLength} manifest=${entry.fileSizeBytes}`
    );
  }

  const sha256 = crypto.createHash('sha256').update(bytes).digest('hex');
  if (sha256 !== entry.sha256) {
    issues.push(`[${label}] SHA-256 mismatch for ${entry.id}: actual=${sha256} manifest=${entry.sha256}`);
  }

  const ext = path.extname(entry.fileName).slice(1).toLowerCase();

  // Reject HTML masquerading as media/documents
  const head = bytes.subarray(0, Math.min(64, bytes.length)).toString('utf8').trimStart().toLowerCase();
  if (
    ext !== 'txt' &&
    ext !== 'csv' &&
    (head.startsWith('<!doctype html') || head.startsWith('<html') || head.startsWith('<head'))
  ) {
    issues.push(`[${label}] HTML_AS_ASSET detected for ${entry.id}`);
    return issues;
  }

  if (ext === 'pdf') {
    if (!startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) {
      issues.push(`[${label}] Invalid PDF magic bytes on ${entry.id}`);
    }
    if (entry.contentType !== 'application/pdf') {
      issues.push(`[${label}] Content-Type mismatch on ${entry.id}: ${entry.contentType}`);
    }
  } else if (ext === 'jpg' || ext === 'jpeg') {
    if (!startsWith(bytes, [0xff, 0xd8, 0xff])) {
      issues.push(`[${label}] Invalid JPEG magic bytes on ${entry.id}`);
    }
    if (entry.contentType !== 'image/jpeg') {
      issues.push(`[${label}] Content-Type mismatch on ${entry.id}: ${entry.contentType}`);
    }
    const decoded = jpeg.decode(bytes, { useTArray: true });
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      issues.push(`[${label}] Failed to decode JPEG ${entry.id}`);
    }
  } else if (ext === 'png') {
    if (!startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
      issues.push(`[${label}] Invalid PNG magic bytes on ${entry.id}`);
    }
    if (entry.contentType !== 'image/png') {
      issues.push(`[${label}] Content-Type mismatch on ${entry.id}: ${entry.contentType}`);
    }
    const decoded = PNG.sync.read(bytes);
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      issues.push(`[${label}] Failed to decode PNG ${entry.id}`);
    }
  } else if (ext === 'webp') {
    if (
      bytes.length < 12 ||
      !startsWith(bytes, [0x52, 0x49, 0x46, 0x46], 0) ||
      !startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
    ) {
      issues.push(`[${label}] Invalid WebP magic bytes on ${entry.id}`);
    }
    if (entry.contentType !== 'image/webp') {
      issues.push(`[${label}] Content-Type mismatch on ${entry.id}: ${entry.contentType}`);
    }
    const decoded = webpDec.decode(new Uint8Array(bytes));
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      issues.push(`[${label}] Failed to decode WebP ${entry.id}`);
    }
  } else if (ext === 'csv' || ext === 'txt') {
    if (bytes.includes(0x00)) {
      issues.push(`[${label}] NUL byte inside text asset ${entry.id}`);
    }
    new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } else {
    issues.push(`[${label}] Unexpected extension .${ext} on ${entry.id}`);
  }

  return issues;
}

const errors = [];
const countsByExt = {};
for (const entry of allEntries) {
  const ext = path.extname(entry.fileName).slice(1).toLowerCase();
  countsByExt[ext] = (countsByExt[ext] || 0) + 1;
  errors.push(...validateFile(path.join(rootDir, 'public'), 'public', entry));
  if (checkDist) {
    errors.push(...validateFile(path.join(rootDir, 'dist'), 'dist', entry));
  }
}

// Also verify referenced src/assets/images/* landing photos exist and decode as JPEG
const srcImages = [
  '/src/assets/images/editorial_operations_desk_1796592829611.jpg',
  '/src/assets/images/logistics_dispatch_ledger_1796592829577.jpg',
];
for (const imgUrl of srcImages) {
  const srcPath = path.join(rootDir, imgUrl.replace(/^\/+/, ''));
  if (!fs.existsSync(srcPath)) {
    errors.push(`[source] MISSING landing image: ${imgUrl}`);
  } else {
    const buf = fs.readFileSync(srcPath);
    const decoded = jpeg.decode(buf, { useTArray: true });
    if (!decoded || decoded.width <= 0 || decoded.height <= 0) {
      errors.push(`[source] Invalid JPEG landing image: ${imgUrl}`);
    }
  }
  if (checkDist) {
    const distPath = path.join(rootDir, 'dist', imgUrl.replace(/^\/+/, ''));
    if (!fs.existsSync(distPath)) {
      errors.push(`[dist] MISSING copied landing image: ${imgUrl}`);
    }
  }
}

// Verify tampered EVD-019 copy differs from sealed original
if (tamperedAssets['EVD-019'] && evidenceAssets['EVD-019']) {
  if (tamperedAssets['EVD-019'].sha256 === evidenceAssets['EVD-019'].sha256) {
    errors.push('[manifest] Tampered EVD-019 copy has identical SHA-256 to original!');
  }
}

// Check for secret/server leakage into dist/
if (checkDist) {
  const distDir = path.join(rootDir, 'dist');
  const distFiles = fs.readdirSync(distDir);
  if (!distFiles.includes('index.html')) {
    errors.push('[dist] Missing dist/index.html');
  }
  for (const forbidden of ['firebase-service-account.json', '.env', '.env.local', 'server.ts']) {
    if (distFiles.includes(forbidden)) {
      errors.push(`[dist] Forbidden file leaked into dist/: ${forbidden}`);
    }
  }
}

console.log(
  JSON.stringify(
    {
      status: errors.length === 0 ? 'PASS' : 'FAIL',
      checkedDist: checkDist,
      totalManifestAssets: allEntries.length,
      countsByExtension: countsByExt,
      landingImagesChecked: srcImages.length,
      errorCount: errors.length,
      errors,
    },
    null,
    2
  )
);

if (errors.length > 0) {
  process.exit(1);
}
