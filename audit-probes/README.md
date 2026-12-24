# Audit probe scripts (work in progress)

These are hand-run scripts that were used to review jevin. They are not part of `npm test`, and `tsc` does not check them. They print results for a person to read, and most of them have no pass or fail exit code.

They are offline. Model and Jev calls go to fakes or to a server on 127.0.0.1, and every key in them is made up.

## Running one

Point the script at a jevin checkout that has had `npm ci`:

- Most `.ts` files, `.mjs` files and shell scripts take the checkout as their first argument.
- The files in `tools/`, `project/runner-cases.ts`, `project/check-signals.ts` and `spend/decider-lost-call.ts` read it from the `ROOT` environment variable, or use the current folder.
- `spend/legacy.mjs`, `spend/log.mjs` and `permission/safe-command-table.mjs` compare two checkouts: the new one first, then the old one.

```sh
node --experimental-strip-types --no-warnings audit-probes/project/schema.ts /path/to/jevin
ROOT=/path/to/jevin node --experimental-strip-types --no-warnings audit-probes/tools/file-tools.ts
```

Read the top of a script before you run it, because some take more arguments. `permission/safe-command-options.mjs` needs `strace`.

## Folders

| Folder | What the scripts look at |
| --- | --- |
| `tools/` | read, write, edit, search and bash tools: limits, odd input, timing |
| `permission/` | safe command list, workspace paths, rules |
| `project/` | checks, gates, config validation, history, plots, estimates |
| `spend/` | spend ledger, batches, lost calls, SDK retries |
| `cli/` | the real command line in a terminal, stop signals, resume, redirects |

`prove.sh` runs one test file on the source files from `development`, then on the current branch, to show that the test fails without the change.

## Known limits

- Some scripts use functions that exist only on topic branches that are not merged yet: `permission/rule-cost.ts`, `project/fill.ts`, `spend/lock2.mjs` and `spend/log.mjs`.
- `tools/bash-limits.ts` and `tools/search-limit-hit.ts` ran longer than 60 seconds on `fix/swarm-audit-batch`.
