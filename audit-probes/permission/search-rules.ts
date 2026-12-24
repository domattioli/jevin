import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const R = process.argv[2]!;
const { Policy } = await import(R + "/src/permission/policy.ts"); const { grepTool, globTool } = await import(R + "/src/tools/search.ts");
const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "gr-")); fs.mkdirSync(cwd + "/secrets"); fs.writeFileSync(cwd + "/secrets/a.txt", "token made-up\n");
const p = new Policy({ mode: "workspace-write", workspace: cwd, rules: [{ tool: "*", pattern: "secrets/*", action: "deny" }] });
for (const input of [{ pattern: "token", path: "secrets" }, { pattern: "token" }, { pattern: "token", glob: "secrets/*" }]) { const d = await p.decide(grepTool, input); console.log("grep", JSON.stringify(input), d.action, d.action === "allow" ? await grepTool.run(input, { cwd }) : ""); }
const g = { pattern: "secrets/*" }; const d = await p.decide(globTool, g); console.log("glob", JSON.stringify(g), d.action, await globTool.run(g, { cwd }));
