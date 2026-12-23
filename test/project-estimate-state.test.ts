import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { FakeJudge, tmpdir } from "./helpers.ts";
import { Budget } from "../src/judge/budget.ts";
import type { Judge } from "../src/judge/types.ts";
import { projectMain } from "../src/cli/project.ts";
import { estimateProject } from "../src/project/estimate.ts";
import { loadProject } from "../src/project/load.ts";
import { runExperiment } from "../src/project/run.ts";

function project(state: object, more: object = {}) {
  const dir = tmpdir();
  const file = path.join(dir, "jevin.project.json");
  const gate = { id: "g", question: "Does it keep every claim?", flip: "Does it drop a claim?", state, ...more };
  fs.writeFileSync(file, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.05 }, checks: [{ id: "a", run: "echo ran", pass: { exit: 0 } }], gates: [gate] }));
  return { dir, file };
}

test("estimate: a state file that cannot be read does not stop the run", async () => {
  const { dir, file } = project({ x: { file: "." } }); // a folder
  const e = estimateProject(loadProject(file));
  assert.equal(e.upperBound, true);
  const lines: string[] = [];
  const code = await projectMain(["run", file, "--state-dir", "s"], { cwd: dir, judge: new FakeJudge({}), log: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.match(lines.join("\n"), /pass +check a/i);
  assert.match(lines.join("\n"), /cannot build state/);
});

test("estimate: a cut state costs the same in the estimate and in the run", async () => {
  const { dir, file } = project({ x: { file: "long.txt" }, y: "word ".repeat(50) }, { maxChars: 100 });
  fs.writeFileSync(path.join(dir, "long.txt"), "claim ".repeat(1000));
  let sent = 0;
  const judge: Judge = {
    async nouls(state, questions) {
      sent += Budget.estimateTokens({ state, questions });
      return { answers: { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 };
    },
  };
  const p = loadProject(file);
  await runExperiment(p, { judge, stateDir: path.join(dir, "s") });
  assert.equal(estimateProject(p).tokens, sent);
});
