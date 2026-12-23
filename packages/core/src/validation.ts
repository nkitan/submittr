import type { SubmissionFile, UserRole } from './types';

export const LIMITS = {
  usernameMin: 3,
  usernameMax: 32,
  passwordMin: 8,
  passwordMax: 128,
  classesMax: 50,
  classNameMax: 64,
  titleMax: 200,
  descriptionMax: 10_000,
  maxMarks: 1_000_000,
  fileCountMax: 20,
  fileNameMax: 120,
  fileContentMax: 200_000,
  totalContentMax: 1_000_000,
  feedbackMax: 2_000,
} as const;

export function isValidUsername(username: unknown): username is string {
  return (
    typeof username === 'string' &&
    new RegExp(`^[a-zA-Z0-9._-]{${LIMITS.usernameMin},${LIMITS.usernameMax}}$`).test(username)
  );
}

export function isValidPassword(password: unknown): password is string {
  return (
    typeof password === 'string' &&
    password.length >= LIMITS.passwordMin &&
    password.length <= LIMITS.passwordMax
  );
}

export function isValidRole(role: unknown): role is UserRole {
  return role === 'admin' || role === 'teacher' || role === 'student';
}

export function isValidStringArray(value: unknown): value is string[] {
  return (
    Array.isArray(value) &&
    value.length <= LIMITS.classesMax &&
    value.every(
      (item) =>
        typeof item === 'string' &&
        item.trim().length > 0 &&
        item.trim().length <= LIMITS.classNameMax,
    )
  );
}

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

export function isSafeFilename(name: string): boolean {
  if (!name || name.length > LIMITS.fileNameMax) return false;
  if (name.startsWith('.') || name.includes('..')) return false;
  if (name.endsWith('.')) return false;
  if (name.includes('/') || name.includes('\\')) return false;
  if (WINDOWS_RESERVED.test(name)) return false;
  return /^[a-zA-Z0-9._-]+$/.test(name);
}

export function validateSubmissionFiles(files: unknown): files is SubmissionFile[] {
  if (!Array.isArray(files) || files.length === 0 || files.length > LIMITS.fileCountMax) {
    return false;
  }
  const seen = new Set<string>();
  let totalContent = 0;
  for (const entry of files) {
    if (!entry || typeof entry !== 'object') return false;
    const f = entry as Partial<SubmissionFile>;
    if (
      typeof f.name !== 'string' ||
      !isSafeFilename(f.name) ||
      typeof f.content !== 'string' ||
      f.content.length > LIMITS.fileContentMax
    ) {
      return false;
    }
    if (seen.has(f.name)) return false;
    seen.add(f.name);
    totalContent += f.content.length;
    if (totalContent > LIMITS.totalContentMax) return false;
  }
  return true;
}

const ISO_DATE_PATTERN =
  /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string' || !ISO_DATE_PATTERN.test(value)) return false;
  const ts = Date.parse(value);
  return Number.isFinite(ts);
}

export function isValidAssignmentTitle(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  return trimmed.length >= 2 && trimmed.length <= LIMITS.titleMax;
}

export function isValidDescription(value: unknown): value is string {
  return typeof value === 'string' && value.length <= LIMITS.descriptionMax;
}

export function isValidMaxMarks(value: unknown): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value > 0 &&
    value <= LIMITS.maxMarks
  );
}

export function isValidGrade(value: unknown, maxMarks: number): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0 &&
    value <= maxMarks
  );
}
