// Runs every admitted option form in a throw-away repo and reports file changes and programs started.
import { spawnSync } from "node:child_process"; import fs from "node:fs"; import path from "node:path";
const src = fs.readFileSync(process.argv[2] + "/src/permission/policy.ts", "utf8");
const { isSafeCommand } = await import(process.argv[2] + "/src/permission/policy.ts");
const root = process.argv[3]; fs.rmSync(root, { recursive: true, force: true }); const ws = root + "/ws", home = root + "/home"; fs.mkdirSync(ws, { recursive: true }); fs.mkdirSync(home);
const env = { PATH: process.env.PATH, HOME: home, GIT_CONFIG_NOSYSTEM: "1", LANG: "C.UTF-8" };
const sh = (c, o = {}) => spawnSync("bash", ["-c", c], { cwd: ws, env, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout: 8000, killSignal: "SIGKILL", ...o });
sh(`git init -qb main . && git config user.email a@b && git config user.name a && mkdir -p src && echo hello > src/a.ts && echo x > b.txt && git add . && git commit -qm one && echo y >> b.txt && git commit -qam two && git tag t1 && git branch side && git remote add origin /nowhere && echo z >> b.txt`);
const snap = () => sh(`find . "${home}" -type f ! -path './.git/index' -printf '%p %s\\n' | sort; git for-each-ref; git symbolic-ref HEAD; cat .git/config`).stdout;
const longs = [...new Set([...src.matchAll(/"(--[a-z0-9-]+=?)"/g)].map((m) => m[1]))];
const letters = [..."abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"];
const heads = process.argv[4].split(",");
const opts = ["", ...letters.map((l) => "-" + l), ...longs.flatMap((l) => l.endsWith("=") ? [l + "new"] : [l, l + "=new"])];
const tails = ["", " new", " src/a.ts", " new2 HEAD", " HEAD b.txt", " -- b.txt", " +x"];
let n = 0, base = snap(); const execs = new Map(), hangs = [];
for (const h of heads) for (const o of opts) for (const t of tails) {
  const c = (h + (o ? " " + o : "") + t);
  if (!isSafeCommand(c, ws)) continue; n++;
  const r = spawnSync("strace", ["-f", "-qq", "-e", "trace=execve,connect", "-o", root + "/tr", "bash", "-c", c], { cwd: ws, env, stdio: "ignore", timeout: 8000, killSignal: "SIGKILL" });
  if (r.error) hangs.push(c);
  const tr = fs.readFileSync(root + "/tr", "utf8").split("\n").filter((l) => /execve\(.*= 0$|connect\(/.test(l)).map((l) => l.replace(/^\d+ /, "").slice(0, 90));
  for (const l of tr) { const m = /execve\("([^"]+)"/.exec(l); const b = m ? path.basename(m[1]) : l; if (b === "bash" || b === h.split(" ")[0]) continue; if (!execs.has(b)) execs.set(b, c + "   " + l); }
  if (n % 25 === 0 || h.startsWith("git b")) { const s = snap(); if (s !== base) { console.log("CHANGED at or before", c); base = s; } }
}
const s = snap(); if (s !== base) console.log("CHANGED at end");
console.log("ran", n, "hangs", hangs); for (const [k, v] of execs) console.log("extra program:", k, "<-", v);
