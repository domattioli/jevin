import { test } from "node:test";
import assert from "node:assert/strict";
import type { Questions } from "@typesafe-ai/sdk";
import { Budget } from "../src/judge/budget.ts";
import { JudgeError } from "../src/judge/types.ts";
import {
  checkRoutes, evaluate, extractOne, JevDecider, labelFor, mapToEnum, rankAgainst, route, supportFrom, verifyClaims,
  type Answer, type Decider, type DecideResult,
} from "../src/patterns/index.ts";
import { tmpdir } from "./helpers.ts";
import path from "node:path";

/** Fake Jev: answer(name, question, state) gives each answer. Counts calls. */
class Fake implements Decider {
  calls = 0;
  last: { state: Record<string, unknown>; questions: Questions } | undefined;
  private answer: (name: string, q: Questions[string], state: Record<string, unknown>) => Answer;
  constructor(answer: (name: string, q: Questions[string], state: Record<string, unknown>) => Answer) {
    this.answer = answer;
  }
  async ask(state: Record<string, unknown>, questions: Questions): Promise<DecideResult> {
    this.calls++;
    this.last = { state, questions };
    const answers: Record<string, Answer> = {};
    for (const [n, q] of Object.entries(questions)) answers[n] = this.answer(n, q, state);
    return { answers, model: "fake", inputTokens: 10 };
  }
}
const choice = (choice: string, confidence: number, probabilities: Record<string, number>): Answer => ({ type: "choice", choice, confidence, probabilities });
const failing: Decider = { ask: async () => { throw new JudgeError("boom"); } };

const ROUTES = [
  { id: "billing", description: "Questions about invoices, charges and refunds.", match: [/\binvoice #\d+/i] },
  { id: "meshing", description: "Questions about mesh generation and element quality." },
  { id: "small_talk", description: "Greetings and chat with no task in it." },
];

test("route: rule first, then Jev, then fallback with top routes", async () => {
  checkRoutes(ROUTES);
  assert.throws(() => checkRoutes([{ id: "a", description: "x" }]), /lower-case name.*concrete description.*at least 2/);
  const sure = new Fake(() => choice("meshing", 0.9, { billing: 0.05, meshing: 0.9, small_talk: 0.05 }));
  const r1 = await route(sure, { message: "Where is invoice #42?" }, { routes: ROUTES });
  assert.equal(r1.route, "billing");
  assert.equal(r1.source, "rule");
  assert.equal(sure.calls, 0);
  const r2 = await route(sure, { message: "Quads flip when I reorder vertices", recent: ["hi"] }, { routes: ROUTES });
  assert.deepEqual([r2.route, r2.source], ["meshing", "jev"]);
  assert.deepEqual(sure.last?.state, { message: "Quads flip when I reorder vertices", recent_messages: ["hi"] });
  const sticky = await route(sure, { message: "and another thing", current: "meshing" }, { routes: ROUTES });
  assert.deepEqual([sticky.route, sticky.source, sure.calls], ["meshing", "rule", 1]);
  const unsure = new Fake(() => choice("billing", 0.4, { billing: 0.4, meshing: 0.35, small_talk: 0.25 }));
  const r3 = await route(unsure, { message: "hmm" }, { routes: ROUTES, fallback: () => "small_talk" });
  assert.deepEqual([r3.route, r3.source], ["small_talk", "fallback"]);
  assert.deepEqual(r3.top.map((t) => t.id), ["billing", "meshing", "small_talk"]);
  const r4 = await route(unsure, { message: "hmm" }, { routes: ROUTES });
  assert.equal(r4.route, null);
  assert.match(r4.reason, /ask the user/);
  const r5 = await route(failing, { message: "hmm" }, { routes: ROUTES, fallback: () => "meshing" });
  assert.deepEqual([r5.route, r5.source, r5.error], ["meshing", "fallback", "boom"]);
});

test("verify: rules, flip test, batching, error is never unsupported", async () => {
  assert.equal(supportFrom(0.9, 0.1).verdict, "supported");
  assert.equal(supportFrom(0.1, 0.9).verdict, "unsupported");
  assert.equal(supportFrom(0.8, 0.6).verdict, "unsure");
  const f = new Fake((n, _q, s) => {
    const i = n.split("_").pop()!;
    const good = String(s[`claim_${i}`]).includes("Harness");
    const p = n.startsWith("supported") ? (good ? 0.9 : 0.1) : good ? 0.1 : 0.9;
    return { type: "noul", noul: p };
  });
  const items = [
    { id: "empty", claim: "Anything at all here.", passage: " " },
    { id: "quote", claim: "the harness scans skills once at session start", passage: "Note: the harness scans skills once at session start." },
    ...Array.from({ length: 5 }, (_, k) => ({ id: `c${k}`, claim: k % 2 ? "Harness reloads" : "Needs a reboot", passage: "p" })),
  ];
  const v = await verifyClaims(f, items, { batch: 4 });
  assert.deepEqual(v.map((x) => [x.id, x.verdict, x.source]), [
    ["empty", "unsupported", "rule"], ["quote", "supported", "rule"],
    ["c0", "unsupported", "jev"], ["c1", "supported", "jev"], ["c2", "unsupported", "jev"], ["c3", "supported", "jev"], ["c4", "unsupported", "jev"],
  ]);
  assert.equal(f.calls, 2); // 5 claims, 4 per call
  const e = await verifyClaims(failing, [{ id: "x", claim: "c", passage: "p" }]);
  assert.equal(e[0].verdict, "error");
});

test("extract: one candidate is a rule, several go to Jev, none and unsure give null", async () => {
  const text = "Sent Dec 3. Please reply by Dec 9. Office closed Dec 24.";
  const pattern = /Dec \d+/;
  assert.equal((await extractOne(undefined, { field: "due", description: "reply deadline", text: "by Dec 9", pattern })).value, "Dec 9");
  assert.equal((await extractOne(undefined, { field: "due", description: "x", text: "no date", pattern })).value, null);
  const f = new Fake((_n, q) => {
    const crit = (q as { criteria: Record<string, string> }).criteria;
    const label = Object.keys(crit).find((k) => crit[k] === "Dec 9")!;
    return choice(label, 0.85, { [label]: 0.85 });
  });
  const r = await extractOne(f, { field: "due", description: "reply deadline", text, pattern });
  assert.deepEqual([r.value, r.source, r.candidates.length], ["Dec 9", "jev", 3]);
  const none = new Fake(() => choice("none_of_these", 0.9, {}));
  assert.deepEqual([(await extractOne(none, { field: "due", description: "x", text, pattern })).value], [null]);
  const unsure = new Fake(() => choice("c_dec_9", 0.3, {}));
  const u = await extractOne(unsure, { field: "due", description: "x", text, pattern });
  assert.deepEqual([u.value, u.source], [null, "fallback"]);
  const m = await mapToEnum(undefined, { field: "state", value: "In Progress", allowed: { in_progress: "being worked on", done: "finished" } });
  assert.deepEqual([m.value, m.source], ["in_progress", "rule"]);
  const mj = new Fake(() => choice("v_done", 0.8, {}));
  assert.equal((await mapToEnum(mj, { field: "state", value: "shipped", allowed: { in_progress: "being worked on", done: "finished" } })).value, "done");
  const taken = new Set<string>();
  assert.equal(labelFor("Dec 9", taken), "c_dec_9");
  assert.equal(labelFor("dec-9", taken), "c_dec_9_2");
});

test("rank: rubric labels, code sorts, failed items last", async () => {
  const items = [
    { id: "1", text: "Docs typo in README" },
    { id: "2", text: "Quad quality differs after vertex reorder" },
    { id: "3", text: "Element orientation flips for some quads" },
    { id: "4", text: "quad quality changes when vertex order changes" },
  ];
  const f = new Fake((n, _q, s) => {
    const t = String(s[`item_${n.split("_").pop()}`]);
    if (t.includes("reorder")) return choice("same_bug", 0.8, { same_bug: 0.8, related: 0.15, unrelated: 0.05 });
    if (t.includes("orientation")) return choice("related", 0.7, { same_bug: 0.1, related: 0.7, unrelated: 0.2 });
    return choice("unrelated", 0.9, { same_bug: 0.02, related: 0.08, unrelated: 0.9 });
  });
  const r = await rankAgainst(f, "Quad quality changes when vertex order changes", items);
  assert.deepEqual(r.map((x) => [x.id, x.label, x.source]), [["4", "same_bug", "rule"], ["2", "same_bug", "jev"], ["3", "related", "jev"], ["1", "unrelated", "jev"]]);
  assert.ok(Math.abs((r[1].score ?? 0) - 0.875) < 1e-9);
  assert.equal(f.calls, 1);
  const e = await rankAgainst(failing, "q", [{ id: "a", text: "x" }, { id: "b", text: "q" }]);
  assert.deepEqual(e.map((x) => [x.id, x.score]), [["b", 1], ["a", null]]);
});

test("evaluate: accuracy, misroutes, fallback rate, baseline agreement, latency", async () => {
  const cases = [
    { id: "a", input: "invoice #1", gold: "billing" },
    { id: "b", input: "mesh", gold: "meshing" },
    { id: "c", input: "hello", gold: "small_talk" },
    { id: "d", input: "??", gold: "meshing" },
  ];
  const run = async (i: string) =>
    i.startsWith("invoice") ? { value: "billing", source: "rule" as const } : i === "mesh" ? { value: "meshing", source: "jev" as const } : i === "hello" ? { value: "billing", source: "jev" as const } : { value: null, source: "fallback" as const };
  let t = 0;
  const rep = await evaluate(cases, run, { baseline: () => "meshing", now: () => (t += 5) });
  assert.equal(rep.n, 4);
  assert.equal(rep.accuracy, 2 / 3);
  assert.equal(rep.wrong, 1);
  assert.equal(rep.fallbackRate, 0.25);
  assert.equal(rep.ruleRate, 0.25);
  assert.equal(rep.endToEndAccuracy, 0.5);
  assert.deepEqual(rep.baseline, { accuracy: 0.5, agreeWithNew: 0.25 });
  assert.equal(rep.latencyMs.p50, 5);
  assert.deepEqual(rep.misses.map((m) => m.id), ["c", "d"]);
});

test("JevDecider: budget check before the call, ledger after, typed answers checked", async () => {
  const dir = tmpdir();
  const budget = new Budget(path.join(dir, "b.json"), 10);
  const client = {
    async systemOne() {
      return { model: "jev-x", answers: { r: { type: "choice", choice: "meshing", confidence: 0.9, probabilities: { meshing: 0.9 } } }, usage: { input_tokens: 1000 } };
    },
  };
  const d = new JevDecider({ budget, client, logFile: path.join(dir, "log.jsonl") });
  const r = await d.ask({ message: "m" }, { r: { type: "choice", instructions: "Which?", criteria: { meshing: "mesh" } } });
  assert.equal((r.answers.r as { choice: string }).choice, "meshing");
  assert.ok(budget.ledger.spentUsd > 0);
  await assert.rejects(d.ask({}, { r: { type: "noul", instructions: "Is it?" } }), /no noul answer/);
  const broke = new JevDecider({ budget: new Budget(path.join(dir, "c.json"), 0), client });
  await assert.rejects(broke.ask({ m: "x" }, { r: { type: "noul", instructions: "Is it?" } }), /would pass the cap/);
});
