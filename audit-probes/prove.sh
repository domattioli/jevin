#!/usr/bin/env bash
# prove.sh <test file> <source file>... : run the new test on development's sources, then on the branch's.
# Needs a clean, committed worktree. Restores the sources from HEAD.
set -u
cd "${ROOT:-.}" || exit 9
[ -z "$(git status --porcelain)" ] || { echo "worktree not clean"; exit 9; }
t=$1
shift
R="node --experimental-strip-types --no-warnings=ExperimentalWarning --test"
git checkout -q origin/development -- "$@"
echo "== BEFORE (development sources)"
$R "$t" 2>&1 | grep -E "^not ok|^ok|^# (tests|pass|fail)|error: '|error: \|" | head -60
git checkout -q HEAD -- "$@"
git status --porcelain
echo "== AFTER (branch)"
$R "$t" 2>&1 | grep -E "^not ok|^ok|^# (tests|pass|fail)"
npm run typecheck >/dev/null 2>&1
echo "typecheck exit $?"
npm test >"${TMPDIR:-/tmp}/prove-full.log" 2>&1
echo "npm test exit $?"
grep -E "^# (tests|pass|fail)" "${TMPDIR:-/tmp}/prove-full.log"
