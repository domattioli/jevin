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
- `scripts/ask-local.sh`: runs `ask-jev.ts` on this Mac with the key from your env file (`npm run ask:local`).
- `scripts/ledger-sync.ts` and `src/translate/ledger.ts`: fold the Actions spend into the local ledger (`npm run ledger:sync`).
- `.github/workflows/jev-ask.yml`: the backup path. Live calls run here or locally.
- `examples/smoke.json`: one tiny question for a first local run.
- `examples/aa-fare.json`: a sample spec.
- `test/translate.test.ts`, `test/ledger.test.ts`: tests with a fake client and stubs. No live calls.

## How to run

Two paths. Both spend from one $10 cap.

### Local (main path)

Setup, once:

1. Put `JEV_API_KEY` in an env file that git ignores. Default: `$HOME/Projects/.env`. Set `JEVIN_ENV_FILE` to use another file. If the file sits in a git repo, the script refuses when git tracks it or does not ignore it.
2. Sign in to `gh` (the sync reads Actions logs).
3. Run `npm run ledger:sync`. It needs at least one `jev-ask` run with a result in Actions.

Each run:

```
npm run ask:local -- examples/smoke.json
```

- The script checks the spec, the cap and the ledger first. Then it reads the key with `$HOME/.claude/skills/use-env-secret/scripts/extract_env_var.sh` (override with `JEVIN_SECRET_HELPER`) and starts `scripts/ask-jev.ts`. The key goes to that one child as an environment variable. It is never in argv, never in a file and never printed.
- `JEVIN_BUDGET_USD` sets the cap for the run. Default 10. Values over 10 or not a number are refused.
- The script refuses to run when `.jevin/budget.json` is missing, is not valid JSON, or was never synced.
- The result prints to the terminal and goes to `.jevin/ask-result.json`.

### Shared cap

- The local ledger is `.jevin/budget.json` (gitignored, same format as the Actions ledger). It has one extra field, `actions`: the last synced Actions total (`spentUsd`, `calls`, `runId`).
- `spentUsd` and `calls` in that file hold the combined total (Actions + local). The $10 check works on the combined total.
- `npm run ledger:sync` reads the newest `jev-ask` run log that has a result (a failed run can have spent too), takes its ledger total, and adds only what is new since the last sync. Syncing the same run twice changes nothing. A lower Actions total than last time is an error.
- Sync warns if the newest `jev-ledger-` cache belongs to a different run. Then another workflow spent after the run it read, and the synced total may be low.
- Run `ledger:sync` before a local run if Actions spent since the last sync. After any Actions run, sync again.
- `jevin judge` run in other folders keeps its own ledger there. This cap does not see it.

### Actions (backup path)

Live calls also run in GitHub Actions, where `JEV_API_KEY` is an Actions secret. Use `budget_usd` from the last `ledger:sync` output. It is the cap minus local-only spend, so both sides stay under the cap.

```
gh api -X POST repos/domattioli/jevin/actions/workflows/jev-ask.yml/dispatches \
  -f ref=main -f "inputs[spec]=$(jq -c . my-spec.json)" -f "inputs[budget_usd]=<budget_usd from ledger:sync>"
```

- `spec`: the spec JSON, on one line.
- `budget_usd`: the cap for the Actions ledger. Default 10 only if you have no local spend.
- The workflow runs one call at a time (concurrency group `jev-live`). Dispatch runs one after another. A new dispatch can cancel a pending one.
- The Actions ledger is kept in the Actions cache with the key prefix `jev-ledger-`.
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
- Local run of `examples/smoke.json` (one run, 2026-12-16): 176 ms for the Jev call, 0.84 s from command to result.

### Spend

About $0.0027 of the $10 cap, over 84 ledger calls (the ledger is shared across jevin work). One call costs about $0.00002 to $0.00005.

## Known gaps

- AA fares came from Google Flights for DCA only. The search for all DC airports failed, so there is no data for IAD or BWI.
- Google Flights prices and aa.com prices do not match ($410.30 on aa.com on Dec 14 vs about $402 to $431 on Google).
- Fare facts are copied by hand into `state`. There is no fetcher.
- The shared cap is only as current as the last `ledger:sync`. Spend from other workflows after the synced run is not seen.
- Specs for runs A, B and the padding tests were scratch files. They are not in the repo.
- The flip share in the cost block is an estimate from JSON length.

## Next ideas

- Save the padding-test specs as fixtures and make the test one command.
- A daily fare fetcher that writes `state`, then asks Jev on a schedule.
- Check calibration: log predictions, then score them when the outcome is known (for example the Dec 22 fare).
