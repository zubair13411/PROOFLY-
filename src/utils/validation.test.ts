import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateDemoCompleteness, isValidEmail, validateContactForm } from './validation';

test('isValidEmail accepts standard work emails and rejects malformed values', () => {
  assert.equal(isValidEmail('ops@merchant-studio.example'), true);
  assert.equal(isValidEmail('invalid-email'), false);
  assert.equal(isValidEmail('missing@domain'), false);
});

test('validateContactForm enforces all required fields without bypassing empty inputs', () => {
  const invalid = validateContactForm({
    name: '',
    email: 'bad',
    subject: 'x',
    company: 'A',
    teamSize: '',
    message: 'Too short',
  });

  assert.equal(invalid.valid, false);
  assert.ok(invalid.errors.name);
  assert.ok(invalid.errors.email);
  assert.ok(invalid.errors.subject);
  assert.ok(invalid.errors.company);
  assert.ok(invalid.errors.teamSize);
  assert.ok(invalid.errors.message);

  const valid = validateContactForm({
    name: 'Nadia Rahman',
    email: 'nadia@nordicapparel.example',
    subject: 'Order proof workflow inquiry',
    company: 'Nordic Apparel Ltd',
    teamSize: '100-500 monthly orders',
    message: 'We need a structured workflow to link courier slips and customer messages.',
  });

  assert.equal(valid.valid, true);
  assert.deepEqual(valid.errors, {});
});

test('calculateDemoCompleteness clamps bounds and guards zero required items', () => {
  assert.equal(calculateDemoCompleteness(3, 4), 75);
  assert.equal(calculateDemoCompleteness(6, 4), 100);
  assert.equal(calculateDemoCompleteness(0, 0), 100);
});
