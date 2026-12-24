// 6 writers hammer one ledger; one is killed at random. The ledger must stay readable and count every finished record.
import { spawn } from "node:child_process"; import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const mod = "file://" + process.argv[2] + "/src/judge/budget.ts";
const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "stress-")), "b.json");
const code = `const {Budget}=await import(${JSON.stringify(mod)});const b=new Budget(process.argv[1],10);for(let i=0;i<300;i++){b.check(1);b.record(1);process.stdout.write(".")}`;
let done = 0;
const kids = Array.from({ length: 6 }, () => { const k = spawn(process.execPath, ["--experimental-strip-types","--no-warnings","--input-type=module","-e",code,file]); k.stdout.on("data", d => done += d.length); k.stderr.on("data", d => process.stderr.write(d)); return k; });
setTimeout(() => kids[0].kill("SIGKILL"), 250); setTimeout(() => kids[1].kill("SIGKILL"), 400);
const t = Date.now();
await Promise.all(kids.map(k => new Promise(r => k.on("close", r))));
const l = JSON.parse(fs.readFileSync(file, "utf8"));
console.log({ finishedRecords: done, ledgerCalls: l.calls, ms: Date.now() - t, left: fs.readdirSync(path.dirname(file)) });
