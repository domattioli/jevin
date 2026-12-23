import { test } from "node:test";
import assert from "node:assert/strict";
import { decideBash, read } from "../src/judge/bash-risk.ts";
import { BASH_QUESTIONS } from "../src/judge/questions.ts";
import { Policy } from "../src/permission/policy.ts";
import { bashTool } from "../src/tools/bash.ts";
import { FakeJudge } from "./helpers.ts";

const names = Object.keys(BASH_QUESTIONS);
const all = (p: unknown) => Object.fromEntries(names.map((n) => [n, p])) as Record<string, number>;
const NOT_ANSWERS = [null, undefined, NaN, Infinity, -Infinity, -5, -0.01, 1.01, "0.01", "", false, [], {}];

test("judge: a value that is not a number from 0 to 1 is no answer, never a no", () => {
  for (const p of NOT_ANSWERS) {
    assert.equal(read(p), "unsure", String(p));
    const v = decideBash(all(p));
    assert.equal(v.action, "ask", String(p));
    assert.deepEqual(v.unsure, names);
    // One bad answer is enough, even when every other answer is a clear no.
    assert.equal(decideBash({ ...all(0.01), network: p as number }).action, "ask", String(p));
  }
  assert.equal(decideBash(all(0)).action, "allow");
  assert.deepEqual(decideBash(all(1)).flags, names);
});

test("judge: the policy asks when the judge returns null answers", async () => {
  const judge = new FakeJudge({});
  judge.nouls = async () => ({ answers: all(null), model: "fake", inputTokens: 1 });
  const d = await new Policy({ mode: "workspace-write", workspace: "/work/proj", judge }).decide(bashTool, { command: "make x" });
  assert.equal(d.action, "ask");
  assert.match(d.reason, /not sure: deletes_or_overwrites/);
});
