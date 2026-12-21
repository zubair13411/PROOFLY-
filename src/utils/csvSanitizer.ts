export function sanitizeCsvField(
  value: string | number | boolean | null | undefined,
  options?: { preserveNumbers?: boolean }
): string {
  if (value === null || value === undefined) return '';
  const str = String(value);
  // Neutralize CSV formula injection (=, +, -, @, \t, \r)
  if (/^[=+\-@\t\r]/.test(str)) {
    if (options?.preserveNumbers) {
      const isPureNumber = /^[-+]?\d+(\.\d+)?$/.test(str.trim());
      if (isPureNumber) {
        return str;
      }
    }
    return `'${str}`;
  }
  return str;
}

export function sanitizeCsvRows<T extends Record<string, unknown>>(
  rows: T[],
  options?: { preserveNumbers?: boolean }
): Array<Record<string, string | number | boolean | null>> {
  return rows.map((row) => {
    const sanitized: Record<string, string | number | boolean | null> = {};
    for (const [k, v] of Object.entries(row)) {
      if (typeof v === 'string') {
        sanitized[k] = sanitizeCsvField(v, options);
      } else if (v === null || v === undefined) {
        sanitized[k] = '';
      } else {
        sanitized[k] = v as string | number | boolean;
      }
    }
    return sanitized;
  });
}
