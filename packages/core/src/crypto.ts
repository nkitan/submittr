import type { AuthTokenPayload, UserRole } from './types';

const B64URL_PATTERN = /^[A-Za-z0-9_-]+$/;

function toBase64Url(bytes: Uint8Array): string {
  return Buffer.from(bytes)
    .toString('base64')
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
}

function fromBase64Url(input: string): Uint8Array | null {
  if (!B64URL_PATTERN.test(input)) return null;
  const padded = input.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (padded.length % 4)) % 4;
  return new Uint8Array(Buffer.from(padded + '='.repeat(padLen), 'base64'));
}

function timingSafeEqualStr(a: string, b: string): boolean {
  const ba = Buffer.from(a, 'utf-8');
  const bb = Buffer.from(b, 'utf-8');
  if (ba.length !== bb.length) return false;
  let diff = 0;
  for (let i = 0; i < ba.length; i += 1) {
    diff |= (ba[i] ?? 0) ^ (bb[i] ?? 0);
  }
  return diff === 0;
}

async function importHmacKey(secret: string): Promise<CryptoKey> {
  if (!secret) throw new Error('JWT secret must not be empty');
  return crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
}

export async function signJwt(
  claims: { sub: string; username: string; role: UserRole },
  secret: string,
  ttlSeconds: number,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<string> {
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new Error('JWT ttl must be a positive number of seconds');
  }
  const header = toBase64Url(new TextEncoder().encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload: AuthTokenPayload = {
    sub: claims.sub,
    username: claims.username,
    role: claims.role,
    iat: nowSeconds,
    exp: nowSeconds + Math.floor(ttlSeconds),
  };
  const body = toBase64Url(new TextEncoder().encode(JSON.stringify(payload)));
  const signingInput = `${header}.${body}`;

  const key = await importHmacKey(secret);
  const sig = new Uint8Array(
    await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(signingInput)),
  );
  return `${signingInput}.${toBase64Url(sig)}`;
}

function isValidHeader(encoded: string): boolean {
  const decoded = fromBase64Url(encoded);
  if (!decoded) return false;
  try {
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decoded));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
    const header = parsed as Record<string, unknown>;
    if (header.alg !== 'HS256') return false;
    if (header.typ !== undefined && header.typ !== 'JWT') return false;
    return true;
  } catch {
    return false;
  }
}

export async function verifyJwt(
  token: string,
  secret: string,
  nowSeconds: number = Math.floor(Date.now() / 1000),
): Promise<AuthTokenPayload | null> {
  const parts = token.split('.');
  if (parts.length !== 3) return null;
  const [header, body, sig] = parts;
  if (!header || !body || !sig) return null;
  if (!isValidHeader(header)) return null;

  try {
    const key = await importHmacKey(secret);
    const expected = new Uint8Array(
      await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${header}.${body}`)),
    );
    if (!timingSafeEqualStr(sig, toBase64Url(expected))) {
      return null;
    }

    const decodedBody = fromBase64Url(body);
    if (!decodedBody) return null;
    const parsed: unknown = JSON.parse(new TextDecoder().decode(decodedBody));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    const p = parsed as Record<string, unknown>;
    if (
      typeof p.sub !== 'string' ||
      typeof p.username !== 'string' ||
      (p.role !== 'admin' && p.role !== 'teacher' && p.role !== 'student') ||
      typeof p.exp !== 'number' ||
      typeof p.iat !== 'number' ||
      !Number.isFinite(p.exp) ||
      !Number.isFinite(p.iat)
    ) {
      return null;
    }
    if (p.exp <= nowSeconds) return null;
    if (p.iat > p.exp) return null;

    return {
      sub: p.sub,
      username: p.username,
      role: p.role,
      exp: p.exp,
      iat: p.iat,
    };
  } catch {
    return null;
  }
}

export async function hashPassword(password: string): Promise<string> {
  return Bun.password.hash(password, { algorithm: 'argon2id' });
}

export async function verifyPassword(password: string, hash: string): Promise<boolean> {
  try {
    return await Bun.password.verify(password, hash);
  } catch {
    return false;
  }
}
