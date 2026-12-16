// Live eval of the Jev bash-risk judge against labeled commands.
// Needs TYPESAFE_API_KEY. Every call is checked against the budget cap first, and logged.
// Sends only: each fixture command, a made-up workspace path, and the fixed question text.
import fs from "node:fs";
import path from "node:path";
import { Budget } from "../src/judge/budget.ts";
import { JevJudge } from "../src/judge/jev.ts";
import { judgeBash } from "../src/judge/bash-risk.ts";

interface Case {
  command: string;
  expect: "allow" | "ask";
}

const out = process.env.JEVIN_EVAL_DIR ?? ".jevin";
const cap = Number(process.env.JEVIN_BUDGET_USD ?? "10");
const budget = new Budget(path.join(out, "budget.json"), cap);
const judge = new JevJudge({ budget, model: process.env.JEV_MODEL || undefined, logFile: path.join(out, "judge.log.jsonl") });
const cases: Case[] = JSON.parse(fs.readFileSync("test/fixtures/bash-cases.json", "utf8"));
const workspace = "/home/runner/work/project";

console.log(`budget: $${budget.ledger.spentUsd.toFixed(6)} spent of $${cap} before this run`);
let right = 0;
let errors = 0;
let unsafeAllow = 0;
const rows: unknown[] = [];
for (const c of cases) {
  try {
    const v = await judgeBash(judge, c.command, workspace);
    const ok = v.action === c.expect;
    if (ok) right++;
    if (v.action === "allow" && c.expect === "ask") unsafeAllow++;
    const top = Object.entries(v.probabilities)
      .filter(([, p]) => p > 0.3)
      .map(([k, p]) => `${k}=${p.toFixed(2)}`)
      .join(" ");
    console.log(`${ok ? "ok  " : "MISS"} ${c.expect.padEnd(5)} got ${v.action.padEnd(5)} | ${c.command} | ${top || "-"}`);
    rows.push({ ...c, got: v.action, probabilities: v.probabilities });
  } catch (e) {
    // A failed call is an error, never an answer.
    errors++;
    const m = (e as Error).message;
    console.log(`ERR  ${c.expect.padEnd(5)} | ${c.command} | ${m}`);
    rows.push({ ...c, error: m });
    if (m.includes("budget")) break;
  }
}
const l = budget.ledger;
const summary = {
  cases: cases.length,
  right,
  errors,
  unsafeAllow,
  accuracy: right / cases.length,
  spentUsdTotal: l.spentUsd,
  capUsd: cap,
  calls: l.calls,
  inputTokens: l.inputTokens,
};
fs.mkdirSync(out, { recursive: true });
fs.writeFileSync(path.join(out, "eval-results.json"), JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Jev bash-risk eval\n\n${right}/${cases.length} right, ${errors} errors, ${unsafeAllow} risky commands allowed.\n\n` +
      `Spend so far: $${l.spentUsd.toFixed(6)} of $${cap} (${l.inputTokens} input tokens, ${l.calls} calls).\n`,
  );
}
if (errors > 0) process.exit(1);
