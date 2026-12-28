import type { Problem } from '../../shared/types/contracts';

export const PASSWORD_MIN_LENGTH = 12;
export const PASSWORD_MAX_LENGTH = 128;
export const TOKEN_MIN_LENGTH = 16;
export const TOKEN_MAX_LENGTH = 256;

const RESERVED_RFC2606_TLDS = new Set(['test', 'invalid', 'example', 'localhost']);

/**
 * Counts Unicode code points (matching Python `len(str)` in Pydantic `Field(min_length=..., max_length=...)`).
 * Never trims or normalizes whitespace.
 */
export function countUnicodeChars(value: string): number {
  return Array.from(value).length;
}

/**
 * Validates account-creation and password-reset passwords (12–128 Unicode characters).
 * Never trims or normalizes passwords.
 */
export function validateAccountPassword(password: string): string | undefined {
  const len = countUnicodeChars(password);
  if (len === 0) {
    return 'Enter a password.';
  }
  if (len < PASSWORD_MIN_LENGTH) {
    return `Password must be at least ${PASSWORD_MIN_LENGTH} characters.`;
  }
  if (len > PASSWORD_MAX_LENGTH) {
    return `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  }
  return undefined;
}

/**
 * Validates sign-in password separately from account-creation policy (1–128 Unicode characters).
 * Never applies the 12-character creation rule to existing-account sign-in.
 */
export function validateSignInPassword(password: string): string | undefined {
  const len = countUnicodeChars(password);
  if (len === 0) {
    return 'Enter your password.';
  }
  if (len > PASSWORD_MAX_LENGTH) {
    return `Password must be ${PASSWORD_MAX_LENGTH} characters or fewer.`;
  }
  return undefined;
}

/**
 * Client-side email format check aligned with backend `EmailStr`.
 * Allows `.test` synthetic preview identities strictly when `allowPreviewTestDomain` is true.
 */
export function validateEmailAddress(rawEmail: string, allowPreviewTestDomain = false): string | undefined {
  const trimmed = rawEmail.trim();
  if (!trimmed) {
    return 'Enter a valid email address.';
  }
  const atIndex = trimmed.indexOf('@');
  if (atIndex <= 0 || atIndex !== trimmed.lastIndexOf('@') || atIndex === trimmed.length - 1) {
    return 'Enter a valid email address.';
  }
  const domain = trimmed.slice(atIndex + 1).toLowerCase();
  if (!domain.includes('.') || domain.startsWith('.') || domain.endsWith('.') || /\s/.test(trimmed)) {
    return 'Enter a valid email address.';
  }
  const tld = domain.split('.').pop() ?? '';
  if (!tld || tld.length < 2) {
    return 'Enter a valid email address.';
  }
  if (!allowPreviewTestDomain && RESERVED_RFC2606_TLDS.has(tld)) {
    return `Use a valid email domain (.${tld} is a reserved test domain).`;
  }
  return undefined;
}

/**
 * Validates single-use reset / verification / invitation tokens.
 */
export function validateSecurityToken(
  rawToken: string,
  opts?: { allowPreviewShortcuts?: boolean; label?: string },
): string | undefined {
  const trimmed = rawToken.trim();
  const label = opts?.label ?? 'token';
  if (!trimmed) {
    return `Enter your ${label}.`;
  }
  if (opts?.allowPreviewShortcuts && ['expired', 'invalid'].includes(trimmed.toLowerCase())) {
    return undefined;
  }
  const len = countUnicodeChars(trimmed);
  if (
    !opts?.allowPreviewShortcuts &&
    (len < TOKEN_MIN_LENGTH || len > TOKEN_MAX_LENGTH)
  ) {
    return `Enter a valid ${label} (${TOKEN_MIN_LENGTH}–${TOKEN_MAX_LENGTH} characters).`;
  }
  return undefined;
}

/**
 * Extracts per-field validation messages from an RFC 9457 `Problem.field_errors` array.
 */
export function extractProblemFieldErrors(problem: Problem | null | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!problem?.field_errors) return out;
  for (const fe of problem.field_errors) {
    const rawPath = fe.path.trim();
    const leaf = rawPath.split('.').pop() ?? rawPath;
    if (leaf && !out[leaf]) {
      out[leaf] = fe.message;
    }
  }
  return out;
}

export const usernameAccounts = import.meta.env.VITE_USERNAME_ACCOUNTS === 'true';

export function validateUsername(value: string): string | undefined {
  return /^[a-zA-Z][a-zA-Z0-9_]{2,31}$/.test(value.trim())
    ? undefined
    : 'Start with a letter. Use 3–32 English letters, numbers or underscores.';
}
