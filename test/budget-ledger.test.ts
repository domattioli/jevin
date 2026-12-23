import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
import { Budget, updateLedger } from "../src/judge/budget.ts";
import { mergeActions, parseActionsLog } from "../src/translate/ledger.ts";
import { tmpdir } from "./helpers.ts";

const repo = path.join(import.meta.dirname, "..");
const budgetModule = pathToFileURL(path.join(repo, "src", "judge", "budget.ts")).href;
const nodeArgs = ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e"];
const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-9, `${a} vs ${b}`);

function ledgerFile(content?: string): string {
  const file = path.join(tmpdir(), "budget.json");
  if (content !== undefined) fs.writeFileSync(file, content);
  return file;
}

test("a cap that is not a finite number is refused, not ignored", () => {
  for (const cap of [Number("ten"), NaN, Infinity, -1, "abc", "10", undefined, null])
    assert.throws(() => new Budget(ledgerFile(), cap as number), /cap must be/, String(cap));
  assert.throws(() => new Budget(ledgerFile(), 10).check(NaN), /would pass the cap/);
});

test("an unreadable ledger is an error and the file is left alone", () => {
  for (const bad of ["{broken", "", "null", "[]", "7", "{}", '{"spentUsd":"9.99"}', '{"spentUsd":null}', '{"spentUsd":-5}', '{"spentUsd":1e999}', '{"spentUsd":1,"calls":"2"}', '{"spentUsd":1,"inputTokens":null}']) {
    const file = ledgerFile(bad);
    assert.throws(() => new Budget(file, 10), /not resetting/, bad);
    assert.equal(fs.readFileSync(file, "utf8"), bad);
  }
  assert.throws(() => new Budget(tmpdir(), 10), /not resetting/, "a folder is not a missing file");
  assert.equal(new Budget(ledgerFile(), 10).ledger.spentUsd, 0, "a missing file is a new ledger");
});

test("a ledger that breaks after the start stops the next call", () => {
  const file = ledgerFile();
  const b = new Budget(file, 10);
  b.record(1000);
  fs.writeFileSync(file, "{broken");
  assert.throws(() => b.check(1), /not resetting/);
});

test("two Budgets on one file see and keep each other's spend and unknown fields", () => {
  const file = ledgerFile(JSON.stringify({ capUsd: 10, spentUsd: 0, calls: 0, inputTokens: 0, actions: { spentUsd: 0, calls: 0, runId: "1" } }));
  const a = new Budget(file, 0.05);
  const b = new Budget(file, 0.05);
  a.record(1_000_000);
  assert.throws(() => b.check(1_000_000), /would pass the cap/);
  b.record(1000);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.equal(saved.calls, 2);
  assert.equal(saved.inputTokens, 1_001_000);
  near(saved.spentUsd, 1_001_000 * 0.042e-6);
  assert.deepEqual(saved.actions, { spentUsd: 0, calls: 0, runId: "1" });
});

test("a ledger deleted or lowered during a session does not hand out a fresh cap", () => {
  const file = ledgerFile();
  const b = new Budget(file, 0.05);
  b.record(1_000_000);
  fs.rmSync(file);
  assert.throws(() => b.check(1_000_000), /would pass the cap/);
  fs.writeFileSync(file, '{"spentUsd":0}');
  assert.throws(() => b.check(1_000_000), /would pass the cap/);
});

test("processes that record at the same time lose no call", async () => {
  const file = ledgerFile();
  const code = `const { Budget } = await import(${JSON.stringify(budgetModule)});
    const b = new Budget(process.argv[1], 10);
    for (let i = 0; i < 50; i++) { b.check(100); b.record(100); }`;
  const exits = await Promise.all(
    Array.from({ length: 4 }, () => new Promise((done) => spawn(process.execPath, [...nodeArgs, code, file], { stdio: "inherit" }).on("exit", done))),
  );
  assert.deepEqual(exits, [0, 0, 0, 0]);
  const l = new Budget(file, 10).ledger;
  assert.equal(l.calls, 200);
  assert.equal(l.inputTokens, 20_000);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["budget.json"], "no lock or temp file is left");
});

test("a write that dies half way leaves the old ledger readable", () => {
  const before = JSON.stringify({ capUsd: 10, spentUsd: 1, calls: 1, inputTokens: 1, note: "x".repeat(20_000) });
  const file = ledgerFile(before);
  // ulimit -f stops the process or the write after the first kilobytes, as a full disk or a crash would.
  const code = `const { Budget } = await import(${JSON.stringify(budgetModule)}); new Budget(process.argv[1], 10).record(100);`;
  const r = spawnSync("bash", ["-c", 'ulimit -c 0; ulimit -f 4; exec "$@"', "-", process.execPath, ...nodeArgs, code, file], { encoding: "utf8" });
  assert.notEqual(r.status, 0, "the write must have failed for this test to mean anything");
  assert.ok(fs.readFileSync(file, "utf8") === before, "the old ledger must be whole");
});

test("a lock left by a dead process does not block the ledger for good", () => {
  const file = ledgerFile();
  fs.writeFileSync(`${file}.lock`, "");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(`${file}.lock`, old, old);
  new Budget(file, 10).record(100);
  assert.equal(new Budget(file, 10).ledger.calls, 1);
});

const makeOld = (lock: string) => {
  fs.writeFileSync(lock, "");
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
};

test("a lock that was old at the first look and is another process's now is left alone", (t) => {
  const file = ledgerFile('{"spentUsd":1,"calls":1}');
  const lock = `${file}.lock`;
  makeOld(lock);
  // The other process takes over right after our first look at the old lock. It is done some looks later.
  const stat = fs.statSync;
  let looks = 0;
  let kept = false;
  t.mock.method(fs, "statSync", ((p: string, o?: object) => {
    const seen = stat(p, o as never);
    if (p !== lock) return seen;
    looks++;
    if (looks === 1) fs.writeFileSync(lock, "other process");
    if (looks === 6) {
      kept = fs.readFileSync(lock, "utf8") === "other process";
      fs.writeFileSync(file, '{"spentUsd":2,"calls":2}');
      fs.rmSync(lock);
    }
    return seen;
  }) as never);
  new Budget(file, 10).record(1_000_000);
  assert.ok(kept, "the other process's lock must stay until that process is done");
  const l = JSON.parse(fs.readFileSync(file, "utf8"));
  near(l.spentUsd, 2.042);
  assert.equal(l.calls, 3);
});

test("a process that lost its lock while it was paused does not write over the spend of others", () => {
  const file = ledgerFile('{"spentUsd":1,"calls":1}');
  const lock = `${file}.lock`;
  let runs = 0;
  updateLedger(file, (now) => {
    if (runs++ === 0) {
      // Paused here for so long that another process took over, wrote and finished.
      fs.rmSync(lock);
      fs.writeFileSync(file, '{"spentUsd":5,"calls":2}');
    }
    return { ...now!, spentUsd: now!.spentUsd + 1 };
  });
  assert.equal(runs, 2);
  assert.equal(JSON.parse(fs.readFileSync(file, "utf8")).spentUsd, 6);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["budget.json"]);
});

test("a process that died while it removed an old lock does not block the ledger for good", () => {
  const file = ledgerFile();
  makeOld(`${file}.lock`);
  makeOld(`${file}.lock.old`);
  new Budget(file, 10).record(100);
  assert.equal(new Budget(file, 10).ledger.calls, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ["budget.json"]);
});

const isRoot = process.geteuid?.() === 0;

test("a write keeps the mode and the owner of the ledger file", () => {
  const file = ledgerFile('{"spentUsd":1}');
  for (const mode of [0o600, 0o640, 0o666]) {
    fs.chmodSync(file, mode);
    if (isRoot) fs.chownSync(file, 65534, 65534);
    new Budget(file, 10).record(1);
    const s = fs.statSync(file);
    assert.equal((s.mode & 0o777).toString(8), mode.toString(8));
    if (isRoot) assert.deepEqual([s.uid, s.gid], [65534, 65534]);
  }
});

test("another user's old lock in a sticky folder gives an error that says what to do", { skip: !isRoot && "needs root to act as two users" }, () => {
  const dir = tmpdir();
  const file = path.join(dir, "budget.json");
  fs.chmodSync(dir, 0o1777);
  makeOld(`${file}.lock`);
  process.seteuid!(65534);
  try {
    assert.throws(() => new Budget(file, 10).check(1), /cannot remove the old lock .*budget\.json\.lock .*Delete it by hand/);
  } finally {
    process.seteuid!(0);
  }
});

test("a ledger behind a symlink stays one ledger", () => {
  const file = ledgerFile('{"spentUsd":1}');
  const link = path.join(tmpdir(), "budget.json");
  fs.symlinkSync(file, link);
  new Budget(link, 10).record(1_000_000);
  near(new Budget(file, 10).ledger.spentUsd, 1.042);
});

test("spend that could not be written still counts in this process, and a bad token count is refused", () => {
  const dir = path.join(tmpdir(), "state");
  const file = path.join(dir, "budget.json");
  const b = new Budget(file, 0.05);
  fs.mkdirSync(`${file}.lock`, { recursive: true });
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(`${file}.lock`, old, old);
  assert.throws(() => b.record(1_000_000));
  fs.rmdirSync(`${file}.lock`);
  assert.throws(() => b.check(1_000_000), /would pass the cap/);
  b.record(0);
  near(new Budget(file, 10).ledger.spentUsd, 0.042);
  for (const n of [NaN, -1, Infinity, "400", undefined]) assert.throws(() => b.record(n as number), /token count/);
  near(new Budget(file, 10).ledger.spentUsd, 0.042);
});

test("a ledger folder that cannot be written stops the call before it is paid for", () => {
  const dir = tmpdir();
  const b = new Budget(path.join(dir, "budget.json"), 10);
  fs.chmodSync(dir, 0o555);
  // root ignores folder permissions, so step down for the check.
  const root = process.geteuid?.() === 0;
  if (root) process.seteuid!(65534);
  try {
    assert.throws(() => b.check(1), /EACCES/);
  } finally {
    if (root) process.seteuid!(0);
    fs.chmodSync(dir, 0o755);
  }
});

// --- ledger:sync, offline: a stub `gh` serves the run list, the logs and the cache list ---

const logOf = (json: string) => ["ask\tAsk Jev\t2026-12-17T02:00:00Z   JEV_SPEC: {}", "ask\tAsk Jev\t2026-12-17T02:01:00Z JSON:", `ask\tAsk Jev\t2026-12-17T02:01:00Z ${json}`, "ask\tSave\t2026-12-17T02:01:01Z done"].join("\n");

function sync(opts: { runs: object[]; logs: Record<string, string>; ledger?: object; during?: object }) {
  const dir = tmpdir();
  for (const d of ["scripts", "bin", ".jevin", "gh"]) fs.mkdirSync(path.join(dir, d));
  fs.copyFileSync(path.join(repo, "scripts", "ledger-sync.ts"), path.join(dir, "scripts", "ledger-sync.ts"));
  fs.symlinkSync(path.join(repo, "src"), path.join(dir, "src"));
  fs.writeFileSync(path.join(dir, "package.json"), '{"type":"module"}');
  const file = path.join(dir, ".jevin", "budget.json");
  if (opts.ledger) fs.writeFileSync(file, JSON.stringify(opts.ledger));
  fs.writeFileSync(path.join(dir, "gh", "runs"), JSON.stringify(opts.runs));
  for (const [id, log] of Object.entries(opts.logs)) fs.writeFileSync(path.join(dir, "gh", `log-${id}`), log);
  if (opts.during) fs.writeFileSync(path.join(dir, "gh", "during"), JSON.stringify(opts.during));
  fs.writeFileSync(
    path.join(dir, "bin", "gh"),
    `#!/bin/bash
case "$1 $2" in
  "run list") cat "${dir}/gh/runs" ;;
  "run view") cat "${dir}/gh/log-$3" || exit 1 ;;
  "cache list") if [ -f "${dir}/gh/during" ]; then cp "${dir}/gh/during" "${file}"; fi; echo "[]" ;;
esac
`,
    { mode: 0o755 },
  );
  const r = spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(dir, "scripts", "ledger-sync.ts")], {
    encoding: "utf8",
    env: { ...process.env, PATH: `${path.join(dir, "bin")}:${process.env.PATH}` },
  });
  return { ...r, saved: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : undefined };
}
const run = (databaseId: number, conclusion: string) => ({ databaseId, conclusion, createdAt: `2026-12-17T02:00:0${databaseId}Z` });

test("ledger:sync keeps a local call that was recorded while it was talking to GitHub", () => {
  const ledger = { capUsd: 10, spentUsd: 1, calls: 1, inputTokens: 5 };
  const r = sync({ runs: [run(1, "success")], logs: { 1: logOf('{"ledgerCalls":2,"spentUsdTotal":0.5}') }, ledger, during: { ...ledger, spentUsd: 3, calls: 2 } });
  assert.equal(r.status, 0, r.stderr);
  near(r.saved.spentUsd, 3.5);
  assert.equal(r.saved.calls, 4);
});

test("ledger:sync counts a failed run that spent, and skips runs that never reached Jev", () => {
  const r = sync({
    runs: [run(1, "success"), run(2, "failure"), run(3, "failure"), run(4, "cancelled")],
    logs: { 1: logOf('{"ledgerCalls":148,"spentUsdTotal":0.006}'), 2: logOf('{"ledgerCalls":3776,"spentUsdTotal":0.137}'), 3: "ask\tAsk Jev\tZ Error: set JEV_SPEC" },
  });
  assert.equal(r.status, 0, r.stderr);
  assert.deepEqual(r.saved.actions, { spentUsd: 0.137, calls: 3776, runId: "2" });
});

test("parseActionsLog reads the result, not the spec echoed around it", () => {
  const cols = { costs: { ledgerCalls: 65, spentUsdTotal: 0.0023 }, jevInput: { state: { ledgerCalls: 0, spentUsdTotal: 0 } }, jevOutput: { answers: [{ probabilities: { ledgerCalls: 0.9 } }] } };
  assert.deepEqual(parseActionsLog(logOf(JSON.stringify(cols))), { spentUsd: 0.0023, calls: 65 });
  assert.throws(() => parseActionsLog(logOf('{"costs":{"ledgerCalls":65,"spentUsdTotal":null}}')), /spentUsdTotal/);
  assert.throws(() => parseActionsLog(logOf('{"costs":{"ledgerCalls":65,')), /JSON/);
});

test("mergeActions refuses a broken sync mark instead of writing NaN", () => {
  const l = { capUsd: 10, spentUsd: 1, calls: 1, inputTokens: 0 };
  for (const actions of [{}, { spentUsd: null, calls: 1 }, { spentUsd: "0.5", calls: 1 }])
    assert.throws(() => mergeActions({ ...l, actions: actions as never }, { spentUsd: 2, calls: 2, runId: "2" }), /sync mark/);
});
