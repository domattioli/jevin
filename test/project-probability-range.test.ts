import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { FakeJudge, tmpdir } from "./helpers.ts";
import { Budget } from "../src/judge/budget.ts";
import { runGate } from "../src/project/gates.ts";
import { extractOne, JevDecider, route, verifyClaims } from "../src/patterns/index.ts";

const ctx = { cwd: "/", vars: {}, checkOutput: () => undefined };
const GATE = { id: "g", question: "Does the outline keep every claim?", flip: "Does the outline drop a claim?", state: { text: "hello" } };

/** JevDecider over a fake client that returns these raw answers. */
function decider(answers: Record<string, unknown>) {
  const budget = new Budget(path.join(tmpdir(), "b.json"), 10);
  return { budget, jev: new JevDecider({ budget, client: { systemOne: async () => ({ model: "m", answers, usage: { input_tokens: 100 } }) } }) };
}

test("gates: a number that is not a probability is an error, never a yes or a no", async () => {
  for (const [question, flip] of [[7, -5], [-5, 7], [1.5, 0], [0.9, -0.1], [NaN, 0.1], [Infinity, 0]]) {
    const r = await runGate(GATE, new FakeJudge({ question, flip }), ctx);
    assert.equal(r.outcome, "error", `${question} / ${flip}: ${r.reason}`);
    assert.match(r.reason, /not a probability/);
    assert.equal(r.p, null);
  }
  assert.equal((await runGate(GATE, new FakeJudge({ question: 1, flip: 0 }), ctx)).outcome, "pass");
  // A control with a bad number makes the gate an error too.
  const control = { ...GATE, controls: [{ id: "c", expect: "no" as const, state: { text: "bad" } }] };
  const byText = { nouls: async (s: Record<string, unknown>) => ({ answers: s.text === "bad" ? { question: -5, flip: 7 } : { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 }) };
  assert.equal((await runGate(control, byText, ctx)).outcome, "error");
});

test("patterns: Jev answers with missing or out-of-range numbers are failed calls", async () => {
  const claim = [{ id: "x", claim: "c", passage: "p" }];
  for (const [a, b] of [[-5, 7], [7, -5], [null, 0.9], ["0.1", "0.9"]]) {
    const { jev, budget } = decider({ supported_0: { type: "noul", noul: a }, unsupported_0: { type: "noul", noul: b } });
    const [v] = await verifyClaims(jev, claim);
    assert.equal(v.verdict, "error", `${a} / ${b}: ${v.reason}`);
    assert.match(v.reason, /unusable noul answer/);
    assert.equal(budget.ledger.calls, 1); // the call was made, so its spend counts
  }
  // No confidence: "none of these" must not count as a decision.
  const none = await extractOne(decider({ pick: { type: "choice", choice: "none_of_these" } }).jev, { field: "f", description: "d", text: "t", candidates: ["a", "b"] });
  assert.deepEqual([none.value, none.source], [null, "fallback"]);
  assert.match(none.error ?? "", /unusable choice answer for "pick": confidence undefined/);
  const routes = [{ id: "billing", description: "Questions about invoices" }, { id: "meshing", description: "Questions about meshes" }];
  const r = await route(decider({ route: { type: "choice", choice: "billing", confidence: 7, probabilities: { billing: 1 } } }).jev, { message: "m" }, { routes });
  assert.deepEqual([r.route, r.source], [null, "fallback"]);
});
