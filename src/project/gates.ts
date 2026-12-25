// Jev gates: narrow yes/no questions at decision points, each with a flip test.
// The flip test asks the same question with opposite framing in the same call.
// If the two answers are not clear opposites, the gate is unusable: it counts as neither pass nor fail.
import fs from "node:fs";
import path from "node:path";
import { BudgetExceeded } from "../judge/budget.ts";
import { JudgeError, type Judge, type NoulSpec } from "../judge/types.ts";
import type { GateSpec, StateSource } from "./schema.ts";
import { fill } from "./load.ts";

export const NOUL_YES = 0.7;
export const NOUL_NO = 0.3;
export const DEFAULT_MAX_CHARS = 20_000;

export type Verdict = "yes" | "no" | "unsure";

export function verdict(p: number): Verdict {
  if (p >= NOUL_YES) return "yes";
  if (p <= NOUL_NO) return "no";
  return "unsure";
}

export interface GateResult {
  id: string;
  outcome: "pass" | "fail" | "unusable" | "error" | "skipped";
  reason: string;
  p: number | null;
  pFlip: number | null;
  verdict: Verdict | null;
  flipVerdict: Verdict | null;
  /** |p + pFlip - 1|. 0 = perfectly mirrored answers. Large = framing moves the answer. */
  flipGap?: number;
  controls?: { id: string; outcome: string; reason: string; p: number | null; pFlip: number | null }[];
  model?: string;
}

/** Pure decision from the two probabilities. */
export function decideGate(expect: "yes" | "no", p: number, pFlip: number): Pick<GateResult, "outcome" | "reason" | "verdict" | "flipVerdict"> {
  const v = verdict(p);
  const vf = verdict(pFlip);
  const opposite = (v === "yes" && vf === "no") || (v === "no" && vf === "yes");
  if (!opposite) return { outcome: "unusable", reason: `flip test failed: question ${v} (${p.toFixed(2)}), flip ${vf} (${pFlip.toFixed(2)})`, verdict: v, flipVerdict: vf };
  return v === expect
    ? { outcome: "pass", reason: `answer ${v}, flip ${vf}`, verdict: v, flipVerdict: vf }
    : { outcome: "fail", reason: `answer ${v}, want ${expect}; flip ${vf}`, verdict: v, flipVerdict: vf };
}

export interface GateContext {
  cwd: string;
  vars: Record<string, string>;
  checkOutput: (id: string, stream: "stdout" | "stderr") => string | undefined;
}

/** The text that is sent: cut to `max` characters, plus a note that says so. */
export function cut(text: string, max: number): string {
  return text.length <= max ? text : `${text.slice(0, max)}\n[cut: ${text.length - max} more characters]`;
}

export function buildState(spec: GateSpec, ctx: GateContext): Record<string, string> {
  const max = spec.maxChars ?? DEFAULT_MAX_CHARS;
  const state: Record<string, string> = {};
  for (const [k, src] of Object.entries(spec.state) as [string, StateSource][]) {
    let text: string;
    if (typeof src === "string") text = fill(src, ctx.vars);
    else if ("file" in src) text = fs.readFileSync(path.resolve(ctx.cwd, fill(src.file, ctx.vars)), "utf8");
    else {
      const o = ctx.checkOutput(src.check, src.stream ?? "stdout");
      if (o === undefined) throw new Error(`check "${src.check}" has no output (not run yet, or skipped)`);
      text = o;
    }
    state[k] = cut(text, max);
  }
  return state;
}

export function gateQuestions(spec: GateSpec): Record<string, NoulSpec> {
  const q: NoulSpec = { instructions: spec.question };
  const f: NoulSpec = { instructions: spec.flip };
  if (spec.criteria) q.criteria = spec.criteria;
  if (spec.flipCriteria) f.criteria = spec.flipCriteria;
  return { question: q, flip: f };
}

/** One question + flip on one state. Throws on judge failure. */
async function ask(spec: GateSpec, judge: Judge, state: Record<string, string>, expect: "yes" | "no") {
  const r = await judge.nouls(state, gateQuestions(spec));
  const p = r.answers.question;
  const pFlip = r.answers.flip;
  if (typeof p !== "number" || typeof pFlip !== "number") throw new JudgeError("judge gave no answer");
  // Outside 0 to 1 is not a probability. Without this, -5 reads as "no" and 7 as "yes". NaN fails here too.
  for (const x of [p, pFlip]) if (!(x >= 0 && x <= 1)) throw new JudgeError(`judge gave ${x}, which is not a probability`);
  return { p, pFlip, model: r.model, ...decideGate(expect, p, pFlip) };
}

function failure(e: unknown): Pick<GateResult, "outcome" | "reason"> {
  // A failed call is an error, never a "no". A spend stop is a skip.
  if (e instanceof BudgetExceeded) return { outcome: "skipped", reason: e.message };
  return { outcome: "error", reason: (e as Error).message };
}

export async function runGate(spec: GateSpec, judge: Judge | undefined, ctx: GateContext): Promise<GateResult> {
  const empty = { id: spec.id, p: null, pFlip: null, verdict: null, flipVerdict: null };
  if (!judge) return { ...empty, outcome: "skipped", reason: "judge is off" };
  let state: Record<string, string>;
  try {
    state = buildState(spec, ctx);
  } catch (e) {
    return { ...empty, outcome: "error", reason: `cannot build state: ${(e as Error).message}` };
  }
  let main;
  try {
    main = await ask(spec, judge, state, spec.expect ?? "yes");
  } catch (e) {
    return { ...empty, ...failure(e) };
  }
  const result: GateResult = { id: spec.id, ...main, flipGap: Math.abs(main.p + main.pFlip - 1) };
  if (main.outcome === "unusable" || !spec.controls?.length) return result;

  // Controls: the same question on inputs with a known answer. A wrong or unsure control
  // means the question cannot tell good input from bad, so the gate is not trustworthy.
  result.controls = [];
  for (const c of spec.controls) {
    let cState: Record<string, string>;
    try {
      cState = { ...state, ...buildState({ ...spec, state: c.state }, ctx) };
    } catch (e) {
      result.controls.push({ id: c.id, outcome: "error", reason: `cannot build state: ${(e as Error).message}`, p: null, pFlip: null });
      continue;
    }
    try {
      const a = await ask(spec, judge, cState, c.expect);
      result.controls.push({ id: c.id, outcome: a.outcome, reason: a.reason, p: a.p, pFlip: a.pFlip });
    } catch (e) {
      result.controls.push({ id: c.id, ...failure(e), p: null, pFlip: null });
    }
  }
  const bad = result.controls.find((c) => c.outcome !== "pass");
  if (bad) {
    const why = bad.outcome === "fail" ? "gave the wrong answer" : bad.outcome === "unusable" ? "failed the flip test" : `could not run (${bad.reason})`;
    return { ...result, outcome: bad.outcome === "error" || bad.outcome === "skipped" ? bad.outcome : "unusable", reason: `control ${bad.id} ${why}; main: ${main.reason}` };
  }
  return { ...result, reason: `${main.reason}; ${result.controls.length} control(s) right` };
}
