// Sticky folder (like /tmp): another user's stale lock, then another user's ledger. Runs as root, steps down.
import fs from "node:fs"; import path from "node:path"; import os from "node:os";
const { Budget } = await import(process.argv[2] + "/src/judge/budget.ts");
const mk = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), "sticky-")); fs.chmodSync(d, 0o1777); return d; };
const as = (uid, f) => { process.seteuid(uid); try { return f(); } catch (e) { return `${e.code ?? ""} ${e.message}`; } finally { process.seteuid(0); } };
{ const f = path.join(mk(), "budget.json"); fs.writeFileSync(f + ".lock", ""); fs.chownSync(f + ".lock", 1234, 1234); const o = new Date(Date.now() - 60000); fs.utimesSync(f + ".lock", o, o);
  console.log("other user's stale lock, check:", as(65534, () => new Budget(f, 10).check(1) ?? "ok")); }
{ const f = path.join(mk(), "budget.json"); fs.writeFileSync(f, '{"spentUsd":1}'); fs.chownSync(f, 1234, 1234); fs.chmodSync(f, 0o666);
  console.log("other user's ledger, check:", as(65534, () => new Budget(f, 10).check(1) ?? "ok")); console.log("other user's ledger, record:", as(65534, () => new Budget(f, 10).record(1) ?? "ok"), fs.readdirSync(path.dirname(f))); }
{ const f = path.join(mk(), "budget.json"); fs.writeFileSync(f, '{"spentUsd":1}'); fs.chmodSync(f, 0o600); fs.chownSync(f, 1234, 1234); new Budget(f, 10).record(1); const s = fs.statSync(f); console.log("0600 ledger of user 1234 after a write by root:", (s.mode & 0o777).toString(8), s.uid, s.gid); }
{ const f = path.join(mk(), "budget.json"); new Budget(f, 10).record(1); console.log("new ledger mode:", (fs.statSync(f).mode & 0o777).toString(8)); }
