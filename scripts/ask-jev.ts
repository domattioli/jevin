// One live Jev call from a translated spec. Needs TYPESAFE_API_KEY.
// Spec comes from JEV_SPEC (JSON text) or the file named in JEV_SPEC_FILE.
// Writes .jevin/ask-result.json (three columns) and adds a table to the Actions job summary.
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient, type SystemOneRequest } from "@typesafe-ai/sdk";
import { Budget } from "../src/judge/budget.ts";
import { validateSpec } from "../src/translate/spec.ts";
import { renderMarkdown, runSpec } from "../src/translate/run.ts";

const out = process.env.JEVIN_EVAL_DIR ?? ".jevin";
const cap = Number(process.env.JEVIN_BUDGET_USD ?? "10");
const raw = process.env.JEV_SPEC_FILE ? fs.readFileSync(process.env.JEV_SPEC_FILE, "utf8") : process.env.JEV_SPEC;
if (!raw) throw new Error("set JEV_SPEC or JEV_SPEC_FILE");
const spec = validateSpec(JSON.parse(raw));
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
