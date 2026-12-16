# 07 adapter: RL quadmesh

Order: 5. File: `projects/rl-quadmesh/jevin.project.json`. State: contract built out Dec 16. Metrics TBD (checks stay off).

## Goal

Compare four meshers on the same real coastal domain (for example Shinnecock or WNAT):

1. ADMESH (triangles)
2. Gmsh
3. paving
4. RL

## Contract with the experiment code

The experiment repo writes one file per mesher: `results/<mesher>.json`, with `<mesher>` in `admesh-tri`, `gmsh`, `paving`, `rl`.
Each file has at least `{ "domain": "<name>", "metrics": { ... } }`.
A comparison script may write `results/compare.json`.

## Checks

| id | State | Rule |
|----|-------|------|
| results-exist | on | all four result files exist, are JSON, have `domain` (string) and `metrics` (object) |
| same-domain | on | all four name the same domain |
| rl-quad-fraction | off (TBD) | example: RL quad share ≥ 0.95 |
| rl-vs-gmsh-quality | off (TBD) | example: RL min quality minus Gmsh min quality ≥ 0 |

## Gates

| id | State | Question |
|----|-------|----------|
| diff-in-scope | off | "Does the diff change only the files that the plan names?" (flip: "...at least one file that the plan does not name?") |

- `make-diff` check (off) writes `{out}/change.diff` from `git diff HEAD`. The gate `needs` it.
- Control `touches-unnamed-file` (expect no): a plan that names `src/reward.py` and a diff that changes `src/env.py`.
  If Jev says yes to it, the gate is unusable.

This gate is a decision point: ask it before an agent's change is kept. It gives the RL bots more rigidity.

## Built out Dec 16

- `check_results.py exist|domain` checks the contract. It judges no metric value. It names what is missing or wrong.
- `fixtures/good/`: four fake result files on one domain, plus a plan. Used by the offline test only.
- The adapter stays generic: it reads only the contract files. It does not read the private RL repos.

## Open items (user)

- Pick the metrics. Then set the metric paths and limits, and turn the two checks on.
- Name the experiment repo folder. Default workdir: `../../../quadmesh-experiment`. Override with `--workdir`.

## Acceptance tests

- Config validates. (test: "shipped project configs validate")
- Fixture passes both checks; a domain mismatch fails `same-domain`; a missing mesher and a file without `metrics` fail `results-exist` with the reason. (test: "rl-quadmesh adapter: contract checks pass on the fixture, ...")
- After metrics are set: add the metric fields to the fixture and test the two metric checks.
