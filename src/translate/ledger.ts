// Shared spend ledger: fold the Actions total into the local ledger so one $ cap covers both.
import type { Ledger } from "../judge/budget.ts";

/** Last synced Actions total. */
export interface ActionsMark {
  spentUsd: number;
  calls: number;
  runId: string;
}

/** Budget's ledger plus the sync mark. Unknown JSON fields ride along (Budget keeps them). */
export type SharedLedger = Ledger & { actions?: ActionsMark; [k: string]: unknown };

export interface ActionsTotals {
  spentUsd: number;
  calls: number;
}

const NUM = String.raw`(-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)`;

function lastNumber(log: string, key: string): number {
  const re = new RegExp(`"${key}"\\s*:\\s*${NUM}`, "g");
  let found: string | undefined;
  for (const m of log.matchAll(re)) found = m[1];
  if (found === undefined) throw new Error(`Actions log has no "${key}" value`);
  const n = Number(found);
  if (!Number.isFinite(n) || n < 0) throw new Error(`Actions log gave a bad "${key}": ${found}`);
  return n;
}

/** Read the totals from the `JSON:` output of ask-jev.ts. Log lines carry job, step and time prefixes. */
export function parseActionsLog(log: string): ActionsTotals {
  const calls = lastNumber(log, "ledgerCalls");
  if (!Number.isInteger(calls)) throw new Error(`Actions log gave a non-integer "ledgerCalls": ${calls}`);
  return { spentUsd: lastNumber(log, "spentUsdTotal"), calls };
}

function base(ledger: SharedLedger | undefined): SharedLedger {
  return { capUsd: 10, spentUsd: 0, calls: 0, inputTokens: 0, ...ledger };
}

/** Add only what Actions spent since the last sync. A lower total is an error: unknown is not zero. */
export function mergeActions(ledger: SharedLedger | undefined, actions: ActionsTotals & { runId: string }): SharedLedger {
  const l = base(ledger);
  const prev = l.actions ?? { spentUsd: 0, calls: 0, runId: "" };
  if (actions.spentUsd < prev.spentUsd || actions.calls < prev.calls) {
    throw new Error(
      `Actions total went down (run ${actions.runId}: $${actions.spentUsd}, ${actions.calls} calls; last sync run ${prev.runId}: $${prev.spentUsd}, ${prev.calls} calls). Not merging.`,
    );
  }
  return {
    ...l,
    spentUsd: l.spentUsd + (actions.spentUsd - prev.spentUsd),
    calls: l.calls + (actions.calls - prev.calls),
    actions: { spentUsd: actions.spentUsd, calls: actions.calls, runId: actions.runId },
  };
}

/** Spend that came from this machine only. */
export function localOnlyUsd(ledger: SharedLedger): number {
  return Math.max(0, ledger.spentUsd - (ledger.actions?.spentUsd ?? 0));
}

/** The `budget_usd` to give an Actions run: the cap minus local-only spend. Rounded down to 6 places. */
export function actionsBudgetUsd(ledger: SharedLedger): number {
  return Math.floor(Math.max(0, ledger.capUsd - localOnlyUsd(ledger)) * 1e6) / 1e6;
}
