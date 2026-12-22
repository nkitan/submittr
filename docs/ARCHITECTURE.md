---
title: submittr Architecture
description: Package layout, persistence model, and security boundaries for submittr 2.0.
status: accepted
owner: nkitan
updated: 2026-12-22
tags: [architecture, backend, bun, sqlite]
source_of_truth_for: backend-architecture
---

# Architecture

submittr consolidates the legacy Express microservices (`authenticatr`, `databasr`, `executr`) into a single typed Bun server with a pure domain core.

## Layers

- **`packages/core/src/`**: Pure JWT (`HS256` Web Crypto), argon2id password hashing, input/filename validation, and SSRF URL filtering.
- **`packages/server/src/db.ts`**: SQLite (`bun:sqlite`) store using WAL mode, foreign keys, and parameterized queries.
- **`packages/server/src/executor.ts`**: Allowlisted runtime runner with strict timeout and output truncation.
- **`packages/server/src/app.ts`**: Request router enforcing authentication, RBAC, CORS, and security headers.
