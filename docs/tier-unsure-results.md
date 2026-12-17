# Results: "when unsure, go one tier up" for Jev

Run on 2026-12-17. Plan and pass mark: `docs/tier-unsure-plan.md`, committed before the tasks were written and before any call.

**Verdict: PASS.** Jev with the rule met all four parts of the pass mark on 120 new invented tasks. Jev without the rule failed two of them. The margins are thin.

## Pass mark

| Part | Jev with the rule | Haiku | Result |
|---|---|---|---|
| Accuracy, at most 3 points below Haiku | 88.3% (106/120) | 89.2% (107/120) | pass |
| Too-weak picks, no more than Haiku | 4 | 5 | pass |
| Cost per pick | $0.000018 | $0.000311 | pass |
| Median time per pick | 54 ms | 2116 ms | pass |

The Haiku cost is a list-price equivalent reported by the CLI, not a bill.

## All arms

| Arm | Right | Right, or second accepted tier | Too weak | Too strong |
|---|---|---|---|---|
| Jev | 102 (85.0%) | 109 | 9 | 2 |
| Jev with the rule | 106 (88.3%) | 113 | 4 | 3 |
| Haiku | 107 (89.2%) | 114 | 5 | 1 |
| Haiku with the rule | 110 (91.7%) | 114 | 1 | 5 |
| Keyword rules | 57 (47.5%) | 64 | 32 | 24 |

## What the rule did

It moved 9 of Jev's 120 picks. Six moves made a wrong pick right (u001, u017, u068, u069, u075, u094). Two made a right pick wrong (u064, u065), and u064 landed on its second accepted tier. One pick was already too strong and went higher (u056).

Four too-weak picks remain: u010, u061, u099 and u107. Jev gave each of them a top probability of 0.6 or more, so the rule did not reach them.

## Limits

- One more too-weak pick would have tied Haiku, and two more would have failed the mark. With 120 tasks this does not show that Jev is safer than Haiku.
- Haiku with the same rule was the most accurate arm, with 1 too-weak pick. Jev's advantage is cost and speed.
- The tasks are invented and the labels come from models (Sonnet wrote, Opus labelled blind, sol settled 11 disagreements). No label was checked by running the task on each tier.
- One run and one cutoff (0.6). No other cutoff was tried on this set.

## Run notes

- Jev answered 120 of 120 with no errors. Spend was $0.002170, which takes the shared ledger to $0.045393 of $10.
- An earlier launch passed its options wrongly and sent the first set of 60 tasks to Haiku again (91.7%, 2 too weak). It touched none of the new tasks, and its rows are not used here.
- On those 60 older tasks the rule also passes, but the rule was chosen from them, so that is not evidence.

Reproduce the report from saved rows: `npm run -s bench:tier -- --report --unsure-rule --eval examples/patterns/tier-eval-2.json --out .jevin/unsure-rule/run`
