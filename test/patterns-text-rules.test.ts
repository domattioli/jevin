import { test } from "node:test";
import assert from "node:assert/strict";
import { mapToEnum, rankAgainst, route, verifyClaims, type Answer, type Decider } from "../src/patterns/index.ts";
import { sortRanked } from "../src/patterns/rank.ts";

/** Fake Jev that gives the next answer for each question. */
const jev = (...answers: Answer[]): Decider => ({
  ask: async (_s, questions) => ({ answers: Object.fromEntries(Object.keys(questions).map((k) => [k, answers.shift()!])), model: "fake", inputTokens: 1 }),
});
const label = (choice: string): Answer => ({ type: "choice", choice, confidence: 0.9, probabilities: { [choice]: 0.9 } });

test("verify: a claim whose numbers or signs differ from the passage is not a quote", async () => {
  const pairs = [
    ["The solver stops after exactly 15", "The solver stops after exactly 150 steps."],
    ["The solver stops after exactly 15", "The solver stops after exactly 15.5 seconds."],
    ["The solver stops after exactly 15.", "The solver stops after exactly 15 000 steps."],
    ["The offset of the last row is 5.", "The offset of the last row is -5."],
    ["The limit is 1.5 seconds per call.", "The limit is 1 5 seconds per call."],
    ["Quality must be > 5 on every quad.", "Quality must be < 5 on every quad."],
    ["Able to run the whole suite now.", "The runner is unable to run the whole suite now."],
  ];
  // No judge: only the rule can say "supported".
  const v = await verifyClaims(undefined, pairs.map(([claim, passage], i) => ({ id: `${i}`, claim, passage })));
  assert.deepEqual(v.map((x) => x.verdict), pairs.map(() => "unsure"));
  // Case, line breaks, end punctuation and quote marks still do not matter.
  const same = ['Note: "The solver stops\nafter exactly 15", they said.', "the solver stops after exactly 15", "First 15. The solver stops after exactly 150. The solver stops after exactly 15."];
  const ok = await verifyClaims(undefined, same.map((passage, i) => ({ id: `${i}`, claim: "The solver stops after exactly 15.", passage })));
  assert.deepEqual(ok.map((x) => [x.verdict, x.source]), same.map(() => ["supported", "rule"]));
});

test("verify and rank: two items with the same id keep their own results", async () => {
  const claims = [{ id: "x", claim: "a", passage: "" }, { id: "x", claim: "The solver stops after 15 steps", passage: "The solver stops after 15 steps." }];
  assert.deepEqual((await verifyClaims(undefined, claims)).map((v) => v.verdict), ["unsupported", "supported"]);
  const r = await rankAgainst(jev(label("unrelated")), "crash on save", [{ id: "x", text: "crash on save" }, { id: "x", text: "typo" }]);
  assert.deepEqual(r.map((x) => x.label), ["same_bug", "unrelated"]);
});

test("rank: only the same text is a duplicate by rule", async () => {
  const differ = [["Сбой при сохранении", "Опечатка в тексте"], ["Crash in C++ parser", "Crash in C# parser"], ["Fails when x > 0", "Fails when x < 0"]];
  for (const [query, text] of differ) assert.equal((await rankAgainst(undefined, query, [{ id: "1", text }]))[0].label, null, text);
  assert.equal((await rankAgainst(undefined, "Сбой при сохранении", [{ id: "1", text: "сбой  при сохранении" }]))[0].label, "same_bug");
});

test("rank: an unknown label is no decision, and failed items sort below negative scores", async () => {
  const [r] = await rankAgainst(jev(label("same_bugg")), "q", [{ id: "1", text: "t" }]);
  assert.deepEqual([r.label, r.score, r.source], [null, null, "fallback"]);
  assert.match(r.reason, /unknown label "same_bugg"/);
  const item = (id: string, score: number | null) => ({ id, score, label: null, confidence: null, probabilities: null, source: "jev" as const, reason: "" });
  assert.deepEqual(sortRanked([item("failed", null), item("bad", -2), item("good", 1)]).map((x) => x.id), ["good", "bad", "failed"]);
});

test("route: a rule with the g flag matches every time", async () => {
  const routes = [{ id: "billing", description: "Questions about invoices", match: [/invoice/g] }, { id: "meshing", description: "Questions about meshes" }];
  const got = [];
  for (let i = 0; i < 3; i++) got.push((await route(undefined, { message: "Where is my invoice" }, { routes })).route);
  assert.deepEqual(got, ["billing", "billing", "billing"]);
});

test("extract: a sign in an enum value is part of the value", async () => {
  const allowed = { A: "top", "A-": "near the top", "1": "up", "-1": "down", in_progress: "being worked on" };
  const got = [];
  for (const value of ["A-", "-1", " a ", "In-Progress", "in progress"]) got.push((await mapToEnum(undefined, { field: "f", value, allowed })).value);
  assert.deepEqual(got, ["A-", "-1", "A", "in_progress", "in_progress"]);
  assert.equal((await mapToEnum(undefined, { field: "f", value: "-1", allowed: { "1": "up", "0": "none" } })).value, null);
});
