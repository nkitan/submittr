import { createAppHandler } from './app';
import { SubmittrStore } from './db';

const port = Number(process.env.PORT ?? '6969');
const dbPath = process.env.SUBMITTR_DB_PATH ?? './data/submittr.db';
const jwtSecret =
  process.env.SUBMITTR_JWT_SECRET ??
  crypto.randomUUID() + crypto.randomUUID();

if (!process.env.SUBMITTR_JWT_SECRET) {
  console.warn(
    'WARN: SUBMITTR_JWT_SECRET not set; using ephemeral secret for this session.',
  );
}

const store = new SubmittrStore(dbPath);
const handler = createAppHandler(store, {
  jwtSecret,
  accessTtlSeconds: Number(process.env.SUBMITTR_ACCESS_TTL ?? '3600'),
  refreshTtlSeconds: Number(process.env.SUBMITTR_REFRESH_TTL ?? String(7 * 24 * 3600)),
  corsOrigin: process.env.SUBMITTR_CORS_ORIGIN ?? 'http://localhost:5173',
  adminBootstrapToken: process.env.SUBMITTR_ADMIN_BOOTSTRAP_TOKEN ?? '',
  enableExec: process.env.SUBMITTR_ENABLE_EXEC === 'true',
});

const server = Bun.serve({
  port,
  fetch: handler,
});

console.log(`submittr API listening on http://localhost:${server.port}`);
