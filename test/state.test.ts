import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Budget, BudgetExceeded, JEV_USD_PER_INPUT_TOKEN } from "../src/judge/budget.ts";
import { SessionStore } from "../src/session/store.ts";
import { findContextFiles, renderContext } from "../src/context/agentsmd.ts";
import { JevJudge } from "../src/judge/jev.ts";
import { JudgeError } from "../src/judge/types.ts";
import { tmpdir } from "./helpers.ts";

const msg = (role: "user" | "assistant", text: string) => ({ role, content: [{ type: "text" as const, text }] });

test("budget records spend, persists, and stops before the cap", () => {
  const file = path.join(tmpdir(), "budget.json");
  const b = new Budget(file, 10);
  b.record(1_000_000);
  assert.ok(Math.abs(b.ledger.spentUsd - 0.042) < 1e-9);
  const again = new Budget(file, 10);
  assert.equal(again.ledger.calls, 1);
  const tiny = new Budget(path.join(tmpdir(), "b.json"), 0.0001);
  assert.throws(() => tiny.check(10_000), BudgetExceeded);
  tiny.check(100);
  assert.ok(JEV_USD_PER_INPUT_TOKEN > 0);
});

test("jev judge fails as an error without a key (never a silent no)", async () => {
  const saved = process.env.TYPESAFE_API_KEY;
  delete process.env.TYPESAFE_API_KEY;
  try {
    const j = new JevJudge({ budget: new Budget(path.join(tmpdir(), "b.json"), 10) });
    await assert.rejects(j.nouls({ a: "b" }, { q: { instructions: "x" } }), JudgeError);
  } finally {
    if (saved !== undefined) process.env.TYPESAFE_API_KEY = saved;
  }
});

test("session store: path, persistence, fork", () => {
  const file = path.join(tmpdir(), "s.jsonl");
  const s = new SessionStore(file);
  const a = s.append(msg("user", "hi"));
  s.append(msg("assistant", "hello"));
  assert.equal(s.path().length, 2);
  const re = new SessionStore(file);
  assert.equal(re.path().length, 2);
  re.fork(a.id);
  re.append(msg("assistant", "other branch"));
  const p = re.path();
  assert.equal(p.length, 2);
  assert.equal((p[1].content[0] as { text: string }).text, "other branch");
  assert.equal(re.list().length, 3);
});

test("context files: root to cwd, AGENTS.md over CLAUDE.md", () => {
  const root = tmpdir();
  const home = tmpdir();
  const sub = path.join(root, "a", "b");
  fs.mkdirSync(sub, { recursive: true });
  fs.writeFileSync(path.join(root, "AGENTS.md"), "ROOT RULES");
  fs.writeFileSync(path.join(root, "a", "CLAUDE.md"), "A RULES");
  fs.writeFileSync(path.join(root, "a", "AGENTS.md"), "A AGENTS");
  const files = findContextFiles(sub, home);
  const text = renderContext(files);
  assert.ok(text.indexOf("ROOT RULES") < text.indexOf("A AGENTS"));
  assert.doesNotMatch(text, /A RULES/);
});
