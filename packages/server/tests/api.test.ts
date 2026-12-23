import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { existsSync } from 'node:fs';
import { signJwt, verifyJwt } from '../../core/src/crypto';
import { isSafeExternalUrl } from '../../core/src/url';
import {
  isSafeFilename,
  isValidIsoDate,
  isValidMaxMarks,
  isValidStringArray,
  validateSubmissionFiles,
} from '../../core/src/validation';
import { createAppHandler } from '../src/app';
import { SubmittrStore } from '../src/db';
import {
  executeSnippet,
  MAX_OUTPUT_BYTES,
  MAX_STDIN_BYTES,
  resolveRuntime,
} from '../src/executor';

const SECRET = 'unit-test-secret-key-at-least-32-chars';

function b64url(value: string): string {
  return Buffer.from(value, 'utf8').toString('base64url');
}

async function signCustom(header: unknown, payload: unknown, secret: string): Promise<string> {
  const input = `${b64url(JSON.stringify(header))}.${b64url(JSON.stringify(payload))}`;
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(input)));
  return `${input}.${Buffer.from(sig).toString('base64url')}`;
}

describe('core helpers', () => {
  test('signs and verifies HS256 JWT tokens', async () => {
    const token = await signJwt({ sub: 'u1', username: 'alice', role: 'teacher' }, SECRET, 60, 100);
    const ok = await verifyJwt(token, SECRET, 120);
    expect(ok?.username).toBe('alice');
    expect(await verifyJwt(token, 'wrong-secret', 120)).toBeNull();
    expect(await verifyJwt(token, SECRET, 200)).toBeNull();
    expect(await verifyJwt('not-a-token', SECRET, 120)).toBeNull();
    expect(await verifyJwt(`${token}.extra`, SECRET, 120)).toBeNull();
  });

  test('rejects tampered JWT headers and invalid claim shapes', async () => {
    const payload = { sub: 'u1', username: 'alice', role: 'teacher', iat: 100, exp: 200 };
    const noneHeader = await signCustom({ alg: 'none', typ: 'JWT' }, payload, SECRET);
    expect(await verifyJwt(noneHeader, SECRET, 120)).toBeNull();
    const wrongTyp = await signCustom({ alg: 'HS256', typ: 'JOSE' }, payload, SECRET);
    expect(await verifyJwt(wrongTyp, SECRET, 120)).toBeNull();
    const badRole = await signCustom(
      { alg: 'HS256', typ: 'JWT' },
      { ...payload, role: 'superuser' },
      SECRET,
    );
    expect(await verifyJwt(badRole, SECRET, 120)).toBeNull();
    const reversed = await signCustom(
      { alg: 'HS256', typ: 'JWT' },
      { ...payload, iat: 300 },
      SECRET,
    );
    expect(await verifyJwt(reversed, SECRET, 120)).toBeNull();
    const ok = await signCustom({ alg: 'HS256', typ: 'JWT' }, payload, SECRET);
    expect((await verifyJwt(ok, SECRET, 120))?.sub).toBe('u1');
  });

  test('blocks SSRF internal URLs', () => {
    expect(isSafeExternalUrl('https://example.com/file.txt')).toBe(true);
    expect(isSafeExternalUrl('http://127.0.0.1:6969')).toBe(false);
    expect(isSafeExternalUrl('http://127.1.2.3/')).toBe(false);
    expect(isSafeExternalUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeExternalUrl('http://10.0.0.5/internal')).toBe(false);
    expect(isSafeExternalUrl('http://100.64.0.1/cgnat')).toBe(false);
    expect(isSafeExternalUrl('http://172.20.0.1/')).toBe(false);
    expect(isSafeExternalUrl('http://192.168.1.1/')).toBe(false);
    expect(isSafeExternalUrl('http://0.0.0.0/')).toBe(false);
    expect(isSafeExternalUrl('http://2130706433/')).toBe(false);
    expect(isSafeExternalUrl('http://[::1]/')).toBe(false);
    expect(isSafeExternalUrl('http://[fd00::1]/')).toBe(false);
    expect(isSafeExternalUrl('http://[::ffff:10.0.0.5]/')).toBe(false);
    expect(isSafeExternalUrl('http://service.localhost/')).toBe(false);
    expect(isSafeExternalUrl('http://printer.local/')).toBe(false);
    expect(isSafeExternalUrl('https://user:pass@example.com/')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
    expect(isSafeExternalUrl('not a url')).toBe(false);
  });

  test('validates safe submission filenames and payload limits', () => {
    expect(isSafeFilename('solution.py')).toBe(true);
    expect(isSafeFilename('../secret.txt')).toBe(false);
    expect(isSafeFilename('.submiton')).toBe(false);
    expect(isSafeFilename('trailing.')).toBe(false);
    expect(isSafeFilename('CON.txt')).toBe(false);
    expect(validateSubmissionFiles([{ name: 'main.js', content: 'console.log(1)' }])).toBe(true);
    expect(validateSubmissionFiles([{ name: '../bad.js', content: 'x' }])).toBe(false);
    expect(
      validateSubmissionFiles([
        { name: 'a.js', content: 'x' },
        { name: 'a.js', content: 'y' },
      ]),
    ).toBe(false);
    expect(validateSubmissionFiles([])).toBe(false);
  });

  test('validates ISO dates, class arrays, and numeric marks', () => {
    expect(isValidIsoDate('2026-12-31')).toBe(true);
    expect(isValidIsoDate(new Date().toISOString())).toBe(true);
    expect(isValidIsoDate('tomorrow')).toBe(false);
    expect(isValidIsoDate('12/31/2026')).toBe(false);
    expect(isValidIsoDate('2026-13-01')).toBe(false);
    expect(isValidIsoDate(12345)).toBe(false);
    expect(isValidStringArray(['CS101', 'CS204'])).toBe(true);
    expect(isValidStringArray([''])).toBe(false);
    expect(isValidStringArray(['CS101', '   '])).toBe(false);
    expect(isValidStringArray(Array.from({ length: 51 }, (_, i) => `C${i}`))).toBe(false);
    expect(isValidMaxMarks(100)).toBe(true);
    expect(isValidMaxMarks(0)).toBe(false);
    expect(isValidMaxMarks(Number.POSITIVE_INFINITY)).toBe(false);
    expect(isValidMaxMarks(2_000_000)).toBe(false);
    expect(isValidMaxMarks(Number.NaN)).toBe(false);
  });
});

describe('submittr API end-to-end', () => {
  let store: SubmittrStore;
  let handle: (req: Request) => Promise<Response>;

  beforeEach(() => {
    store = new SubmittrStore(':memory:');
    handle = createAppHandler(store, {
      jwtSecret: SECRET,
      accessTtlSeconds: 3600,
      refreshTtlSeconds: 86400,
      corsOrigin: 'http://localhost:5173',
      adminBootstrapToken: 'bootstrap-123',
      enableExec: false,
    });
  });

  afterEach(() => {
    store.close();
  });

  async function req(
    path: string,
    init: {
      method?: string;
      body?: unknown;
      rawBody?: string;
      token?: string;
      headers?: Record<string, string>;
    } = {},
  ) {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.body !== undefined || init.rawBody !== undefined) {
      headers['content-type'] = 'application/json';
    }
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    const res = await handle(
      new Request(`http://localhost${path}`, {
        method: init.method ?? 'GET',
        headers,
        body:
          init.rawBody !== undefined
            ? init.rawBody
            : init.body !== undefined
              ? JSON.stringify(init.body)
              : undefined,
      }),
    );
    const text = await res.text();
    const data = (text ? JSON.parse(text) : {}) as Record<string, unknown>;
    return { status: res.status, data, headers: res.headers };
  }

  async function bootstrapAdmin(): Promise<{ token: string; setCookie: string }> {
    const boot = await req('/auth/bootstrap', {
      method: 'POST',
      body: { username: 'admin', password: 'password123' },
      headers: { 'x-bootstrap-token': 'bootstrap-123' },
    });
    expect(boot.status).toBe(201);
    return {
      token: String(boot.data.token),
      setCookie: boot.headers.get('set-cookie') ?? '',
    };
  }

  test('health, preflight, and unauthenticated routing', async () => {
    const res = await req('/health');
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');

    const preflight = await req('/dbsr/assignments', { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get('access-control-allow-origin')).toBe('http://localhost:5173');
    expect(preflight.headers.get('access-control-allow-methods')).toContain('POST');

    expect((await req('/dbsr/assignments')).status).toBe(401);
    const admin = await bootstrapAdmin();
    expect((await req('/does-not-exist', { token: admin.token })).status).toBe(404);
  });

  test('bootstrap is one-time and atomic under concurrency', async () => {
    const results = await Promise.all([
      req('/auth/bootstrap', {
        method: 'POST',
        body: { username: 'admin1', password: 'password123' },
        headers: { 'x-bootstrap-token': 'bootstrap-123' },
      }),
      req('/auth/bootstrap', {
        method: 'POST',
        body: { username: 'admin2', password: 'password123' },
        headers: { 'x-bootstrap-token': 'bootstrap-123' },
      }),
    ]);
    const statuses = results.map((r) => r.status).sort();
    expect(statuses).toEqual([201, 409]);
    expect(store.countUsers()).toBe(1);
  });

  test('auth cookie refresh rotation, logout, and malformed cookies', async () => {
    const boot = await bootstrapAdmin();
    expect(boot.setCookie).toBe('');

    const login = await req('/auth/login', {
      method: 'POST',
      body: { username: 'admin', password: 'password123' },
    });
    expect(login.status).toBe(200);
    const firstCookie = login.headers.get('set-cookie') ?? '';
    expect(firstCookie).toContain('HttpOnly');
    expect(firstCookie).toContain('SameSite=Strict');
    expect(firstCookie).toContain('Path=/auth');
    const firstValue = firstCookie.split(';')[0] ?? '';
    expect(firstValue.startsWith('refreshToken=')).toBe(true);

    const refresh = await req('/auth/refresh', {
      method: 'POST',
      headers: { cookie: firstValue },
    });
    expect(refresh.status).toBe(200);
    const secondCookie = refresh.headers.get('set-cookie') ?? '';
    const secondValue = secondCookie.split(';')[0] ?? '';
    expect(secondValue).not.toBe(firstValue);
    expect(typeof refresh.data.token).toBe('string');

    // Rotated token invalidates the old refresh token.
    expect(
      (await req('/auth/refresh', { method: 'POST', headers: { cookie: firstValue } })).status,
    ).toBe(401);
    expect(
      (await req('/auth/refresh', { method: 'POST', headers: { cookie: secondValue } })).status,
    ).toBe(200);

    const logout = await req('/auth/logout', {
      method: 'POST',
      headers: { cookie: secondValue },
    });
    expect(logout.status).toBe(200);
    expect(logout.headers.get('set-cookie')).toContain('Max-Age=0');
    expect(
      (await req('/auth/refresh', { method: 'POST', headers: { cookie: secondValue } })).status,
    ).toBe(401);

    expect(
      (await req('/auth/refresh', { method: 'POST', headers: { cookie: 'refreshToken=%E0%A4%A' } }))
        .status,
    ).toBe(401);
    expect(
      (await req('/auth/refresh', { method: 'POST', headers: { cookie: 'refreshToken=unknown-id' } }))
        .status,
    ).toBe(401);
  });

  test('rejects oversized JSON bodies early', async () => {
    const admin = await bootstrapAdmin();
    const oversized = await req('/dbsr/assignments', {
      method: 'POST',
      token: admin.token,
      headers: { 'content-length': String(6 * 1024 * 1024) },
      rawBody: '{}',
    });
    expect(oversized.status).toBe(413);
  });

  test('full bootstrap, RBAC, assignment, submission, and grading flow', async () => {
    const badBoot = await req('/auth/bootstrap', {
      method: 'POST',
      body: { username: 'admin', password: 'password123' },
      headers: { 'x-bootstrap-token': 'wrong' },
    });
    expect(badBoot.status).toBe(403);

    const { token: adminToken } = await bootstrapAdmin();

    const duplicateBootstrap = await req('/auth/bootstrap', {
      method: 'POST',
      body: { username: 'other', password: 'password123' },
      headers: { 'x-bootstrap-token': 'bootstrap-123' },
    });
    expect(duplicateBootstrap.status).toBe(409);

    const teacherReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'prof1', password: 'password123', role: 'teacher', classes: ['CS101'] },
    });
    expect(teacherReg.status).toBe(201);

    const duplicateReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'prof1', password: 'password123', role: 'teacher' },
    });
    expect(duplicateReg.status).toBe(409);

    const badClassesReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'prof2', password: 'password123', role: 'teacher', classes: [''] },
    });
    expect(badClassesReg.status).toBe(400);

    const studentReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'stud1', password: 'password123', role: 'student', classes: ['CS101'] },
    });
    expect(studentReg.status).toBe(201);
    const studentId = String((studentReg.data.user as { id: string }).id);

    const teacherLogin = await req('/auth/login', {
      method: 'POST',
      body: { username: 'prof1', password: 'password123' },
    });
    expect(teacherLogin.status).toBe(200);
    const teacherToken = String(teacherLogin.data.token);

    const studentLogin = await req('/auth/login', {
      method: 'POST',
      body: { username: 'stud1', password: 'password123' },
    });
    expect(studentLogin.status).toBe(200);
    const studentToken = String(studentLogin.data.token);

    expect(
      (
        await req('/auth/login', {
          method: 'POST',
          body: { username: 'stud1', password: 'wrong-password' },
        })
      ).status,
    ).toBe(401);
    expect(
      (
        await req('/auth/login', {
          method: 'POST',
          body: { username: 'nobody', password: 'password123' },
        })
      ).status,
    ).toBe(401);

    // Non-admin cannot register users.
    expect(
      (
        await req('/auth/register', {
          method: 'POST',
          token: teacherToken,
          body: { username: 'hacker', password: 'password123', role: 'student' },
        })
      ).status,
    ).toBe(403);

    // Student cannot create assignment.
    const denied = await req('/dbsr/assignments', {
      method: 'POST',
      token: studentToken,
      body: {
        title: 'Hack',
        description: 'No',
        classes: ['CS101'],
        maxMarks: 100,
        deadline: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(denied.status).toBe(403);

    // Invalid assignment payloads.
    for (const bad of [
      { title: 'A', description: 'x', classes: ['CS101'], maxMarks: 100, deadline: 'tomorrow' },
      { title: 'Valid', description: 'x', classes: ['CS101'], maxMarks: 0.4, deadline: '2030-01-01' },
      {
        title: 'Valid',
        description: 'x',
        classes: ['CS101'],
        maxMarks: 2_000_000,
        deadline: '2030-01-01',
      },
      {
        title: 'Valid',
        description: 'x'.repeat(10_001),
        classes: ['CS101'],
        maxMarks: 100,
        deadline: '2030-01-01',
      },
    ]) {
      expect(
        (
          await req('/dbsr/assignments', {
            method: 'POST',
            token: teacherToken,
            body: bad,
          })
        ).status,
      ).toBe(400);
    }

    // Teacher creates assignment.
    const created = await req('/dbsr/assignments', {
      method: 'POST',
      token: teacherToken,
      body: {
        title: 'Lab 1',
        description: 'Solve fizzbuzz',
        classes: ['CS101'],
        maxMarks: 100,
        deadline: new Date(Date.now() + 86_400_000).toISOString(),
      },
    });
    expect(created.status).toBe(201);
    const assignmentId = String((created.data.assignment as { id: string }).id);

    // Student submits solution.
    const sub = await req(`/dbsr/assignments/${assignmentId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { files: [{ name: 'main.js', content: 'console.log("ok")' }] },
    });
    expect(sub.status).toBe(201);

    // Teacher grade bounds and unknown submission.
    expect(
      (
        await req(`/dbsr/assignments/${assignmentId}/submissions/${studentId}/grade`, {
          method: 'POST',
          token: teacherToken,
          body: { grade: 101 },
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await req(`/dbsr/assignments/${assignmentId}/submissions/missing/grade`, {
          method: 'POST',
          token: teacherToken,
          body: { grade: 50 },
        })
      ).status,
    ).toBe(404);

    // Teacher grades submission.
    const graded = await req(`/dbsr/assignments/${assignmentId}/submissions/${studentId}/grade`, {
      method: 'POST',
      token: teacherToken,
      body: { grade: 95, feedback: 'Clean solution' },
    });
    expect(graded.status).toBe(200);

    // Student views own graded submission.
    const own = await req(`/dbsr/assignments/${assignmentId}/submissions`, {
      token: studentToken,
    });
    const subs = own.data.submissions as { grade: number; feedback: string }[];
    expect(subs[0]?.grade).toBe(95);
    expect(subs[0]?.feedback).toBe('Clean solution');

    // Resubmission clears the previous grade/feedback consistently.
    const resub = await req(`/dbsr/assignments/${assignmentId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { files: [{ name: 'main.js', content: 'console.log("v2")' }] },
    });
    expect(resub.status).toBe(201);
    expect((resub.data.submission as { grade: number | null }).grade).toBeNull();
    const afterResub = store.getSubmission(assignmentId, studentId);
    expect(afterResub?.grade).toBeNull();
    expect(afterResub?.feedback).toBeNull();

    // Update classes RBAC.
    expect(
      (
        await req('/dbsr/users/classes', {
          method: 'PATCH',
          token: studentToken,
          body: { userId: studentId, classes: ['CS204'] },
        })
      ).status,
    ).toBe(403);
    expect(
      (
        await req('/dbsr/users/classes', {
          method: 'PATCH',
          token: teacherToken,
          body: { userId: studentId, classes: ['CS204'] },
        })
      ).status,
    ).toBe(200);
    expect(
      (
        await req('/dbsr/users/classes', {
          method: 'PATCH',
          token: teacherToken,
          body: { userId: 'missing-user', classes: ['CS204'] },
        })
      ).status,
    ).toBe(404);

    // Exec endpoint respects disabled flag.
    const execRes = await req('/exec/execute', {
      method: 'POST',
      token: studentToken,
      body: { language: 'javascript', code: 'console.log(1)' },
    });
    expect(execRes.status).toBe(503);

    const runtimes = await req('/exec/runtimes', { token: studentToken });
    expect(runtimes.status).toBe(200);
    expect(runtimes.data.enabled).toBe(false);
  });

  test('rejects submissions after the deadline', async () => {
    const { token: adminToken } = await bootstrapAdmin();
    await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'stud2', password: 'password123', role: 'student', classes: [] },
    });
    const studentToken = String(
      (
        await req('/auth/login', {
          method: 'POST',
          body: { username: 'stud2', password: 'password123' },
        })
      ).data.token,
    );
    const created = await req('/dbsr/assignments', {
      method: 'POST',
      token: adminToken,
      body: {
        title: 'Past Due',
        description: 'closed',
        classes: ['CS101'],
        maxMarks: 10,
        deadline: new Date(Date.now() - 1000).toISOString(),
      },
    });
    const assignmentId = String((created.data.assignment as { id: string }).id);
    const sub = await req(`/dbsr/assignments/${assignmentId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { files: [{ name: 'main.js', content: 'x' }] },
    });
    expect(sub.status).toBe(400);
  });
});

describe('snippet executor', () => {
  test('resolves runtime aliases and rejects unknown ones', () => {
    expect(resolveRuntime('js')?.language).toBe('javascript');
    expect(resolveRuntime(' TS ')?.language).toBe('typescript');
    expect(resolveRuntime('py')?.language).toBe('python');
    expect(resolveRuntime('ruby')).toBeNull();
  });

  test('enforces disabled flag, stdin size, and unsupported runtimes', async () => {
    await expect(
      executeSnippet({ language: 'javascript', code: '1' }, false),
    ).rejects.toThrow('disabled');
    await expect(
      executeSnippet({ language: 'ruby', code: '1' }, true),
    ).rejects.toThrow('Unsupported');
    await expect(
      executeSnippet(
        { language: 'javascript', code: '1', stdin: 'x'.repeat(MAX_STDIN_BYTES + 1) },
        true,
      ),
    ).rejects.toThrow('stdin exceeds');
  });

  test('executes javascript in an isolated temp cwd that is cleaned up', async () => {
    const res = await executeSnippet(
      {
        language: 'javascript',
        code:
          "const fs = require('node:fs'); fs.writeFileSync('marker.txt', 'x'); console.log(process.cwd());",
      },
      true,
    );
    expect(res.exitCode).toBe(0);
    expect(res.timedOut).toBe(false);
    const cwd = res.stdout.trim();
    expect(cwd).toContain('submittr-exec-');
    expect(existsSync(cwd)).toBe(false);
  });

  test('captures stdin and terminates timed out snippets', async () => {
    const echoed = await executeSnippet(
      {
        language: 'javascript',
        code: 'console.log((await Bun.stdin.text()).trim())',
        stdin: 'hello-stdin',
      },
      true,
    );
    expect(echoed.exitCode).toBe(0);
    expect(echoed.stdout.trim()).toBe('hello-stdin');

    const timedOut = await executeSnippet(
      { language: 'javascript', code: 'setInterval(() => {}, 1000);', timeoutMs: 100 },
      true,
    );
    expect(timedOut.timedOut).toBe(true);
    expect(timedOut.exitCode).toBe(124);
    expect(timedOut.stderr).toContain('timed out');
    expect(timedOut.durationMs).toBeLessThan(3000);
  });

  test('caps excessive output instead of buffering it all', async () => {
    const res = await executeSnippet(
      { language: 'javascript', code: 'console.log("x".repeat(200000))' },
      true,
    );
    expect(res.timedOut).toBe(false);
    expect(res.stdout).toContain('[truncated]');
    expect(Buffer.byteLength(res.stdout, 'utf8')).toBeLessThan(MAX_OUTPUT_BYTES + 64);
  });

  test('supports python runtime when available', async () => {
    if (!Bun.which('python3')) return;
    const res = await executeSnippet(
      { language: 'python', code: 'import sys; print(sys.stdin.read().strip().upper())', stdin: 'abc' },
      true,
    );
    expect(res.exitCode).toBe(0);
    expect(res.stdout.trim()).toBe('ABC');
  });
});
