// Many processes find one stale lock at the same moment. Each records once. Count lost calls.
import { spawn } from "node:child_process"; import fs from "node:fs"; import os from "node:os"; import path from "node:path";
const src = process.argv[2], procs = Number(process.env.PROCS ?? 8), rounds = Number(process.argv[3] ?? 25); let bad = 0, errs = [], lostTotal = 0;
for (let r = 0; r < rounds; r++) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "stale-")), file = path.join(dir, "budget.json");
  fs.writeFileSync(file, JSON.stringify({ capUsd: 10, spentUsd: 0, calls: 0, inputTokens: 0 }));
  if (process.argv[4] !== "fresh") { fs.writeFileSync(file + ".lock", ""); const old = new Date(Date.now() - 60000); fs.utimesSync(file + ".lock", old, old); }
  const at = Date.now() + 900;
  const outs = await Promise.all(Array.from({ length: procs }, () => new Promise((ok) => { let o = ""; const c = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "rec1.mjs", src, file, at, 1]); c.stdout.on("data", (d) => (o += d)); c.stderr.on("data", (d) => (o += d)); c.on("close", () => ok(o)); })));
  const got = JSON.parse(fs.readFileSync(file, "utf8")).calls; const e = outs.filter(Boolean).map((x) => x.trim().slice(0, 90)); errs.push(...e);
  if (got !== procs) { bad++; lostTotal += procs - got; }
}
console.log({ rounds, roundsWithLostCalls: bad, lostTotal, errors: errs.length, sample: [...new Set(errs)].slice(0, 3) });
