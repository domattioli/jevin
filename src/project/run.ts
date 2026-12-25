// One experiment run: all checks, then all gates, inside one time and spend budget. Appends one history record.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { Judge } from "../judge/types.ts";
import { BudgetedJudge, RunBudget } from "./budget.ts";
import { runCheck, type CheckResult } from "./checks.ts";
import { runGate, type GateResult } from "./gates.ts";
import { appendRun, type RunRecord } from "./history.ts";
import type { LoadedProject } from "./load.ts";
import { provenance } from "./provenance.ts";

export interface RunOptions {
  /** Live or fake judge. Undefined = gates are skipped. */
  judge?: Judge;
  label?: string;
  /** Folder for history, outputs and plots. */
  stateDir: string;
  only?: "checks" | "gates";
  now?: () => number;
  onEvent?: (e: { kind: "check" | "gate"; result: CheckResult | GateResult }) => void;
  /** Total spend in the global ledger after the run, for the record. */
  ledgerUsd?: () => number;
}

export interface RunOutput {
  record: RunRecord;
  checks: CheckResult[];
  gates: GateResult[];
}

export async function runExperiment(p: LoadedProject, o: RunOptions): Promise<RunOutput> {
  const now = o.now ?? Date.now;
  const budget = new RunBudget(p.config.budget, now);
  // Before anything else: a check can change the project or the config, and the run folder can be inside the project.
  const tested = provenance(p.configFile, p.workdir);
  const runId = `${new Date(now()).toISOString().replace(/[:.]/g, "-")}-${crypto.randomBytes(3).toString("hex")}`;
  const out = path.join(o.stateDir, "runs", runId);
  fs.mkdirSync(out, { recursive: true });
  const vars = { workdir: p.workdir, out, config_dir: p.configDir };

  // In gates-only mode, run just the checks that enabled gates need (named in state or in needs).
  const needed = new Set<string>();
  for (const g of p.config.gates) {
    if (g.enabled === false) continue;
    for (const id of g.needs ?? []) needed.add(id);
    for (const st of [g.state, ...(g.controls ?? []).map((c) => c.state)])
      for (const src of Object.values(st)) if (typeof src === "object" && "check" in src) needed.add(src.check);
  }
  const checks: CheckResult[] = [];
  {
    for (const spec of p.config.checks) {
      if (spec.enabled === false) continue;
      if (o.only === "gates" && !needed.has(spec.id)) continue;
      let r: CheckResult;
      if (!budget.timeLeft()) r = { id: spec.id, outcome: "skipped", reason: "time budget used up", exitCode: null, score: null, ms: 0, stdout: "", stderr: "" };
      else r = await runCheck(spec, { cwd: p.workdir, vars, timeoutMs: budget.remainingMs() });
      checks.push(r);
      o.onEvent?.({ kind: "check", result: r });
    }
  }

  const gates: GateResult[] = [];
  if (o.only !== "checks") {
    const judge = o.judge ? new BudgetedJudge(o.judge, budget, o.ledgerUsd) : undefined;
    const byId = new Map(checks.map((c) => [c.id, c]));
    for (const spec of p.config.gates) {
      if (spec.enabled === false) continue;
      let r: GateResult;
      if (!budget.timeLeft()) r = { id: spec.id, outcome: "skipped", reason: "time budget used up", p: null, pFlip: null, verdict: null, flipVerdict: null };
      else
        r = await runGate(spec, judge, {
          cwd: p.workdir,
          vars,
          checkOutput: (id, stream) => {
            const c = byId.get(id);
            return c && c.outcome !== "skipped" ? (stream === "stderr" ? c.stderr : c.stdout) : undefined;
          },
        });
      gates.push(r);
      o.onEvent?.({ kind: "gate", result: r });
    }
  }

  const record: RunRecord = {
    runId,
    at: new Date(budget.startedAt).toISOString(),
    project: p.config.name,
    provenance: tested,
    ...(o.label ? { label: o.label } : {}),
    checks: checks.map(({ id, outcome, reason, score, exitCode, ms, tail }) => ({ id, outcome, reason, score, exitCode, ms, ...(tail ? { tail } : {}) })),
    gates: gates.map(({ id, outcome, reason, p: pr, pFlip, flipGap, controls }) => ({ id, outcome, reason, p: pr, pFlip, ...(flipGap !== undefined ? { flipGap } : {}), ...(controls ? { controls } : {}) })),
    passes: [...checks, ...gates].filter((r) => r.outcome === "pass").length,
    total: checks.length + gates.filter((g) => g.outcome !== "skipped" || g.reason !== "judge is off").length,
    unusableGates: gates.filter((g) => g.outcome === "unusable").length,
    spentUsd: budget.spentUsd,
    ...(o.ledgerUsd ? { ledgerUsd: o.ledgerUsd() } : {}),
    seconds: (now() - budget.startedAt) / 1000,
  };
  fs.writeFileSync(path.join(out, "result.json"), JSON.stringify({ ...record, checks, gates }, null, 2));
  appendRun(path.join(o.stateDir, "history.jsonl"), record);
  return { record, checks, gates };
}
