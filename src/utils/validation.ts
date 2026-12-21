export interface ContactFormInput {
  name: string;
  email: string;
  subject: string;
  company: string;
  teamSize: string;
  message: string;
  website?: string;
}

export interface ValidationResult<T> {
  valid: boolean;
  errors: Partial<Record<keyof T, string>>;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidEmail(email: string): boolean {
  return EMAIL_PATTERN.test(email.trim());
}

export function validateContactForm(input: ContactFormInput): ValidationResult<ContactFormInput> {
  const errors: Partial<Record<keyof ContactFormInput, string>> = {};

  if (input.name.trim().length < 2) {
    errors.name = 'Please enter your full name (at least 2 characters).';
  }
  if (!isValidEmail(input.email)) {
    errors.email = 'Please enter a valid work email address.';
  }
  if (input.subject.trim().length < 3) {
    errors.subject = 'Please enter a short subject (at least 3 characters).';
  }
  if (input.company.trim().length < 2) {
    errors.company = 'Please enter your business or workspace name.';
  }
  if (!input.teamSize.trim()) {
    errors.teamSize = 'Please select an approximate monthly volume or team size.';
  }
  if (input.message.trim().length < 15) {
    errors.message = 'Please share a brief description of your record or dispute workflow (at least 15 characters).';
  }

  return {
    valid: Object.keys(errors).length === 0,
    errors,
  };
}

export function calculateDemoCompleteness(linkedCount: number, requiredCount: number): number {
  if (requiredCount <= 0) return 100;
  const clamped = Math.max(0, Math.min(linkedCount, requiredCount));
  return Math.round((clamped / requiredCount) * 100);
}
