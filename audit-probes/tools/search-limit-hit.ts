import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const { grepTool } = await import((process.env.ROOT ?? process.cwd()) + "/src/tools/search.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "hl-")); fs.writeFileSync(path.join(d, "a"), "aaab\n"); fs.writeFileSync(path.join(d, "b"), "a".repeat(34) + "!\n");
for (const p of ["a", "."]) { try { console.log(p, JSON.stringify(await grepTool.run({ pattern: "^(a+)+b?$", path: p }, { cwd: d }))); } catch (e) { console.log(p, "ERR", (e as Error).message); } }
