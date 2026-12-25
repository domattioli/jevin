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

/** Node fires a longer timer at once instead of late. */
const MAX_TIMER_MS = 2 ** 31 - 1;

/** Wraps any judge so each call counts against one run's budget: time and spend. */
export class BudgetedJudge implements Judge {
  private readonly inner: Judge;
  private readonly run: RunBudget;
  private readonly ledgerUsd: (() => number) | undefined;
  /** `ledgerUsd`: total in the global ledger, so a call that fails after it was charged counts here too. */
  constructor(inner: Judge, run: RunBudget, ledgerUsd?: () => number) {
    this.inner = inner;
    this.run = run;
    this.ledgerUsd = ledgerUsd;
  }
  async nouls(state: Record<string, unknown>, questions: Record<string, NoulSpec>, signal?: AbortSignal): Promise<NoulResult> {
    if (!this.run.timeLeft()) throw new BudgetExceeded(`run time limit of ${this.run.spec.maxSeconds}s reached`);
    const estTokens = Budget.estimateTokens({ state, questions });
    this.run.checkSpend(estTokens * JEV_USD_PER_INPUT_TOKEN);
    const before = this.ledgerUsd?.();
    const timeUp = AbortSignal.timeout(Math.min(MAX_TIMER_MS, Math.max(1, Math.ceil(this.run.remainingMs()))));
    let r: NoulResult;
    try {
      r = await this.inner.nouls(state, questions, signal ? AbortSignal.any([signal, timeUp]) : timeUp);
    } catch (e) {
      // The server may have done the work before the call failed. With no ledger to ask, charge the estimate.
      if (this.ledgerUsd && before !== undefined) this.run.record(Math.max(0, this.ledgerUsd() - before));
      else if (!(e instanceof BudgetExceeded)) this.run.record(estTokens * JEV_USD_PER_INPUT_TOKEN);
      throw e;
    }
    // Unknown usage counts as the estimate. NaN would switch the spend limit off.
    const used = r.inputTokens;
    this.run.record((typeof used === "number" && used >= 0 ? used : estTokens) * JEV_USD_PER_INPUT_TOKEN);
    return r;
  }
}
