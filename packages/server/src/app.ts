import {
  hashPassword,
  signJwt,
  verifyJwt,
  verifyPassword,
} from '../../core/src/crypto';
import type { AuthTokenPayload } from '../../core/src/types';
import {
  LIMITS,
  isValidAssignmentTitle,
  isValidDescription,
  isValidGrade,
  isValidIsoDate,
  isValidMaxMarks,
  isValidPassword,
  isValidRole,
  isValidStringArray,
  isValidUsername,
  validateSubmissionFiles,
} from '../../core/src/validation';
import type { SubmittrStore } from './db';
import { executeSnippet, MAX_STDIN_BYTES, SUPPORTED_RUNTIMES } from './executor';

export interface ServerConfig {
  readonly jwtSecret: string;
  readonly accessTtlSeconds: number;
  readonly refreshTtlSeconds: number;
  readonly corsOrigin: string;
  readonly adminBootstrapToken: string;
  readonly enableExec: boolean;
  readonly secureCookies?: boolean;
}

const MAX_JSON_BYTES = 5 * 1024 * 1024;

class HttpError extends Error {
  readonly status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function corsHeaders(corsOrigin: string): Record<string, string> {
  const headers: Record<string, string> = {
    'access-control-allow-origin': corsOrigin,
    'access-control-allow-headers': 'content-type, authorization, x-bootstrap-token',
    'access-control-allow-methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'x-content-type-options': 'nosniff',
  };
  if (corsOrigin !== '*') {
    headers['access-control-allow-credentials'] = 'true';
  }
  return headers;
}

function jsonResponse(
  data: unknown,
  status: number,
  corsOrigin: string,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      ...corsHeaders(corsOrigin),
      ...extraHeaders,
    },
  });
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.get('authorization');
  if (!auth || !auth.toLowerCase().startsWith('bearer ')) return null;
  const token = auth.slice(7).trim();
  return token.length > 0 ? token : null;
}

function extractCookie(req: Request, cookieName: string): string | null {
  const rawCookie = req.headers.get('cookie');
  if (!rawCookie) return null;
  for (const part of rawCookie.split(';')) {
    const [rawKey, ...rest] = part.trim().split('=');
    if (rawKey !== cookieName) continue;
    const rawValue = rest.join('=');
    try {
      const decoded = decodeURIComponent(rawValue);
      return decoded.length > 0 ? decoded : null;
    } catch {
      return null;
    }
  }
  return null;
}

function refreshCookie(token: string, maxAgeSeconds: number, secure: boolean): string {
  const maxAge = Math.max(0, Math.floor(maxAgeSeconds));
  return `refreshToken=${token}; HttpOnly; SameSite=Strict; Path=/auth; Max-Age=${maxAge}${
    secure ? '; Secure' : ''
  }`;
}

async function readJson(req: Request): Promise<Record<string, unknown> | null> {
  const contentLength = req.headers.get('content-length');
  if (contentLength) {
    const declared = Number(contentLength);
    if (Number.isFinite(declared) && declared > MAX_JSON_BYTES) {
      throw new HttpError(413, 'request body too large');
    }
  }
  let text: string;
  try {
    text = await req.text();
  } catch {
    return null;
  }
  if (Buffer.byteLength(text, 'utf8') > MAX_JSON_BYTES) {
    throw new HttpError(413, 'request body too large');
  }
  if (!text.trim()) return null;
  try {
    const parsed: unknown = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function isUniqueConstraintError(error: unknown): boolean {
  return error instanceof Error && /unique constraint/i.test(error.message);
}

export function createAppHandler(store: SubmittrStore, config: ServerConfig) {
  const secureCookies = config.secureCookies === true;
  const ok = (data: unknown, status = 200, headers?: Record<string, string>) =>
    jsonResponse(data, status, config.corsOrigin, headers);
  const err = (message: string, status: number) =>
    jsonResponse({ error: message }, status, config.corsOrigin);

  let dummyHashPromise: Promise<string> | null = null;
  const getDummyHash = (): Promise<string> =>
    (dummyHashPromise ??= hashPassword('submittr-invalid-login-placeholder'));

  async function requireAuth(req: Request): Promise<AuthTokenPayload | null> {
    const token = extractBearer(req);
    if (!token) return null;
    return verifyJwt(token, config.jwtSecret);
  }

  async function route(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { pathname } = url;
    const method = req.method.toUpperCase();

    if (method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: corsHeaders(config.corsOrigin) });
    }

    if (pathname === '/health' && method === 'GET') {
      return ok({ status: 'ok', execEnabled: config.enableExec });
    }

    // AUTH ROUTES
    if (pathname === '/auth/bootstrap' && method === 'POST') {
      if (store.countUsers() > 0) {
        return err('admin already bootstrapped', 409);
      }
      if (config.adminBootstrapToken.length > 0) {
        const provided = req.headers.get('x-bootstrap-token') ?? '';
        if (provided !== config.adminBootstrapToken) {
          return err('invalid bootstrap token', 403);
        }
      }
      const body = await readJson(req);
      if (!body || !isValidUsername(body.username) || !isValidPassword(body.password)) {
        return err('invalid username or password (min 8 chars)', 400);
      }
      const hash = await hashPassword(body.password);
      const user = store.bootstrapAdmin(body.username, hash);
      if (!user) {
        return err('admin already bootstrapped', 409);
      }
      const accessToken = await signJwt(
        { sub: user.id, username: user.username, role: user.role },
        config.jwtSecret,
        config.accessTtlSeconds,
      );
      return ok({ user, token: accessToken }, 201);
    }

    if (pathname === '/auth/login' && method === 'POST') {
      const body = await readJson(req);
      if (!body || !isValidUsername(body.username) || typeof body.password !== 'string') {
        return err('username and password are required', 400);
      }
      if (body.password.length > LIMITS.passwordMax) {
        return err('invalid credentials', 401);
      }
      const user = store.findUserByUsername(body.username);
      if (!user) {
        // Burn comparable argon2 work so unknown-user and bad-password timings match.
        await verifyPassword(body.password, await getDummyHash());
        return err('invalid credentials', 401);
      }
      if (!(await verifyPassword(body.password, user.passwordHash))) {
        return err('invalid credentials', 401);
      }

      const accessToken = await signJwt(
        { sub: user.id, username: user.username, role: user.role },
        config.jwtSecret,
        config.accessTtlSeconds,
      );
      const refreshToken = crypto.randomUUID() + crypto.randomUUID();
      const refreshExp = Math.floor(Date.now() / 1000) + config.refreshTtlSeconds;
      store.saveRefreshToken(refreshToken, user.id, refreshExp);

      const safeUser = {
        id: user.id,
        username: user.username,
        role: user.role,
        classes: user.classes,
        createdAt: user.createdAt,
      };
      return ok(
        { user: safeUser, token: accessToken, expiresIn: config.accessTtlSeconds },
        200,
        { 'set-cookie': refreshCookie(refreshToken, config.refreshTtlSeconds, secureCookies) },
      );
    }

    if (pathname === '/auth/refresh' && method === 'POST') {
      const refreshToken = extractCookie(req, 'refreshToken');
      if (!refreshToken) return err('missing refresh token', 401);
      const record = store.getRefreshToken(refreshToken);
      const now = Math.floor(Date.now() / 1000);
      if (!record || record.expiresAt <= now) {
        if (record) store.revokeRefreshToken(refreshToken);
        return err('invalid or expired refresh token', 401);
      }
      const user = store.findUserById(record.userId);
      if (!user) {
        store.revokeRefreshToken(refreshToken);
        return err('user not found', 401);
      }
      const token = await signJwt(
        { sub: user.id, username: user.username, role: user.role },
        config.jwtSecret,
        config.accessTtlSeconds,
      );
      const rotated = crypto.randomUUID() + crypto.randomUUID();
      const rotatedExp = now + config.refreshTtlSeconds;
      store.revokeRefreshToken(refreshToken);
      store.saveRefreshToken(rotated, user.id, rotatedExp);
      return ok(
        { token, user, expiresIn: config.accessTtlSeconds },
        200,
        { 'set-cookie': refreshCookie(rotated, config.refreshTtlSeconds, secureCookies) },
      );
    }

    if (pathname === '/auth/logout' && method === 'POST') {
      const refreshToken = extractCookie(req, 'refreshToken');
      if (refreshToken) store.revokeRefreshToken(refreshToken);
      return ok({ message: 'logged out' }, 200, {
        'set-cookie': refreshCookie('', 0, secureCookies),
      });
    }

    if (pathname === '/auth/register' && method === 'POST') {
      const session = await requireAuth(req);
      if (!session) return err('unauthorized', 401);
      if (session.role !== 'admin') return err('admin role required', 403);

      const body = await readJson(req);
      if (
        !body ||
        !isValidUsername(body.username) ||
        !isValidPassword(body.password) ||
        !isValidRole(body.role)
      ) {
        return err('valid username, password (min 8 chars), and role required', 400);
      }
      const classes = body.classes === undefined ? [] : body.classes;
      if (!isValidStringArray(classes)) {
        return err('classes must be an array of non-empty strings', 400);
      }
      if (store.findUserByUsername(body.username)) {
        return err('username already exists', 409);
      }
      const hash = await hashPassword(body.password);
      try {
        const user = store.createUser(body.username, hash, body.role, classes);
        return ok({ user }, 201);
      } catch (error) {
        if (isUniqueConstraintError(error)) {
          return err('username already exists', 409);
        }
        throw error;
      }
    }

    if (pathname === '/auth/verify' && method === 'GET') {
      const session = await requireAuth(req);
      if (!session) return err('unauthorized', 401);
      const user = store.findUserById(session.sub);
      if (!user) return err('user not found', 401);
      return ok({ valid: true, user });
    }

    // Protected routes below
    const session = await requireAuth(req);
    if (!session) return err('unauthorized', 401);

    // DATABASR ROUTES
    if (pathname === '/dbsr/users' && method === 'GET') {
      if (session.role === 'student') return err('forbidden', 403);
      const roleParam = url.searchParams.get('role');
      const role = isValidRole(roleParam) ? roleParam : 'student';
      return ok({ users: store.listUsersByRole(role) });
    }

    if (pathname === '/dbsr/users/classes' && method === 'PATCH') {
      if (session.role === 'student') return err('forbidden', 403);
      const body = await readJson(req);
      if (
        !body ||
        typeof body.userId !== 'string' ||
        body.userId.length === 0 ||
        body.userId.length > 128 ||
        !isValidStringArray(body.classes)
      ) {
        return err('userId and classes[] are required', 400);
      }
      const updated = store.updateUserClasses(body.userId, body.classes);
      return updated ? ok({ updated: true }) : err('user not found', 404);
    }

    if (pathname === '/dbsr/assignments' && method === 'GET') {
      return ok({ assignments: store.listAssignments() });
    }

    if (pathname === '/dbsr/assignments' && method === 'POST') {
      if (session.role === 'student') return err('teacher or admin role required', 403);
      const body = await readJson(req);
      if (
        !body ||
        !isValidAssignmentTitle(body.title) ||
        !isValidDescription(body.description) ||
        !isValidStringArray(body.classes) ||
        !isValidMaxMarks(body.maxMarks) ||
        !isValidIsoDate(body.deadline) ||
        Math.round(body.maxMarks) < 1
      ) {
        return err('invalid assignment payload', 400);
      }
      const assignment = store.createAssignment({
        title: body.title.trim(),
        description: body.description,
        ownerId: session.sub,
        classes: body.classes,
        maxMarks: Math.round(body.maxMarks),
        deadline: body.deadline,
      });
      return ok({ assignment }, 201);
    }

    const assignmentMatch = pathname.match(/^\/dbsr\/assignments\/([^/]+)$/);
    if (assignmentMatch?.[1] && method === 'GET') {
      const assignment = store.getAssignment(assignmentMatch[1]);
      return assignment ? ok({ assignment }) : err('assignment not found', 404);
    }

    const submitMatch = pathname.match(/^\/dbsr\/assignments\/([^/]+)\/submit$/);
    if (submitMatch?.[1] && method === 'POST') {
      if (session.role !== 'student') return err('student role required to submit', 403);
      const assignment = store.getAssignment(submitMatch[1]);
      if (!assignment) return err('assignment not found', 404);
      const deadlineMs = Date.parse(assignment.deadline);
      if (!Number.isFinite(deadlineMs)) return err('assignment deadline is invalid', 400);
      if (Date.now() > deadlineMs) {
        return err('deadline passed, cannot submit', 400);
      }
      const body = await readJson(req);
      if (!body || !validateSubmissionFiles(body.files)) {
        return err('valid files array (safe filenames and text content) required', 400);
      }
      const submission = store.upsertSubmission(assignment.id, session.sub, body.files);
      return ok({ submission }, 201);
    }

    const submissionsMatch = pathname.match(/^\/dbsr\/assignments\/([^/]+)\/submissions$/);
    if (submissionsMatch?.[1] && method === 'GET') {
      const assignmentId = submissionsMatch[1];
      if (session.role === 'student') {
        const own = store.getSubmission(assignmentId, session.sub);
        return ok({ submissions: own ? [own] : [] });
      }
      return ok({ submissions: store.listSubmissions(assignmentId) });
    }

    const gradeMatch = pathname.match(/^\/dbsr\/assignments\/([^/]+)\/submissions\/([^/]+)\/grade$/);
    if (gradeMatch?.[1] && gradeMatch?.[2] && method === 'POST') {
      if (session.role === 'student') return err('teacher or admin role required', 403);
      const assignment = store.getAssignment(gradeMatch[1]);
      if (!assignment) return err('assignment not found', 404);
      const body = await readJson(req);
      if (!body || !isValidGrade(body.grade, assignment.maxMarks)) {
        return err(`grade must be between 0 and ${assignment.maxMarks}`, 400);
      }
      const feedback =
        typeof body.feedback === 'string'
          ? body.feedback.slice(0, LIMITS.feedbackMax)
          : null;
      const okUpdate = store.gradeSubmission(
        assignment.id,
        gradeMatch[2],
        Math.round(body.grade),
        feedback,
      );
      return okUpdate ? ok({ graded: true }) : err('submission not found', 404);
    }

    // EXECUTR ROUTES
    if (pathname === '/exec/runtimes' && method === 'GET') {
      return ok({ runtimes: SUPPORTED_RUNTIMES, enabled: config.enableExec });
    }

    if (pathname === '/exec/execute' && method === 'POST') {
      const body = await readJson(req);
      if (!body || typeof body.language !== 'string' || typeof body.code !== 'string') {
        return err('language and code strings are required', 400);
      }
      if (body.code.length > 100_000) {
        return err('code exceeds 100KB limit', 413);
      }
      if (body.stdin !== undefined && typeof body.stdin !== 'string') {
        return err('stdin must be a string', 400);
      }
      if (
        typeof body.stdin === 'string' &&
        Buffer.byteLength(body.stdin, 'utf8') > MAX_STDIN_BYTES
      ) {
        return err(`stdin exceeds ${MAX_STDIN_BYTES} byte limit`, 413);
      }
      try {
        const result = await executeSnippet(
          {
            language: body.language,
            code: body.code,
            stdin: typeof body.stdin === 'string' ? body.stdin : undefined,
            timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
          },
          config.enableExec,
        );
        return ok({ result });
      } catch (error) {
        const msg = error instanceof Error ? error.message : 'execution failed';
        const status = msg.includes('disabled') ? 503 : msg.includes('limit') ? 413 : 400;
        return err(msg, status);
      }
    }

    return err('not found', 404);
  }

  return async function handleRequest(req: Request): Promise<Response> {
    try {
      return await route(req);
    } catch (error) {
      if (error instanceof HttpError) return err(error.message, error.status);
      console.error('unhandled request error:', error instanceof Error ? error.message : error);
      return err('internal server error', 500);
    }
  };
}
