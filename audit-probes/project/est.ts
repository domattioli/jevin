import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const W = process.argv[2];
const { loadProject } = await import(W + "/src/project/load.ts"); const { estimateProject } = await import(W + "/src/project/estimate.ts"); const { runExperiment } = await import(W + "/src/project/run.ts"); const { Budget } = await import(W + "/src/judge/budget.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "est-"));
async function go(l: string, state: any, checks: any[] = [], extra: any = {}) {
  const f = path.join(d, "c.json"); fs.writeFileSync(f, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.05 }, checks, gates: [{ id: "g", question: "Q?", flip: "F?", state, ...extra }] }));
  try {
    const p = loadProject(f); const e = estimateProject(p); let real = 0;
    const { record: r } = await runExperiment(p, { judge: { nouls: async (s: any, q: any) => ((real += Budget.estimateTokens({ state: s, questions: q })), { answers: { question: 0.9, flip: 0.1 }, model: "m", inputTokens: 1 }) }, stateDir: path.join(d, "s") });
    console.log(l.padEnd(28), `estimate=${e.tokens} upperBound=${e.upperBound} real=${real} ${real > e.tokens ? "REAL IS HIGHER" : ""} gate=${r.gates[0].outcome} ${r.gates[0].reason.slice(0, 70)}`);
  } catch (e: any) { console.log(l.padEnd(28), "THROW", e.message.slice(0, 120)); }
}
fs.mkdirSync(path.join(d, "folder")); fs.writeFileSync(path.join(d, "big.txt"), "y".repeat(50000)); fs.writeFileSync(path.join(d, "ok.txt"), "y"); 
const ck = (run: string) => [{ id: "a", run, pass: { exit: 0 } }];
await go("text", { t: "hello" }); await go("file", { t: { file: "ok.txt" } }); await go("big file", { t: { file: "big.txt" } }); await go("folder", { t: { file: "folder" } }); await go("missing", { t: { file: "nope" } }); await go("nul in path", { t: { file: "a\u0000b" } });
await go("check plain 1 MB", { t: { check: "a" } }, ck("head -c 1000000 /dev/zero | tr '\\0' x"));
await go("check, 20000 newlines", { t: { check: "a" } }, ck("yes '' | head -n 20000"));
await go("check, ansi colours", { t: { check: "a" } }, ck("for i in $(seq 2000); do printf '\\033[31mx\\033[0m'; done"));
await go("maxChars 1", { t: { check: "a" } }, ck("echo hello world"), { maxChars: 1 });
fs.rmSync(d, { recursive: true });
