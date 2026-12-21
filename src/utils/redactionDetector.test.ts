import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeSensitiveMatchSha256,
  detectSensitiveSpansInText,
  isValidLuhn,
  maskSensitiveValue,
  validateCustomRulePattern,
} from './redactionDetector';

describe('redactionDetector — sensitive pattern detection & validation', () => {
  it('validates Luhn checksum on card numbers and rejects invalid/repeated digits', () => {
    assert.equal(isValidLuhn('4111-1111-1111-1111'), true);
    assert.equal(isValidLuhn('5500 0000 0000 0004'), true);
    assert.equal(isValidLuhn('4111-1111-1111-1112'), false);
    assert.equal(isValidLuhn('0000-0000-0000-0000'), false);
    assert.equal(isValidLuhn('1111-1111-1111-1111'), false);
    assert.equal(isValidLuhn('123456789'), false);
  });

  it('detects personal, financial, business, and BD NID/MFS identifiers without storing plaintext PII in spans', () => {
    const sample = [
      'Customer Name: Nadia Rahman',
      'Email: nadia.rahman@example.com',
      'Phone: +8801712345678',
      'NID No: 1995269104123',
      'Card: 4111-1111-1111-1111',
      'bKash No: 01819223344',
      'Bank A/C: AC-9988776611',
      'Confidential ID: VIP_MERCHANT_991',
      'Delivery Address: House 14, Road 7, Banani, Dhaka',
    ].join('\n');

    const spans = detectSensitiveSpansInText(sample);
    assert.ok(spans.length >= 8);

    const byRule = new Map(spans.map((s) => [s.ruleId, s]));
    assert.ok(byRule.has('email_address'));
    assert.ok(byRule.has('bd_phone_number'));
    assert.ok(byRule.has('bd_nid'));
    assert.ok(byRule.has('payment_card_luhn'));
    assert.ok(byRule.has('mfs_wallet_number'));
    assert.ok(byRule.has('bank_account_routing'));
    assert.ok(byRule.has('confidential_account_id'));
    assert.ok(byRule.has('bd_house_road_address') || byRule.has('street_address_context'));

    assert.equal(byRule.get('payment_card_luhn')?.validationStatus, 'luhn_valid');
    assert.equal(byRule.get('bd_nid')?.validationStatus, 'bd_nid_format_valid');

    // Ensure spans never carry raw plaintext PII fields
    const serialized = JSON.stringify(spans);
    assert.equal(serialized.includes('nadia.rahman@example.com'), false);
    assert.equal(serialized.includes('4111-1111-1111-1111'), false);
    assert.equal(serialized.includes('1995269104123'), false);
    assert.equal(serialized.includes('01819223344'), false);
    assert.equal(byRule.get('email_address')?.matchSha256, computeSensitiveMatchSha256('nadia.rahman@example.com'));
  });

  it('ignores non-PII ISO dates, currency amounts, and invoice numbers as phone numbers', () => {
    const cleanText = [
      'Invoice: INV-2026-04128891',
      'Order: ORD-2026-991029384',
      'Order Date: 2026-04-19',
      'Total: USD 1499.00',
      'Weight: 1200 grams',
    ].join('\n');

    const spans = detectSensitiveSpansInText(cleanText);
    const phoneSpans = spans.filter((s) => s.subType === 'phone');
    assert.equal(phoneSpans.length, 0);
  });

  it('validates custom rules safely and blocks nested-quantifier ReDoS patterns', () => {
    assert.equal(validateCustomRulePattern({ mode: 'literal', pattern: 'SECRET-KEY-99' }).valid, true);
    assert.equal(validateCustomRulePattern({ mode: 'regex', pattern: 'PROJ-[0-9]{4}' }).valid, true);

    const redos = validateCustomRulePattern({ mode: 'regex', pattern: '(a+)+' });
    assert.equal(redos.valid, false);
    assert.match(redos.reason ?? '', /ReDoS|quantifier/i);

    const emptyMatch = validateCustomRulePattern({ mode: 'regex', pattern: 'a*' });
    assert.equal(emptyMatch.valid, false);

    const spans = detectSensitiveSpansInText('Internal code PROJ-4821 and token ABC_PRIVATE_01', {
      enabledCategories: ['custom'],
      customRules: [
        {
          id: 'rule_proj',
          label: 'Internal Project ID',
          mode: 'regex',
          pattern: 'PROJ-[0-9]{4}',
          category: 'custom',
          enabled: true,
        },
        {
          id: 'rule_bad',
          label: 'Unsafe ReDoS',
          mode: 'regex',
          pattern: '([a-z]+)+',
          category: 'custom',
          enabled: true,
        },
      ],
    });
    assert.equal(spans.length, 1);
    assert.equal(spans[0].ruleId, 'custom_rule_proj');
  });

  it('masks values cleanly according to subtype without leaking raw digits', () => {
    assert.equal(maskSensitiveValue('alice.smith@acme.co', 'email'), 'al*********@acme.co');
    assert.equal(maskSensitiveValue('4111-1111-1111-4242', 'card_number'), '****-****-****-4242');
    assert.equal(maskSensitiveValue('+8801712345678', 'phone').includes('123456'), false);
    assert.equal(maskSensitiveValue('Nadia Rahman', 'person_name'), 'N**** R*****');
  });

  it('detects PII inside tabular CSV columns via header-aware matching', () => {
    const csv = [
      'order_id,customer_name,customer_email,nid_no,mfs_wallet,card_number,amount_usd',
      'ORD-9001,Nadia Rahman,nadia.secret@example.com,1995269104123,01819223344,4111-1111-1111-1111,450.00',
    ].join('\n');
    const spans = detectSensitiveSpansInText(csv);
    const rules = new Set(spans.map((s) => s.ruleId));
    assert.ok(rules.has('person_name_context'));
    assert.ok(rules.has('email_address'));
    assert.ok(rules.has('bd_nid'));
    assert.ok(rules.has('mfs_wallet_number'));
    assert.ok(rules.has('payment_card_luhn'));
    assert.equal(spans.length, 5);
  });
});
