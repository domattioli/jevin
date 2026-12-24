// usage: prob.ts <src root>. Offline: fake client only.
import path from "node:path"; import os from "node:os"; import fs from "node:fs";
const W = process.argv[2];
const { Budget } = await import(W + "/src/judge/budget.ts");
const { JevDecider } = await import(W + "/src/patterns/decider.ts");
const { runGate } = await import(W + "/src/project/gates.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "prob-"));
let n = 0;
async function dec(q: any, a: any) {
  const budget = new Budget(path.join(dir, `b${n++}.json`), 10);
  const client = { systemOne: async () => ({ model: "m", answers: { q: a }, usage: { input_tokens: 100 } }) };
  try { const r = await new JevDecider({ budget, client }).ask({ a: "b" }, { q }); return `ok calls=${budget.ledger.calls} ` + JSON.stringify(r.answers.q); }
  catch (e: any) { return `ERR calls=${budget.ledger.calls} ${e.constructor.name}: ${e.message}`; }
}
const C = { type: "choice", instructions: "?", criteria: { a: "x", b: "y" } }, S = { type: "score", instructions: "?", criteria: ["lo", "mid", "hi"] }, N = { type: "noul", instructions: "?" };
const cases: [string, any, any][] = [
  ["noul 0", N, { type: "noul", noul: 0 }], ["noul 1", N, { type: "noul", noul: 1 }], ["noul 1+1e-9", N, { type: "noul", noul: 1.000000001 }], ["noul -1e-17", N, { type: "noul", noul: -1e-17 }],
  ["noul '0.9'", N, { type: "noul", noul: "0.9" }], ["noul null", N, { type: "noul", noul: null }], ["noul NaN", N, { type: "noul", noul: NaN }],
  ["choice good", C, { type: "choice", choice: "a", confidence: 0.9, probabilities: { a: 0.9, b: 0.1 } }],
  ["choice p 1.0000000002", C, { type: "choice", choice: "a", confidence: 1, probabilities: { a: 1.0000000002, b: 0 } }],
  ["choice empty probs", C, { type: "choice", choice: "a", confidence: 0.9, probabilities: {} }],
  ["choice probs array", C, { type: "choice", choice: "a", confidence: 0.9, probabilities: [0.9] }],
  ["choice conf missing", C, { type: "choice", choice: "a", probabilities: { a: 0.9 } }],
  ["choice conf null", C, { type: "choice", choice: "a", confidence: null, probabilities: { a: 0.9 } }],
  ["choice label not a string", C, { type: "choice", choice: null, confidence: 0.9, probabilities: { a: 0.9 } }],
  ["score good", S, { type: "score", score: 1.4, confidence: 0.6, legend: {}, probabilities: { 0: 0.1, 1: 0.4, 2: 0.5 } }],
  ["score out of rubric", S, { type: "score", score: 99, confidence: 0.6, legend: {}, probabilities: { 0: 0.1 } }],
  ["score string", S, { type: "score", score: "1", confidence: 0.6, legend: {}, probabilities: { 0: 0.1 } }],
];
for (const [l, q, a] of cases) console.log(l.padEnd(26), await dec(q, a));
const g = { id: "g", question: "Is it?", flip: "Is it not?", state: { t: "x" } };
const ctx = { cwd: "/", vars: {}, checkOutput: () => undefined };
for (const [p, f] of [[0.95, 0.05], [0, 1], [1, 0], [1.0000001, 0], [-5, 7], [7, -5], [NaN, 0.1], [Infinity, 0], [null, null], [0.95, 2]] as any[]) {
  const r = await runGate(g, { nouls: async () => ({ answers: { question: p, flip: f }, model: "m", inputTokens: 1 }) }, ctx);
  console.log("gate", p, f, r.outcome, "|", r.reason);
}
const rc = await runGate({ ...g, controls: [{ id: "c", expect: "no", state: { t: "y" } }] }, { nouls: (() => { let i = 0; return async () => ({ answers: i++ ? { question: -5, flip: 7 } : { question: 0.95, flip: 0.05 }, model: "m", inputTokens: 1 }); })() }, ctx);
console.log("control -5/7:", rc.outcome, rc.reason);
fs.rmSync(dir, { recursive: true });
