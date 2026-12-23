---
title: submittr Architecture
description: Package layout, persistence model, and security boundaries for submittr 2.0.
status: accepted
owner: nkitan
updated: 2026-12-23
tags: [architecture, backend, bun, sqlite]
source_of_truth_for: backend-architecture
---

# Architecture

submittr consolidates the legacy Express microservices (`authenticatr`, `databasr`, `executr`) into a single typed Bun server with a pure domain core.

## Layers

- **`packages/core/src/`**: Pure JWT (`HS256` Web Crypto), argon2id password hashing, input/filename validation, and SSRF URL filtering.
- **`packages/server/src/db.ts`**: SQLite (`bun:sqlite`) store using WAL mode, `synchronous=NORMAL`, `busy_timeout`, foreign keys, and parameterized queries. Bootstrap admin creation is transactional.
- **`packages/server/src/executor.ts`**: Allowlisted runtime runner with prompt validation, output/stdin caps, timeout enforcement, and a fresh temporary working directory per execution. This is process-level isolation, not a security sandbox: anyone who can reach `/exec/execute` can still read the host filesystem and use the network unless the server itself runs in a container or VM. Keep `SUBMITTR_ENABLE_EXEC` disabled outside isolated deployments.
- **`packages/server/src/app.ts`**: Request router enforcing authentication, RBAC, CORS, body-size limits, security headers, and uniform error responses.

## Auth model

- Access tokens: 15-minute-or-configured HS256 JWTs validated for header algorithm, signature, claims, and expiry.
- Refresh tokens: opaque random values stored in SQLite, delivered as `HttpOnly; SameSite=Strict; Path=/auth` cookies, rotated on every refresh and revoked on logout or expiry.
- Login performs comparable argon2 work for unknown usernames and wrong passwords to reduce account-enumeration timing leakage.
