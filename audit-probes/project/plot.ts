import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const W = process.argv[2];
const { readRuns, pickBaseline } = await import(W + "/src/project/history.ts");
const { toCsv, toSvg, toTrendSvg, diffFromBaseline } = await import(W + "/src/project/plot.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "plot-")); const f = path.join(d, "h.jsonl");
const run = (i: number, o: any = {}) => ({ runId: "r" + i, at: `2026-12-2${i}T00:00:00.000Z`, project: "demo", checks: [{ id: "a", outcome: "pass", reason: "", score: 3, exitCode: 0, ms: 1 }], gates: [{ id: "g", outcome: "pass", reason: "", p: 0.9, pFlip: 0.1 }], passes: 2, total: 2, unusableGates: 0, spentUsd: 0.001, seconds: 1, ...o });
function show(l: string, lines: any[]) {
  fs.writeFileSync(f, lines.map((x) => (typeof x === "string" ? x : JSON.stringify(x))).join("\n") + "\n");
  try {
    const runs = readRuns(f); const base = pickBaseline(runs, "first");
    const svg = toSvg(runs, base, "t"), tr = toTrendSvg(runs, "t"), csv = toCsv(runs);
    const bad = /NaN|undefined|Infinity/.exec(svg + tr + csv)?.[0];
    console.log(l.padEnd(30), `runs=${runs.length} dots=${(tr.match(/<circle/g) ?? []).length} bad=${bad ?? "-"}`, runs.length > 1 && base ? JSON.stringify(diffFromBaseline(runs.at(-1), base).map((x: any) => `${x.id}:${x.was}->${x.now}`)) : "");
  } catch (e: any) { console.log(l.padEnd(30), "THROW", e.message); }
}
show("good x2", [run(1), run(2)]);
show("empty", []);
show("null, {}, 5, [] lines", [run(1), "null", "{}", "5", "[]", "\"x\"", run(2)]);
show("no gates key", [run(1), { ...run(2), gates: undefined }]);
show("no unusableGates", [run(1), { ...run(2), unusableGates: undefined }]);
show("spentUsd null", [run(1), run(2, { spentUsd: null, seconds: null })]);
show("bad at", [run(1), run(2, { at: "garbage" })]);
show("all scores null", [run(1, { checks: [{ id: "a", outcome: "error", score: null }], gates: [{ id: "g", outcome: "error", p: null, pFlip: null }] })]);
show("score then error", [run(1), run(2, { checks: [{ id: "a", outcome: "fail", score: null }], gates: [{ id: "g", outcome: "skipped", p: null, pFlip: null }] })]);
show("same score all runs", [run(1), run(2), run(3)]);
show("score missing key", [run(1), run(2, { checks: [{ id: "a", outcome: "pass" }] })]);
show("score a string", [run(1), run(2, { checks: [{ id: "a", outcome: "pass", score: "3" }] })]);
show("gates-only latest", [run(1, { checks: [{ id: "a", outcome: "pass", score: 3 }, { id: "b", outcome: "pass", score: null }] }), run(2, { checks: [] })]);
show("id with markup", [run(1, { checks: [{ id: "<x>&\"", outcome: "pass", score: 1 }] })]);
show("unknown outcome", [run(1, { checks: [{ id: "a", outcome: "weird", score: 1 }] })]);
fs.rmSync(d, { recursive: true });
