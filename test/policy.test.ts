import { test } from "node:test";
import assert from "node:assert/strict";
import { Policy, isSafeCommand, patternToRegExp } from "../src/permission/policy.ts";
import { bashTool } from "../src/tools/bash.ts";
import { writeTool } from "../src/tools/write.ts";
import { readTool } from "../src/tools/read.ts";
import { decideBash, read } from "../src/judge/bash-risk.ts";
import { BASH_QUESTIONS } from "../src/judge/questions.ts";
import { FakeJudge } from "./helpers.ts";

const ws = "/work/proj";

test("safe list allows plain reads and refuses shell operators", () => {
  assert.ok(isSafeCommand("ls -la"));
  assert.ok(isSafeCommand("git status"));
  assert.ok(!isSafeCommand("ls; rm -rf /"));
  assert.ok(!isSafeCommand("cat a > b"));
  assert.ok(!isSafeCommand("echo $(whoami)"));
  assert.ok(!isSafeCommand("rm -rf build"));
});

test("pattern wildcard", () => {
  assert.ok(patternToRegExp("git push*").test("git push origin main"));
  assert.ok(!patternToRegExp("git push*").test("git pull"));
});

test("modes", async () => {
  const ro = new Policy({ mode: "read-only", workspace: ws });
  assert.equal((await ro.decide(readTool, { path: "a" })).action, "allow");
  assert.equal((await ro.decide(writeTool, { path: "a", content: "" })).action, "deny");
  const full = new Policy({ mode: "full", workspace: ws });
  assert.equal((await full.decide(bashTool, { command: "rm -rf x" })).action, "allow");
  const ww = new Policy({ mode: "workspace-write", workspace: ws });
  assert.equal((await ww.decide(writeTool, { path: "src/a.ts", content: "" })).action, "allow");
  assert.equal((await ww.decide(writeTool, { path: "/etc/hosts", content: "" })).action, "ask");
  assert.equal((await ww.decide(writeTool, { path: "../other/a", content: "" })).action, "ask");
  assert.equal((await ww.decide(bashTool, { command: "npm test" })).action, "ask");
});

test("rules: last match wins and beats the mode", async () => {
  const p = new Policy({
    mode: "workspace-write",
    workspace: ws,
    rules: [
      { tool: "bash", pattern: "npm *", action: "allow" },
      { tool: "bash", pattern: "npm publish*", action: "deny" },
    ],
  });
  assert.equal((await p.decide(bashTool, { command: "npm test" })).action, "allow");
  assert.equal((await p.decide(bashTool, { command: "npm publish" })).action, "deny");
});

test("truth table reading", () => {
  assert.equal(read(0.9), "yes");
  assert.equal(read(0.7), "yes");
  assert.equal(read(0.5), "unsure");
  assert.equal(read(0.3), "no");
  assert.equal(read(0.05), "no");
});

test("decideBash rows", () => {
  const names = Object.keys(BASH_QUESTIONS);
  const all = (p: number) => Object.fromEntries(names.map((n) => [n, p]));
  assert.equal(decideBash(all(0.02)).action, "allow");
  const risky = decideBash({ ...all(0.02), network: 0.95 });
  assert.equal(risky.action, "ask");
  assert.deepEqual(risky.flags, ["network"]);
  const unsure = decideBash({ ...all(0.02), deletes_or_overwrites: 0.5 });
  assert.equal(unsure.action, "ask");
  assert.deepEqual(unsure.unsure, ["deletes_or_overwrites"]);
  // A missing answer is never read as "no".
  const missing = decideBash({});
  assert.equal(missing.action, "ask");
});

test("judge in the policy: no / yes / unsure / error", async () => {
  const mk = (j: FakeJudge) => new Policy({ mode: "workspace-write", workspace: ws, judge: j });
  const cmd = { command: "npm run build" };
  assert.equal((await mk(new FakeJudge({ "*": 0.01 })).decide(bashTool, cmd)).action, "allow");
  const yes = await mk(new FakeJudge({ "*": 0.01, installs_software: 0.9 })).decide(bashTool, cmd);
  assert.equal(yes.action, "ask");
  assert.match(yes.reason, /installs_software/);
  assert.equal((await mk(new FakeJudge({ "*": 0.5 })).decide(bashTool, cmd)).action, "ask");
  const err = await mk(new FakeJudge("error")).decide(bashTool, cmd);
  assert.equal(err.action, "ask"); // failed call is never a "no risk"
  assert.match(err.reason, /unavailable/);
});

test("safe-list commands skip the judge", async () => {
  const j = new FakeJudge({ "*": 0.99 });
  const p = new Policy({ mode: "workspace-write", workspace: ws, judge: j });
  assert.equal((await p.decide(bashTool, { command: "git status" })).action, "allow");
  assert.equal(j.calls, 0);
});
