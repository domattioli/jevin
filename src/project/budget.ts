// Per-experiment budget: wall-clock time and Jev spend. The global ledger in judge/budget.ts still caps total spend.
import { Budget, BudgetExceeded, JEV_USD_PER_INPUT_TOKEN } from "../judge/budget.ts";
import type { Judge, NoulResult, NoulSpec } from "../judge/types.ts";
import type { BudgetSpec } from "./schema.ts";

export class RunBudget {
  readonly spec: BudgetSpec;
  readonly startedAt: number;
  spentUsd = 0;
  private readonly now: () => number;

  constructor(spec: BudgetSpec, now: () => number = Date.now) {
    this.spec = spec;
    this.now = now;
    this.startedAt = now();
  }

  remainingMs(): number {
    return this.startedAt + this.spec.maxSeconds * 1000 - this.now();
  }

  timeLeft(): boolean {
    return this.remainingMs() > 0;
  }

  /** Throws before a call that could pass this run's spend limit. */
  checkSpend(estUsd: number): void {
    if (this.spentUsd + estUsd > this.spec.maxUsd)
      throw new BudgetExceeded(`run spend would pass $${this.spec.maxUsd}: spent $${this.spentUsd.toFixed(6)}, next ~$${estUsd.toFixed(6)}`);
  }

  record(usd: number): void {
    this.spentUsd += usd;
  }
}

/** Wraps any judge so each call counts against one run's budget. */
export class BudgetedJudge implements Judge {
  private readonly inner: Judge;
  private readonly run: RunBudget;
  constructor(inner: Judge, run: RunBudget) {
    this.inner = inner;
    this.run = run;
  }
  async nouls(state: Record<string, unknown>, questions: Record<string, NoulSpec>, signal?: AbortSignal): Promise<NoulResult> {
    const estTokens = Budget.estimateTokens({ state, questions });
    this.run.checkSpend(estTokens * JEV_USD_PER_INPUT_TOKEN);
    const r = await this.inner.nouls(state, questions, signal);
    this.run.record((r.inputTokens ?? estTokens) * JEV_USD_PER_INPUT_TOKEN);
    return r;
  }
}
