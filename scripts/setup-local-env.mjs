import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const MIN_SECRET_BYTES = 32;
const PLACEHOLDER_PATTERN = /^(MY_|YOUR_|CHANGEME|REPLACE_ME|TODO|<[^>]+>)/i;

function parseEnvSecret(content) {
  const lines = content.split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const match = trimmed.match(/^(?:export\s+)?RATE_LIMIT_HMAC_SECRET\s*=\s*(.*)$/);
    if (!match) continue;
    let rawVal = match[1].trim();
    if (
      (rawVal.startsWith('"') && rawVal.endsWith('"')) ||
      (rawVal.startsWith("'") && rawVal.endsWith("'"))
    ) {
      rawVal = rawVal.slice(1, -1);
    }
    return rawVal.trim();
  }
  return '';
}

function isValidExistingSecret(secret) {
  if (!secret || PLACEHOLDER_PATTERN.test(secret)) {
    return false;
  }
  return Buffer.byteLength(secret, 'utf8') >= MIN_SECRET_BYTES;
}

export function generateCryptoHmacSecret() {
  return crypto.randomBytes(32).toString('hex');
}

export function ensureLocalHmacSecret(options = {}) {
  const targetFile = options.targetFile || path.resolve(process.cwd(), '.env.local');
  const existingContent = fs.existsSync(targetFile) ? fs.readFileSync(targetFile, 'utf8') : '';
  const existingSecret = parseEnvSecret(existingContent);

  if (isValidExistingSecret(existingSecret)) {
    return {
      status: 'unchanged',
      filePath: targetFile,
    };
  }

  const secret = generateCryptoHmacSecret();
  const assignment = `RATE_LIMIT_HMAC_SECRET="${secret}"`;

  let nextContent;
  const lineRegex = /^(?:export\s+)?RATE_LIMIT_HMAC_SECRET\s*=.*$/m;
  if (lineRegex.test(existingContent)) {
    nextContent = existingContent.replace(lineRegex, assignment);
  } else if (existingContent.trim().length > 0) {
    const suffix = existingContent.endsWith('\n') ? '' : '\n';
    nextContent = `${existingContent}${suffix}${assignment}\n`;
  } else {
    nextContent = [
      '# Local-only PROOFLY environment overrides (gitignored; never commit this file).',
      '# Firebase public config auto-resolves from firebase-applet-config.json.',
      '# APP_URL auto-resolves to http://localhost:3000 during local development.',
      assignment,
      '',
    ].join('\n');
  }

  fs.mkdirSync(path.dirname(targetFile), { recursive: true });
  fs.writeFileSync(targetFile, nextContent, { encoding: 'utf8', mode: 0o600 });
  try {
    fs.chmodSync(targetFile, 0o600);
  } catch {
    // Ignore chmod failures on filesystems that do not support POSIX permissions.
  }

  return {
    status: existingContent.length > 0 ? 'updated' : 'created',
    filePath: targetFile,
  };
}

function isDirectCliRun() {
  if (!process.argv[1]) return false;
  return import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href;
}

if (isDirectCliRun()) {
  const result = ensureLocalHmacSecret();
  const relPath = path.relative(process.cwd(), result.filePath) || '.env.local';
  if (result.status === 'unchanged') {
    console.log(`RATE_LIMIT_HMAC_SECRET is already configured in ${relPath} (left unchanged).`);
  } else {
    console.log(
      `Generated persistent 32-byte RATE_LIMIT_HMAC_SECRET in ${relPath} (${result.status}; secret value not printed).`
    );
  }
}
