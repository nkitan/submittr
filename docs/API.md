---
title: submittr API Reference
description: HTTP endpoint contract for /auth, /dbsr, and /exec routes.
status: accepted
owner: nkitan
updated: 2026-12-23
tags: [api, http, auth, assignments]
source_of_truth_for: api-contract
---

# API Reference

All endpoints accept and return JSON. Protected endpoints require `Authorization: Bearer <token>`. JSON request bodies are capped at 5 MB; submission files are limited to 20 files, 120-character safe filenames (no paths, duplicates, dotfiles, or Windows reserved names), 200 KB per file, and 1 MB total.

## Health

- `GET /health` — Service status and `execEnabled` flag.

## Authentication (`/auth`)

- `POST /auth/bootstrap` — One-time admin creation when zero users exist (transactional; checks `x-bootstrap-token` when configured).
- `POST /auth/login` — Returns `{ user, token, expiresIn }` and sets a `HttpOnly; SameSite=Strict; Path=/auth` refresh cookie. Add `SUBMITTR_SECURE_COOKIES=true` behind HTTPS.
- `POST /auth/refresh` — Exchanges a valid refresh cookie for a fresh access token and a rotated refresh cookie. Old refresh tokens become invalid immediately.
- `POST /auth/logout` — Revokes the refresh token and clears the cookie.
- `POST /auth/register` — Admin-only user creation (`admin`, `teacher`, `student`).
- `GET /auth/verify` — Validates bearer token and returns current user.

## Data (`/dbsr`)

- `GET /dbsr/users?role=student|teacher|admin` — Teacher/admin user listing.
- `PATCH /dbsr/users/classes` — Update user class assignments (`classes` max 50 entries, 64 chars each).
- `GET /dbsr/assignments` — List all assignments.
- `POST /dbsr/assignments` — Create assignment (teacher/admin); validates ISO-8601 deadline, positive finite max marks, title/description lengths, and classes.
- `GET /dbsr/assignments/:id` — Fetch single assignment.
- `POST /dbsr/assignments/:id/submit` — Submit safe files before deadline (student). Resubmitting replaces files and clears any previous grade/feedback.
- `GET /dbsr/assignments/:id/submissions` — Own submission (student) or all submissions (teacher/admin).
- `POST /dbsr/assignments/:id/submissions/:studentId/grade` — Grade submission with optional feedback capped at 2000 chars (teacher/admin).

## Execution (`/exec`)

- `GET /exec/runtimes` — List supported runtimes and enabled flag.
- `POST /exec/execute` — Execute snippet (returns `503` unless `SUBMITTR_ENABLE_EXEC=true`). Code is capped at 100 KB, stdin at 64 KB, stdout/stderr at 64 KB each, and execution at 10 seconds. Snippets run in a temporary working directory with a minimal environment.
