export interface CurrencyDefinition {
  code: string;
  label: string;
  minorDigits: number;
}

export const SUPPORTED_CURRENCIES: CurrencyDefinition[] = [
  { code: 'USD', label: 'USD — US Dollar', minorDigits: 2 },
  { code: 'EUR', label: 'EUR — Euro', minorDigits: 2 },
  { code: 'GBP', label: 'GBP — British Pound', minorDigits: 2 },
  { code: 'CAD', label: 'CAD — Canadian Dollar', minorDigits: 2 },
  { code: 'AUD', label: 'AUD — Australian Dollar', minorDigits: 2 },
  { code: 'SGD', label: 'SGD — Singapore Dollar', minorDigits: 2 },
  { code: 'BDT', label: 'BDT — Bangladeshi Taka', minorDigits: 2 },
  { code: 'INR', label: 'INR — Indian Rupee', minorDigits: 2 },
  { code: 'AED', label: 'AED — UAE Dirham', minorDigits: 2 },
  { code: 'JPY', label: 'JPY — Japanese Yen', minorDigits: 0 },
];

const CURRENCY_MAP = new Map(SUPPORTED_CURRENCIES.map((c) => [c.code, c]));

export function isValidCurrencyCode(code: string): boolean {
  const normalized = code.trim().toUpperCase();
  return /^[A-Z]{3}$/.test(normalized) && CURRENCY_MAP.has(normalized);
}

export function getCurrencyMinorDigits(currencyCode: string): number {
  const def = CURRENCY_MAP.get(currencyCode.trim().toUpperCase());
  return def ? def.minorDigits : 2;
}

/**
 * Converts a decimal major currency string (e.g., "19.99") to integer minor units (1999)
 * without floating-point precision loss (avoids 19.99 * 100 === 1998.9999999999998).
 */
export function majorToMinor(majorInput: string, currencyCode: string): number | null {
  const trimmed = majorInput.trim();
  if (!trimmed) return null;
  if (!/^\d+(\.\d+)?$/.test(trimmed)) return null;

  const digits = getCurrencyMinorDigits(currencyCode);
  const [wholePart, fracPart = ''] = trimmed.split('.');

  if (digits === 0) {
    if (fracPart.length > 0 && Number(fracPart) !== 0) {
      return null;
    }
    const parsed = Number(wholePart);
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null;
  }

  if (fracPart.length > digits) {
    return null;
  }

  const paddedFrac = fracPart.padEnd(digits, '0');
  const combinedStr = `${wholePart}${paddedFrac}`;
  const minor = Number(combinedStr);
  if (!Number.isSafeInteger(minor) || minor < 0) return null;
  return minor;
}

export function minorToMajorString(minorAmount: number, currencyCode: string): string {
  const digits = getCurrencyMinorDigits(currencyCode);
  const factor = Math.pow(10, digits);
  const value = Math.max(0, Math.trunc(minorAmount)) / factor;
  return value.toFixed(digits);
}

export function calculateLineTotalMinor(quantity: number, unitPriceMinor: number): number {
  if (!Number.isFinite(quantity) || quantity <= 0) {
    throw new Error('Quantity must be greater than zero.');
  }
  if (!Number.isSafeInteger(unitPriceMinor) || unitPriceMinor < 0) {
    throw new Error('Unit price in minor units must be a non-negative integer.');
  }
  const total = Math.round(quantity * unitPriceMinor);
  if (!Number.isSafeInteger(total) || total < 0) {
    throw new Error('Computed total amount exceeds safe integer bounds.');
  }
  return total;
}

export function formatMinorCurrency(
  minorAmount: number,
  currencyCode: string,
  locale = 'en-US'
): string {
  const code = /^[A-Z]{3}$/.test(currencyCode.trim().toUpperCase())
    ? currencyCode.trim().toUpperCase()
    : 'USD';
  const digits = getCurrencyMinorDigits(code);
  const major = minorAmount / Math.pow(10, digits);

  try {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency: code,
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(major);
  } catch {
    return `${code} ${major.toFixed(digits)}`;
  }
}
