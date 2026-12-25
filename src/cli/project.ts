// jevin project <validate|run|gates|plot> <config.json> [options]
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { Budget } from "../judge/budget.ts";
import { JevJudge } from "../judge/jev.ts";
import type { Judge } from "../judge/types.ts";
import { ConfigError } from "../project/schema.ts";
import { parseCapUsd } from "../project/cap.ts";
import { loadProject } from "../project/load.ts";
import { runExperiment } from "../project/run.ts";
import { pickBaseline, readRuns } from "../project/history.ts";
import { diffFromBaseline, toCsv, toSvg, toTrendSvg } from "../project/plot.ts";
import { estimateProject, type Estimate } from "../project/estimate.ts";
import type { CheckResult } from "../project/checks.ts";
import type { GateResult } from "../project/gates.ts";

export const PROJECT_HELP = `jevin project – run one project's checks and Jev gates, keep history, plot passes.

Usage:
  jevin project validate <config.json>
  jevin project run <config.json> [--label <name>] [--judge jev|none] [--workdir <dir>]
  jevin project gates <config.json>      gates only (flip test on each)
  jevin project estimate <config.json>   Jev cost before a run (no calls)
  jevin project plot <config.json>       write plot.svg, trend.svg, history.csv; list changes since baseline

Options:
  --workdir <dir>     override the config's workdir
  --state-dir <dir>   history and outputs (default .jevin/projects/<name>)
  --judge jev|none    default jev when TYPESAFE_API_KEY is set, else none
  --model <id>        Jev model (default jev-latest)
  --ledger <file>     total-spend ledger (default .jevin/budget.json)
  --cap-usd <n>       total spend cap across all runs (default 10, max 10)
`;

export interface ProjectCliDeps {
  /** Tests pass a fake judge here. */
  judge?: Judge;
  cwd?: string;
  log?: (line: string) => void;
}

function line(e: { kind: "check" | "gate"; result: CheckResult | GateResult }): string {
  const r = e.result;
  const mark = r.outcome === "pass" ? "PASS" : r.outcome === "fail" ? "FAIL" : r.outcome.toUpperCase();
  if (e.kind === "check") {
    const c = r as CheckResult;
    return `${mark.padEnd(8)} check ${c.id.padEnd(28)} ${c.score !== null ? `score ${c.score} ` : ""}${(c.ms / 1000).toFixed(1)}s  ${c.reason}`;
  }
  const g = r as GateResult;
  const probs = g.p !== null && g.pFlip !== null ? `p=${g.p.toFixed(2)} flip=${g.pFlip.toFixed(2)} ` : "";
  const ctl = (g.controls ?? []).map((c) => `\n         control ${c.id}: ${c.outcome}${c.p !== null && c.pFlip !== null ? ` p=${c.p.toFixed(2)} flip=${c.pFlip.toFixed(2)}` : ""}`).join("");
  const gap = g.flipGap !== undefined ? `gap=${g.flipGap.toFixed(2)} ` : "";
  return `${mark.padEnd(8)} gate  ${g.id.padEnd(28)} ${probs}${gap} ${g.reason}${ctl}`;
}

function estimateLine(e: Estimate): string {
  return `estimate ${e.calls} Jev call(s), ~${e.tokens} tokens, ${e.upperBound ? "at most " : ""}$${e.usd.toFixed(6)} (run limit $${e.maxUsd})${e.fitsRun ? "" : " · OVER the run limit: later gates will be skipped"}`;
}

export async function projectMain(argv: string[], deps: ProjectCliDeps = {}): Promise<number> {
  const log = deps.log ?? ((s: string) => console.log(s));
  const cwd = deps.cwd ?? process.cwd();
  const { values, positionals } = parseArgs({
    args: argv,
    allowPositionals: true,
    options: {
      workdir: { type: "string" },
      "state-dir": { type: "string" },
      label: { type: "string" },
      judge: { type: "string" },
      model: { type: "string" },
      ledger: { type: "string" },
      "cap-usd": { type: "string" },
      help: { type: "boolean", short: "h" },
    },
  });
  const [cmd, file] = positionals;
  if (values.help || !cmd || !file) {
    log(PROJECT_HELP);
    return cmd ? 2 : 0;
  }
  let p;
  try {
    p = loadProject(path.resolve(cwd, file), values.workdir ? { workdir: path.resolve(cwd, values.workdir) } : {});
  } catch (e) {
    log(e instanceof ConfigError ? e.message : String(e));
    return 2;
  }
  const stateDir = path.resolve(cwd, values["state-dir"] ?? path.join(".jevin", "projects", p.config.name));

  if (cmd === "validate") {
    const on = (x: { enabled?: boolean }) => x.enabled !== false;
    log(`ok: ${p.config.name}: ${p.config.checks.filter(on).length} checks, ${p.config.gates.filter(on).length} gates, budget ${p.config.budget.maxSeconds}s / $${p.config.budget.maxUsd}`);
    log(`workdir: ${p.workdir}${fs.existsSync(p.workdir) ? "" : " (missing)"}`);
    return 0;
  }

  if (cmd === "plot") {
    const runs = readRuns(path.join(stateDir, "history.jsonl"));
    const base = pickBaseline(runs, p.config.plot.baseline);
    fs.mkdirSync(stateDir, { recursive: true });
    fs.writeFileSync(path.join(stateDir, "plot.svg"), toSvg(runs, base, p.config.plot.title ?? `${p.config.name}: passes per run`));
    fs.writeFileSync(path.join(stateDir, "history.csv"), toCsv(runs));
    fs.writeFileSync(path.join(stateDir, "trend.svg"), toTrendSvg(runs, `${p.config.name}: score per check, Jev p per gate`));
    log(`${runs.length} runs. Wrote ${path.join(stateDir, "plot.svg")}, trend.svg and history.csv`);
    const latest = runs.at(-1);
    if (latest && base && latest !== base) {
      const d = diffFromBaseline(latest, base);
      log(d.length ? `changed since baseline (${base.label ?? base.runId}):` : `no outcome changed since baseline (${base.label ?? base.runId})`);
      for (const x of d) log(`  ${x.kind} ${x.id}: ${x.was} -> ${x.now}`);
    }
    return 0;
  }

  if (cmd === "estimate") {
    const e = estimateProject(p);
    for (const g of e.gates) log(`gate  ${g.id.padEnd(28)} ${g.calls} call(s) ~${g.tokens} tokens ${g.upperBound ? "at most " : ""}$${g.usd.toFixed(6)}`);
    log(estimateLine(e));
    return 0;
  }

  if (cmd !== "run" && cmd !== "gates") {
    log(`unknown command "${cmd}"\n\n${PROJECT_HELP}`);
    return 2;
  }

  let judge = deps.judge;
  let ledger: Budget | undefined;
  const wantJudge = values.judge ?? (process.env.TYPESAFE_API_KEY ? "jev" : "none");
  if (wantJudge !== "jev" && wantJudge !== "none") {
    log(`--judge must be jev or none (got "${wantJudge}")`);
    return 2;
  }
  if (!judge && wantJudge === "jev") {
    let cap: number;
    try {
      cap = values["cap-usd"] !== undefined ? parseCapUsd(values["cap-usd"], "--cap-usd") : parseCapUsd(process.env.JEVIN_BUDGET_USD, "JEVIN_BUDGET_USD");
    } catch (e) {
      log((e as Error).message);
      return 2;
    }
    ledger = new Budget(path.resolve(cwd, values.ledger ?? path.join(".jevin", "budget.json")), cap);
    judge = new JevJudge({ budget: ledger, model: values.model ?? process.env.JEV_MODEL, logFile: path.join(stateDir, "judge.log.jsonl") });
  }
  if (cmd === "gates" && !judge) {
    log("gates needs the judge, and it is off: set TYPESAFE_API_KEY and do not pass --judge none");
    return 2;
  }
  log(`${p.config.name} · ${cmd} · workdir ${p.workdir} · judge ${judge ? "on" : "off"}`);
  if (judge) log(estimateLine(estimateProject(p)));
  const res = await runExperiment(p, {
    ...(judge ? { judge } : {}),
    ...(values.label ? { label: values.label } : {}),
    stateDir,
    ...(cmd === "gates" ? { only: "gates" as const } : {}),
    onEvent: (e) => log(line(e)),
    ...(ledger ? { ledgerUsd: () => ledger.ledger.spentUsd } : {}),
  });
  const r = res.record;
  log(`passes ${r.passes}/${r.total}${r.unusableGates ? ` · ${r.unusableGates} gate(s) failed the flip test` : ""} · run spend $${r.spentUsd.toFixed(6)} · ${r.seconds.toFixed(1)}s`);
  if (ledger) log(`total Jev spend $${ledger.ledger.spentUsd.toFixed(6)} of $${ledger.ledger.capUsd}`);
  log(`history: ${path.join(stateDir, "history.jsonl")}`);
  if (r.total === 0) log("nothing was tested: no check is enabled and no gate was asked");
  return r.total > 0 && r.passes === r.total ? 0 : 1;
}
