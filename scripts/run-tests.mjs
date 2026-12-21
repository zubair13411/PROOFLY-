import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ROOT_DIR = process.cwd();

const EXCLUDED_DIRS = new Set([
  'node_modules',
  'dist',
  'server-dist',
  'build',
  'coverage',
  '.git',
  '.aistudio',
  '.netlify',
  'netlify',
  'public',
  'docs',
]);

function toPosixRelative(filePath) {
  return path.relative(ROOT_DIR, filePath).split(path.sep).join('/');
}

function discoverTestFiles(dir, predicate, results) {
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (EXCLUDED_DIRS.has(entry.name)) {
        continue;
      }
      discoverTestFiles(fullPath, predicate, results);
      continue;
    }
    if (entry.isFile()) {
      const rel = toPosixRelative(fullPath);
      if (predicate(rel, entry.name)) {
        results.add(rel);
      }
    }
  }
}

function parseArgs(argv) {
  let suite = 'unit';
  let listOnly = false;
  for (const arg of argv) {
    if (arg.startsWith('--suite=')) {
      suite = arg.slice('--suite='.length).trim();
    } else if (arg === '--list-only') {
      listOnly = true;
    }
  }
  return { suite, listOnly };
}

function getSuiteFiles(suite) {
  const discovered = new Set();

  if (suite === 'unit') {
    discoverTestFiles(
      ROOT_DIR,
      (rel, name) =>
        name.endsWith('.test.ts') &&
        !name.endsWith('.emulator.test.ts') &&
        !rel.startsWith('tests/emulator/'),
      discovered
    );
  } else if (suite === 'firestore') {
    discoverTestFiles(
      ROOT_DIR,
      (rel) => rel === 'tests/emulator/firestore.rules.emulator.test.ts',
      discovered
    );
  } else if (suite === 'storage') {
    discoverTestFiles(
      ROOT_DIR,
      (rel) => rel === 'tests/emulator/storage.rules.emulator.test.ts',
      discovered
    );
  } else if (suite === 'emulators') {
    discoverTestFiles(
      ROOT_DIR,
      (_rel, name) => name.endsWith('.emulator.test.ts'),
      discovered
    );
  } else {
    console.error(`Unknown test suite "${suite}". Expected unit, firestore, storage, or emulators.`);
    process.exit(1);
  }

  return Array.from(discovered).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function resolveTsxCli() {
  const tsxPkgPath = require.resolve('tsx/package.json');
  return path.join(path.dirname(tsxPkgPath), 'dist', 'cli.mjs');
}

const { suite, listOnly } = parseArgs(process.argv.slice(2));
const files = getSuiteFiles(suite);

if (files.length === 0) {
  console.error(`No test files discovered for suite "${suite}".`);
  process.exit(1);
}

console.log(`Discovered ${files.length} test file(s) for suite "${suite}":`);
files.forEach((file, index) => {
  console.log(`  ${String(index + 1).padStart(2, ' ')}. ${file}`);
});

if (listOnly) {
  process.exit(0);
}

console.log(`Executing ${files.length} test file(s) via tsx --test...`);

const tsxCli = resolveTsxCli();
const result = spawnSync(process.execPath, [tsxCli, '--test', ...files], {
  cwd: ROOT_DIR,
  stdio: 'inherit',
});

if (result.error) {
  console.error('Failed to spawn test runner:', result.error);
  process.exit(1);
}

if (result.signal) {
  console.error(`Test runner terminated by signal ${result.signal}`);
  process.exit(1);
}

const exitCode = result.status ?? 1;
console.log(
  `Completed suite "${suite}": ${files.length} discovered, ${files.length} executed (exit code ${exitCode}).`
);
process.exit(exitCode);
