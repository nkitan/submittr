---
title: Contributing to submittr
description: Setup, verification, and commit guidelines for submittr.
status: accepted
owner: nkitan
updated: 2026-12-22
tags: [contributing, workflow]
source_of_truth_for: contributor-workflow
---

# Contributing

Use `bun` for development, typechecking, and tests.

```bash
bun install
bun run typecheck
bun test
bun run verify
```

Follow Conventional Commits (`<= 50` chars, imperative mood, no trailing period, no AI `Co-authored-by` trailers).
