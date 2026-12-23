import { createAppHandler } from './app';
import { SubmittrStore } from './db';

function parseBoundedInt(name: string, fallback: number, min: number, max: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === '') return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new Error(`${name} must be an integer between ${min} and ${max}, got '${raw}'`);
  }
  return value;
}

const port = parseBoundedInt('PORT', 6969, 0, 65535);
const dbPath = process.env.SUBMITTR_DB_PATH ?? './data/submittr.db';
const jwtSecret = process.env.SUBMITTR_JWT_SECRET ?? crypto.randomUUID() + crypto.randomUUID();

if (!process.env.SUBMITTR_JWT_SECRET) {
  console.warn('WARN: SUBMITTR_JWT_SECRET not set; using ephemeral secret for this session.');
} else if (jwtSecret.length < 32) {
  console.warn('WARN: SUBMITTR_JWT_SECRET is shorter than 32 characters.');
}

const store = new SubmittrStore(dbPath);
const handler = createAppHandler(store, {
  jwtSecret,
  accessTtlSeconds: parseBoundedInt('SUBMITTR_ACCESS_TTL', 3600, 60, 7 * 24 * 3600),
  refreshTtlSeconds: parseBoundedInt(
    'SUBMITTR_REFRESH_TTL',
    7 * 24 * 3600,
    60,
    365 * 24 * 3600,
  ),
  corsOrigin: process.env.SUBMITTR_CORS_ORIGIN ?? 'http://localhost:5173',
  adminBootstrapToken: process.env.SUBMITTR_ADMIN_BOOTSTRAP_TOKEN ?? '',
  enableExec: process.env.SUBMITTR_ENABLE_EXEC === 'true',
  secureCookies: process.env.SUBMITTR_SECURE_COOKIES === 'true',
});

const server = Bun.serve({
  port,
  fetch: handler,
});

console.log(`submittr API listening on http://localhost:${server.port}`);

function shutdown(signal: string): void {
  console.log(`received ${signal}, shutting down`);
  server.stop(true);
  store.close();
  process.exit(0);
}

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
