// Same work as grep: read 5000 files one by one, test all lines. One vm call per file against one per 200 files.
import fs from "node:fs/promises"; import fss from "node:fs"; import os from "node:os"; import path from "node:path"; import vm from "node:vm";
const d = fss.mkdtempSync(path.join(os.tmpdir(), "bf-")); for (let i = 0; i < 5000; i++) fss.writeFileSync(path.join(d, `f${i}`), "one\ntwo\nthree\n");
const sb: any = vm.createContext({ re: /needle/, items: [] }), s = new vm.Script("items.map((s) => re.test(s))");
for (const per of [1, 200, 1, 200]) { let used = 0, buf: string[] = [], n = 0; const t0 = performance.now(); const flush = () => { const t = performance.now(); sb.items = buf; s.runInContext(sb, { timeout: 60000 }); used += performance.now() - t; buf = []; n = 0; };
  for (let i = 0; i < 5000; i++) { buf.push(...(await fs.readFile(path.join(d, `f${i}`), "utf8")).split(/\r?\n/)); if (++n === per) flush(); } if (n) flush(); console.log(`files per vm call ${per}: counted against the 5000 ms limit ${Math.round(used)} ms, total ${Math.round(performance.now() - t0)} ms, load ${fss.readFileSync("/proc/loadavg", "utf8").split(" ")[0]}`); }
fss.rmSync(d, { recursive: true });
