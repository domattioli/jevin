// Dry-run cost estimate for a project's Jev gates. Makes no Jev call and runs no check.
import fs from "node:fs";
import path from "node:path";
import { Budget, JEV_USD_PER_INPUT_TOKEN } from "../judge/budget.ts";
import { cut, DEFAULT_MAX_CHARS, gateQuestions } from "./gates.ts";
import { fill, type LoadedProject } from "./load.ts";
import type { GateSpec, StateSource } from "./schema.ts";

export interface GateEstimate {
  id: string;
  /** Main call plus one per control. */
  calls: number;
  tokens: number;
  usd: number;
  /** True when some state was not readable now, so its size is the maxChars upper bound. */
  upperBound: boolean;
}

export interface Estimate {
  gates: GateEstimate[];
  calls: number;
  tokens: number;
  usd: number;
  upperBound: boolean;
  /** The config's per-run spend limit. */
  maxUsd: number;
  fitsRun: boolean;
}

/** Text of one state source as far as it can be known before a run. */
function sizeOf(src: StateSource, max: number, cwd: string, vars: Record<string, string>): { text: string; known: boolean } {
  if (typeof src === "string") return { text: cut(fill(src, vars), max), known: true };
  if ("file" in src) {
    const f = path.resolve(cwd, fill(src.file, vars));
    if (!f.includes("{out}")) {
      try {
        return { text: cut(fs.readFileSync(f, "utf8"), max), known: true };
      } catch {
        // Missing, a folder, or not readable. The gate reports it when it runs; an estimate must not stop the run.
      }
    }
  }
  // Check output, or a file that a check makes: assume the cut size.
  return { text: cut("x".repeat(max + 1), max), known: false };
}

function gateEstimate(g: GateSpec, cwd: string, vars: Record<string, string>): GateEstimate {
  const max = g.maxChars ?? DEFAULT_MAX_CHARS;
  const questions = gateQuestions(g);
  let tokens = 0;
  let upperBound = false;
  const states = [g.state, ...(g.controls ?? []).map((c) => ({ ...g.state, ...c.state }))];
  for (const st of states) {
    const state: Record<string, string> = {};
    for (const [k, src] of Object.entries(st) as [string, StateSource][]) {
      const s = sizeOf(src, max, cwd, vars);
      state[k] = s.text;
      if (!s.known) upperBound = true;
    }
    tokens += Budget.estimateTokens({ state, questions });
  }
  return { id: g.id, calls: states.length, tokens, usd: tokens * JEV_USD_PER_INPUT_TOKEN, upperBound };
}

export function estimateProject(p: LoadedProject): Estimate {
  // {out} is not known before a run. Leave it as is, so those files count as unknown.
  const vars = { workdir: p.workdir, out: "{out}", config_dir: p.configDir };
  const gates = p.config.gates.filter((g) => g.enabled !== false).map((g) => gateEstimate(g, p.workdir, vars));
  const usd = gates.reduce((a, g) => a + g.usd, 0);
  return {
    gates,
    calls: gates.reduce((a, g) => a + g.calls, 0),
    tokens: gates.reduce((a, g) => a + g.tokens, 0),
    usd,
    upperBound: gates.some((g) => g.upperBound),
    maxUsd: p.config.budget.maxUsd,
    fitsRun: usd <= p.config.budget.maxUsd,
  };
}
