// Jev adapter (TypeSafe System One). Key comes from TYPESAFE_API_KEY on the machine that runs jevin.
import fs from "node:fs";
import path from "node:path";
import { inspect } from "node:util";
import { APIConnectionError, APIError, APIUserAbortError, TypeSafeClient, TypeSafeError, type NoulQuestion, type Questions } from "@typesafe-ai/sdk";
import { type Judge, type NoulSpec, type NoulResult, JudgeError } from "./types.ts";
import { Budget } from "./budget.ts";

export interface JevOptions {
  model?: string;
  budget: Budget;
  /** JSONL file that gets the exact payload and answers of every call, so any result can be rerun. */
  logFile?: string;
  client?: TypeSafeClient;
}

/** Only a finite number from 0 to 1 is an answer. The SDK does not check, and null compares like 0, which reads as "no". */
export function isProbability(v: unknown): v is number {
  return typeof v === "number" && v >= 0 && v <= 1;
}

/** Input tokens Jev says it billed, or null when it gave no usable count. */
export function reportedTokens(result: { usage?: { input_tokens?: unknown } | null } | null | undefined): number | null {
  const n = result?.usage?.input_tokens;
  return typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : null;
}

/** Network errors from before a connection was made, so Jev never got the request. */
const NEVER_SENT = ["ENOTFOUND", "EAI_AGAIN", "ECONNREFUSED", "ENETUNREACH", "EHOSTUNREACH", "UND_ERR_CONNECT_TIMEOUT"];

/**
 * Tokens to charge for a call that failed. After a timeout, a lost connection or a server error, Jev may have done
 * the work, and unknown usage is charged at the estimate. A refused or unsent request costs nothing.
 */
export function lostTokens(e: unknown, estimate: number): number {
  if (e instanceof APIError) return e.status >= 500 ? estimate : 0;
  if (e instanceof APIConnectionError) {
    const code = ((e.cause as Error | undefined)?.cause as { code?: string } | undefined)?.code;
    return code && NEVER_SENT.includes(code) ? 0 : estimate;
  }
  if (e instanceof APIUserAbortError) return estimate;
  return e instanceof TypeSafeError || e instanceof JudgeError ? 0 : estimate;
}

/** The error for a failed call. The server or fetch can repeat the key, whole or cut short, and callers print and save this text. */
export function callFailed(e: unknown): JudgeError {
  // Anything can be thrown, null too.
  let text = `Jev call failed: ${e instanceof Error ? e.message : inspect(e)}`;
  const key = process.env.TYPESAFE_API_KEY?.trim() ?? "";
  for (let n = key.length; n >= 8; n--) text = text.replaceAll(key.slice(0, n), "[key]");
  return new JudgeError(text);
}

export class JevJudge implements Judge {
  private client: TypeSafeClient | undefined;
  private readonly opts: JevOptions;

  constructor(opts: JevOptions) {
    this.opts = opts;
    this.client = opts.client;
  }

  private getClient(): TypeSafeClient {
    if (!this.client) {
      if (!process.env.TYPESAFE_API_KEY) throw new JudgeError("TYPESAFE_API_KEY is not set");
      this.client = new TypeSafeClient(this.opts.model ? { defaultModel: this.opts.model } : {});
    }
    return this.client;
  }

  async nouls(state: Record<string, unknown>, questions: Record<string, NoulSpec>, signal?: AbortSignal): Promise<NoulResult> {
    const qs: Questions = {};
    for (const [name, q] of Object.entries(questions)) {
      const nq: NoulQuestion = { type: "noul", instructions: q.instructions };
      if (q.criteria) nq.criteria = { ...q.criteria };
      qs[name] = nq;
    }
    const request = { state: state as Record<string, string>, questions: qs };
    const estimate = Budget.estimateTokens(request);
    this.opts.budget.check(estimate);
    let result;
    try {
      result = await this.getClient().systemOne(request, { signal });
    } catch (e) {
      const lost = lostTokens(e, estimate);
      if (lost) this.opts.budget.record(lost);
      throw callFailed(e);
    }
    const inputTokens = reportedTokens(result);
    // Unknown usage: charge the estimate so the cap still holds.
    this.opts.budget.record(inputTokens ?? estimate);
    const answers: Record<string, number> = {};
    for (const name of Object.keys(questions)) {
      const a = result?.answers?.[name];
      if (!a || a.type !== "noul" || !isProbability(a.noul)) throw new JudgeError(`Jev gave no noul answer for "${name}"`);
      answers[name] = a.noul;
    }
    if (this.opts.logFile) {
      fs.mkdirSync(path.dirname(this.opts.logFile), { recursive: true });
      fs.appendFileSync(
        this.opts.logFile,
        JSON.stringify({ at: new Date().toISOString(), model: result.model, request, answers, usage: result.usage }) + "\n",
      );
    }
    return { answers, model: result.model, inputTokens };
  }
}
