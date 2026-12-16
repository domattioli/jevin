# 07 adapter: RL quadmesh

Order: 5. File: `projects/rl-quadmesh/jevin.project.json`. State: skeleton. Metrics TBD.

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
| results-exist | on | all four result files exist |
| same-domain | on | all four name the same domain |
| rl-quad-fraction | off (TBD) | example: RL quad share ≥ 0.95 |
| rl-vs-gmsh-quality | off (TBD) | example: RL min quality minus Gmsh min quality ≥ 0 |

## Gates

| id | State | Question |
|----|-------|----------|
| diff-in-scope | off | "Does the diff change only the files that the plan names?" (flip: "...at least one file that the plan does not name?") |

This gate is a decision point: ask it before an agent's change is kept. It gives the RL bots more rigidity.

## Open items (user)

- Pick the metrics. Then set the metric paths and limits, and turn the two checks on.
- Name the experiment repo folder. Default workdir: `../../../quadmesh-experiment`. Override with `--workdir`.

## Acceptance tests

- Config validates. (test: "shipped project configs validate")
- After metrics are set: a run on a known-good result set passes; a run with one mesher missing fails `results-exist`.
