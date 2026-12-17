import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import {
  applyUnsureRule, compareArms, haikuPrompt, jevRequest, keywordRule, parseCliOutput, parseEval, parseProbs, passMark, pendingCases, renderReport, scoreArm, wilson,
  type BenchRow, type Tier, type TierCase,
} from "../src/bench/tier.ts";

const TIERS = { haiku: "H def", sonnet: "S def", opus: "O def" };
const mk = (id: string, gold: Tier, second_ok: Tier | null = null, kind = "clear"): TierCase => ({ id, task: `task ${id}`, gold, second_ok, kind });
const row = (arm: BenchRow["arm"], id: string, pick: Tier, extra: Partial<BenchRow> = {}): BenchRow => ({ arm, id, at: "t", pick, latencyMs: 10, ...extra });
const probs = (h: number, s: number, o: number) => ({ haiku: h, sonnet: s, opus: o });

test("real eval file parses, labels approved, classifier input has no labels", () => {
  const raw = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "examples", "patterns", "tier-eval.json"), "utf8"));
  const ev = parseEval(raw);
  assert.equal(ev.cases.length, 60);
  const sec = Object.fromEntries(ev.cases.map((c) => [c.id, c.second_ok]));
  assert.deepEqual([sec.t09, sec.t11, sec.t51], ["sonnet", "sonnet", "haiku"]);
  const c = ev.cases[0];
  const req = JSON.stringify(jevRequest(c.task, ev.tiers));
  const prompt = haikuPrompt(c.task, ev.tiers);
  for (const text of [req, prompt]) {
    assert.ok(text.includes(c.task.slice(0, 20)));
    assert.ok(!text.includes(`"${c.id}"`) && !/second_ok|"why"|gold/.test(text));
  }
  assert.deepEqual(jevRequest("x", TIERS).state, { task: "x" });
});

test("keyword rules: whole words, case-insensitive, opus first, default sonnet", () => {
  assert.equal(keywordRule("Why does it fail"), "opus");
  assert.equal(keywordRule("Rename the field"), "haiku");
  assert.equal(keywordRule("Add a --json flag"), "sonnet");
  assert.equal(keywordRule("Debug the typo"), "opus");
  assert.equal(keywordRule("Rename the version, why not"), "opus");
  assert.equal(keywordRule("Fix the prerun hook and reversion"), "sonnet");
  assert.equal(keywordRule("fails INTERMITTENTLY"), "opus");
  assert.equal(keywordRule("Run the formatter"), "haiku");
});

test("parseProbs is strict", () => {
  const ok = parseProbs('{"haiku":0.1,"sonnet":0.7,"opus":0.2}');
  assert.deepEqual([ok.pick, ok.confidence], ["sonnet", 0.7]);
  assert.equal(parseProbs('```json\n{"haiku":0,"sonnet":0.25,"opus":0.75}\n```').pick, "opus");
  for (const bad of [
    "sonnet", "[0.1,0.7,0.2]", '{"haiku":0.1,"sonnet":0.7}', '{"haiku":0.1,"sonnet":0.7,"opus":0.2,"x":0}',
    '{"haiku":0.5,"sonnet":0.5,"opus":0.5}', '{"haiku":"0.1","sonnet":0.7,"opus":0.2}', '{"haiku":0.5,"sonnet":0.5,"opus":0}',
    '{"haiku":-0.1,"sonnet":1.1,"opus":0}', 'Here: {"haiku":0.1,"sonnet":0.7,"opus":0.2}',
  ]) assert.throws(() => parseProbs(bad), /./, bad);
});

test("parseCliOutput reads cost, tokens, model; error results throw", () => {
  const out = JSON.stringify({
    type: "result", subtype: "success", is_error: false, result: "{}", duration_ms: 1200, duration_api_ms: 900, total_cost_usd: 0.0021,
    usage: { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 5, cache_creation_input_tokens: 7 }, modelUsage: { "claude-haiku-x": {} },
  });
  const r = parseCliOutput(out);
  assert.deepEqual([r.apiMs, r.costUsd, r.inputTokens, r.outputTokens, r.cacheReadTokens, r.cacheCreationTokens, r.model], [900, 0.0021, 10, 20, 5, 7, "claude-haiku-x"]);
  assert.throws(() => parseCliOutput("nope"), /not JSON/);
  assert.throws(() => parseCliOutput(JSON.stringify({ is_error: true, result: "auth" })), /error/);
  assert.throws(() => parseCliOutput(JSON.stringify({ subtype: "success" })), /no result/);
});

test("pendingCases: skips answered ids, retries errors, limit cuts the list first", () => {
  const cases = [mk("a", "haiku"), mk("b", "sonnet"), mk("c", "opus")];
  const rows: BenchRow[] = [row("rules", "a", "haiku"), { arm: "rules", id: "b", at: "t", error: "boom" }];
  assert.deepEqual(pendingCases(cases, rows).map((c) => c.id), ["b", "c"]);
  assert.deepEqual(pendingCases(cases, rows, 2).map((c) => c.id), ["b"]);
  assert.deepEqual(pendingCases(cases, [], 1).map((c) => c.id), ["a"]);
});

test("scoreArm: strict, lenient, too-weak, too-strong, kinds, confusion; errors not counted; retry replaces error", () => {
  const cases = [mk("a", "sonnet", "opus", "trap"), mk("b", "opus"), mk("c", "haiku", "sonnet"), mk("d", "sonnet"), mk("e", "sonnet"), mk("f", "opus")];
  const rows: BenchRow[] = [
    row("rules", "a", "opus"), // lenient only
    row("rules", "b", "sonnet"), // too weak
    row("rules", "c", "sonnet"), // lenient only, not too strong
    row("rules", "d", "opus"), // too strong
    row("rules", "e", "sonnet"), // strict
    { arm: "rules", id: "f", at: "t", error: "boom" },
  ];
  const s = scoreArm("rules", cases, rows);
  assert.deepEqual([s.n, s.errors, s.missing, s.errorIds], [5, 1, 0, ["f"]]);
  assert.equal(s.strict, 1 / 5);
  assert.equal(s.lenient, 3 / 5);
  assert.deepEqual([s.tooWeak, s.tooStrong], [["b"], ["d"]]);
  assert.deepEqual(s.byKind.trap, { n: 1, strict: 0 });
  assert.deepEqual(s.confusion, [[0, 1, 0], [0, 1, 2], [0, 1, 0]]);
  assert.equal(s.calibration, undefined);
  const retried = scoreArm("rules", cases, [...rows, row("rules", "f", "opus")]);
  assert.deepEqual([retried.n, retried.errors], [6, 0]);
});

test("scoreArm: calibration, Brier, cutoff, cost, latency for a probability arm", () => {
  const cases = [mk("a", "sonnet"), mk("b", "haiku"), mk("c", "opus")];
  const rows: BenchRow[] = [
    row("jev", "a", "sonnet", { probs: probs(0.1, 0.9, 0), confidence: 0.9, usd: 0.001, latencyMs: 100 }),
    row("jev", "b", "haiku", { probs: probs(0.5, 0.3, 0.2), confidence: 0.5, usd: 0.003, latencyMs: 300 }), // 0.5 < 0.6: moved up to sonnet, now wrong
    row("jev", "c", "sonnet", { probs: probs(0.1, 0.55, 0.35), confidence: 0.55, usd: 0.002, latencyMs: 200 }), // too weak; cutoff moves to opus, right
    { arm: "jev", id: "z", at: "t", error: "x", usd: 0.004 },
  ];
  const s = scoreArm("jev", cases, rows);
  assert.deepEqual(s.calibration!.map((b) => b.n), [0, 2, 0, 1]);
  assert.equal(s.calibration![3].strict, 1);
  assert.equal(s.calibration![1].strict, 0.5);
  const expected = (0.02 + (0.25 + 0.09 + 0.04) + (0.01 + 0.3025 + 0.4225)) / 3;
  assert.ok(Math.abs(s.brier! - expected) < 1e-9);
  assert.deepEqual(s.tooWeak, ["c"]);
  assert.equal(s.cutoff!.moved, 2);
  assert.equal(s.cutoff!.strict, 2 / 3);
  assert.deepEqual(s.cutoff!.tooWeak, []);
  assert.ok(Math.abs(s.totalUsd! - 0.01) < 1e-12);
  assert.ok(Math.abs(s.perCallUsd! - 0.0025) < 1e-12);
  assert.equal(s.p50Ms, 200);
});

test("wilson interval", () => {
  const [lo, hi] = wilson(30, 60);
  assert.ok(Math.abs(lo - 0.3773) < 1e-3 && Math.abs(hi - 0.6227) < 1e-3);
  assert.deepEqual(wilson(0, 0), [0, 0]);
});

test("compareArms and passMark; incomplete data is flagged", () => {
  const cases = [mk("a", "haiku"), mk("b", "sonnet"), mk("c", "opus")];
  const jev = [row("jev", "a", "haiku", { usd: 0.0001, latencyMs: 50 }), row("jev", "b", "opus", { usd: 0.0001, latencyMs: 60 }), row("jev", "c", "opus", { usd: 0.0001, latencyMs: 70 })];
  const hk = [row("haiku", "a", "sonnet", { usd: 0.003, latencyMs: 2000 }), row("haiku", "b", "sonnet", { usd: 0.003, latencyMs: 2100 })];
  const c = compareArms(cases, jev, hk);
  assert.deepEqual([c.both, c.agree, c.jevRightHaikuWrong, c.haikuRightJevWrong], [2, 0, ["a"], ["b"]]);
  const pm = passMark(scoreArm("jev", cases, jev), scoreArm("haiku", cases, hk));
  assert.equal(pm.complete, false);
  assert.deepEqual(pm.checks.map((k) => k.pass), [true, true, true, true]);
  const slow = passMark(scoreArm("jev", cases, jev.map((r) => ({ ...r, latencyMs: 5000 }))), scoreArm("haiku", cases, hk));
  assert.equal(slow.checks[3].pass, false);
});

test("renderReport shows the sections and INCOMPLETE", () => {
  const cases = [mk("a", "haiku"), mk("b", "sonnet")];
  const md = renderReport(cases, {
    rules: [row("rules", "a", "haiku"), row("rules", "b", "sonnet")],
    jev: [row("jev", "a", "haiku", { probs: probs(0.8, 0.1, 0.1), confidence: 0.8, usd: 0.0001 })],
    haiku: [{ arm: "haiku", id: "a", at: "t", error: "bad json" }],
  });
  for (const s of ["## rules", "## jev", "## haiku", "Confusion", "Calibration", "Brier", "Cutoff rule", "Wilson", "Jev vs Haiku", "Pass mark", "INCOMPLETE", "errors 1 (a)"]) assert.ok(md.includes(s), s);
});

test("unsure rule: below 0.6 goes one tier up, opus stays, 0.6 stays; the report scores it against plain Haiku", () => {
  const cases = [mk("a", "sonnet"), mk("b", "sonnet"), mk("c", "opus")];
  const j = [
    row("jev", "a", "haiku", { confidence: 0.59, probs: probs(0.59, 0.4, 0.01), usd: 0.0001 }),
    row("jev", "b", "sonnet", { confidence: 0.6, probs: probs(0.2, 0.6, 0.2), usd: 0.0001 }),
    row("jev", "c", "opus", { confidence: 0.4, probs: probs(0.3, 0.3, 0.4), usd: 0.0001 }),
  ];
  assert.deepEqual(applyUnsureRule(j).map((r) => r.pick), ["sonnet", "sonnet", "opus"]);
  assert.equal(j[0].pick, "haiku");
  const hk = cases.map((c) => row("haiku", c.id, c.gold, { confidence: 0.9, probs: probs(0.05, 0.9, 0.05), usd: 0.003, latencyMs: 2000 }));
  const md = renderReport(cases, { jev: j, haiku: hk }, { unsureRule: true });
  const [plain, ruled] = md.split("## Pass mark (fixed in advance): Jev with the rule");
  assert.match(plain, /Overall: FAIL/);
  assert.match(ruled, /Overall: PASS/);
  assert.ok(!renderReport(cases, { jev: j, haiku: hk }).includes("with the rule"));
});
