import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const R = process.argv[2]!;
const { Policy } = await import(R + "/src/permission/policy.ts"); const { grepTool } = await import(R + "/src/tools/search.ts");
const ws = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "perf-"))); const files: string[] = [];
for (let d = 0; d < 50; d++) { const dir = path.join(ws, "packages", "p" + d, "src", "deep"); fs.mkdirSync(dir, { recursive: true }); for (let i = 0; i < 100; i++) { const f = path.join(dir, "f" + i); fs.writeFileSync(f, ""); files.push(f); } }
for (const n of [1, 5, 20]) {
  const rules = Array.from({ length: n }, (_, i) => ({ tool: "*", pattern: i % 2 ? `secrets${i}/*` : `*.key${i}`, action: "deny" as const }));
  const p = new Policy({ mode: "workspace-write", workspace: ws, rules });
  const d = await p.decide(grepTool, { pattern: "x" }); const may = p.fileCheck(grepTool, d);
  let t = performance.now(); let ok = 0; for (const f of files) if (may(f)) ok++; console.log(n, "rules", files.length, "files", ok, "ok", Math.round(performance.now() - t), "ms");
  if (n === 5) { t = performance.now(); await grepTool.run({ pattern: "x" }, { cwd: ws }); console.log("  grep of the same files without a check", Math.round(performance.now() - t), "ms"); }
}
fs.rmSync(ws, { recursive: true });
