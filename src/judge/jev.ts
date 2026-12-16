// Jev adapter (TypeSafe System One). Key comes from TYPESAFE_API_KEY on the machine that runs jevin.
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, type NoulQuestion, type Questions } from "@typesafe-ai/sdk";
import { type Judge, type NoulSpec, type NoulResult, JudgeError } from "./types.ts";
import { Budget } from "./budget.ts";

export interface JevOptions {
  model?: string;
  budget: Budget;
  /** JSONL file that gets the exact payload and answers of every call, so any result can be rerun. */
  logFile?: string;
  client?: TypeSafeClient;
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
    this.opts.budget.check(Budget.estimateTokens(request));
    let result;
    try {
      result = await this.getClient().systemOne(request, { signal });
    } catch (e) {
      throw new JudgeError(`Jev call failed: ${(e as Error).message}`);
    }
    const inputTokens = result.usage.input_tokens;
    // Unknown usage: charge the estimate so the cap still holds.
    this.opts.budget.record(inputTokens ?? Budget.estimateTokens(request));
    const answers: Record<string, number> = {};
    for (const name of Object.keys(questions)) {
      const a = result.answers[name];
      if (!a || a.type !== "noul") throw new JudgeError(`Jev gave no noul answer for "${name}"`);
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
