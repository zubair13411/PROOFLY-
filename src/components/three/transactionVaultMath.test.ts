import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clamp01,
  computeHeroPhaseLabel,
  computeHeroScrollPhases,
  computeMagneticOffset,
  smoothstep,
} from './transactionVaultMath';

test('clamp01 guards bounds and invalid numbers', () => {
  assert.equal(clamp01(-0.5), 0);
  assert.equal(clamp01(0), 0);
  assert.equal(clamp01(0.42), 0.42);
  assert.equal(clamp01(1.8), 1);
  assert.equal(clamp01(Number.NaN), 0);
  assert.equal(clamp01(Number.POSITIVE_INFINITY), 0);
});

test('smoothstep produces monotonic clamped S-curve', () => {
  assert.equal(smoothstep(0.1, 0.9, 0.0), 0);
  assert.equal(smoothstep(0.1, 0.9, 0.5), 0.5);
  assert.equal(smoothstep(0.1, 0.9, 1.0), 1);
  assert.ok(smoothstep(0.1, 0.9, 0.7) > smoothstep(0.1, 0.9, 0.5));
});

test('computeHeroScrollPhases keeps assembly unified at scroll 0 and exploded at scroll 1', () => {
  const start = computeHeroScrollPhases(0);
  assert.equal(start.explosion, 0);
  assert.equal(start.headlineParallaxY, 0);
  assert.equal(start.parts.invoicePlate.x, 0);
  assert.equal(start.parts.paymentRing.x, 0);
  assert.equal(start.parts.coreSeal.z, 0);

  const end = computeHeroScrollPhases(1);
  assert.equal(end.explosion, 1);
  assert.equal(end.headlineParallaxY, -108);
  assert.ok(end.parts.invoicePlate.x < -1.0);
  assert.ok(end.parts.paymentRing.x > 1.0);
  assert.ok(end.parts.courierBlade.y < -0.5);
  assert.ok(end.parts.commsPlate.x < -0.8);
  assert.ok(end.parts.coreSeal.z > 0.8);
  assert.ok(end.guidePinsScale > 1.3);
});

test('computeHeroPhaseLabel transitions cleanly across scroll thresholds', () => {
  assert.equal(computeHeroPhaseLabel(0).index, '01');
  assert.equal(computeHeroPhaseLabel(0.45).index, '02');
  assert.equal(computeHeroPhaseLabel(0.85).index, '03');
});

test('computeMagneticOffset clamps pull strictly within maxPullPx', () => {
  const bounds = { left: 100, top: 200, width: 160, height: 44 };
  const centered = computeMagneticOffset(180, 222, bounds, 10);
  assert.deepEqual(centered, { x: 0, y: 0 });

  const farEdge = computeMagneticOffset(500, -50, bounds, 8);
  assert.deepEqual(farEdge, { x: 8, y: -8 });

  const invalid = computeMagneticOffset(Number.NaN, 100, { left: 0, top: 0, width: 0, height: 0 });
  assert.deepEqual(invalid, { x: 0, y: 0 });
});
