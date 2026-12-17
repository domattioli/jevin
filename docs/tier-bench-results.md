# Can Jev pick the model tier instead of Claude Haiku?

Run on 2026-12-16 with `npm run bench:tier`: 60 invented tasks, each labelled with the least capable tier that does it correctly.

| | Jev | Haiku | Keyword rules |
|---|---|---|---|
| Picked the labelled tier | 90.0% (54/60) | 88.3% (53/60) | 55.0% (33/60) |
| Picked a tier that was too weak | 3 | 1 | 12 |
| Cost per pick | $0.000019 | $0.000311 | $0 |
| Median time | 56 ms | 1,834 ms | under 1 ms |

Haiku costs are list-price equivalents reported by the CLI. Haiku times include starting the CLI.

## Verdict: fail

The pass mark was fixed before the run and had four parts. Jev met three: accuracy within 3 points of Haiku, lower cost and lower latency. It missed the fourth, no more too-weak picks than Haiku.

Jev's too-weak picks were t02, t03 and t49. All three are short requests that hide a hard problem.

## An option for a later test

Moving a pick up one tier when the top probability is below 0.6 leaves Jev at 90.0% with one too-weak pick (t02). The same rule leaves Haiku at 90.0% with none. This rule was not part of the pass mark, so it needs a new set of tasks before anyone relies on it.

## Limits

Sixty tasks is a small set. The 95% intervals for Jev (79.9% to 95.3%) and Haiku (77.8% to 94.2%) overlap almost completely, so the accuracy gap means little. One session wrote the tasks and their labels, and the operator approved the labels.
