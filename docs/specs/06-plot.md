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

## Built out Dec 16

- `trend.svg`: one small panel per check score and per gate Jev p, in run order.
  - Dot color = outcome: green pass, red fail, amber unusable, purple error, grey skipped.
  - A result with no value (error, skip, failed score) has its dot on the lower edge of the panel.
  - Gate panels show the 0.3 and 0.7 lines (no / yes thresholds).
  - A check with no score shows 1 = pass, 0 = other.
- `plot.svg`: a run with an unusable gate gets a red ring. Its passes are not comparable with clean runs.
- The plot command lists each check or gate whose outcome changed since the baseline, e.g. `gate keeps-the-fix: pass -> unusable`.
  One that the latest run does not have is listed as `pass -> absent`.
- A line in `history.jsonl` that is not a run record is skipped.

## Acceptance tests

- Baseline pick for each rule. SVG has the baseline line and escapes text. CSV has one row per run. (test: "history and plot")
- CLI writes `plot.svg`. (test: "cli: run with a fake judge, then plot")
- Trend panels, exit-only checks as 1/0, red ring, changes since baseline. (test: "plot: trend panels, unusable ring, changes since baseline")
