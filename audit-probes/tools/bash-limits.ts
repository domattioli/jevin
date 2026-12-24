import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { spawn, execSync } from "node:child_process";
import { setTimeout as sleep } from "node:timers/promises";
const W = (process.env.ROOT ?? process.cwd());
const { bashTool, clip } = await import(W + "/src/tools/bash.ts");
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "rv-"));
const log = (k: string, v: unknown) => console.log(k.padEnd(46), JSON.stringify(v)?.slice(0, 260));
const run = (command: string, o: any = {}, c: any = {}) => bashTool.run({ command, ...o }, { cwd: tmp(), ...c }).then((s: string) => s, (e: Error) => `ERR ${e.message}`);
// 1 listeners after many calls, also in parallel and after failures
const cnt = () => ["SIGINT", "SIGTERM", "SIGHUP"].map((s) => process.listenerCount(s));
const warnings: string[] = []; process.on("warning", (w) => warnings.push(w.message));
for (let i = 0; i < 60; i++) await run("true");
await Promise.all(Array.from({ length: 15 }, () => run("sleep 0.2")));
await run("true", {}, { cwd: "/no/such/dir" }); await run("sleep 3", { timeout_ms: 50 });
const ac = new AbortController(); setTimeout(() => ac.abort(), 50); await run("sleep 3", {}, { signal: ac.signal });
log("listeners after 78 calls", cnt()); log("MaxListeners warnings (15 in parallel)", warnings);
// 2 exact limits
const N = process.execPath; let bad = 0; const seen: any[] = [];
for (const [a, b] of [[29940, 0], [29957, 0], [29958, 0], [29959, 0], [29960, 0], [30000, 0], [15000, 15000], [119999, 0], [120000, 0], [120001, 0], [120001, 120001], [500000, 7], [7, 500000], [60001, 400000]]) {
  const out = await run(`${N} -e 'process.stdout.write("x".repeat(${a})); process.stderr.write("y".repeat(${b}))'`);
  const full = "exit 0\n--- stdout ---\n".length + a + "\n--- stderr ---\n".length + b;
  const m = /\n\[… (\d+) chars cut …\]\n/.exec(out); const shown = m ? out.length - m[0].length : out.length;
  if (shown + Number(m?.[1] ?? 0) !== full || out.length > 30000 || clip(out) !== out) { bad++; seen.push([a, b, shown, m?.[1], full, out.length]); }
}
log("cut accounting errors", [bad, seen]);
// emoji at the limits
bad = 0; for (let k = 0; k < 12; k++) { const s = "a".repeat(k) + "😀".repeat(20000); const c = clip(s); const m = /\[… (\d+) chars cut …\]/.exec(c)!; if (c.length - m[0].length - 2 + Number(m[1]) !== s.length || /\p{Surrogate}/u.test(c)) bad++; }
log("emoji clip errors", bad);
// 3 a server in the background with its output in a file
const d = tmp(); let t = Date.now();
log("bg server, output redirected", [await bashTool.run({ command: "sleep 3 > log 2>&1 & echo pid $!" }, { cwd: d }), Date.now() - t]);
const pid = Number(/pid (\d+)/.exec(await bashTool.run({ command: "sleep 4 > log 2>&1 & echo pid $!" }, { cwd: d }))![1]);
let alive = true; try { process.kill(pid, 0); } catch { alive = false; } log("server alive after the call", alive);
// 4 exit codes, signals, stdin
log("exit 3", (await run("exit 3")).split("\n")[0]); log("kill -9 self", (await run("kill -9 $$")).split("\n")[0]); log("read stdin", (await run("read x; echo rc=$?")).includes("rc=1"));
log("timeout 0.4s keeps output", (await run("echo early; sleep 5", { timeout_ms: 400 })).slice(0, 80));
log("SIGTERM-trapping command", (await run("trap '' TERM INT HUP; sleep 5", { timeout_ms: 300 })).split("\n")[0]);
log("fractional ms", (await run("echo hi", { timeout_ms: 0.5 })).slice(0, 60));
// 5 jevin has its own SIGINT listener: does it stay, and does the command die?
{ let hits = 0; const l = () => hits++; process.on("SIGINT", l); const p = run("sleep 5"); setTimeout(() => process.kill(process.pid, "SIGINT"), 300); t = Date.now(); const r = await p; log("own listener kept, command killed", [hits, r, Date.now() - t]); process.removeListener("SIGINT", l); }
log("listeners at the end", cnt());
