# Plan: does "when unsure, go one tier up" make Jev good enough to pick the model tier?

Fixed on 2026-12-17, before the tasks were written and before any call.

## Rule under test

Jev picks a tier. If its top probability is below 0.6, the pick moves one tier up (haiku to sonnet, sonnet to opus). Opus stays. This is the existing `CUTOFF` in `src/bench/tier.ts`, with the same Jev and Haiku prompts as the first benchmark.

## Tasks

120 new invented tasks, none from the first set of 60. Same mix as before: 40 per tier, and per tier 20 clear, 12 trap and 8 borderline.

Labels: the writer gives an intended tier. A second model labels every task without seeing it. Where they differ, a third blind label decides. If all three differ, the task is dropped. The losing label becomes the second accepted tier. No label changes after the first Jev or Haiku call.

## Pass mark

Jev with the rule, against Haiku as it is. The same four parts as the first benchmark, all needed:

1. Accuracy within 3 points of Haiku.
2. No more too-weak picks than Haiku.
3. Cheaper per pick.
4. Lower median time.

## Reported, but not part of the mark

Jev without the rule, Haiku with the rule, the keyword rule, too-strong picks, and how many picks the rule moved.

## Limits on the run

One run, one cutoff. No second cutoff is tried on this set. Failed calls are retried, answered ones are not. Fewer than 100 tasks left after labelling, or any task without an answer from both models, means no verdict. Jev spend stays under the shared $10 cap.
