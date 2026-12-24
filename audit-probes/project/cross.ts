// Merged tree only. Offline.
import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const W = process.argv[2];
const { projectMain } = await import(W + "/src/cli/project.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "cross-"));
// 1. structured-gist shape: gates need one check, seven others exist. Baseline run, then gates only, then plot.
const cfg = { name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.05 }, checks: ["prep", "b", "c", "d"].map((id) => ({ id, run: "true", pass: { exit: 0 } })), gates: [{ id: "g", question: "Q?", flip: "F?", state: { t: "x" }, needs: ["prep"] }] };
fs.writeFileSync(path.join(d, "c.json"), JSON.stringify(cfg));
const judge = { nouls: async () => ({ answers: { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 }) };
const quiet: string[] = [];
const go = async (...a: string[]) => { quiet.length = 0; const c = await projectMain(a, { judge, cwd: d, log: (s: string) => quiet.push(...s.split("\n")) } as any); return `${a[0]} exit ${c}`; };
console.log(await go("run", "c.json", "--label", "baseline"), await go("gates", "c.json")); console.log(await go("plot", "c.json")); console.log(quiet.slice(1).join("\n"));
fs.rmSync(d, { recursive: true });
