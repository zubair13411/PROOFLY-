import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

function walkRelativeFiles(dir: string, baseDir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkRelativeFiles(fullPath, baseDir));
    } else if (entry.isFile()) {
      results.push(path.relative(baseDir, fullPath).split(path.sep).join('/'));
    }
  }
  return results;
}

describe('Build Artifact Isolation & Portability', () => {
  it('configures package.json, server.ts, scripts/build.mjs, and .gitignore to keep server bundle outside dist/', () => {
    const root = process.cwd();
    const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as {
      name: string;
      version: string;
      scripts: Record<string, string>;
    };
    assert.equal(pkg.name, 'proofly');
    assert.equal(pkg.version, '1.0.0');
    assert.equal(pkg.scripts.build, 'node scripts/build.mjs');
    assert.equal(pkg.scripts.build.includes('NODE_ENV=production'), false);

    const buildScript = fs.readFileSync(path.join(root, 'scripts/build.mjs'), 'utf8');
    assert.equal(buildScript.includes('server-dist'), true);
    assert.equal(buildScript.includes('api.mjs'), true);

    const serverTs = fs.readFileSync(path.join(root, 'server.ts'), 'utf8');
    assert.equal(serverTs.includes('server-dist'), true);
    assert.equal(serverTs.includes('dist/.server'), false);
    assert.equal(serverTs.includes("'.server'"), false);

    const gitignore = fs.readFileSync(path.join(root, '.gitignore'), 'utf8');
    assert.match(gitignore, /^server-dist\/?$/m);

    const netlifyToml = fs.readFileSync(path.join(root, 'netlify.toml'), 'utf8');
    assert.match(netlifyToml, /publish\s*=\s*"dist"/);
  });

  it('verifies built dist/ contains no server bundle and server-dist/api.mjs exists separately when build artifacts exist', () => {
    const root = process.cwd();
    const distDir = path.join(root, 'dist');
    const serverDistApi = path.join(root, 'server-dist', 'api.mjs');

    if (fs.existsSync(distDir)) {
      assert.equal(
        fs.existsSync(path.join(distDir, '.server')),
        false,
        'dist/.server must not exist inside Netlify publish directory'
      );
      const distFiles = walkRelativeFiles(distDir, distDir);
      const leakedServerFiles = distFiles.filter(
        (rel) =>
          rel === 'api.mjs' ||
          rel.endsWith('/api.mjs') ||
          rel.startsWith('.server/') ||
          rel.startsWith('src/server/')
      );
      assert.deepEqual(leakedServerFiles, []);
      assert.equal(fs.existsSync(path.join(distDir, 'index.html')), true);
      assert.equal(fs.existsSync(serverDistApi), true);

      const leakedSourceMaps = distFiles.filter((rel) => rel.toLowerCase().endsWith('.map'));
      assert.deepEqual(leakedSourceMaps, [], 'Client dist/ must not expose .map source maps');

      const forbiddenInClientDist = [
        'FIREBASE_SERVICE_ACCOUNT_JSON',
        'FIREBASE_PRIVATE_KEY',
        'FIREBASE_CLIENT_EMAIL',
        'RATE_LIMIT_HMAC_SECRET',
        'GEMINI_API_KEY',
        'CLOUDFLARE_TURNSTILE_SECRET_KEY',
        'firebase-admin',
      ];
      for (const rel of distFiles) {
        if (!/\.(js|mjs|html|css|json)$/i.test(rel)) continue;
        const content = fs.readFileSync(path.join(distDir, rel), 'utf8');
        for (const token of forbiddenInClientDist) {
          assert.equal(
            content.includes(token),
            false,
            `Server token "${token}" must never appear in client build file dist/${rel}`
          );
        }
      }
    }
  });
});
