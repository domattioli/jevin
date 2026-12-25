import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "./helpers.ts";
import { Budget, JEV_USD_PER_INPUT_TOKEN } from "../src/judge/budget.ts";
import { JevJudge } from "../src/judge/jev.ts";
import type { Judge } from "../src/judge/types.ts";
import { BudgetedJudge, RunBudget } from "../src/project/budget.ts";
import { runGate } from "../src/project/gates.ts";
import { loadProject } from "../src/project/load.ts";
import { runExperiment } from "../src/project/run.ts";

const ctx = { cwd: "/", vars: {}, checkOutput: () => undefined };
const gate = (id: string) => ({ id, question: "Does the outline keep every claim?", flip: "Does the outline drop a claim?", state: { text: "hello" } });

test("run budget: a Jev call that is charged and then fails counts in the run's spend", async () => {
  const dir = tmpdir();
  const file = path.join(dir, "jevin.project.json");
  fs.writeFileSync(file, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.05 }, checks: [], gates: [gate("a"), gate("b")] }));
  // The server answers, uses 1,000,000 tokens ($0.042), and leaves one answer out.
  let calls = 0;
  const client = { systemOne: async () => (calls++, { model: "m", usage: { input_tokens: 1_000_000 }, answers: { question: { type: "noul", noul: 0.9 } } }) };
  const ledger = new Budget(path.join(dir, "ledger.json"), 10);
  const judge = new JevJudge({ budget: ledger, client: client as never });
  const { record } = await runExperiment(loadProject(file), { judge, stateDir: path.join(dir, "s"), ledgerUsd: () => ledger.ledger.spentUsd });
  assert.equal(record.gates[0].outcome, "error");
  assert.ok(Math.abs(record.spentUsd - ledger.ledger.spentUsd) < 1e-12, `run ${record.spentUsd}, ledger ${ledger.ledger.spentUsd}`);
  assert.ok(Math.abs(record.spentUsd - calls * 1_000_000 * JEV_USD_PER_INPUT_TOKEN) < 1e-12);
});

test("run budget: a usage of NaN does not switch the spend limit off", async () => {
  const run = new RunBudget({ maxSeconds: 60, maxUsd: 0.001 });
  const inner: Judge = { nouls: async () => ({ answers: {}, model: "m", inputTokens: NaN }) };
  await new BudgetedJudge(inner, run).nouls({ a: "x" }, { q: { instructions: "Is it?" } });
  assert.ok(run.spentUsd > 0);
  assert.throws(() => run.checkSpend(1), /run spend would pass/);
});

test("run budget: no control call starts after the time limit", async () => {
  let now = 0;
  let calls = 0;
  const run = new RunBudget({ maxSeconds: 8, maxUsd: 1 }, () => now);
  const inner: Judge = {
    async nouls() {
      calls++;
      now += 5000;
      return { answers: { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 };
    },
  };
  const controls = ["c1", "c2", "c3"].map((id) => ({ id, expect: "yes" as const, state: { text: "x" } }));
  const r = await runGate({ ...gate("g"), controls }, new BudgetedJudge(inner, run), ctx);
  assert.equal(calls, 2);
  assert.equal(r.outcome, "skipped");
  assert.match(r.reason, /run time limit of 8s reached/);
});

test("run budget: a Jev call still open at the time limit is stopped, and is an error", async () => {
  const run = new RunBudget({ maxSeconds: 0.2, maxUsd: 1 });
  const inner: Judge = {
    nouls: (_s, _q, signal) =>
      new Promise((resolve, reject) => {
        const slow = setTimeout(() => resolve({ answers: { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 }), 3000);
        signal?.addEventListener("abort", () => (clearTimeout(slow), reject(new Error("aborted"))));
      }),
  };
  const t0 = Date.now();
  const r = await runGate(gate("g"), new BudgetedJudge(inner, run), ctx);
  assert.equal(r.outcome, "error");
  assert.ok(Date.now() - t0 < 2000);
});
