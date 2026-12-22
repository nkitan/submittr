import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import { signJwt, verifyJwt } from '../../core/src/crypto';
import { isSafeExternalUrl } from '../../core/src/url';
import { isSafeFilename, validateSubmissionFiles } from '../../core/src/validation';
import { createAppHandler } from '../src/app';
import { SubmittrStore } from '../src/db';

const SECRET = 'unit-test-secret-key-at-least-32-chars';

describe('core helpers', () => {
  test('signs and verifies HS256 JWT tokens', async () => {
    const token = await signJwt({ sub: 'u1', username: 'alice', role: 'teacher' }, SECRET, 60, 100);
    const ok = await verifyJwt(token, SECRET, 120);
    expect(ok?.username).toBe('alice');
    expect(await verifyJwt(token, 'wrong-secret', 120)).toBeNull();
    expect(await verifyJwt(token, SECRET, 200)).toBeNull();
  });

  test('blocks SSRF internal URLs', () => {
    expect(isSafeExternalUrl('https://example.com/file.txt')).toBe(true);
    expect(isSafeExternalUrl('http://127.0.0.1:6969')).toBe(false);
    expect(isSafeExternalUrl('http://169.254.169.254/latest/meta-data')).toBe(false);
    expect(isSafeExternalUrl('http://10.0.0.5/internal')).toBe(false);
    expect(isSafeExternalUrl('file:///etc/passwd')).toBe(false);
  });

  test('validates safe submission filenames', () => {
    expect(isSafeFilename('solution.py')).toBe(true);
    expect(isSafeFilename('../secret.txt')).toBe(false);
    expect(isSafeFilename('.submiton')).toBe(false);
    expect(validateSubmissionFiles([{ name: 'main.js', content: 'console.log(1)' }])).toBe(true);
    expect(validateSubmissionFiles([{ name: '../bad.js', content: 'x' }])).toBe(false);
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
    init: { method?: string; body?: unknown; token?: string; headers?: Record<string, string> } = {},
  ) {
    const headers: Record<string, string> = { ...(init.headers ?? {}) };
    if (init.body !== undefined) headers['content-type'] = 'application/json';
    if (init.token) headers.authorization = `Bearer ${init.token}`;
    const res = await handle(
      new Request(`http://localhost${path}`, {
        method: init.method ?? 'GET',
        headers,
        body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      }),
    );
    return { status: res.status, data: (await res.json()) as Record<string, unknown> };
  }

  test('health endpoint reports status', async () => {
    const res = await req('/health');
    expect(res.status).toBe(200);
    expect(res.data.status).toBe('ok');
  });

  test('full bootstrap, RBAC, assignment, submission, and grading flow', async () => {
    // Reject wrong bootstrap token
    const badBoot = await req('/auth/bootstrap', {
      method: 'POST',
      body: { username: 'admin', password: 'password123' },
      headers: { 'x-bootstrap-token': 'wrong' },
    });
    expect(badBoot.status).toBe(403);

    // Bootstrap admin
    const boot = await req('/auth/bootstrap', {
      method: 'POST',
      body: { username: 'admin', password: 'password123' },
      headers: { 'x-bootstrap-token': 'bootstrap-123' },
    });
    expect(boot.status).toBe(201);
    const adminToken = String(boot.data.token);

    // Register teacher & student
    const teacherReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'prof1', password: 'password123', role: 'teacher', classes: ['CS101'] },
    });
    expect(teacherReg.status).toBe(201);

    const studentReg = await req('/auth/register', {
      method: 'POST',
      token: adminToken,
      body: { username: 'stud1', password: 'password123', role: 'student', classes: ['CS101'] },
    });
    expect(studentReg.status).toBe(201);
    const studentId = String((studentReg.data.user as { id: string }).id);

    // Login teacher & student
    const teacherToken = String(
      (await req('/auth/login', { method: 'POST', body: { username: 'prof1', password: 'password123' } })).data.token,
    );
    const studentToken = String(
      (await req('/auth/login', { method: 'POST', body: { username: 'stud1', password: 'password123' } })).data.token,
    );

    // Student cannot create assignment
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

    // Teacher creates assignment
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

    // Student submits solution
    const sub = await req(`/dbsr/assignments/${assignmentId}/submit`, {
      method: 'POST',
      token: studentToken,
      body: { files: [{ name: 'main.js', content: 'console.log("ok")' }] },
    });
    expect(sub.status).toBe(201);

    // Teacher grades submission
    const graded = await req(`/dbsr/assignments/${assignmentId}/submissions/${studentId}/grade`, {
      method: 'POST',
      token: teacherToken,
      body: { grade: 95, feedback: 'Clean solution' },
    });
    expect(graded.status).toBe(200);

    // Student views own graded submission
    const own = await req(`/dbsr/assignments/${assignmentId}/submissions`, { token: studentToken });
    const subs = own.data.submissions as { grade: number; feedback: string }[];
    expect(subs[0]?.grade).toBe(95);
    expect(subs[0]?.feedback).toBe('Clean solution');

    // Exec endpoint respects disabled flag
    const execRes = await req('/exec/execute', {
      method: 'POST',
      token: studentToken,
      body: { language: 'javascript', code: 'console.log(1)' },
    });
    expect(execRes.status).toBe(503);
  });
});
