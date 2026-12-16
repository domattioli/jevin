#!/usr/bin/env bash
# Ask Jev from this Mac: npm run ask:local -- spec.json
# Needs a synced ledger (npm run ledger:sync) and the key in an ignored env file. Never prints the key.
set -euo pipefail
set +x

die() { echo "ask-local: $*" >&2; exit 2; }

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
[ $# -eq 1 ] || die "usage: npm run ask:local -- spec.json"
[ -f "$1" ] || die "spec file not found: $1"
spec="$(cd "$(dirname "$1")" && pwd)/$(basename "$1")"

# Budget cap: plain number, at most 10.
budget="${JEVIN_BUDGET_USD:-10}"
case "$budget" in
  ''|*[!0-9.]*|.*|*.|*.*.*) die "JEVIN_BUDGET_USD must be a plain number, got: $budget" ;;
esac
awk -v v="$budget" 'BEGIN { exit !(v + 0 <= 10) }' || die "JEVIN_BUDGET_USD must be 10 or less, got: $budget"

# Env file: must not be tracked or unignored inside a git repo. Contents are never read here.
env_file="${JEVIN_ENV_FILE:-$HOME/Projects/.env}"
[ -f "$env_file" ] || die "env file not found: $env_file"
env_dir="$(cd "$(dirname "$env_file")" && pwd)"
env_base="$(basename "$env_file")"
if git -C "$env_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  if git -C "$env_dir" ls-files --error-unmatch -- "$env_base" >/dev/null 2>&1; then
    die "env file is tracked by git: $env_file"
  fi
  git -C "$env_dir" check-ignore -q -- "$env_base" || die "env file sits in a git repo and is not gitignored: $env_file"
fi

# Ledger must be synced first.
ledger="$root/.jevin/budget.json"
node --input-type=module -e '
import fs from "node:fs";
let l;
try { l = JSON.parse(fs.readFileSync(process.argv[1], "utf8")); } catch { process.exit(1); }
process.exit(l && l.actions && Number.isFinite(l.actions.spentUsd) ? 0 : 1);
' "$ledger" 2>/dev/null || die "ledger missing, not valid JSON, or never synced ($ledger). Run: npm run ledger:sync"

# Spec must be valid before the key is touched.
(cd "$root" && node --experimental-strip-types --no-warnings=ExperimentalWarning --input-type=module -e '
import fs from "node:fs";
import { validateSpec } from "./src/translate/spec.ts";
validateSpec(JSON.parse(fs.readFileSync(process.argv[1], "utf8")));
' "$spec") >/dev/null 2>&1 || die "spec is not valid: $spec"

helper="${JEVIN_SECRET_HELPER:-$HOME/.claude/skills/use-env-secret/scripts/extract_env_var.sh}"
[ -f "$helper" ] || die "secret helper not found: $helper"

# Get the key. eval hides the exit code, so run the helper first and check.
snippet="$(bash "$helper" --as TYPESAFE_API_KEY JEV_API_KEY "$env_file" 2>/dev/null)" || die "could not read JEV_API_KEY from the env file"
eval "$snippet"
unset snippet
[ -n "${TYPESAFE_API_KEY:-}" ] || die "JEV_API_KEY is empty"
export TYPESAFE_API_KEY

cd "$root"
export JEV_SPEC_FILE="$spec" JEVIN_EVAL_DIR="$root/.jevin" JEVIN_BUDGET_USD="$budget"
set +e
env -u GITHUB_STEP_SUMMARY -u JEV_SPEC \
  node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/ask-jev.ts
rc=$?
set -e
unset TYPESAFE_API_KEY
exit "$rc"
