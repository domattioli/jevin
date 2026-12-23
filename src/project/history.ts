// Run history: one JSON line per experiment run. The plot reads this file.
import fs from "node:fs";
import path from "node:path";
import type { Provenance } from "./provenance.ts";

export interface RunRecord {
  runId: string;
  at: string;
  project: string;
  label?: string;
  provenance?: Provenance;
  checks: { id: string; outcome: string; reason: string; score: number | null; exitCode: number | null; ms: number; tail?: string }[];
  gates: { id: string; outcome: string; reason: string; p: number | null; pFlip: number | null; flipGap?: number; controls?: { id: string; outcome: string; reason: string; p: number | null; pFlip: number | null }[] }[];
  /** Checks and gates that passed. */
  passes: number;
  /** Checks and gates that ran or were due to run. */
  total: number;
  /** Gates whose flip test failed. They count in total but never as a pass. */
  unusableGates: number;
  spentUsd: number;
  /** Total spend in the global ledger after this run (all runs, all projects). */
  ledgerUsd?: number;
  seconds: number;
}

export function appendRun(file: string, rec: RunRecord): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(rec) + "\n");
}

/** True when a parsed line has what the baseline and the plots read. Valid JSON alone is not a run. */
function isRun(v: unknown): v is RunRecord {
  if (typeof v !== "object" || v === null) return false;
  const r = v as Partial<Record<keyof RunRecord, unknown>>;
  const items = (x: unknown) => Array.isArray(x) && x.every((i) => typeof i?.id === "string" && typeof i.outcome === "string");
  return typeof r.runId === "string" && typeof r.at === "string" && Number.isFinite(r.passes) && Number.isFinite(r.total) && items(r.checks) && items(r.gates);
}

export function readRuns(file: string): RunRecord[] {
  if (!fs.existsSync(file)) return [];
  const out: RunRecord[] = [];
  for (const line of fs.readFileSync(file, "utf8").split("\n")) {
    if (!line.trim()) continue;
    try {
      const run: unknown = JSON.parse(line);
      if (isRun(run)) out.push(run);
    } catch {
      // skip a broken line, keep the rest
    }
  }
  return out;
}

/** "first", "label:<name>", or undefined = newest run labeled baseline, else first run. */
export function pickBaseline(runs: RunRecord[], rule?: string): RunRecord | undefined {
  if (runs.length === 0) return undefined;
  if (rule === "first") return runs[0];
  const label = rule?.startsWith("label:") ? rule.slice(6) : "baseline";
  const hit = [...runs].reverse().find((r) => r.label === label);
  return hit ?? (rule?.startsWith("label:") ? undefined : runs[0]);
}
