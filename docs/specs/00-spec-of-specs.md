# jevin specs: the spec of specs

Status: v1, Dec 16 2026. Owner: domattioli.

## Goal

jevin works for any project. The core knows nothing about a project.
Each project gives one config file. The file says how to score the work and when to ask Jev.

Rule 1: code decides pass or fail. Commands make numbers. Code compares numbers.
Rule 2: Jev answers only narrow yes/no questions at decision points. Never "will this work?".
Rule 3: every Jev gate passes a flip test, or it does not count.
Rule 4: every run has a time limit and a spend limit. Total live Jev spend stays under $10.

## Child specs

| # | Spec | What it covers | Build order | State |
|---|------|----------------|-------------|-------|
| 01 | [core](01-core.md) | Run loop: checks, then gates, then one history record | 1 | built out Dec 16: provenance, gate needs |
| 02 | [config schema](02-config-schema.md) | One JSON file per project, validated with every problem listed | 1 | built out Dec 16: typo guard, JSON Schema |
| 03 | [checks runner](03-checks-runner.md) | Run commands, read a score, decide pass or fail in code | 2 | built out Dec 16: secret-free env, cwd/env, failure tail |
| 04 | [Jev gates + flip test](04-gates-flip-test.md) | Narrow yes/no questions, opposite framing in the same call | 3 | built out Dec 16: controls, flip gap |
| 05 | [budget](05-budget.md) | Time and spend per run, plus the global $10 ledger | 3 | built out Dec 16: estimate, ledger total |
| 06 | [plot](06-plot.md) | Passes per run over time, against a baseline | 4 | built out Dec 16: trend panels, unusable marks, baseline diff |
| 07 | [adapter: RL quadmesh](07-adapter-rl-quadmesh.md) | ADMESH tri, Gmsh, paving, RL on one domain. Metrics TBD | 5 | built out Dec 16: contract checker, fixture, diff gate control; metrics TBD |
| 08 | [adapter: structured-gist](08-adapter-structured-gist.md) | pytest, smoke, linter, scorer, claim gates | 5 | built out Dec 16: split gates, a control per gate, live 11/11 |
| 09 | [Jev patterns](09-jev-patterns.md) | Routing, verification, extraction, ranking: rules, narrow Jev choice, threshold, fallback | 6 | built Dec 16: 4 primitives, shadow eval, live demo |
| 10 | [Luna tier eval](10-luna-tier-eval.md) | Is Luna a better tier picker than Haiku: staged eval, fairness rules, pass mark | 6 | spec Dec 16; Stage 1 code built |

Order means: build a lower number first. Same number: build in any order.

## Shared words

- **Project**: one thing under test. It has one config file.
- **Check**: one command plus one pass rule. Code decides.
- **Gate**: one yes/no question to Jev, plus its flip. Jev answers. Code decides pass, fail or unusable.
- **Run** (experiment): all checks, then all gates, inside one budget. Gives one history record.
- **Baseline**: the run that later runs are compared to.

## Acceptance for the whole system

1. `npm test` passes offline. No network. No keys.
2. `jevin project validate` accepts both shipped configs.
3. `jevin project run projects/structured-gist/jevin.project.json --judge none` passes all checks against structured-gist main.
4. A live run (workflow `project-live`) asks each gate and its flip in one Jev call, and records the spend.
5. Total live spend after all runs stays under $10. The ledger shows it.

## Not in scope (v1)

- No model writes or changes code inside `jevin project`. The agent loop (`jevin exec`) is separate.
- No parallel runs. One run at a time.
- No dashboard server. The plot is a static SVG plus CSV.
