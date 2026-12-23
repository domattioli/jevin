import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "./helpers.ts";
import { pickBaseline, readRuns, type RunRecord } from "../src/project/history.ts";
import { diffFromBaseline, toCsv, toSvg, toTrendSvg } from "../src/project/plot.ts";

const item = (id: string, outcome: string, v: number | null) => ({ id, outcome, reason: "", score: v, exitCode: 0, ms: 1, p: v, pFlip: v });
const run = (n: number, checks: RunRecord["checks"], gates: RunRecord["gates"]): RunRecord => ({
  runId: `r${n}`,
  at: `2026-12-1${n}T10:00:00.000Z`,
  project: "demo",
  checks,
  gates,
  passes: 1,
  total: 2,
  unusableGates: 0,
  spentUsd: 0,
  seconds: 1,
});

test("history: lines that are not run records are skipped, and the plots still work", () => {
  const file = path.join(tmpdir(), "history.jsonl");
  const good = run(1, [item("a", "pass", 1)], []);
  const noSpend = { ...run(2, [], []), spentUsd: NaN }; // JSON keeps NaN as null
  const bad = ["null", "5", "{}", '"x"', "[]", '{"runId":"r9","at":"2026-12-19T10:00:00.000Z"}', JSON.stringify({ ...good, checks: [null] }), "{cut off"];
  fs.writeFileSync(file, [...bad, JSON.stringify(good), JSON.stringify(noSpend)].join("\n") + "\n");
  const runs = readRuns(file);
  assert.deepEqual(runs.map((r) => r.runId), ["r1", "r2"]);
  assert.equal(pickBaseline(runs)?.runId, "r1");
  assert.match(toSvg(runs, runs[0], "t"), /<\/svg>/);
  assert.match(toTrendSvg(runs, "t"), /<\/svg>/);
  assert.match(toCsv(runs), /"r2",.*"0","","1\.0"/);
});

test("plot: a check or gate that is gone since the baseline is a change", () => {
  const base = run(1, [item("a", "pass", 1), item("b", "pass", 1)], [item("g", "pass", 0.9)]);
  const latest = run(2, [item("a", "pass", 1)], []);
  assert.deepEqual(diffFromBaseline(latest, base), [
    { id: "b", kind: "check", was: "pass", now: "absent" },
    { id: "g", kind: "gate", was: "pass", now: "absent" },
  ]);
});

test("plot: results with no value still get a dot in their color", () => {
  const runs = [
    run(1, [item("s", "pass", 0.9)], [item("g", "pass", 0.9)]),
    run(2, [item("s", "fail", null)], [item("g", "error", null)]),
    run(3, [], [item("g", "skipped", null)]),
  ];
  const dots = [...toTrendSvg(runs, "t").matchAll(/<circle [^>]*cy="([\d.]+)"[^>]*fill="([^"]+)"/g)].map((m) => ({ y: Number(m[1]), fill: m[2] }));
  assert.deepEqual(dots.map((d) => d.fill), ["#16a34a", "#dc2626", "#16a34a", "#7c3aed", "#888"]);
  assert.ok(dots[3].y > 44 + 20 + 86, "below the scale, so it does not read as p = 0"); // panel top + header + scale height
});
