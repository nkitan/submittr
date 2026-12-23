# submittr

Unified assignment management and code execution backend built with **Bun**, **TypeScript**, and **SQLite (`bun:sqlite` WAL mode)**.

## Features

- **Auth (`/auth/*`)**: One-time bootstrap admin, argon2id password hashing, HS256 JWT access tokens, revocable refresh tokens in SQLite, strict RBAC (`admin`, `teacher`, `student`)
- **Assignments & Submissions (`/dbsr/*`)**: Create/list assignments, enforce deadlines, validate safe filenames, upsert student submissions, teacher grading with feedback
- **Code Execution (`/exec/*`)**: Runtime listing and timeout-bounded snippet execution (`javascript`, `typescript`, `python`), gated behind `SUBMITTR_ENABLE_EXEC=true`
- **Security**: Zero hardcoded secrets, parameterized SQL queries, SSRF URL validator, safe filename enforcement, no `curl` subprocesses

## Quick Start

Requires [Bun](https://bun.sh/) >= 1.2.

```bash
bun install
SUBMITTR_JWT_SECRET="$(openssl rand -hex 32)" bun run dev
```

Or with Docker Compose:

```bash
SUBMITTR_JWT_SECRET="$(openssl rand -hex 32)" docker compose up --build
```

## Commands

```bash
bun run dev        # Watch mode API server on :6969
bun run typecheck  # Strict TypeScript check
bun test           # Run core + end-to-end API tests
bun run verify     # Validate layout, docs frontmatter, scripts, links
```

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` | `6969` | Listen port (`0` picks an ephemeral port) |
| `SUBMITTR_DB_PATH` | `./data/submittr.db` | SQLite database path |
| `SUBMITTR_JWT_SECRET` | ephemeral random | HS256 signing key; set a stable 32+ char secret in production |
| `SUBMITTR_ACCESS_TTL` | `3600` | Access token lifetime in seconds |
| `SUBMITTR_REFRESH_TTL` | `604800` | Refresh token/cookie lifetime in seconds |
| `SUBMITTR_CORS_ORIGIN` | `http://localhost:5173` | Allowed browser origin |
| `SUBMITTR_ADMIN_BOOTSTRAP_TOKEN` | empty | Required `x-bootstrap-token` for first admin creation |
| `SUBMITTR_ENABLE_EXEC` | `false` | Enables `/exec/execute` (use only in an isolated container) |
| `SUBMITTR_SECURE_COOKIES` | `false` | Adds `Secure` to refresh cookies (enable behind HTTPS) |

## Docs

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)
- [docs/API.md](docs/API.md)
- [docs/CONTRIBUTING.md](docs/CONTRIBUTING.md)

## License

MIT — see [LICENSE](LICENSE).
