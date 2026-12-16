import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Budget } from "../src/judge/budget.ts";
import { JudgeError } from "../src/judge/types.ts";
import { buildRequest, SpecError, validateSpec, type TranslateSpec } from "../src/translate/spec.ts";
import { renderMarkdown, runSpec, verdict, type SystemOneClient } from "../src/translate/run.ts";
import { tmpdir } from "./helpers.ts";

const spec: TranslateSpec = {
  text: "is my cover letter too long?",
  state: { cover_letter: "Dear team, ..." },
  questions: {
    too_long: {
      type: "noul",
      instructions: "Is `cover_letter` longer than a hiring manager would read in full?",
      flip: { instructions: "Is `cover_letter` short enough that a hiring manager would read all of it?" },
    },
    tone: { type: "choice", instructions: "What tone does `cover_letter` have?", criteria: { formal: "stiff", warm: "friendly" } },
    fit: { type: "score", instructions: "How well does it show fit?", criteria: ["no fit shown", "some fit", "clear fit"] },
  },
};

function fake(answers: Record<string, unknown>, tokens: number | null = 400): SystemOneClient & { calls: number; last?: unknown } {
  return {
    calls: 0,
    async systemOne(req) {
      this.calls++;
      this.last = req;
      return { model: "jev-fake", answers, usage: { input_tokens: tokens, output_tokens: 0 } };
    },
  };
}

const goodAnswers = {
  too_long: { type: "noul", noul: 0.9 },
  too_long__flip: { type: "noul", noul: 0.15 },
  tone: { type: "choice", choice: "formal", confidence: 0.8, probabilities: { formal: 0.8, warm: 0.2 } },
  fit: { type: "score", score: 1.6, confidence: 0.6, probabilities: { 0: 0.1, 1: 0.2, 2: 0.7 } },
};

test("validateSpec rejects bad specs", () => {
  assert.throws(() => validateSpec({}), SpecError);
  assert.throws(() => validateSpec({ ...spec, state: {} }), SpecError);
  assert.throws(() => validateSpec({ ...spec, questions: { x: { type: "choice", instructions: "q", criteria: { a: "1", b: "2" } } } }), /positional/);
  assert.throws(() => validateSpec({ ...spec, questions: { x: { type: "score", instructions: "q", criteria: ["one"] } } }), SpecError);
  assert.throws(() => validateSpec({ ...spec, questions: { "Bad Name": { type: "noul", instructions: "q" } } }), SpecError);
  assert.equal(validateSpec(structuredClone(spec)).text, spec.text);
});

test("buildRequest bundles flip questions into one call", () => {
  const r = buildRequest(spec);
  assert.deepEqual(Object.keys(r.questions).sort(), ["fit", "tone", "too_long", "too_long__flip"]);
  assert.equal(JSON.stringify(r).includes("cover letter too long"), false, "person's words stay out unless in state");
});

test("runSpec returns three columns, one call, cost recorded", async () => {
  const budget = new Budget(path.join(tmpdir(), "b.json"), 10);
  const c = fake(goodAnswers);
  const cols = await runSpec(c, spec, budget);
  assert.equal(c.calls, 1);
  assert.equal(cols.words, spec.text);
  const [tl, tone, fit] = cols.jevOutput.answers;
  assert.equal(tl!.verdict, "yes");
  assert.equal(tl!.flip!.flipped, false);
  assert.equal(tone!.choice, "formal");
  assert.equal(fit!.score, 1.6);
  assert.ok(cols.jevOutput.costUsd > 0);
  assert.equal(budget.ledger.calls, 1);
  assert.equal(cols.costs.inputTokens, 400);
  assert.ok(cols.costs.flipShare > 0 && cols.costs.flipShare < 1);
  assert.ok(Math.abs(cols.costs.callCostUsd - 400 * 0.042e-6) < 1e-12);
  assert.equal(cols.costs.ledgerCalls, 1);
  assert.ok(cols.costs.remainingUsd < 10);
  const md = renderMarkdown(cols);
  assert.match(md, /flip test share/);
  assert.match(md, /\| Your words \| Jev input \| Jev output \|/);
});

test("flip test flags an answer that changes with framing", async () => {
  const budget = new Budget(path.join(tmpdir(), "b.json"), 10);
  const cols = await runSpec(fake({ ...goodAnswers, too_long__flip: { type: "noul", noul: 0.85 } }), spec, budget);
  assert.equal(cols.jevOutput.answers[0]!.flip!.flipped, true);
  assert.match(cols.jevOutput.answers[0]!.summary, /FLIP/);
});

test("a failed call is an error, not an answer; cap stops before the call", async () => {
  const budget = new Budget(path.join(tmpdir(), "b.json"), 10);
  const broken: SystemOneClient = { systemOne: () => Promise.reject(new Error("down")) };
  await assert.rejects(runSpec(broken, spec, budget), JudgeError);
  const tiny = new Budget(path.join(tmpdir(), "b.json"), 0);
  const c = fake(goodAnswers);
  await assert.rejects(runSpec(c, spec, tiny), /budget/);
  assert.equal(c.calls, 0);
});

test("verdict thresholds", () => {
  assert.equal(verdict(0.8), "yes");
  assert.equal(verdict(0.1), "no");
  assert.equal(verdict(0.5), "unsettled");
});
