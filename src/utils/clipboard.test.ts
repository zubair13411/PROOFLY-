import test from 'node:test';
import assert from 'node:assert/strict';
import { copyToClipboard } from './clipboard.ts';

test('copyToClipboard returns false for empty text without throwing', async () => {
  const result = await copyToClipboard('');
  assert.equal(result, false);
});

test('copyToClipboard returns false safely when no DOM or clipboard API exists', async () => {
  const result = await copyToClipboard('SHA256-TEST-HASH');
  assert.equal(result, false);
});

test('copyToClipboard uses navigator.clipboard.writeText when available and succeeds', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  let captured = '';
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async (text: string) => {
          captured = text;
        },
      },
    },
  });
  try {
    const ok = await copyToClipboard('TX-2026-0042');
    assert.equal(ok, true);
    assert.equal(captured, 'TX-2026-0042');
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'navigator', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});

test('copyToClipboard degrades gracefully when navigator.clipboard.writeText rejects without DOM', async () => {
  const prevDescriptor = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: {
      clipboard: {
        writeText: async () => {
          throw new Error('Permissions policy blocked clipboard');
        },
      },
    },
  });
  try {
    const ok = await copyToClipboard('secret-link');
    assert.equal(ok, false);
  } finally {
    if (prevDescriptor) {
      Object.defineProperty(globalThis, 'navigator', prevDescriptor);
    } else {
      Reflect.deleteProperty(globalThis, 'navigator');
    }
  }
});
