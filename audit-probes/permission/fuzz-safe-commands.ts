// Runs commands the safe list admits inside a fresh temp folder and checks that nothing on disk or in git changed.
import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { execFileSync, spawnSync } from "node:child_process";
const { isSafeCommand } = await import(process.argv[2]! + "/src/permission/policy.ts");
const base = fs.mkdtempSync(path.join(import.meta.dirname, "fuzz-")); const cwd = path.join(base, "w"); fs.mkdirSync(cwd);
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_COMMITTER_NAME: "t", GIT_AUTHOR_EMAIL: "t@e", GIT_COMMITTER_EMAIL: "t@e" };
const g = (...a: string[]) => execFileSync("git", a, { cwd, env });
g("init", "-q", "-b", "main"); fs.writeFileSync(path.join(cwd, "a.txt"), "x\n"); fs.mkdirSync(path.join(cwd, "d")); fs.writeFileSync(path.join(cwd, "d/b.txt"), "y\n");
fs.writeFileSync(path.join(cwd, "evil.sh"), `#!/bin/sh\ntouch ${base}/PWNED\n`, { mode: 0o755 }); g("add", "."); g("commit", "-qm", "1"); fs.appendFileSync(path.join(cwd, "a.txt"), "z\n"); 
const snap = () => { const o: string[] = []; const w = (d: string) => { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) w(p); else if (!p.endsWith(".git/index")) o.push(p + ":" + fs.readFileSync(p).toString("base64").slice(0, 400)); } }; w(base); return o.sort().join("\n"); };
const src = fs.readFileSync(process.argv[2]! + "/src/permission/policy.ts", "utf8");
const longs = [...new Set(src.match(/--[a-z][a-z-]*=?/g))]; 
const extra = ["--output", "--output=o", "--pre=./evil.sh", "--pre", "./evil.sh", "-o", "o", "--", "-", "a.txt", "d", "HEAD", "main", "new", "-D", "-f", "-m", "-O", "-C", "x", "5", "--ext-diff", "--textconv", "'*.txt'", "\"--output=q\"", "--outp'u't=r", "-R", "-H", "add", "update", "remove", "-u", "-l", "-d", "--create-reflog", "--track", "--set-upstream-to=main"];
const heads = ["git status", "git diff", "git log", "git show", "git branch", "git branch", "git remote", "git rev-parse", "rg", "grep", "file", "wc", "stat", "du", "df", "cat", "head", "tail", "ls", "which", "echo", "tree"];
let seed = 7; const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) & 0x7fffffff) % n; const pick = <T,>(a: T[]) => a[rnd(a.length)]!;
const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
let ran = 0, tried = 0; const before = snap(); const end = Date.now() + 60_000;
while (Date.now() < end) {
  tried++; const n = 1 + rnd(4); const t = [pick(heads)];
  for (let i = 0; i < n; i++) t.push(rnd(4) === 0 ? "-" + pick([...letters]) + (rnd(3) ? "" : pick([...letters])) : rnd(3) === 0 ? pick(longs).replace(/=$/, "=x") : pick(extra));
  const c = t.join(" "); if (!isSafeCommand(c, cwd)) continue; ran++;
  spawnSync("bash", ["-c", c], { cwd, env, timeout: 3000, input: "" });
  if (snap() !== before) { console.log("CHANGED:", c); console.log(snap().split("\n").filter((l) => !before.includes(l)).map((l) => l.slice(0, 120))); process.exit(1); }
}
console.log({ tried, ran }); fs.rmSync(base, { recursive: true });
