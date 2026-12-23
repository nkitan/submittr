#!/usr/bin/env bash
set -euo pipefail

ROOT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
ERRORS=0

fail() {
  printf 'ERROR: %s\n' "$1" >&2
  ERRORS=$((ERRORS + 1))
}

for entry in "$ROOT_DIR"/*; do
  name="$(basename "$entry")"
  case "$name" in
    AGENTS.md|README.md|LICENSE|Dockerfile|docker-compose.yml|package.json|bun.lock|bun.lockb|tsconfig.json|packages|docs|scripts|node_modules|data|dist) ;;
    # Local-only, gitignored leftovers from the pre-2.0 services.
    auth.env|authenticatr|databasr) ;;
    *) fail "Unexpected root entry: $name" ;;
  esac
done

shopt -s nullglob
SCRIPTS=("$ROOT_DIR"/scripts/*.sh)
for script in "${SCRIPTS[@]}"; do
  [ -x "$script" ] || fail "${script#"$ROOT_DIR"/} is not executable"
  bash -n "$script" || fail "${script#"$ROOT_DIR"/} failed bash -n"
done

REQUIRED_KEYS=(title description status owner updated tags source_of_truth_for)
for doc in "$ROOT_DIR"/docs/*.md; do
  rel="${doc#"$ROOT_DIR"/}"
  [ "$(head -n 1 "$doc")" = "---" ] || { fail "$rel missing YAML frontmatter"; continue; }
  fm="$(awk 'NR==1{next} /^---$/{exit} {print}' "$doc")"
  for key in "${REQUIRED_KEYS[@]}"; do
    printf '%s\n' "$fm" | grep -qE "^${key}:[[:space:]]*.+" || fail "$rel missing key: $key"
  done
done

AGENTS_LINES="$(wc -l < "$ROOT_DIR/AGENTS.md")"
[ "$AGENTS_LINES" -le 150 ] || fail "AGENTS.md exceeds 150 lines ($AGENTS_LINES)"

if [ "$ERRORS" -gt 0 ]; then
  printf 'Verification failed with %d error(s).\n' "$ERRORS" >&2
  exit 1
fi

printf 'OK: verified submittr layout, docs, and scripts (AGENTS.md: %d lines).\n' "$AGENTS_LINES"
