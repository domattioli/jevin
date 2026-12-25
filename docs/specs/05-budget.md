# 05 budget

Order: 3. Code: `src/project/budget.ts`, `src/judge/budget.ts`.

## Goal

No run goes past its time or its spend. No set of runs goes past $10 total.

## Two layers

1. **Run budget** (per experiment, from the config): `maxSeconds`, `maxUsd`.
   - Time: each check gets at most the time left. When time is up, the rest are "skipped".
     This holds between the calls of one gate too, and a Jev call that is still open at the limit is stopped.
   - Spend: before each Jev call, estimate the cost. If the run would pass `maxUsd`, do not call. The gate is "skipped".
2. **Global ledger** (`.jevin/budget.json`): total spend across all runs and workflows. Cap = $10 (lower with `--cap-usd`).
   A cap that is not a number of zero or more is an error (exit 2), not "no cap".
   The ledger is checked before each call and written after it. In GitHub Actions the ledger is carried between runs in the cache.

Price: Jev input $0.042 per million tokens. Output is free. Unknown usage is charged at the estimate.
A call that fails after the ledger was charged counts in the run's spend as well.

## Estimate before a run (built out Dec 16)

- `jevin project estimate <config.json>`: Jev cost of the enabled gates. No Jev call. No check runs.
- Counts the main call plus one call per control.
- Text that is not known before a run (check output, files a check makes under `{out}`) counts at its cut size (`maxChars`). The line then says "at most".
- `run` and `gates` print the same estimate line first when the judge is on, and say if it is over the run limit.
- Example, structured-gist: 4 calls, at most $0.000735 (run limit $0.05).

## Ledger total in the record (built out Dec 16)

- Each history record keeps `ledgerUsd`: the global ledger total after the run.
- So history shows total spend over time, not only per-run spend.

## Interfaces

```ts
new RunBudget({ maxSeconds, maxUsd }, now?)  // remainingMs, timeLeft, checkSpend, record
new BudgetedJudge(innerJudge, runBudget, ledgerUsd?) // wraps any Judge
new Budget(ledgerFile, capUsd)               // global ledger (existing)
estimateProject(loadedProject): Estimate     // dry run, no calls
```

## Acceptance tests

- Spend cap of 0 stops the call before it is made. (test: "budget: run spend cap")
- Time limit with a fake clock. (test: "budget: time limit")
- Config refuses `maxUsd` over 10. (spec 02 test)
- Estimate counts control calls, marks unknown text as an upper bound, makes no call. (test: "budget: estimate counts main and control calls, makes no call")
- Run record keeps the ledger total. (test: "budget: run record keeps the ledger total")
