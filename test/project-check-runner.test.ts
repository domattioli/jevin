import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "./helpers.ts";
import { extractScore, runCheck } from "../src/project/checks.ts";
import { loadProject } from "../src/project/load.ts";
import { runExperiment } from "../src/project/run.ts";

const NODE = JSON.stringify(process.execPath);
const opts = (cwd: string, timeoutMs = 10_000) => ({ cwd, vars: {}, timeoutMs });

test("check runner: a process that left the group cannot hold a check past its limit", async () => {
  const t0 = Date.now();
  const r = await runCheck({ id: "a", run: "setsid sleep 6 & sleep 6", pass: { exit: 0 }, timeoutSec: 0.3 }, opts(tmpdir()));
  assert.equal(r.outcome, "fail");
  assert.match(r.reason, /timeout/);
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
});

test("check runner: a very long limit does not stop the check at once", async () => {
  for (const ms of [3e9, Infinity]) assert.equal((await runCheck({ id: "a", run: "sleep 0.1", pass: { exit: 0 } }, opts(tmpdir(), ms))).outcome, "pass");
});

test("check runner: characters split over two chunks stay whole", async () => {
  const text = "a" + "↪".repeat(200_000);
  const r = await runCheck({ id: "a", run: `${NODE} -e "process.stdout.write('a' + '↪'.repeat(200000)); process.stderr.write('a' + '↪'.repeat(200000))"`, pass: { exit: 0 } }, opts(tmpdir()));
  assert.ok(r.stdout === text, "stdout");
  assert.ok(r.stderr === text, "stderr");
});

test("check runner: a scorer that crashed does not pass on an old score file", async () => {
  const dir = tmpdir();
  const file = path.join(dir, "s.json");
  const score = { from: "json-file" as const, file: "s.json", path: "v" };
  fs.writeFileSync(file, '{"v": 0.99}');
  const crash = await runCheck({ id: "a", run: "no-such-scorer --json s.json", score, pass: { min: 0.7 } }, opts(dir));
  assert.equal(crash.outcome, "fail");
  assert.match(crash.reason, /no score \(exit 127, and s\.json is from before this run\)/);
  // The command wrote the file again with the same content, or did not fail: the score counts.
  const wrote = await runCheck({ id: "a", run: `echo '{"v": 0.99}' > s.json; exit 1`, score, pass: { min: 0.7 } }, opts(dir));
  assert.equal(wrote.outcome, "pass");
  assert.equal((await runCheck({ id: "a", run: "true", score, pass: { min: 0.7 } }, opts(dir))).outcome, "pass");
});

test("check runner: a score is not read from the place where stdout was cut", async () => {
  // 87, written with so many zeros that the capture limit falls inside the number.
  const r = await runCheck(
    { id: "a", run: `${NODE} -e "process.stdout.write('errors: ' + '0'.repeat(3000000) + '87')"`, score: { from: "stdout-regex", regex: "errors: (\\d+)" }, pass: { max: 10 } },
    opts(tmpdir()),
  );
  assert.equal(r.outcome, "fail");
  assert.match(r.reason, /stdout passed 2 MB and was cut/);
  const cut = { code: 0, stdout: "score: 5\nmore", cut: true };
  assert.equal(extractScore({ from: "stdout-regex", regex: "score: (\\d+)" }, cut, "/", {}).score, 5);
});

test("check runner: a path with spaces or shell characters is one word and never runs", async () => {
  const dir = path.join(tmpdir(), `my dir $(touch pwned) \`touch pwned\` 'a' "b"; touch pwned`);
  fs.mkdirSync(dir);
  const file = path.join(dir, "jevin.project.json");
  const run = [
    "echo hi > {out}/x.txt",
    "test -f {out}/x.txt",
    'test -f "{out}/x.txt"',
    "test -f '{out}/x.txt'",
    'test "$(cat {out}/x.txt)" = hi',
    'test "$(cat "{out}/x.txt")" = hi',
    "test `cat {out}/x.txt` = hi",
    "(cd {config_dir} && test -f jevin.project.json)",
    `test "it's \\" {workdir}" = "it's \\" $PWD"`,
  ].join(" && ");
  fs.writeFileSync(file, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0 }, checks: [{ id: "a", run, pass: { exit: 0 } }] }));
  const { checks } = await runExperiment(loadProject(file), { stateDir: path.join(dir, "state") });
  assert.equal(checks[0].outcome, "pass", checks[0].stderr);
  assert.ok(!fs.existsSync(path.join(dir, "pwned")));
});
