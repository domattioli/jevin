import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { FakeJudge, tmpdir } from "./helpers.ts";
import { ConfigError, validateProject } from "../src/project/schema.ts";
import { loadProject } from "../src/project/load.ts";
import { decide, extractScore, getPath, runCheck } from "../src/project/checks.ts";
import { decideGate, runGate, verdict } from "../src/project/gates.ts";
import { BudgetedJudge, RunBudget } from "../src/project/budget.ts";
import { runExperiment } from "../src/project/run.ts";
import { pickBaseline, readRuns, type RunRecord } from "../src/project/history.ts";
import { toCsv, toSvg } from "../src/project/plot.ts";
import { projectMain } from "../src/cli/project.ts";

const NODE = JSON.stringify(process.execPath);

function base(extra: Record<string, unknown> = {}) {
  return {
    name: "demo",
    workdir: ".",
    budget: { maxSeconds: 60, maxUsd: 0.01 },
    checks: [{ id: "ok", run: "true", pass: { exit: 0 } }],
    gates: [],
    ...extra,
  };
}

function writeProject(cfg: unknown): { dir: string; file: string } {
  const dir = tmpdir();
  const file = path.join(dir, "jevin.project.json");
  fs.writeFileSync(file, JSON.stringify(cfg));
  return { dir, file };
}

const gate = (over: Record<string, unknown> = {}) => ({
  id: "g",
  question: "Does the outline keep every claim?",
  flip: "Does the outline drop a claim?",
  state: { text: "hello" },
  ...over,
});

test("config: a good config loads with defaults", () => {
  const c = validateProject(base());
  assert.deepEqual(c.gates, []);
  assert.deepEqual(c.plot, {});
});

test("config: every problem is listed at once", () => {
  try {
    validateProject({
      name: "Bad Name",
      checks: [
        { id: "a", run: "x", pass: { min: 1 } },
        { id: "a", run: "", pass: {} },
      ],
      gates: [gate({ id: "g1", question: "Will this work?" }), gate({ id: "g2", flip: "no question mark" }), gate({ id: "g3", state: { x: { check: "nope" } } })],
      budget: { maxSeconds: 0, maxUsd: 11 },
    });
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    const all = e.problems.join("\n");
    for (const want of ["name", "workdir", "min/max but no score", "used twice", "run is required", "too broad", 'ends with "?"', "unknown check", "maxSeconds", "$10"]) {
      assert.match(all, new RegExp(want.replace(/[$?/()]/g, "\\$&")), want);
    }
  }
});

test("config: workdir resolves from the config file folder, flag overrides", () => {
  const { dir, file } = writeProject(base({ workdir: "sub" }));
  assert.equal(loadProject(file).workdir, path.join(dir, "sub"));
  assert.equal(loadProject(file, { workdir: "/tmp" }).workdir, "/tmp");
});

test("checks: decide is pure code", () => {
  assert.equal(decide({ exit: 0 }, 0, null).pass, true);
  assert.equal(decide({ exit: 0 }, 1, null).pass, false);
  assert.equal(decide({ min: 0.5 }, 0, 0.49).pass, false);
  assert.equal(decide({ min: 0.5, max: 1 }, 0, 0.7).pass, true);
  assert.equal(decide({ max: 3 }, 0, null).reason, "no score");
});

test("checks: score sources", () => {
  assert.equal(getPath({ a: [{ b: 2 }] }, "a.0.b"), 2);
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, "s.json"), JSON.stringify({ records: [{ composite: { value: 0.64 } }] }));
  assert.equal(extractScore({ from: "json-file", file: "{out}/s.json", path: "records.0.composite.value" }, { code: 0, stdout: "" }, "/", { out: dir }).score, 0.64);
  assert.equal(extractScore({ from: "stdout-regex", regex: "smoke: (\\d+) pass" }, { code: 0, stdout: "x\nsmoke: 87 pass, 0 fail\n" }, dir, {}).score, 87);
  assert.equal(extractScore({ from: "stdout-json", path: "n" }, { code: 0, stdout: '{"n": "3"}' }, dir, {}).score, 3);
  assert.equal(extractScore({ from: "stdout-json", path: "n" }, { code: 0, stdout: "not json" }, dir, {}).score, null);
});

test("checks: run a command, read stdout, enforce timeout", async () => {
  const dir = tmpdir();
  const ok = await runCheck(
    { id: "n", run: `${NODE} -e "console.log(JSON.stringify({score: 0.9}))"`, score: { from: "stdout-json", path: "score" }, pass: { min: 0.8 } },
    { cwd: dir, vars: {}, timeoutMs: 10_000 },
  );
  assert.equal(ok.outcome, "pass");
  assert.equal(ok.score, 0.9);
  const slow = await runCheck({ id: "s", run: "sleep 5", pass: { exit: 0 }, timeoutSec: 0.3 }, { cwd: dir, vars: {}, timeoutMs: 10_000 });
  assert.equal(slow.outcome, "fail");
  assert.match(slow.reason, /timeout/);
  assert.ok(slow.ms < 4000);
});

test("gates: verdict bands and flip test", () => {
  assert.equal(verdict(0.7), "yes");
  assert.equal(verdict(0.3), "no");
  assert.equal(verdict(0.5), "unsure");
  assert.equal(decideGate("yes", 0.9, 0.1).outcome, "pass");
  assert.equal(decideGate("yes", 0.1, 0.9).outcome, "fail");
  assert.equal(decideGate("no", 0.1, 0.9).outcome, "pass");
  // Same answer both ways: the gate did not flip, so it is unusable, never a pass or a fail.
  assert.equal(decideGate("yes", 0.9, 0.9).outcome, "unusable");
  assert.equal(decideGate("yes", 0.9, 0.5).outcome, "unusable");
});

test("gates: a failed judge call is an error, never a no", async () => {
  const ctx = { cwd: "/", vars: {}, checkOutput: () => undefined };
  const r = await runGate(gate(), new FakeJudge("error"), ctx);
  assert.equal(r.outcome, "error");
  const off = await runGate(gate(), undefined, ctx);
  assert.equal(off.outcome, "skipped");
  const missing = await runGate(gate({ state: { x: { check: "c" } } }), new FakeJudge({ "*": 0.9 }), ctx);
  assert.equal(missing.outcome, "error");
});

test("budget: run spend cap stops a call before it is made", async () => {
  const rb = new RunBudget({ maxSeconds: 60, maxUsd: 0 });
  const inner = new FakeJudge({ "*": 0.9 });
  const r = await runGate(gate(), new BudgetedJudge(inner, rb), { cwd: "/", vars: {}, checkOutput: () => undefined });
  assert.equal(r.outcome, "skipped");
  assert.match(r.reason, /run spend/);
  assert.equal(inner.calls, 0);
});

test("budget: time limit", () => {
  let t = 1000;
  const rb = new RunBudget({ maxSeconds: 2, maxUsd: 1 }, () => t);
  assert.equal(rb.timeLeft(), true);
  t += 2500;
  assert.equal(rb.timeLeft(), false);
});

test("run: checks then gates, gate reads a check's stdout, history appended", async () => {
  const { file } = writeProject(
    base({
      checks: [
        { id: "echo", run: "echo the outline text", pass: { exit: 0 } },
        { id: "bad", run: "exit 3", pass: { exit: 0 } },
        { id: "off", run: "exit 9", pass: { exit: 0 }, enabled: false },
      ],
      gates: [gate({ id: "uses-echo", state: { outline: { check: "echo" } } }), gate({ id: "neg", expect: "no" })],
    }),
  );
  const p = loadProject(file);
  const stateDir = tmpdir();
  let seen: Record<string, unknown> | undefined;
  const judge = {
    async nouls(state: Record<string, unknown>, qs: Record<string, unknown>) {
      seen ??= state;
      return { answers: Object.fromEntries(Object.keys(qs).map((k) => [k, k === "question" ? 0.95 : 0.05])), model: "fake", inputTokens: 100 };
    },
  };
  const out = await runExperiment(p, { judge, stateDir, label: "baseline" });
  assert.deepEqual(out.checks.map((c) => c.outcome), ["pass", "fail"]);
  assert.deepEqual(out.gates.map((g) => g.outcome), ["pass", "fail"]);
  assert.equal(String(seen?.outline).trim(), "the outline text");
  assert.equal(out.record.passes, 2);
  assert.equal(out.record.total, 4);
  assert.ok(out.record.spentUsd > 0);
  const runs = readRuns(path.join(stateDir, "history.jsonl"));
  assert.equal(runs.length, 1);
  assert.equal(runs[0].label, "baseline");
  assert.ok(!("stdout" in runs[0].checks[0]), "history keeps no raw output");
});

test("history and plot: baseline pick, svg, csv", () => {
  const mk = (i: number, passes: number, label?: string): RunRecord => ({
    runId: `r${i}`,
    at: `2026-12-1${i}T10:00:00.000Z`,
    project: "demo",
    ...(label ? { label } : {}),
    checks: [],
    gates: [],
    passes,
    total: 5,
    unusableGates: 0,
    spentUsd: 0,
    seconds: 1,
  });
  const runs = [mk(1, 2), mk(2, 3, "baseline"), mk(3, 5)];
  assert.equal(pickBaseline(runs)?.runId, "r2");
  assert.equal(pickBaseline(runs, "first")?.runId, "r1");
  assert.equal(pickBaseline(runs, "label:none"), undefined);
  assert.equal(pickBaseline([mk(1, 1)])?.runId, "r1");
  const svg = toSvg(runs, runs[1], "demo <x>");
  assert.match(svg, /^<svg/);
  assert.match(svg, /baseline 3\/5/);
  assert.match(svg, /demo &lt;x&gt;/);
  assert.equal(toCsv(runs).trim().split("\n").length, 4);
});

test("cli: run with a fake judge, then plot", async () => {
  const { dir, file } = writeProject(base({ gates: [gate()] }));
  const lines: string[] = [];
  const code = await projectMain(["run", file, "--state-dir", "state"], { cwd: dir, judge: new FakeJudge({ question: 0.9, flip: 0.1 }), log: (s) => lines.push(s) });
  assert.equal(code, 0, lines.join("\n"));
  assert.match(lines.join("\n"), /passes 2\/2/);
  const plot = await projectMain(["plot", file, "--state-dir", "state"], { cwd: dir, log: () => {} });
  assert.equal(plot, 0);
  assert.ok(fs.existsSync(path.join(dir, "state", "plot.svg")));
  const bad = await projectMain(["validate", path.join(dir, "missing.json")], { cwd: dir, log: () => {} });
  assert.equal(bad, 2);
});

test("cli: unusable gate makes the run exit non-zero and is reported", async () => {
  const { dir, file } = writeProject(base({ gates: [gate()] }));
  const lines: string[] = [];
  const code = await projectMain(["gates", file, "--state-dir", "s"], { cwd: dir, judge: new FakeJudge({ "*": 0.9 }), log: (s) => lines.push(s) });
  assert.equal(code, 1);
  assert.match(lines.join("\n"), /failed the flip test/);
});

test("shipped project configs validate", () => {
  for (const p of ["structured-gist", "rl-quadmesh"]) {
    const c = loadProject(path.join(import.meta.dirname, "..", "projects", p, "jevin.project.json")).config;
    assert.equal(c.name, p);
    assert.ok(c.budget.maxUsd <= 0.05);
  }
});

test("core: gates mode runs only the checks that gates need, and records provenance", async () => {
  const { dir, file } = writeProject(
    base({
      checks: [
        { id: "make", run: "echo made > {out}/x.txt", pass: { exit: 0 } },
        { id: "slow-suite", run: "exit 1", pass: { exit: 0 } },
      ],
      gates: [gate({ id: "reads-file", needs: ["make"], state: { x: { file: "{out}/x.txt" } } })],
    }),
  );
  execFileSync("git", ["init", "-q", dir]);
  execFileSync("git", ["-C", dir, "-c", "user.email=t@t", "-c", "user.name=t", "commit", "-q", "--allow-empty", "-m", "x"]);
  const stateDir = tmpdir();
  const out = await runExperiment(loadProject(file), { judge: new FakeJudge({ question: 0.9, flip: 0.1 }), stateDir, only: "gates" });
  assert.deepEqual(out.checks.map((c) => c.id), ["make"]);
  assert.equal(out.gates[0].outcome, "pass");
  const prov = out.record.provenance!;
  assert.match(prov.configSha256, /^[0-9a-f]{64}$/);
  assert.match(prov.workdirCommit ?? "", /^[0-9a-f]{40}$/);
  assert.equal(prov.workdirDirty, true, "config file is untracked");
  const result = JSON.parse(fs.readFileSync(path.join(stateDir, "runs", out.record.runId, "result.json"), "utf8"));
  assert.equal(result.checks[0].stdout, "");
  assert.equal(result.provenance.configSha256, prov.configSha256);
});

test("config: needs must name a real check", () => {
  assert.throws(() => validateProject(base({ gates: [gate({ needs: ["nope"] })] })), /needs names unknown check/);
});

test("config: unknown keys are refused as likely typos", () => {
  try {
    validateProject(base({ checks: [{ id: "a", run: "x", pass: { exit: 0 }, timeout: 5 }], budget: { maxSeconds: 1, maxUsd: 0, cap: 1 }, extra: 1 }));
    assert.fail("should throw");
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    const all = e.problems.join("\n");
    assert.match(all, /checks\[0\]\.timeout is not a known key/);
    assert.match(all, /budget\.cap is not a known key/);
    assert.match(all, /^extra is not a known key/m);
  }
  assert.doesNotThrow(() => validateProject({ $schema: "../project.schema.json", ...base() }));
});

test("config: the JSON Schema accepts the shipped configs' keys", () => {
  const schema = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "projects", "project.schema.json"), "utf8"));
  const gateKeys = Object.keys(schema.$defs.gate.properties).sort();
  const checkKeys = Object.keys(schema.$defs.check.properties).sort();
  for (const p of ["structured-gist", "rl-quadmesh"]) {
    const raw = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "projects", p, "jevin.project.json"), "utf8"));
    for (const k of Object.keys(raw)) assert.ok(k in schema.properties, `${p}: top key ${k}`);
    for (const c of raw.checks) for (const k of Object.keys(c)) assert.ok(checkKeys.includes(k), `${p}: check key ${k}`);
    for (const g of raw.gates) for (const k of Object.keys(g)) assert.ok(gateKeys.includes(k), `${p}: gate key ${k}`);
  }
});

test("checks: secrets are not passed to project commands; cwd, env, tail and 127", async () => {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, "sub"));
  const env = { PATH: process.env.PATH, TYPESAFE_API_KEY: "sk-secret", GH_TOKEN: "t", KEEP: "yes" };
  const r = await runCheck(
    { id: "e", run: 'echo "$TYPESAFE_API_KEY|$GH_TOKEN|$KEEP|$MINE|$(basename "$PWD")"; exit 1', cwd: "sub", env: { MINE: "{out}" }, pass: { exit: 0 } },
    { cwd: dir, vars: { out: "o" }, timeoutMs: 10_000, env },
  );
  assert.equal(r.stdout.trim(), "||yes|o|sub");
  assert.equal(r.outcome, "fail");
  assert.match(r.tail ?? "", /\|\|yes\|o\|sub/);
  const nf = await runCheck({ id: "nf", run: "no-such-command-xyz", pass: { exit: 0 } }, { cwd: dir, vars: {}, timeoutMs: 10_000 });
  assert.match(nf.reason, /command not found/);
  const ok = await runCheck({ id: "ok", run: "true", pass: { exit: 0 } }, { cwd: dir, vars: {}, timeoutMs: 10_000 });
  assert.equal(ok.tail, undefined);
});

test("gates: controls must answer right, or the gate is unusable", async () => {
  const ctx = { cwd: "/", vars: {}, checkOutput: () => undefined };
  // Judge answers by the outline text: "good" -> yes, "bad" -> no, "vague" -> unsure.
  const byText = {
    async nouls(state: Record<string, unknown>, qs: Record<string, unknown>) {
      const t = String(state.outline);
      const p = t === "good" ? 0.95 : t === "bad" ? 0.05 : 0.5;
      return { answers: Object.fromEntries(Object.keys(qs).map((k) => [k, k === "question" ? p : 1 - p])), model: "fake", inputTokens: 10 };
    },
  };
  const g = (controls: unknown[]) => gate({ state: { source: "s", outline: "good" }, controls }) as never;
  const ok = await runGate(g([{ id: "c1", expect: "no", state: { outline: "bad" } }]), byText, ctx);
  assert.equal(ok.outcome, "pass");
  assert.equal(ok.controls?.[0].outcome, "pass");
  assert.ok((ok.flipGap ?? 1) < 1e-9);
  const wrong = await runGate(g([{ id: "c1", expect: "no", state: { outline: "good" } }]), byText, ctx);
  assert.equal(wrong.outcome, "unusable");
  assert.match(wrong.reason, /control c1 gave the wrong answer/);
  const vague = await runGate(g([{ id: "c2", expect: "no", state: { outline: "vague" } }]), byText, ctx);
  assert.equal(vague.outcome, "unusable");
  assert.match(vague.reason, /failed the flip test/);
});

test("config: control state keys must exist on the gate", () => {
  assert.throws(() => validateProject(base({ gates: [gate({ controls: [{ id: "c", expect: "no", state: { nope: "x" } }] })] })), /not a state key of the gate/);
  assert.throws(() => validateProject(base({ gates: [gate({ controls: [{ id: "c", expect: "maybe", state: { text: "x" } }] })] })), /expect must be yes or no/);
});

test("budget: estimate counts main and control calls, makes no call", async () => {
  const { dir, file } = writeProject(
    base({
      gates: [
        gate({ id: "a", state: { text: "hello" } }),
        gate({ id: "b", state: { text: { check: "ok" } }, controls: [{ id: "c", expect: "no", state: { text: "bad" } }] }),
      ],
    }),
  );
  const { estimateProject } = await import("../src/project/estimate.ts");
  const e = estimateProject(loadProject(file));
  assert.equal(e.calls, 3);
  assert.equal(e.gates[0].upperBound, false);
  assert.equal(e.gates[1].upperBound, true); // check output size is not known before a run
  assert.ok(e.gates[1].tokens > 10_000); // cut size counted
  assert.ok(e.usd > 0 && e.fitsRun);
  const lines: string[] = [];
  const code = await projectMain(["estimate", file], { cwd: dir, log: (s) => lines.push(s) });
  assert.equal(code, 0);
  assert.match(lines.join("\n"), /estimate 3 Jev call\(s\).*at most \$/);
});

test("budget: run record keeps the ledger total", async () => {
  const { dir, file } = writeProject(base({ gates: [gate()] }));
  const res = await runExperiment(loadProject(file), { stateDir: path.join(dir, "s"), judge: new FakeJudge({ question: 0.9, flip: 0.1 }), ledgerUsd: () => 1.25 });
  assert.equal(res.record.ledgerUsd, 1.25);
});

test("plot: trend panels, unusable ring, changes since baseline", async () => {
  const { diffFromBaseline, seriesOf, toTrendSvg } = await import("../src/project/plot.ts");
  const mk = (i: number, score: number, gp: number, gout: string, unusable = 0): RunRecord => ({
    runId: `r${i}`,
    at: `2026-12-1${i}T10:00:00.000Z`,
    project: "demo",
    checks: [
      { id: "s", outcome: score >= 0.7 ? "pass" : "fail", reason: "", score, exitCode: 0, ms: 1 },
      { id: "e", outcome: "pass", reason: "", score: null, exitCode: 0, ms: 1 },
    ],
    gates: [{ id: "g", outcome: gout, reason: "", p: gp, pFlip: 1 - gp }],
    passes: 1,
    total: 3,
    unusableGates: unusable,
    spentUsd: 0,
    seconds: 1,
  });
  const runs = [mk(1, 0.6, 0.9, "pass"), mk(2, 0.8, 0.5, "unusable", 1)];
  const s = seriesOf(runs);
  assert.deepEqual(s.find((x) => x.id === "s")?.values, [0.6, 0.8]);
  assert.deepEqual(s.find((x) => x.id === "e")?.values, [1, 1]); // exit-only check shows as 1 = pass
  const svg = toTrendSvg(runs, "t");
  assert.match(svg, /check s/);
  assert.match(svg, /gate g \(Jev p\)/);
  assert.match(toSvg(runs, runs[0], "t"), /stroke="#dc2626"/);
  assert.deepEqual(diffFromBaseline(runs[1], runs[0]), [
    { id: "s", kind: "check", was: "fail", now: "pass" },
    { id: "g", kind: "gate", was: "pass", now: "unusable" },
  ]);
});

test("rl-quadmesh adapter: contract checks pass on the fixture, fail with a mesher missing or a domain mismatch", async () => {
  const cfg = path.join(import.meta.dirname, "..", "projects", "rl-quadmesh", "jevin.project.json");
  const fixture = path.join(import.meta.dirname, "..", "projects", "rl-quadmesh", "fixtures", "good");
  const work = tmpdir();
  fs.cpSync(fixture, work, { recursive: true });
  const run = async () => (await runExperiment(loadProject(cfg, { workdir: work }), { stateDir: path.join(work, ".s"), only: "checks" })).checks;
  const ok = await run();
  assert.deepEqual(ok.map((c) => [c.id, c.outcome]), [["results-exist", "pass"], ["same-domain", "pass"]]);
  fs.writeFileSync(path.join(work, "results", "gmsh.json"), JSON.stringify({ domain: "other", metrics: {} }));
  const diff = await run();
  assert.equal(diff[0].outcome, "pass");
  assert.equal(diff[1].outcome, "fail");
  fs.rmSync(path.join(work, "results", "rl.json"));
  const missing = await run();
  assert.equal(missing[0].outcome, "fail");
  assert.match(missing[0].reason + (missing[0].tail ?? "") + missing[0].stdout, /missing: rl/);
  fs.writeFileSync(path.join(work, "results", "rl.json"), JSON.stringify({ domain: "fixture-square" }));
  const bad = await run();
  assert.match(bad[0].stdout, /rl: needs domain \(string\) and metrics \(object\)/);
});
