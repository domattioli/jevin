# 05 budget

Order: 3. Code: `src/project/budget.ts`, `src/judge/budget.ts`.

## Goal

No run goes past its time or its spend. No set of runs goes past $10 total.

## Two layers

1. **Run budget** (per experiment, from the config): `maxSeconds`, `maxUsd`.
   - Time: each check gets at most the time left. When time is up, the rest are "skipped".
   - Spend: before each Jev call, estimate the cost. If the run would pass `maxUsd`, do not call. The gate is "skipped".
2. **Global ledger** (`.jevin/budget.json`): total spend across all runs and workflows. Cap = $10 (lower with `--cap-usd`).
   The ledger is checked before each call and written after it. In GitHub Actions the ledger is carried between runs in the cache.

Price: Jev input $0.042 per million tokens. Output is free. Unknown usage is charged at the estimate.

## Interfaces

```ts
new RunBudget({ maxSeconds, maxUsd }, now?)  // remainingMs, timeLeft, checkSpend, record
new BudgetedJudge(innerJudge, runBudget)     // wraps any Judge
new Budget(ledgerFile, capUsd)               // global ledger (existing)
```

## Acceptance tests

- Spend cap of 0 stops the call before it is made. (test: "budget: run spend cap")
- Time limit with a fake clock. (test: "budget: time limit")
- Config refuses `maxUsd` over 10. (spec 02 test)
