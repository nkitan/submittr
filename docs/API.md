---
title: submittr API Reference
description: HTTP endpoint contract for /auth, /dbsr, and /exec routes.
status: accepted
owner: nkitan
updated: 2026-12-22
tags: [api, http, auth, assignments]
source_of_truth_for: api-contract
---

# API Reference

All endpoints accept and return JSON. Protected endpoints require `Authorization: Bearer <token>`.

## Health

- `GET /health` — Service status and `execEnabled` flag.

## Authentication (`/auth`)

- `POST /auth/bootstrap` — One-time admin creation when zero users exist (checks `x-bootstrap-token` when configured).
- `POST /auth/login` — Returns `{ user, token, expiresIn }` and sets `HttpOnly` refresh cookie.
- `POST /auth/refresh` — Exchanges valid refresh cookie for a fresh access token.
- `POST /auth/logout` — Revokes refresh token and clears cookie.
- `POST /auth/register` — Admin-only user creation (`admin`, `teacher`, `student`).
- `GET /auth/verify` — Validates bearer token and returns current user.

## Data (`/dbsr`)

- `GET /dbsr/users?role=student|teacher|admin` — Teacher/admin user listing.
- `PATCH /dbsr/users/classes` — Update user class assignments.
- `GET /dbsr/assignments` — List all assignments.
- `POST /dbsr/assignments` — Create assignment (teacher/admin).
- `GET /dbsr/assignments/:id` — Fetch single assignment.
- `POST /dbsr/assignments/:id/submit` — Submit safe files before deadline (student).
- `GET /dbsr/assignments/:id/submissions` — Own submission (student) or all submissions (teacher/admin).
- `POST /dbsr/assignments/:id/submissions/:studentId/grade` — Grade submission with optional feedback (teacher/admin).

## Execution (`/exec`)

- `GET /exec/runtimes` — List supported runtimes and enabled flag.
- `POST /exec/execute` — Execute snippet (returns `503` unless `SUBMITTR_ENABLE_EXEC=true`).
