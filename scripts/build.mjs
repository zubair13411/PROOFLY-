import fs from 'node:fs';
import path from 'node:path';
import { build as viteBuild } from 'vite';
import { build as esbuild } from 'esbuild';
import { writeSeoFiles } from './generate-seo-files.mjs';

const ROOT_DIR = process.cwd();
const DIST_DIR = path.resolve(ROOT_DIR, 'dist');
const SERVER_DIST_DIR = path.resolve(ROOT_DIR, 'server-dist');
const SERVER_ENTRY = path.resolve(ROOT_DIR, 'src', 'server', 'expressApp.ts');
const SERVER_OUTFILE = path.resolve(SERVER_DIST_DIR, 'api.mjs');

function walkFiles(dir) {
  const results = [];
  if (!fs.existsSync(dir)) return results;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else if (entry.isFile()) {
      results.push(full);
    }
  }
  return results;
}

async function runBuild() {
  process.env.NODE_ENV = 'production';

  fs.rmSync(DIST_DIR, { recursive: true, force: true });
  fs.rmSync(SERVER_DIST_DIR, { recursive: true, force: true });

  console.log('1/2 Building frontend bundle into dist/ via Vite...');
  await viteBuild();

  writeSeoFiles({ targetDir: DIST_DIR, updateIndexHtml: true });

  console.log('2/2 Bundling standalone Express API into server-dist/api.mjs via esbuild...');
  fs.mkdirSync(SERVER_DIST_DIR, { recursive: true });
  await esbuild({
    entryPoints: [SERVER_ENTRY],
    bundle: true,
    platform: 'node',
    format: 'esm',
    packages: 'external',
    outfile: SERVER_OUTFILE,
  });

  // Verify strict separation of public static assets (dist/) and server bundle (server-dist/)
  const indexHtml = path.join(DIST_DIR, 'index.html');
  if (!fs.existsSync(indexHtml)) {
    throw new Error('Build invariant failed: dist/index.html was not generated.');
  }

  const legacyDistServer = path.join(DIST_DIR, '.server');
  if (fs.existsSync(legacyDistServer)) {
    throw new Error('Build security invariant failed: dist/.server must not exist.');
  }

  const distFiles = walkFiles(DIST_DIR).map((file) =>
    path.relative(DIST_DIR, file).split(path.sep).join('/')
  );
  const leakedServerArtifacts = distFiles.filter(
    (rel) =>
      rel === 'api.mjs' ||
      rel.endsWith('/api.mjs') ||
      rel.startsWith('.server/') ||
      rel.startsWith('src/server/')
  );
  if (leakedServerArtifacts.length > 0) {
    throw new Error(
      `Build security invariant failed: server files found inside dist/: ${leakedServerArtifacts.join(', ')}`
    );
  }

  if (!fs.existsSync(SERVER_OUTFILE)) {
    throw new Error('Build invariant failed: server-dist/api.mjs was not generated.');
  }

  console.log('Build verified: dist/ contains only static frontend assets; server bundle written to server-dist/api.mjs.');
}

runBuild().catch((error) => {
  console.error('Production build failed:', error instanceof Error ? error.message : error);
  process.exit(1);
});
