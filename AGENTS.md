# AGENTS.md

Operational and engineering standards for submittr.

## 1. Layout & Docs

- Keep only `README.md`, `AGENTS.md`, `LICENSE`, `.gitignore`, `Dockerfile`, `docker-compose.yml`, `package.json`, `bun.lock`, and `tsconfig.json` at root (plus `packages/`, `docs/`, `scripts/`).
- Place all guides and specs in `docs/` with YAML frontmatter (`title`, `description`, `status`, `owner`, `updated`, `tags`, `source_of_truth_for`).
- Keep executable scripts in `scripts/`.

## 2. Toolchain & Commands

Use `bun` exclusively:

- Dev: `bun run dev`
- Start: `bun run start`
- Typecheck: `bun run typecheck`
- Tests: `bun test`
- Verify: `bun run verify`

## 3. Coding & Security Rules

- Keep pure domain logic (JWT, password hashing, validation, SSRF checks) in `packages/core/src/`.
- Strict TypeScript (`strict: true`, `noUnusedLocals`, `noUnusedParameters`, `noUncheckedIndexedAccess`, zero `any`).
- Never commit `.env*`, secrets, SQLite databases, or `node_modules/`.
- Always keep `SUBMITTR_ENABLE_EXEC` disabled by default unless running inside an isolated container.
- Use Conventional Commits (`<= 50` chars, imperative, no AI `Co-authored-by`).
