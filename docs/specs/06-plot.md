# 06 plot

Order: 4. Code: `src/project/history.ts`, `src/project/plot.ts`.

## Goal

See at a glance if the project gets better or worse than the baseline.

## Output

`jevin project plot <config>` writes into the state folder:

- `plot.svg`: passes per run (blue line), total per run (grey dots), baseline (orange dashes).
- `history.csv`: one row per run: run id, time, label, passes, total, unusable gates, spend, seconds.

Baseline rule (`plot.baseline`):

- `"label:<name>"`: newest run with that label.
- `"first"`: first run.
- not set: newest run labeled `baseline`, else the first run.

To set a baseline: `jevin project run <config> --label baseline`.

## Acceptance tests

- Baseline pick for each rule. SVG has the baseline line and escapes text. CSV has one row per run. (test: "history and plot")
- CLI writes `plot.svg`. (test: "cli: run with a fake judge, then plot")
