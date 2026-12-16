import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Judge, NoulResult } from "../src/judge/types.ts";
import { JudgeError } from "../src/judge/types.ts";

export function tmpdir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "jevin-test-"));
}

/** Fake judge: fixed probabilities per question, or an error. Never calls the network. */
export class FakeJudge implements Judge {
  calls = 0;
  private readonly answer: Record<string, number> | "error";
  constructor(answer: Record<string, number> | "error") {
    this.answer = answer;
  }
  async nouls(_s: Record<string, unknown>, questions: Record<string, unknown>): Promise<NoulResult> {
    this.calls++;
    if (this.answer === "error") throw new JudgeError("network down");
    const answers: Record<string, number> = {};
    for (const k of Object.keys(questions)) answers[k] = this.answer[k] ?? this.answer["*"] ?? 0;
    return { answers, model: "fake", inputTokens: 10 };
  }
}
