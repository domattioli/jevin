# 03 checks runner

Order: 2. Code: `src/project/checks.ts`.

## Goal

A command scores the work. Code, not a model, decides pass or fail.

## Interfaces

```ts
type ScoreSpec =
  | { from: "exit" }                                   // default
  | { from: "json-file"; file: string; path: string }  // e.g. records.0.composite.value
  | { from: "stdout-json"; path: string }
  | { from: "stdout-regex"; regex: string };           // first group, else whole match
type PassRule = { exit?: number; min?: number; max?: number }; // every set rule must hold
runCheck(spec, { cwd, vars, timeoutMs }): Promise<CheckResult>
decide(rule, exitCode, score): { pass, reason }        // pure
```

- The command runs in `bash -c` in the project workdir.
- Timeout = the smaller of the check's `timeoutSec` and the run's time left. On timeout the whole process group is killed. Result: fail. A process that left the group is not waited for.
- When a signal ends jevin (Ctrl-C, SIGTERM, SIGHUP), the running check's process group is killed too.
- Output capture stops at 2 MB per stream. A score is not read from the place where stdout was cut.
- A command that fails (exit not 0, and no `exit` rule) and does not write its score file has no score. An old file does not count.
- Optional `cwd`: a subfolder of workdir. Optional `env`: extra variables (placeholders allowed).
- Security: project commands never get jevin's secrets. A check that needs one must name it in its own `env`. Removed from the child env:
  - names that contain API_KEY, TOKEN, SECRET, PASSWORD, PASSWD, PASSPHRASE, CREDENTIAL, CREDS, PRIVATE_KEY, ACCESS_KEY, CONNECTION_STRING or WEBHOOK;
  - names that end in the word KEY, PAT, PASS, AUTH or `_PWD` (`GH_PAT`, `MY_KEY`, `MYSQL_PWD`; not `PATH`, `PWD` or `GIT_ASKPASS`);
  - any other variable whose value is a URL with a password (`DATABASE_URL`) or an Authorization header. Proxy variables stay, because builds need them.
- A failed check keeps the last 1500 characters of its output in history (`tail`), so the reason is visible without the run folder.
- Exit 127 is reported as "command not found".

## Acceptance tests

- `decide` covers exit, min, max and missing score. (test: "checks: decide is pure code")
- Each score source reads the right number, and bad input gives no score. (test: "checks: score sources")
- A slow command is killed and fails. (test: "checks: run a command ... enforce timeout")
- Secrets are stripped; cwd, env, tail and 127 work. (test: "checks: secrets are not passed")
