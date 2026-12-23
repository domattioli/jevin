// A Decider asks Jev any mix of typed questions (noul, choice, score) in one call.
// The patterns in this folder use it. Tests pass a fake.
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, type Questions } from "@typesafe-ai/sdk";
import { Budget } from "../judge/budget.ts";
import { callFailed, lostTokens, reportedTokens } from "../judge/jev.ts";
import { JudgeError } from "../judge/types.ts";

export type Answer =
  | { type: "noul"; noul: number }
  | { type: "choice"; choice: string; confidence: number; probabilities: Record<string, number> }
  | { type: "score"; score: number; confidence: number; probabilities: Record<string, number> };

export interface DecideResult {
  answers: Record<string, Answer>;
  model: string;
  inputTokens: number | null;
}

export interface Decider {
  ask(state: Record<string, unknown>, questions: Questions, signal?: AbortSignal): Promise<DecideResult>;
}

/** Case and line breaks do not matter in a text rule. Every symbol does: "-5" is not "5", and "C++" is not "C#". */
export const flat = (s: string): string => s.toLowerCase().replace(/\s+/g, " ").trim();

/** The part of TypeSafeClient this needs. */
export interface SystemOneLike {
  systemOne(req: { state: Record<string, unknown>; questions: Questions }, opts?: { signal?: AbortSignal }): PromiseLike<{
    model: string;
    answers: Record<string, unknown>;
    usage: { input_tokens: number | null };
  }>;
}

export interface JevDeciderOptions {
  budget: Budget;
  model?: string;
  /** JSONL log of every request and answer, so any result can be rerun. */
  logFile?: string;
  client?: SystemOneLike;
}

const isProb = (x: unknown): boolean => typeof x === "number" && x >= 0 && x <= 1;

/** Why an answer cannot be used, or null. A missing or out-of-range number must not reach a threshold: null and -5 would read as "no". */
function badAnswer(a: Answer): string | null {
  if (a.type === "noul") return isProb(a.noul) ? null : `noul ${a.noul}`;
  if (!isProb(a.confidence)) return `confidence ${a.confidence}`;
  if (!a.probabilities || typeof a.probabilities !== "object") return "no probabilities";
  const bad = Object.entries(a.probabilities).find(([, p]) => !isProb(p));
  if (bad) return `probability ${bad[1]} for "${bad[0]}"`;
  if (a.type === "score" && !Number.isFinite(a.score)) return `score ${a.score}`;
  return null;
}

export class JevDecider implements Decider {
  private client: SystemOneLike | undefined;
  private readonly opts: JevDeciderOptions;
  constructor(opts: JevDeciderOptions) {
    this.opts = opts;
    this.client = opts.client;
  }

  private getClient(): SystemOneLike {
    if (!this.client) {
      if (!process.env.TYPESAFE_API_KEY) throw new JudgeError("TYPESAFE_API_KEY is not set");
      this.client = new TypeSafeClient(this.opts.model ? { defaultModel: this.opts.model } : {}) as unknown as SystemOneLike;
    }
    return this.client;
  }

  async ask(state: Record<string, unknown>, questions: Questions, signal?: AbortSignal): Promise<DecideResult> {
    const request = { state, questions };
    const estimate = Budget.estimateTokens(request);
    this.opts.budget.check(estimate);
    let r;
    try {
      r = await this.getClient().systemOne(request, { signal });
    } catch (e) {
      const lost = lostTokens(e, estimate);
      if (lost) this.opts.budget.record(lost);
      throw callFailed(e);
    }
    const inputTokens = reportedTokens(r);
    // Unknown usage: charge the estimate so the cap still holds.
    this.opts.budget.record(inputTokens ?? estimate);
    const answers: Record<string, Answer> = {};
    for (const [name, q] of Object.entries(questions)) {
      const a = r?.answers?.[name] as Answer | undefined;
      if (!a || a.type !== q.type) throw new JudgeError(`Jev gave no ${q.type} answer for "${name}"`);
      const bad = badAnswer(a);
      if (bad) throw new JudgeError(`Jev gave an unusable ${q.type} answer for "${name}": ${bad}`);
      answers[name] = a;
    }
    if (this.opts.logFile) {
      fs.mkdirSync(path.dirname(this.opts.logFile), { recursive: true });
      fs.appendFileSync(this.opts.logFile, JSON.stringify({ at: new Date().toISOString(), model: r.model, request, answers, usage: r.usage }) + "\n");
    }
    return { answers, model: r.model, inputTokens };
  }
}

/** Where a decision came from. "fallback" covers unsure Jev answers and failed calls (see error). */
export type Source = "rule" | "jev" | "fallback";

/** Make a safe Jev label from any text: lower case, a-z 0-9 _, starts with a letter. Unique within `taken`. */
export function labelFor(text: string, taken: Set<string>, prefix = "c"): string {
  let base = `${prefix}_${text.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, "").slice(0, 40)}`;
  if (base === `${prefix}_`) base = `${prefix}_x`;
  let label = base;
  for (let i = 2; taken.has(label); i++) label = `${base}_${i}`;
  taken.add(label);
  return label;
}

export function chunk<T>(xs: T[], n: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < xs.length; i += n) out.push(xs.slice(i, i + n));
  return out;
}
