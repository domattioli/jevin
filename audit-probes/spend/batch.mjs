// Random batches: mixed sizes, lost calls, slow calls, several workers. Checks: always ends, caps hold on charged spend, every id reported once.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; const src = process.argv[2];
const { Budget, JEV_USD_PER_INPUT_TOKEN: P } = await import(src + "/src/judge/budget.ts"); const { runBatch } = await import(src + "/src/translate/batch.ts");
let seed = 7; const rnd = () => ((seed = (seed * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
const problems = {}; const note = (k, v) => ((problems[k] ??= []).push(v)); let runs = 0, unusedRoom = 0;
for (let i = 0; i < 250; i++) {
  const n = 1 + Math.floor(rnd() * 25), ids = Array.from({ length: n }, (_, k) => String(k + 1));
  const records = Object.fromEntries(ids.map((id) => [id, { title: "T" + id, abstract: "x".repeat(Math.floor(rnd() ** 3 * 6000)) }]));
  const question = { instructions: "q", criteria: { true: "y", false: "n" } };
  const est = (id) => Budget.estimateTokens({ state: { rule: "r", record: `Title: ${records[id].title} Abstract: ${records[id].abstract || "(none)"}` }, questions: { qualifies: { type: "noul", ...question } } });
  const total = ids.reduce((s, id) => s + est(id), 0) * P, big = Math.max(...ids.map(est)) * P;
  const max_usd = rnd() < 0.5 ? total * (0.2 + rnd()) : 1, cap = rnd() < 0.5 ? total * (0.2 + rnd()) : 10;
  const failP = rnd() < 0.5 ? 0 : 0.3; let sent = 0;
  const client = { systemOne: async (r) => { sent++; await new Promise((f) => setTimeout(f, rnd() * 3)); if (rnd() < failP) throw new Error("lost"); return { model: "m", answers: { qualifies: { type: "noul", noul: 0.9 } }, usage: { input_tokens: Math.floor(Budget.estimateTokens(r) * (0.2 + 0.8 * rnd())) } }; } };
  const b = new Budget(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "b-")), "b.json"), cap);
  const r = await Promise.race([runBatch(client, { pubmed_ids: ids, rule: "r", question, max_usd }, records, b, { retryMs: 0, workers: 1 + Math.floor(rnd() * 12) }), new Promise((f) => setTimeout(() => f("HANG"), 8000))]);
  runs++; if (r === "HANG") { note("hang", i); continue; }
  if (r.costUsd > max_usd + 1e-12) note("over max_usd", [i, r.costUsd, max_usd]); if (b.ledger.spentUsd > cap + 1e-12) note("over cap", i);
  const seen = [...Object.keys(r.probabilities), ...Object.keys(r.failed)]; if (new Set(seen).size !== n || seen.length !== n) note("ids", i);
  if (Math.abs(r.inputTokens - b.ledger.inputTokens) > 1e-6) note("totals differ", i);
  if (b.ledger.calls !== sent) note("ledger calls != sent", [i, b.ledger.calls, sent]);
  if (failP === 0 && total <= max_usd && total <= cap && Object.keys(r.failed).length) note("fits but failed", [i, Object.values(r.failed)[0]]);
}
console.log({ runs, problems });
// One record too big for the room: what happens to the others?
{ const ids = ["1", "2", "3"], records = { 1: { title: "a", abstract: "x".repeat(60000) }, 2: { title: "b", abstract: "s" }, 3: { title: "c", abstract: "s" } }; const b = new Budget(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "b-")), "b.json"), 10);
  const r = await runBatch({ systemOne: async () => ({ model: "m", answers: { qualifies: { type: "noul", noul: 0.9 } }, usage: { input_tokens: 50 } }) }, { pubmed_ids: ids, rule: "r", question: { instructions: "q", criteria: { true: "y", false: "n" } }, max_usd: 0.0005 }, records, b, { workers: Number(process.argv[3] ?? 1) }); console.log("one record over the limit:", JSON.stringify({ p: r.probabilities, f: r.failed })); }
