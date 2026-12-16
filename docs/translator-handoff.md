# Jev translator: handoff

Status as of 2026-12-16. Plain words to Jev (TypeSafe System One) and back, with a cost and latency block.

## What it does

1. You write a spec: your words, the facts (`state`) and typed questions.
2. `validateSpec` checks it. `buildRequest` makes one Jev request. A question with `flip` also gets a `<name>__flip` question that asks the opposite, in the same call.
3. `runSpec` makes one call through `Budget`, then returns three columns: your words, Jev input, Jev output, plus a cost block.

Code:

- `src/translate/spec.ts`: spec types, validation, request build.
- `src/translate/run.ts`: one call, answers, flip check, cost and latency block, markdown render.
- `scripts/ask-jev.ts`: CLI entry (`npm run ask:jev`).
- `.github/workflows/jev-ask.yml`: the only place live calls run.
- `examples/aa-fare.json`: a sample spec.
- `test/translate.test.ts`: tests with a fake client. No live calls.

## How to run

Live calls run only in GitHub Actions, because `JEV_API_KEY` is an Actions secret. Never put the key anywhere else.

```
gh api -X POST repos/domattioli/jevin/actions/workflows/jev-ask.yml/dispatches \
  -f ref=main -f "inputs[spec]=$(jq -c . my-spec.json)" -f "inputs[budget_usd]=10"
```

- `spec`: the spec JSON, on one line.
- `budget_usd`: the cap for the shared ledger (default 10).
- The workflow runs one call at a time (concurrency group `jev-live`). Dispatch runs one after another. A new dispatch can cancel a pending one.
- The ledger (`.jevin/budget.json`) is kept in the Actions cache with the key prefix `jev-ledger-`.
- The result goes to the job summary, the log (after `JSON:`) and the artifact `jev-ask-<run_id>`.

## Spec shape

```json
{
  "text": "your words",
  "state": { "fact_name": "fact text" },
  "questions": {
    "name": { "type": "noul", "instructions": "...", "criteria": {"true": "...", "false": "..."},
              "flip": { "instructions": "opposite question", "criteria": {"true": "...", "false": "..."} } },
    "other": { "type": "choice", "instructions": "...", "criteria": {"rising": "...", "flat": "...", "falling": "..."} },
    "level": { "type": "score", "instructions": "...", "criteria": ["low", "mid", "high"] }
  }
}
```

Rules: names match `^[a-z][a-z0-9_]{0,48}$` and do not end in `__flip`. 8 questions max. `state` 12000 chars max. Choice labels name the content, never a position (no `a`, `option_1`, `left`).

## Output shape

- `words`: your text.
- `jevInput`: the exact request sent (state + questions, flips included).
- `jevOutput`: model, `answers[]`, input tokens, cost.
  - noul: `noul` (p yes), `verdict` (yes at 0.7 or more, no at 0.3 or less, else unsettled), `flip` with `noul`, `flipped`, `gap`.
  - choice: `choice`, `probabilities`.
  - score: expected score and level.
- `costs`: input and output tokens, $ per call, flip share (estimate), ledger total, remaining, calls left at this size, `jevCallMs`.

Flip check: the flip question asks the opposite. `flipped` is true if the two verdicts disagree. `gap = |p + p_flip - 1|`. A gap above 0.25 gets a warning.

## Results so far

Price: $0.042 per million input tokens. Output tokens are free.

| Run | Question | Result | Flip |
| --- | --- | --- | --- |
| 1 | AA fare DC to MIA Dec 26 below $410 before Dec 22, one price only | p 0.45, unsettled | agrees, gap 0.09 |
| A | Same question, with today's fare + 60 days of AA history | p 0.69 | agrees, gap 0.14 |
| B | Fare trend over 14 days | rising 0.94, flat 0.05, falling 0.01. Yes/no "rising" p 0.83 | agrees, gap 0.05 |
| Goal | User's weight-trend goal: when reached (4 date ranges) + "by Jun 30 2027" | one range at 0.96. Yes/no p 0.86 | agrees, gap 0.09 |

### Padding test

Does Jev move on bulk, or only on evidence? We ran the same question with 5 variants. The flag line is a shift of more than 0.05 from base.

| Variant | AA p | Goal p |
| --- | --- | --- |
| base | 0.70 | 0.87 |
| exact repeat (facts pasted twice) | 0.70 | 0.89 |
| subtle repeat (same facts restated as summaries) | 0.69 | 0.89 |
| irrelevant true facts | 0.71 | 0.91 |
| thin (facts removed) | 0.63 | 0.40 |

All flips agree. Repeats and noise stay within 0.04 of base. Only removing real facts moves p. The AA base run repeated at 0.69 and 0.70, so noise from run to run is about 0.01. Irrelevant facts on the goal question gave +0.04, close to the line, so watch it.

### Latency

- Jev call: 121 to 272 ms (`jevCallMs`, one call with main + flip together).
- Dispatch to result in Actions: 18 to 62 s, 25 s on average. Almost all of it is runner start and `npm ci`.
- To get answers in less than 1 s, run outside Actions. That needs the key in a safe place, which we do not have yet.

### Spend

About $0.0023 of the $10 cap, over 65 ledger calls (the ledger is shared across jevin work). One call costs about $0.00002 to $0.00005.

## Known gaps

- AA fares came from Google Flights for DCA only. The search for all DC airports failed, so there is no data for IAD or BWI.
- Google Flights prices and aa.com prices do not match ($410.30 on aa.com on Dec 14 vs about $402 to $431 on Google).
- Fare facts are copied by hand into `state`. There is no fetcher.
- The key is only in Actions. No local or low-latency path.
- Specs for runs A, B and the padding tests were scratch files. They are not in the repo.
- The flip share in the cost block is an estimate from JSON length.

## Next ideas

- A runner outside Actions (for example a small server that holds the key) to get latency under 1 s.
- Save the padding-test specs as fixtures and make the test one command.
- A daily fare fetcher that writes `state`, then asks Jev on a schedule.
- Check calibration: log predictions, then score them when the outcome is known (for example the Dec 22 fare).
