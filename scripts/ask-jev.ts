// One live Jev call from a translated spec. Needs TYPESAFE_API_KEY.
// Spec comes from JEV_SPEC (JSON text) or the file named in JEV_SPEC_FILE.
// Writes .jevin/ask-result.json (three columns) and adds a table to the Actions job summary.
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, type SystemOneRequest } from "@typesafe-ai/sdk";
import { Budget } from "../src/judge/budget.ts";
import { fetchPubmed, isBatch, runBatch, validateBatch } from "../src/translate/batch.ts";
import { validateSpec } from "../src/translate/spec.ts";
import { renderMarkdown, runSpec } from "../src/translate/run.ts";

const out = process.env.JEVIN_EVAL_DIR ?? ".jevin";
const cap = Number(process.env.JEVIN_BUDGET_USD ?? "10");
const raw = process.env.JEV_SPEC_FILE ? fs.readFileSync(process.env.JEV_SPEC_FILE, "utf8") : process.env.JEV_SPEC;
if (!raw) throw new Error("set JEV_SPEC or JEV_SPEC_FILE");
const parsed = JSON.parse(raw);
if (isBatch(parsed)) {
  await batch(parsed);
  process.exit();
}
const spec = validateSpec(parsed);
if (!spec.model && process.env.JEV_MODEL) spec.model = process.env.JEV_MODEL;
if (!process.env.TYPESAFE_API_KEY) throw new Error("TYPESAFE_API_KEY is not set");

const budget = new Budget(path.join(out, "budget.json"), cap);
console.log(`budget: $${budget.ledger.spentUsd.toFixed(6)} spent of $${cap} before this call`);
const ts = new TypeSafeClient();
const client = { systemOne: (r: object) => ts.systemOne(r as SystemOneRequest) };
const cols = await runSpec(client, spec, budget);
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "ask-result.json"), JSON.stringify(cols, null, 2));
const md = renderMarkdown(cols);
console.log(md);
console.log("JSON:\n" + JSON.stringify(cols));
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, md + "\n");

/** Many PubMed records, one question each. Writes .jevin/ask-result.json. Exits 1 if any record has no answer. */
async function batch(input: unknown): Promise<void> {
  const b = validateBatch(input);
  if (!process.env.TYPESAFE_API_KEY) throw new Error("TYPESAFE_API_KEY is not set");
  const ledger = new Budget(path.join(out, "budget.json"), cap);
  const records = await fetchPubmed(b.pubmed_ids);
  const sdk = new TypeSafeClient();
  const r = await runBatch({ systemOne: (q: object) => sdk.systemOne(q as SystemOneRequest) }, b, records, ledger);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(path.join(out, "ask-result.json"), JSON.stringify({ spec: b, ...r }, null, 1));
  const failed = Object.keys(r.failed).length;
  console.log(`${r.model}: ${Object.keys(r.probabilities).length} answered, ${failed} failed, ${r.no_abstract.length} without abstract, ${r.inputTokens} tokens, $${r.costUsd.toFixed(6)}; ledger $${r.spentUsdTotal.toFixed(6)} of $${cap}`);
  // ledger:sync reads these two totals from the run log.
  console.log("JSON:\n" + JSON.stringify({ ledgerCalls: ledger.ledger.calls, spentUsdTotal: r.spentUsdTotal }));
  if (failed) process.exitCode = 1;
}
