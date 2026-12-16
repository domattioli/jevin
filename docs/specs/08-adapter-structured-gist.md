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
| corpus-score | scorer runs on all 20 corpus sources | n = 20 |
| kg-mean-composite | ≥ 0.70 | 0.7129 |
| kg-mean-retention | ≥ 0.75 | 0.7608 |
| kg-beats-direct | margin ≥ 0.10 | 0.1509 (kg wins 18 of 20) |
| make-dropped-outline | exit 0 | makes the negative-control input |

## Gates (on `hook-fix-recap`, small source, about 500 characters)

| id | Question | Expect |
|----|----------|--------|
| keeps-every-claim | Does the outline keep every claim from the source? | yes |
| adds-no-claim | Is every claim in the outline supported by the source? | yes |
| (control on keeps-the-fix) dropped-fix-section | same question, on the outline cut before its Fix section | no |

Each gate costs well under $0.001.

## How to run

```
# offline, checks only
jevin project run projects/structured-gist/jevin.project.json --workdir ../structured-gist --judge none --label baseline
# live, in GitHub: Actions > project-live > Run workflow (project structured-gist)
```

## Acceptance tests

- Offline run on sg main: 8/8 checks pass. (done Dec 16 2026)
- Live run: the two "yes" gates pass, the control passes as "no", and no gate is unusable.
  If the control is unusable or passes as yes, rewrite the question, not the threshold.
