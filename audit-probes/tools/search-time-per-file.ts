import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import vm from "node:vm";
const { grepTool } = await import((process.env.ROOT ?? process.cwd()) + "/src/tools/search.ts");
const d = fs.mkdtempSync(path.join(os.tmpdir(), "pf-")); for (let i = 0; i < 5000; i++) fs.writeFileSync(path.join(d, `f${i}`), "one\ntwo\nthree\n");
const sb = vm.createContext({ re: /needle/, items: ["one", "two", "three", ""] }); const s = new vm.Script("items.map((s) => re.test(s))"); const lines = ["one", "two", "three", ""], re = /needle/;
const T = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; }; const load = () => fs.readFileSync("/proc/loadavg", "utf8").split(" ")[0];
for (let r = 0; r < Number(process.argv[2] ?? 3); r++) {
  const timed = T(() => { for (let i = 0; i < 5000; i++) s.runInContext(sb, { timeout: 5000 }); }), untimed = T(() => { for (let i = 0; i < 5000; i++) s.runInContext(sb); }), plain = T(() => { for (let i = 0; i < 5000; i++) lines.map((x) => re.test(x)); });
  const t = performance.now(); let res; try { res = await grepTool.run({ pattern: "needle" }, { cwd: d }); } catch (e) { res = "ERR " + (e as Error).message.slice(0, 40); }
  console.log(`load ${load()} | per file: timed vm ${(timed / 5).toFixed(0)} us, untimed vm ${(untimed / 5).toFixed(1)} us, no vm ${(plain / 5).toFixed(1)} us | grep "needle" on 5000 14-byte files: ${Math.round(performance.now() - t)} ms, ${res.slice(0, 48)}`);
}
fs.rmSync(d, { recursive: true });
