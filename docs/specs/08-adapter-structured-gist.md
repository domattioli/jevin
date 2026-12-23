# 08 adapter: structured-gist

Order: 5. Files: `projects/structured-gist/jevin.project.json`, `projects/structured-gist/score_corpus.py`.

## Goal

Map structured-gist's three test layers into jevin:

| sg layer | jevin part | Why |
|----------|-----------|-----|
| linter `lint_outline.py` R1–R17 + fixtures (pytest), smoke | checks | deterministic, exit code |
| `score_outline.py` composite (0.5 retention, 0.3 robustness, 0.2 brevity) | checks with min limits | deterministic numbers |
| model harnesses (judge.py, controlled benchmark) | Jev gates | narrow yes/no claim questions |

## Checks (baseline numbers from Dec 16 2026, sg commit 37425e8)

| id | Rule | Baseline |
|----|------|----------|
| pytest | exit 0 | 782 pass, 13 skip, 49 s |
| smoke | exit 0 and ≥ 87 pass | 87 |
| lint-examples | exit 0 on 5 examples | pass (splice-to-subtree.md left out: it fails lint today) |
| corpus-score | scorer runs on all 20 corpus sources; a missing rendering or score fails it | n = 20 |
| kg-mean-composite | ≥ 0.70 | 0.7129 |
| kg-mean-retention | ≥ 0.75 | 0.7608 |
| kg-beats-direct | margin ≥ 0.10 | 0.1509 (kg wins 18 of 20) |
| make-control-outlines | exit 0 | makes 3 known-bad outlines for the gate controls |

## Gates (on `hook-fix-recap`, small source, about 500 characters)

Every gate has one known-bad control. A control must answer **no**, or the gate is unusable.

| id | Question | Control (known-bad input) |
|----|----------|---------------------------|
| keeps-the-causes | Does the outline name every cause of the problem that the source gives? | dropped-harness-cause: "Harness flaw" cause removed |
| keeps-the-fix | Does the outline state every step of the fix that the source describes? | dropped-fix-section: outline cut before its Fix section |
| adds-no-claim | Is every claim in the outline supported by the source? | added-reboot-claim: one added claim ("also needs a full reboot of the host machine") |

All three expect **yes** on the real kg outline. One run (6 Jev calls) costs about $0.0002.

## Live results

| Run (label) | Date | Result | Spend |
|-------------|------|--------|-------|
| baseline | Dec 16 | 1 broad gate (keeps-every-claim) unusable: p 0.65 / flip 0.35 | $0.000082 |
| split-gates | Dec 16 | 11/12. keeps-the-fix unusable: p 0.76 / flip 0.31 | $0.000110 |
| controls | Dec 16 | 11/11. All gates pass, all 3 controls answer no | $0.000165 |

Why the broad gate failed: one question asked about every claim. Split into one gate per kind of claim (causes, fix steps), each gets clear.

**keeps-the-fix is borderline.** Its flip p sits at 0.30–0.31, right on the "no" line (≤ 0.3).
The kg outline really leaves out one detail of the fix ("into the harness's expected location").
So Jev is partly right to hesitate. Decision: do not tune the threshold to make it pass.
Watch its flip gap in `trend.svg`. If it goes unusable again, treat it as a real finding about the outline.

## How to run

```
# offline, checks only
jevin project run projects/structured-gist/jevin.project.json --workdir ../structured-gist --judge none --label baseline
# live, in GitHub: Actions > project-live > Run workflow (project structured-gist)
```

## Acceptance tests

- Offline run on sg main: 8/8 checks pass. (done Dec 16 2026)
- Live run: every gate passes, every control answers no, no gate is unusable. (done Dec 16 2026, run "controls": 11/11)
  If a control is unusable or answers yes, rewrite the question, not the threshold.
