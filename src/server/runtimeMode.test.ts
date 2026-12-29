import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { resolveServerRuntime } from './runtimeMode.ts';

describe('resolveServerRuntime', () => {
  it('stays in Vite dev mode on port 3000 in AI Studio dev container even when dist/ exists and PORT=8080', () => {
    const resolved = resolveServerRuntime({
      env: {
        NODE_ENV: 'development',
        PORT: '8080',
        K_SERVICE: 'ais-dev-bfcioh24k6bju2v3m26pl3',
      },
      execArgv: ['--import', 'file:///app/applet/node_modules/tsx/dist/loader.mjs'],
      argv: ['node', 'server.ts'],
      hasProdBundle: true,
    });

    assert.equal(resolved.runningUnderTsx, true);
    assert.equal(resolved.isExplicitDev, true);
    assert.equal(resolved.isProdRuntime, false);
    assert.equal(resolved.isProd, false);
    assert.equal(resolved.port, 3000);
  });

  it('stays in Vite dev mode for ais-dev-* services even if NODE_ENV is unset', () => {
    const resolved = resolveServerRuntime({
      env: {
        PORT: '8080',
        K_SERVICE: 'ais-dev-example123',
      },
      execArgv: [],
      argv: ['node', 'server.ts'],
      hasProdBundle: true,
    });

    assert.equal(resolved.isExplicitDev, true);
    assert.equal(resolved.isProd, false);
    assert.equal(resolved.port, 3000);
  });

  it('enters production static mode on Cloud Run published/shared runtime when bundle exists', () => {
    const resolved = resolveServerRuntime({
      env: {
        NODE_ENV: 'production',
        PORT: '8080',
        K_SERVICE: 'ais-pre-bfcioh24k6bju2v3m26pl3',
      },
      execArgv: [],
      argv: ['node', 'server.ts'],
      hasProdBundle: true,
    });

    assert.equal(resolved.isExplicitDev, false);
    assert.equal(resolved.isProdRuntime, true);
    assert.equal(resolved.isProd, true);
    assert.equal(resolved.port, 8080);
  });

  it('falls back cleanly to Vite middleware if production runtime lacks built dist/ bundle', () => {
    const resolved = resolveServerRuntime({
      env: {
        NODE_ENV: 'production',
        npm_lifecycle_event: 'start',
      },
      execArgv: [],
      argv: ['node', 'server.ts'],
      hasProdBundle: false,
    });

    assert.equal(resolved.isProdRuntime, true);
    assert.equal(resolved.isProd, false);
    assert.equal(resolved.port, 3000);
  });

  it('honors explicit --port CLI flag over environment port', () => {
    const resolved = resolveServerRuntime({
      env: {
        NODE_ENV: 'development',
        PORT: '8080',
      },
      execArgv: ['tsx'],
      argv: ['node', 'server.ts', '--port', '4173'],
      hasProdBundle: true,
    });

    assert.equal(resolved.port, 4173);
  });
});
