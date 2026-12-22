import type { SubmissionFile, UserRole } from './types';

export function isValidUsername(username: unknown): username is string {
  return typeof username === 'string' && /^[a-zA-Z0-9._-]{3,32}$/.test(username);
}

export function isValidPassword(password: unknown): password is string {
  return typeof password === 'string' && password.length >= 8 && password.length <= 128;
}

export function isValidRole(role: unknown): role is UserRole {
  return role === 'admin' || role === 'teacher' || role === 'student';
}

export function isValidStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string' && item.trim().length > 0);
}

export function isSafeFilename(name: string): boolean {
  if (!name || name.length > 120) return false;
  if (name.startsWith('.') || name.includes('..')) return false;
  if (name.includes('/') || name.includes('\\')) return false;
  return /^[a-zA-Z0-9._-]+$/.test(name);
}

export function validateSubmissionFiles(files: unknown): files is SubmissionFile[] {
  if (!Array.isArray(files) || files.length === 0 || files.length > 20) return false;
  return files.every((entry) => {
    if (!entry || typeof entry !== 'object') return false;
    const f = entry as Partial<SubmissionFile>;
    return (
      typeof f.name === 'string' &&
      isSafeFilename(f.name) &&
      typeof f.content === 'string' &&
      f.content.length <= 200_000
    );
  });
}

export function isValidIsoDate(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const ts = Date.parse(value);
  return Number.isFinite(ts);
}
