import type {
  CustomRedactionRule,
  DetectionMethod,
  SensitiveCategory,
  SensitiveSubType,
  SuggestedAction,
  ValidationStatus,
} from '../types/redaction';
import { pureSha256Utf8Hex } from './evidenceMerkleTree';

export interface DetectedTextSpan {
  category: SensitiveCategory;
  subType: SensitiveSubType;
  ruleId: string;
  ruleLabel: string;
  detectionMethod: DetectionMethod;
  maskedPreview: string;
  matchSha256: string;
  startOffset: number;
  endOffset: number;
  lineNumber: number;
  confidence: number;
  validationStatus: ValidationStatus;
  suggestedAction: SuggestedAction;
  explanation: string;
  priority: number;
}

const MAX_CUSTOM_PATTERN_LENGTH = 120;
const MAX_MATCHES_PER_RULE = 200;
const REDOS_NESTED_QUANTIFIER_PATTERN =
  /(\([^)]*[+*?][^)]*\)[+*?{])|([+*?]\s*[+*?])|(\{[^}]*\}[+*?])/;

export function computeSensitiveMatchSha256(rawValue: string): string {
  return pureSha256Utf8Hex(rawValue.trim());
}

export function isValidLuhn(cardInput: string): boolean {
  const digits = cardInput.replace(/[\s-]/g, '');
  if (!/^\d{13,19}$/.test(digits)) {
    return false;
  }
  // Reject repeated single digit sequences (e.g. 0000000000000000 or 1111...)
  if (/^(\d)\1+$/.test(digits)) {
    return false;
  }

  let sum = 0;
  let shouldDouble = false;
  for (let i = digits.length - 1; i >= 0; i -= 1) {
    let d = digits.charCodeAt(i) - 48;
    if (shouldDouble) {
      d *= 2;
      if (d > 9) d -= 9;
    }
    sum += d;
    shouldDouble = !shouldDouble;
  }
  return sum % 10 === 0;
}

export function maskSensitiveValue(rawInput: string, subType: SensitiveSubType): string {
  const value = rawInput.trim();
  if (!value) return '[REDACTED]';

  if (subType === 'email') {
    const atIdx = value.indexOf('@');
    if (atIdx > 0) {
      const local = value.slice(0, atIdx);
      const domain = value.slice(atIdx + 1);
      const prefix = local.slice(0, Math.min(2, local.length));
      return `${prefix}${'*'.repeat(Math.max(3, local.length - prefix.length))}@${domain}`;
    }
  }

  if (subType === 'card_number') {
    const digits = value.replace(/\D/g, '');
    const last4 = digits.slice(-4);
    return `****-****-****-${last4 || '****'}`;
  }

  if (subType === 'phone' || subType === 'mfs_wallet') {
    const cleaned = value.replace(/\s+/g, '');
    if (cleaned.length <= 5) return `${cleaned[0] ?? '*'}***`;
    const prefixLen = cleaned.startsWith('+880') ? 6 : cleaned.startsWith('+') ? 4 : 3;
    const prefix = cleaned.slice(0, prefixLen);
    const suffix = cleaned.slice(-2);
    return `${prefix}${'*'.repeat(Math.max(4, cleaned.length - prefixLen - 2))}${suffix}`;
  }

  if (
    subType === 'national_id' ||
    subType === 'passport' ||
    subType === 'bank_account' ||
    subType === 'confidential_id' ||
    subType === 'transaction_ref'
  ) {
    const compact = value.replace(/\s+/g, '');
    if (compact.length <= 4) return '*'.repeat(compact.length);
    const keepStart = compact.length >= 10 ? 2 : 0;
    const keepEnd = Math.min(4, Math.max(2, Math.floor(compact.length / 4)));
    const head = compact.slice(0, keepStart);
    const tail = compact.slice(-keepEnd);
    return `${head}${'*'.repeat(Math.max(4, compact.length - keepStart - keepEnd))}${tail}`;
  }

  if (subType === 'date_of_birth') {
    if (value.length >= 4) {
      return `****-**-${value.slice(-2)}`;
    }
  }

  // Names, addresses, business contacts, custom patterns: mask word interiors
  const words = value.split(/\s+/).filter(Boolean);
  if (words.length === 0) return '[REDACTED]';
  return words
    .slice(0, 6)
    .map((word) => {
      if (word.length <= 2) return `${word[0] ?? '*'}*`;
      return `${word[0]}${'*'.repeat(Math.min(5, word.length - 1))}`;
    })
    .join(' ');
}

export function validateCustomRulePattern(
  rule: Pick<CustomRedactionRule, 'mode' | 'pattern'>
): { valid: boolean; reason?: string } {
  const pattern = (rule.pattern ?? '').trim();
  if (pattern.length < 2) {
    return { valid: false, reason: 'Custom rule pattern must be at least 2 characters.' };
  }
  if (pattern.length > MAX_CUSTOM_PATTERN_LENGTH) {
    return {
      valid: false,
      reason: `Custom rule pattern exceeds ${MAX_CUSTOM_PATTERN_LENGTH} character limit.`,
    };
  }
  if (rule.mode === 'regex') {
    if (REDOS_NESTED_QUANTIFIER_PATTERN.test(pattern)) {
      return {
        valid: false,
        reason: 'Unsafe nested quantifiers rejected to protect against ReDoS backtracking.',
      };
    }
    try {
      const compiled = new RegExp(pattern, 'gi');
      if (compiled.test('')) {
        return {
          valid: false,
          reason: 'Regex must not match empty strings.',
        };
      }
    } catch {
      return { valid: false, reason: 'Invalid regular expression syntax.' };
    }
  }
  return { valid: true };
}

function escapeRegExp(literal: string): string {
  return literal.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function buildLineStarts(text: string): number[] {
  const starts: number[] = [0];
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) === 10) {
      starts.push(i + 1);
    }
  }
  return starts;
}

function getLineNumberForOffset(lineStarts: number[], offset: number): number {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (lineStarts[mid] <= offset) {
      lo = mid + 1;
    } else {
      hi = mid - 1;
    }
  }
  return Math.max(1, hi + 1);
}

function isLikelyDateOrRefToken(raw: string, fullText: string, start: number, end: number): boolean {
  const trimmed = raw.trim();
  if (/^\d{4}[-/]\d{2}[-/]\d{2}$/.test(trimmed)) return true;
  if (/^\d{1,2}[-/]\d{1,2}[-/]\d{2,4}$/.test(trimmed)) return true;
  const before = fullText.slice(Math.max(0, start - 12), start);
  const after = fullText.slice(end, Math.min(fullText.length, end + 6));
  // Avoid flagging monetary decimals or invoice/order numbers
  if (/\b(?:USD|BDT|EUR|GBP|TK|৳|\$)\s*$/i.test(before)) return true;
  if (/^\.\d{2}\b/.test(after)) return true;
  if (/(?:INV|ORD|TXN|PO|SO|REF)[-_#:\s]*$/i.test(before)) return true;
  return false;
}

export interface DetectSensitiveOptions {
  enabledCategories?: SensitiveCategory[];
  customRules?: CustomRedactionRule[];
  manualTextTargets?: Array<{
    targetText: string;
    label?: string;
    category?: SensitiveCategory;
  }>;
}

export function detectSensitiveSpansInText(
  text: string,
  options: DetectSensitiveOptions = {}
): DetectedTextSpan[] {
  if (!text || !text.trim()) {
    return [];
  }

  const enabled = new Set<SensitiveCategory>(
    options.enabledCategories && options.enabledCategories.length > 0
      ? options.enabledCategories
      : ['personal', 'financial', 'business', 'custom']
  );

  const lineStarts = buildLineStarts(text);
  const candidates: DetectedTextSpan[] = [];

  const pushCandidate = (params: {
    category: SensitiveCategory;
    subType: SensitiveSubType;
    ruleId: string;
    ruleLabel: string;
    detectionMethod: DetectionMethod;
    rawValue: string;
    startOffset: number;
    endOffset: number;
    confidence: number;
    validationStatus: ValidationStatus;
    suggestedAction: SuggestedAction;
    explanation: string;
    priority: number;
  }) => {
    if (!enabled.has(params.category)) return;
    const rawTrimmed = params.rawValue.trim();
    if (rawTrimmed.length < 2) return;

    // Trim leading/trailing whitespace accurately inside offsets
    const leadingWs = params.rawValue.length - params.rawValue.trimStart().length;
    const trailingWs = params.rawValue.length - params.rawValue.trimEnd().length;
    const startOffset = params.startOffset + leadingWs;
    const endOffset = params.endOffset - trailingWs;
    if (endOffset <= startOffset) return;

    candidates.push({
      category: params.category,
      subType: params.subType,
      ruleId: params.ruleId,
      ruleLabel: params.ruleLabel,
      detectionMethod: params.detectionMethod,
      maskedPreview: maskSensitiveValue(rawTrimmed, params.subType),
      matchSha256: computeSensitiveMatchSha256(rawTrimmed),
      startOffset,
      endOffset,
      lineNumber: getLineNumberForOffset(lineStarts, startOffset),
      confidence: params.confidence,
      validationStatus: params.validationStatus,
      suggestedAction: params.suggestedAction,
      explanation: params.explanation,
      priority: params.priority,
    });
  };

  // 1. Personal: Email addresses
  if (enabled.has('personal')) {
    const emailRe = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,24}\b/g;
    let m: RegExpExecArray | null;
    while ((m = emailRe.exec(text)) !== null) {
      pushCandidate({
        category: 'personal',
        subType: 'email',
        ruleId: 'email_address',
        ruleLabel: 'Email Address',
        detectionMethod: 'pattern',
        rawValue: m[0],
        startOffset: m.index,
        endOffset: m.index + m[0].length,
        confidence: 0.97,
        validationStatus: 'regex_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched email address syntax.',
        priority: 85,
      });
    }

    // 2. Personal: Bangladesh Mobile Numbers (+8801[3-9]... or 01[3-9]...)
    const bdPhoneRe =
      /(?<![A-Za-z0-9])(?:\+?880[-\s]?1[3-9]\d{2}[-\s]?\d{6}|01[3-9]\d{2}[-\s]?\d{6})(?![A-Za-z0-9])/g;
    while ((m = bdPhoneRe.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isLikelyDateOrRefToken(m[0], text, start, end)) continue;
      const digits = m[0].replace(/\D/g, '');
      const validLength =
        (digits.startsWith('8801') && digits.length === 13) ||
        (digits.startsWith('01') && digits.length === 11);
      if (!validLength) continue;

      pushCandidate({
        category: 'personal',
        subType: 'phone',
        ruleId: 'bd_phone_number',
        ruleLabel: 'Bangladesh Phone Number',
        detectionMethod: 'pattern',
        rawValue: m[0],
        startOffset: start,
        endOffset: end,
        confidence: 0.94,
        validationStatus: 'bd_phone_valid',
        suggestedAction: 'redact_recommended',
        explanation: 'Validated Bangladesh mobile prefix (013-019) and digit length.',
        priority: 80,
      });
    }

    // 3. Personal: International Phone Numbers (+CC ...)
    const intlPhoneRe =
      /(?<![A-Za-z0-9+])\+[1-9]\d{0,2}[\s.-]?\(?\d{2,4}\)?[\s.-]?\d{3,4}[\s.-]?\d{3,5}(?![A-Za-z0-9])/g;
    while ((m = intlPhoneRe.exec(text)) !== null) {
      const start = m.index;
      const end = start + m[0].length;
      if (isLikelyDateOrRefToken(m[0], text, start, end)) continue;
      const digits = m[0].replace(/\D/g, '');
      if (digits.length < 8 || digits.length > 15) continue;
      // If BD number, let bd_phone_number handle it cleanly
      if (digits.startsWith('8801') && digits.length === 13) continue;

      pushCandidate({
        category: 'personal',
        subType: 'phone',
        ruleId: 'intl_phone_number',
        ruleLabel: 'International Phone Number',
        detectionMethod: 'pattern',
        rawValue: m[0],
        startOffset: start,
        endOffset: end,
        confidence: 0.9,
        validationStatus: 'intl_phone_valid',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched E.164 international telephone number format.',
        priority: 75,
      });
    }

    // 4. Personal: Bangladesh National ID (NID 10 / 13 / 17 digits with context)
    const nidRe =
      /\b(?:NID(?:\s*(?:No|Number|#))?|National\s*ID(?:\s*(?:No|Number|#))?|Smart\s*(?:NID|Card)\s*(?:No|#)?|Voter\s*ID)\s*[:#-]?\s*([0-9][0-9\s-]{8,22}[0-9])\b/gi;
    while ((m = nidRe.exec(text)) !== null) {
      const captured = m[1];
      const digits = captured.replace(/\D/g, '');
      if (![10, 13, 17].includes(digits.length)) continue;
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      const end = start + captured.length;
      pushCandidate({
        category: 'personal',
        subType: 'national_id',
        ruleId: 'bd_nid',
        ruleLabel: 'Bangladesh NID Number',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: end,
        confidence: 0.96,
        validationStatus: 'bd_nid_format_valid',
        suggestedAction: 'redact_recommended',
        explanation: `Matched NID context cue with valid ${digits.length}-digit NID length.`,
        priority: 95,
      });
    }

    // 5. Personal: Passport Number with context
    const passportRe =
      /\b(?:Passport(?:\s*(?:No|Number|#))?)\s*[:#-]?\s*([A-Z]{1,2}[0-9]{6,8})\b/gi;
    while ((m = passportRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'personal',
        subType: 'passport',
        ruleId: 'passport_number',
        ruleLabel: 'Passport Number',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.92,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched Passport label cue followed by alphanumeric passport ID.',
        priority: 90,
      });
    }

    // 6. Personal: Date of Birth with context
    const dobRe =
      /\b(?:DOB|Date\s+of\s+Birth|Birth\s*Date)\s*[:#-]?\s*(\d{4}[-/]\d{2}[-/]\d{2}|\d{1,2}[-/]\d{1,2}[-/]\d{2,4}|\d{1,2}\s+[A-Za-z]{3,9}\s+\d{4})/gi;
    while ((m = dobRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'personal',
        subType: 'date_of_birth',
        ruleId: 'date_of_birth',
        ruleLabel: 'Date of Birth',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.9,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched explicit Date of Birth / DOB context cue.',
        priority: 82,
      });
    }

    // 7. Personal: Person Name with explicit context cues
    const nameRe =
      /\b(?:Customer(?:\s*Name)?|Recipient(?:\s*Name)?|Buyer(?:\s*Name)?|Cardholder|Account\s*Holder|Attn|Signed\s*by|Full\s*Name|Contact\s*Person|Delivered\s*to)\s*[:#-]\s*([A-Z][A-Za-z.'-]{1,24}(?:\s+[A-Z][A-Za-z.'-]{1,24}){1,3})(?=$|[,;\r\n|])/g;
    while ((m = nameRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'personal',
        subType: 'person_name',
        ruleId: 'person_name_context',
        ruleLabel: 'Personal Name',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.84,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched explicit person/customer label cue before capitalized name.',
        priority: 72,
      });
    }

    // 8. Personal: Physical / Bangladesh Street Address
    const addressContextRe =
      /\b(?:Delivery\s*Address|Shipping\s*Address|Billing\s*Address|Customer\s*Address|Address)\s*[:#-]\s*([A-Za-z0-9#/,.\s-]{8,90})(?=$|[;\r\n|])/gi;
    while ((m = addressContextRe.exec(text)) !== null) {
      const captured = m[1].trim();
      if (captured.length < 8) continue;
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'personal',
        subType: 'address',
        ruleId: 'street_address_context',
        ruleLabel: 'Street / Delivery Address',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.86,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched explicit shipping/billing/customer address field.',
        priority: 74,
      });
    }

    const bdAddressRe =
      /\bHouse\s*#?\s*\d+[A-Za-z0-9/-]*,\s*(?:Road|Rd|Ave|Avenue|Sector|Block)[^;\r\n|]{2,60}/gi;
    while ((m = bdAddressRe.exec(text)) !== null) {
      pushCandidate({
        category: 'personal',
        subType: 'address',
        ruleId: 'bd_house_road_address',
        ruleLabel: 'House / Road Address',
        detectionMethod: 'pattern',
        rawValue: m[0],
        startOffset: m.index,
        endOffset: m.index + m[0].length,
        confidence: 0.82,
        validationStatus: 'heuristic',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched structured House/Road/Block physical address pattern.',
        priority: 70,
      });
    }
  }

  // II. Financial Identifiers
  if (enabled.has('financial')) {
    let m: RegExpExecArray | null;

    // 1. Payment Card Numbers (Luhn-checksum verified)
    const cardRe = /(?<![A-Za-z0-9])(?:\d[ -]?){12,18}\d(?![A-Za-z0-9])/g;
    while ((m = cardRe.exec(text)) !== null) {
      const candidate = m[0];
      if (!isValidLuhn(candidate)) continue;
      pushCandidate({
        category: 'financial',
        subType: 'card_number',
        ruleId: 'payment_card_luhn',
        ruleLabel: 'Payment Card Number (Luhn Valid)',
        detectionMethod: 'checksum_luhn',
        rawValue: candidate,
        startOffset: m.index,
        endOffset: m.index + candidate.length,
        confidence: 0.99,
        validationStatus: 'luhn_valid',
        suggestedAction: 'redact_recommended',
        explanation: '13-19 digit card sequence passed Luhn mod-10 checksum verification.',
        priority: 99,
      });
    }

    // 2. MFS Wallets (bKash / Nagad / Rocket / Upay)
    const mfsRe =
      /\b(?:bKash|Nagad|Rocket|Upay|MFS(?:\s*Wallet)?|Mobile\s*Wallet)(?:\s*(?:No|Number|ID|Account|#))?\s*[:#-]?\s*((?:\+?88)?01[3-9]\d{2}[-\s]?\d{6})\b/gi;
    while ((m = mfsRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'financial',
        subType: 'mfs_wallet',
        ruleId: 'mfs_wallet_number',
        ruleLabel: 'MFS Mobile Wallet Number',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.97,
        validationStatus: 'bd_phone_valid',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched bKash/Nagad/Rocket wallet cue with valid Bangladesh mobile number.',
        priority: 94,
      });
    }

    // 3. Bank Account / Routing / IBAN Numbers
    const bankRe =
      /\b(?:Bank\s*A\/?C|Account\s*(?:No|Number|#)|IBAN|Routing\s*(?:No|Number|#)|A\/C\s*No\.?)\s*[:#-]?\s*([A-Z0-9][A-Z0-9\s-]{5,28}[A-Z0-9])\b/gi;
    while ((m = bankRe.exec(text)) !== null) {
      const captured = m[1].trim();
      // Ensure at least 4 digits so words like "PENDING" aren't flagged
      const digitCount = (captured.match(/\d/g) || []).length;
      if (digitCount < 4) continue;
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'financial',
        subType: 'bank_account',
        ruleId: 'bank_account_routing',
        ruleLabel: 'Bank Account / Routing Number',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.93,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched bank account / IBAN / routing context cue with numeric identifier.',
        priority: 91,
      });
    }

    // 4. Sensitive Payment / Transaction References
    const trxRe =
      /\b(?:TrxID|Txn\s*ID|Payment\s*Ref(?:erence)?|Gateway\s*Ref|Settlement\s*ID|Auth\s*Code)\s*[:#-]\s*([A-Z0-9_-]{6,32})\b/gi;
    while ((m = trxRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'financial',
        subType: 'transaction_ref',
        ruleId: 'payment_transaction_ref',
        ruleLabel: 'Payment / Gateway Reference',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.85,
        validationStatus: 'context_matched',
        suggestedAction: 'review_optional',
        explanation: 'Matched payment gateway / transaction reference identifier; optional depending on dispute scope.',
        priority: 65,
      });
    }
  }

  // III. Business-Sensitive Identifiers
  if (enabled.has('business')) {
    let m: RegExpExecArray | null;

    const bizContactRe =
      /\b(?:Private\s*Contact|Escalation\s*Contact|Direct\s*Rep|Vendor\s*Contact|Supplier\s*Phone)\s*[:#-]\s*([^\r\n;|]{4,60})/gi;
    while ((m = bizContactRe.exec(text)) !== null) {
      const captured = m[1].trim();
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'business',
        subType: 'business_contact',
        ruleId: 'private_business_contact',
        ruleLabel: 'Private Business Contact',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.85,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched private vendor or internal escalation contact cue.',
        priority: 73,
      });
    }

    const confidentialRe =
      /\b(?:Confidential\s*ID|Internal\s*Account\s*ID|Merchant\s*Secret\s*ID|Tax\s*ID|TIN|BIN|VAT\s*Reg)\s*[:#-]\s*([A-Z0-9_-]{5,32})\b/gi;
    while ((m = confidentialRe.exec(text)) !== null) {
      const captured = m[1];
      const groupOffset = m[0].lastIndexOf(captured);
      const start = m.index + Math.max(0, groupOffset);
      pushCandidate({
        category: 'business',
        subType: 'confidential_id',
        ruleId: 'confidential_account_id',
        ruleLabel: 'Confidential / Tax ID',
        detectionMethod: 'context_pattern',
        rawValue: captured,
        startOffset: start,
        endOffset: start + captured.length,
        confidence: 0.9,
        validationStatus: 'context_matched',
        suggestedAction: 'redact_recommended',
        explanation: 'Matched confidential internal account, merchant, TIN, BIN, or VAT identifier.',
        priority: 88,
      });
    }
  }

  // III-B. Tabular CSV Column-Header Context Detection (e.g. nid_no, customer_name, bank_account)
  {
    const parseCsvLineWithOffsets = (
      source: string,
      lineStart: number,
      lineEnd: number
    ): Array<{ value: string; start: number; end: number }> => {
      const cells: Array<{ value: string; start: number; end: number }> = [];
      let i = lineStart;
      while (i <= lineEnd) {
        if (i === lineEnd) {
          cells.push({ value: '', start: i, end: i });
          break;
        }
        if (source[i] === '"') {
          const contentStart = i + 1;
          i += 1;
          let value = '';
          let contentEnd = contentStart;
          while (i < lineEnd) {
            if (source[i] === '"') {
              if (i + 1 < lineEnd && source[i + 1] === '"') {
                value += '"';
                i += 2;
                continue;
              }
              contentEnd = i;
              i += 1;
              break;
            }
            value += source[i];
            i += 1;
            contentEnd = i;
          }
          cells.push({ value, start: contentStart, end: contentEnd });
          while (i < lineEnd && source[i] !== ',') i += 1;
          if (i < lineEnd && source[i] === ',') {
            i += 1;
            if (i === lineEnd) {
              cells.push({ value: '', start: i, end: i });
              break;
            }
          } else {
            break;
          }
        } else {
          const cellStart = i;
          while (i < lineEnd && source[i] !== ',') i += 1;
          cells.push({
            value: source.slice(cellStart, i),
            start: cellStart,
            end: i,
          });
          if (i < lineEnd && source[i] === ',') {
            i += 1;
            if (i === lineEnd) {
              cells.push({ value: '', start: i, end: i });
              break;
            }
          } else {
            break;
          }
        }
      }
      return cells;
    };

    const lineRanges: Array<{ start: number; end: number }> = [];
    let cursor = 0;
    while (cursor < text.length) {
      let end = text.indexOf('\n', cursor);
      if (end === -1) end = text.length;
      const cleanEnd = end > cursor && text[end - 1] === '\r' ? end - 1 : end;
      if (cleanEnd > cursor) {
        lineRanges.push({ start: cursor, end: cleanEnd });
      }
      cursor = end + 1;
    }

    if (lineRanges.length >= 2) {
      const headerLineText = text.slice(lineRanges[0].start, lineRanges[0].end);
      if (headerLineText.includes(',')) {
        const headerCells = parseCsvLineWithOffsets(text, lineRanges[0].start, lineRanges[0].end);
        const looksLikeCsvHeader =
          headerCells.length >= 2 &&
          headerCells.every((c) => /^[A-Za-z0-9_ .-]{1,48}$/.test(c.value.trim()));

        if (looksLikeCsvHeader) {
          const normalizedHeaders = headerCells.map((c) =>
            c.value
              .trim()
              .toLowerCase()
              .replace(/[^a-z0-9]+/g, '_')
              .replace(/^_+|_+$/g, '')
          );

          for (let rowIdx = 1; rowIdx < lineRanges.length; rowIdx += 1) {
            const rowCells = parseCsvLineWithOffsets(
              text,
              lineRanges[rowIdx].start,
              lineRanges[rowIdx].end
            );
            for (let colIdx = 0; colIdx < Math.min(rowCells.length, normalizedHeaders.length); colIdx += 1) {
              const header = normalizedHeaders[colIdx];
              const cell = rowCells[colIdx];
              const rawVal = cell.value.trim();
              if (!header || rawVal.length < 2) continue;

              if (
                header === 'nid' ||
                header === 'nid_no' ||
                header === 'nid_number' ||
                header === 'national_id' ||
                header === 'smart_nid' ||
                header === 'voter_id'
              ) {
                const digits = rawVal.replace(/\D/g, '');
                if ([10, 13, 17].includes(digits.length)) {
                  pushCandidate({
                    category: 'personal',
                    subType: 'national_id',
                    ruleId: 'bd_nid',
                    ruleLabel: 'Bangladesh NID Number',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.96,
                    validationStatus: 'bd_nid_format_valid',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV column "${header}" with valid ${digits.length}-digit NID length.`,
                    priority: 95,
                  });
                }
              } else if (
                header === 'customer_name' ||
                header === 'recipient_name' ||
                header === 'buyer_name' ||
                header === 'full_name' ||
                header === 'cardholder' ||
                header === 'cardholder_name' ||
                header === 'account_holder'
              ) {
                if (/[A-Za-z]{2,}/.test(rawVal)) {
                  pushCandidate({
                    category: 'personal',
                    subType: 'person_name',
                    ruleId: 'person_name_context',
                    ruleLabel: 'Personal Name',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.86,
                    validationStatus: 'context_matched',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV person name column "${header}".`,
                    priority: 72,
                  });
                }
              } else if (
                header === 'mfs_wallet' ||
                header === 'bkash' ||
                header === 'nagad' ||
                header === 'rocket' ||
                header === 'wallet_no' ||
                header === 'wallet_number'
              ) {
                const digits = rawVal.replace(/\D/g, '');
                if ((digits.startsWith('01') && digits.length === 11) || (digits.startsWith('8801') && digits.length === 13)) {
                  pushCandidate({
                    category: 'financial',
                    subType: 'mfs_wallet',
                    ruleId: 'mfs_wallet_number',
                    ruleLabel: 'MFS Mobile Wallet Number',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.97,
                    validationStatus: 'bd_phone_valid',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV wallet column "${header}" with valid BD mobile number.`,
                    priority: 94,
                  });
                }
              } else if (
                header === 'bank_account' ||
                header === 'account_no' ||
                header === 'account_number' ||
                header === 'iban' ||
                header === 'routing_no'
              ) {
                const digits = rawVal.replace(/\D/g, '');
                if (digits.length >= 4) {
                  pushCandidate({
                    category: 'financial',
                    subType: 'bank_account',
                    ruleId: 'bank_account_routing',
                    ruleLabel: 'Bank Account / Routing Number',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.93,
                    validationStatus: 'context_matched',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV bank account column "${header}".`,
                    priority: 91,
                  });
                }
              } else if (
                header === 'passport' ||
                header === 'passport_no' ||
                header === 'passport_number'
              ) {
                if (/^[A-Za-z0-9-]{6,15}$/.test(rawVal)) {
                  pushCandidate({
                    category: 'personal',
                    subType: 'passport',
                    ruleId: 'passport_number',
                    ruleLabel: 'Passport Number',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.92,
                    validationStatus: 'context_matched',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV passport column "${header}".`,
                    priority: 90,
                  });
                }
              } else if (
                header === 'address' ||
                header === 'delivery_address' ||
                header === 'shipping_address' ||
                header === 'billing_address' ||
                header === 'customer_address'
              ) {
                if (rawVal.length >= 6) {
                  pushCandidate({
                    category: 'personal',
                    subType: 'address',
                    ruleId: 'street_address_context',
                    ruleLabel: 'Street / Delivery Address',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.86,
                    validationStatus: 'context_matched',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV address column "${header}".`,
                    priority: 74,
                  });
                }
              } else if (header === 'tax_id' || header === 'tin' || header === 'bin' || header === 'vat_reg' || header === 'confidential_id') {
                if (rawVal.length >= 5) {
                  pushCandidate({
                    category: 'business',
                    subType: 'confidential_id',
                    ruleId: 'confidential_account_id',
                    ruleLabel: 'Confidential / Tax ID',
                    detectionMethod: 'context_pattern',
                    rawValue: cell.value,
                    startOffset: cell.start,
                    endOffset: cell.end,
                    confidence: 0.9,
                    validationStatus: 'context_matched',
                    suggestedAction: 'redact_recommended',
                    explanation: `Matched CSV tax/confidential ID column "${header}".`,
                    priority: 88,
                  });
                }
              }
            }
          }
        }
      }
    }
  }

  // IV. Custom Rules (Literal or Safe Regex)
  if (enabled.has('custom') && options.customRules && options.customRules.length > 0) {
    for (const rule of options.customRules.slice(0, 25)) {
      if (!rule.enabled) continue;
      const validation = validateCustomRulePattern(rule);
      if (!validation.valid) continue;

      const sourcePattern =
        rule.mode === 'literal' ? escapeRegExp(rule.pattern.trim()) : rule.pattern.trim();
      let compiled: RegExp;
      try {
        compiled = new RegExp(sourcePattern, 'gi');
      } catch {
        continue;
      }

      let count = 0;
      let m: RegExpExecArray | null;
      while ((m = compiled.exec(text)) !== null && count < MAX_MATCHES_PER_RULE) {
        if (!m[0]) {
          compiled.lastIndex += 1;
          continue;
        }
        count += 1;
        pushCandidate({
          category: rule.category || 'custom',
          subType: 'custom_pattern',
          ruleId: `custom_${rule.id}`,
          ruleLabel: rule.label.trim() || 'Custom Redaction Rule',
          detectionMethod: rule.mode === 'literal' ? 'custom_literal' : 'custom_regex',
          rawValue: m[0],
          startOffset: m.index,
          endOffset: m.index + m[0].length,
          confidence: 0.95,
          validationStatus: 'regex_matched',
          suggestedAction: 'redact_recommended',
          explanation: `Matched workspace custom ${rule.mode} rule "${rule.label}".`,
          priority: 96,
        });
      }
    }
  }

  // V. Manual Text Targets (if supplied cleanly at review time)
  if (options.manualTextTargets && options.manualTextTargets.length > 0) {
    for (let idx = 0; idx < options.manualTextTargets.length; idx += 1) {
      const target = options.manualTextTargets[idx];
      const literal = target.targetText.trim();
      if (literal.length < 2 || literal.length > 160) continue;
      const compiled = new RegExp(escapeRegExp(literal), 'gi');
      let count = 0;
      let m: RegExpExecArray | null;
      while ((m = compiled.exec(text)) !== null && count < MAX_MATCHES_PER_RULE) {
        if (!m[0]) {
          compiled.lastIndex += 1;
          continue;
        }
        count += 1;
        pushCandidate({
          category: target.category || 'custom',
          subType: 'custom_pattern',
          ruleId: `manual_text_${idx + 1}`,
          ruleLabel: target.label?.trim() || 'Manual Text Redaction',
          detectionMethod: 'manual_text',
          rawValue: m[0],
          startOffset: m.index,
          endOffset: m.index + m[0].length,
          confidence: 1.0,
          validationStatus: 'manual',
          suggestedAction: 'manual_redact',
          explanation: 'Explicitly added by reviewer for permanent redaction.',
          priority: 100,
        });
      }
    }
  }

  // Deduplicate overlapping spans (keep higher priority; break ties by longer span, then earlier start)
  candidates.sort((a, b) => {
    if (b.priority !== a.priority) return b.priority - a.priority;
    const lenDiff = b.endOffset - b.startOffset - (a.endOffset - a.startOffset);
    if (lenDiff !== 0) return lenDiff;
    return a.startOffset - b.startOffset;
  });

  const accepted: DetectedTextSpan[] = [];
  for (const item of candidates) {
    const overlaps = accepted.some(
      (existing) =>
        item.startOffset < existing.endOffset && item.endOffset > existing.startOffset
    );
    if (!overlaps) {
      accepted.push(item);
    }
  }

  accepted.sort((a, b) => a.startOffset - b.startOffset);
  return accepted;
}
