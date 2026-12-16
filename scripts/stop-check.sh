#!/usr/bin/env bash
# Hook command for the Stop hook. Reads hook JSON on stdin, runs scripts/stop-check.ts with the Jev key for that one child only.
# Exits 0 with empty stdout on every outcome. Total time limit about 10 seconds (macOS has no `timeout`).
# Skips the key lookup when cwd is not inside a folder listed in JEVIN_STOP_DIRS (colon-separated).
set +e +x
trap 'exit 0' EXIT
exec 2>/dev/null

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)" || exit 0
input="$(cat)"
[ -n "${JEVIN_STOP_DIRS:-}" ] || exit 0

# cwd from the hook JSON. Plain node, no TypeScript, nothing else read.
cwd="$(printf '%s' "$input" | node -e '
let s = ""; process.stdin.on("data", (d) => (s += d)).on("end", () => {
  try { const c = JSON.parse(s).cwd; if (typeof c === "string") process.stdout.write(c); } catch {}
});')"
case "$cwd" in /*) ;; *) exit 0 ;; esac

listed=1
IFS=':' read -r -a dirs <<<"$JEVIN_STOP_DIRS"
for d in "${dirs[@]}"; do
  d="${d%/}"
  case "$d" in /*) ;; *) continue ;; esac
  if [ "$cwd" = "$d" ] || [ "${cwd#"$d"/}" != "$cwd" ]; then listed=0; fi
done
[ "$listed" -eq 0 ] || exit 0

# Key, the same way ask-local.sh gets it. Never printed.
env_file="${JEVIN_ENV_FILE:-$HOME/Projects/.env}"
[ -f "$env_file" ] || exit 0
env_dir="$(cd "$(dirname "$env_file")" && pwd)" || exit 0
env_base="$(basename "$env_file")"
if git -C "$env_dir" rev-parse --is-inside-work-tree >/dev/null 2>&1; then
  git -C "$env_dir" ls-files --error-unmatch -- "$env_base" >/dev/null 2>&1 && exit 0
  git -C "$env_dir" check-ignore -q -- "$env_base" || exit 0
fi
helper="${JEVIN_SECRET_HELPER:-$HOME/.claude/skills/use-env-secret/scripts/extract_env_var.sh}"
[ -f "$helper" ] || exit 0
snippet="$(bash "$helper" --as TYPESAFE_API_KEY JEV_API_KEY "$env_file")" || exit 0
eval "$snippet"
unset snippet
key="${TYPESAFE_API_KEY:-}"
unset TYPESAFE_API_KEY
[ -n "$key" ] || exit 0

cd "$root" || exit 0
printf '%s' "$input" | TYPESAFE_API_KEY="$key" node --experimental-strip-types --no-warnings=ExperimentalWarning scripts/stop-check.ts >/dev/null 2>&1 &
child=$!
unset key
( sleep 10; kill -9 "$child" ) >/dev/null 2>&1 &
guard=$!
wait "$child" >/dev/null 2>&1
kill "$guard" >/dev/null 2>&1
exit 0
