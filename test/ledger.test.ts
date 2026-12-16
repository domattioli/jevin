import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { Budget } from "../src/judge/budget.ts";
import { actionsBudgetUsd, localOnlyUsd, mergeActions, parseActionsLog } from "../src/translate/ledger.ts";
import { tmpdir } from "./helpers.ts";

const near = (a: number, b: number) => assert.ok(Math.abs(a - b) < 1e-12, `${a} vs ${b}`);

test("parseActionsLog reads totals from a prefixed Actions log", () => {
  const json = JSON.stringify({ jevOutput: { spentUsdTotal: 0.0023 }, costs: { ledgerCalls: 65, spentUsdTotal: 0.0023 } });
  const log = [
    "ask\tAsk Jev\t2026-12-16T10:00:00.0000000Z budget: $0.002300 spent of $10 before this call",
    "ask\tAsk Jev\t2026-12-16T10:00:01.0000000Z JSON:",
    "ask\tAsk Jev\t2026-12-16T10:00:01.0000000Z " + json,
  ].join("\n");
  assert.deepEqual(parseActionsLog(log), { spentUsd: 0.0023, calls: 65 });
});

test("parseActionsLog accepts exponent notation", () => {
  const log = 'x "ledgerCalls":3,"spentUsdTotal":1.5e-7 y';
  assert.deepEqual(parseActionsLog(log), { spentUsd: 1.5e-7, calls: 3 });
});

test("parseActionsLog throws when a value is missing or bad", () => {
  assert.throws(() => parseActionsLog("nothing here"), /ledgerCalls/);
  assert.throws(() => parseActionsLog('"ledgerCalls":2'), /spentUsdTotal/);
  assert.throws(() => parseActionsLog('"spentUsdTotal":0.1'), /ledgerCalls/);
  assert.throws(() => parseActionsLog('"spentUsdTotal":"n/a","ledgerCalls":2'), /spentUsdTotal/);
  assert.throws(() => parseActionsLog('"spentUsdTotal":-1,"ledgerCalls":2'), /bad/);
});

test("first sync adds the whole Actions total", () => {
  const l = mergeActions(undefined, { spentUsd: 0.0023, calls: 65, runId: "100" });
  assert.equal(l.capUsd, 10);
  near(l.spentUsd, 0.0023);
  assert.equal(l.calls, 65);
  assert.deepEqual(l.actions, { spentUsd: 0.0023, calls: 65, runId: "100" });
  assert.equal(actionsBudgetUsd(l), 10);
});

test("syncing the same run twice changes nothing", () => {
  const once = mergeActions(undefined, { spentUsd: 0.5, calls: 10, runId: "100" });
  const twice = mergeActions(once, { spentUsd: 0.5, calls: 10, runId: "100" });
  assert.deepEqual(twice, once);
});

test("sync after local spend adds only the Actions delta and keeps local fields", () => {
  const first = mergeActions(undefined, { spentUsd: 0.5, calls: 10, runId: "100" });
  const withLocal = { ...first, spentUsd: first.spentUsd + 0.25, calls: first.calls + 4, inputTokens: 999, note: "keep" };
  const next = mergeActions(withLocal, { spentUsd: 0.75, calls: 13, runId: "101" });
  near(next.spentUsd, 0.5 + 0.25 + 0.25);
  assert.equal(next.calls, 10 + 4 + 3);
  assert.equal(next.inputTokens, 999);
  assert.equal(next.note, "keep");
  assert.equal(next.actions!.runId, "101");
  near(localOnlyUsd(next), 0.25);
  assert.equal(actionsBudgetUsd(next), 9.75);
});

test("a lower Actions total throws", () => {
  const first = mergeActions(undefined, { spentUsd: 0.5, calls: 10, runId: "100" });
  assert.throws(() => mergeActions(first, { spentUsd: 0.4, calls: 10, runId: "99" }), /went down/);
  assert.throws(() => mergeActions(first, { spentUsd: 0.5, calls: 9, runId: "99" }), /went down/);
});

test("actionsBudgetUsd never goes below zero", () => {
  const l = { capUsd: 10, spentUsd: 11, calls: 1, inputTokens: 0 };
  assert.equal(actionsBudgetUsd(l), 0);
});

test("Budget keeps the actions field on load and write", () => {
  const dir = tmpdir();
  const file = path.join(dir, "budget.json");
  const synced = mergeActions(undefined, { spentUsd: 0.5, calls: 10, runId: "100" });
  fs.writeFileSync(file, JSON.stringify(synced));
  const b = new Budget(file, 10);
  b.record(1000);
  const saved = JSON.parse(fs.readFileSync(file, "utf8"));
  assert.deepEqual(saved.actions, synced.actions);
  assert.equal(saved.calls, 11);
});

// --- scripts/ask-local.sh, offline: stub node, stub helper, synthetic key ---

const SECRET = "synthetic-key-for-tests";
const realScript = path.join(import.meta.dirname, "..", "scripts", "ask-local.sh");
const realSrc = path.join(import.meta.dirname, "..", "src");
const realSpec = path.join(import.meta.dirname, "..", "examples", "smoke.json");

interface Setup {
  dir: string;
  run: (args: string[], env?: Record<string, string>) => { status: number | null; out: string; err: string };
  stubOut: string;
  envFile: string;
}

function setup(opts: { ledger?: string | null; helperExit?: number } = {}): Setup {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, "scripts"));
  fs.copyFileSync(realScript, path.join(dir, "scripts", "ask-local.sh"));
  fs.symlinkSync(realSrc, path.join(dir, "src"));
  fs.mkdirSync(path.join(dir, ".jevin"));
  const ledger = opts.ledger === undefined ? JSON.stringify({ capUsd: 10, spentUsd: 0, calls: 0, inputTokens: 0, actions: { spentUsd: 0, calls: 0, runId: "1" } }) : opts.ledger;
  if (ledger !== null) fs.writeFileSync(path.join(dir, ".jevin", "budget.json"), ledger);
  fs.copyFileSync(realSpec, path.join(dir, "spec.json"));
  const envFile = path.join(dir, "fake-envfile");
  fs.writeFileSync(envFile, `JEV_API_KEY=${SECRET}\n`);
  const helper = path.join(dir, "helper.sh");
  fs.writeFileSync(
    helper,
    opts.helperExit ? `#!/bin/bash\nexit ${opts.helperExit}\n` : `#!/bin/bash\necho "TYPESAFE_API_KEY='${SECRET}'"\n`,
  );
  const bin = path.join(dir, "bin");
  fs.mkdirSync(bin);
  const stubOut = path.join(dir, "stub-out.txt");
  fs.writeFileSync(
    path.join(bin, "node"),
    `#!/bin/bash
case "$*" in
  *scripts/ask-jev.ts*)
    {
      echo "args=$*"
      echo "keyset=\${TYPESAFE_API_KEY:+yes}"
      echo "keymatch=$([ "$TYPESAFE_API_KEY" = "${SECRET}" ] && echo yes)"
      echo "summary=\${GITHUB_STEP_SUMMARY-unset}"
      echo "jevspec=\${JEV_SPEC-unset}"
      echo "specfile=$JEV_SPEC_FILE"
      echo "evaldir=$JEVIN_EVAL_DIR"
      echo "budget=$JEVIN_BUDGET_USD"
    } > "${stubOut}"
    exit 7 ;;
  *) exec "${process.execPath}" "$@" ;;
esac
`,
  );
  fs.chmodSync(path.join(bin, "node"), 0o755);
  const run = (args: string[], env: Record<string, string> = {}) => {
    const r = spawnSync("bash", [path.join(dir, "scripts", "ask-local.sh"), ...args], {
      encoding: "utf8",
      env: {
        ...process.env,
        PATH: `${bin}:${process.env.PATH}`,
        JEVIN_ENV_FILE: envFile,
        JEVIN_SECRET_HELPER: helper,
        GITHUB_STEP_SUMMARY: "/nowhere",
        JEV_SPEC: "{}",
        ...env,
      },
    });
    return { status: r.status, out: r.stdout, err: r.stderr };
  };
  return { dir, run, stubOut, envFile };
}

function refused(r: { status: number | null; out: string; err: string }, re: RegExp) {
  assert.equal(r.status, 2, r.err);
  assert.match(r.err, re);
  assert.equal((r.out + r.err).includes(SECRET), false, "secret must not be printed");
}

test("ask-local refuses without exactly one spec", () => {
  const s = setup();
  refused(s.run([]), /usage/);
  refused(s.run([path.join(s.dir, "missing.json")]), /not found/);
});

test("ask-local refuses a missing, broken or unsynced ledger", () => {
  const spec = (s: Setup) => path.join(s.dir, "spec.json");
  let s = setup({ ledger: null });
  refused(s.run([spec(s)]), /ledger:sync/);
  s = setup({ ledger: "{not json" });
  refused(s.run([spec(s)]), /ledger:sync/);
  s = setup({ ledger: JSON.stringify({ capUsd: 10, spentUsd: 0, calls: 0, inputTokens: 0 }) });
  refused(s.run([spec(s)]), /ledger:sync/);
});

test("ask-local rejects a bad budget cap", () => {
  const s = setup();
  const spec = path.join(s.dir, "spec.json");
  for (const v of ["11", "abc", "1e2", "-1", "1.2.3", "10.5"]) refused(s.run([spec], { JEVIN_BUDGET_USD: v }), /JEVIN_BUDGET_USD/);
});

test("ask-local refuses an invalid spec before the key is read", () => {
  const s = setup();
  fs.writeFileSync(path.join(s.dir, "bad.json"), "{}");
  refused(s.run([path.join(s.dir, "bad.json")]), /not valid/);
});

test("ask-local refuses an env file in a git repo that is not ignored", () => {
  const s = setup();
  const g = spawnSync("git", ["init", "-q", s.dir]);
  assert.equal(g.status, 0);
  const spec = path.join(s.dir, "spec.json");
  refused(s.run([spec]), /not gitignored/);
  spawnSync("git", ["-C", s.dir, "add", "-f", "fake-envfile"]);
  refused(s.run([spec]), /tracked/);
});

test("ask-local refuses when the helper fails", () => {
  const s = setup({ helperExit: 1 });
  refused(s.run([path.join(s.dir, "spec.json")]), /could not read/);
});

test("ask-local passes the key by environment to one child and keeps its exit code", () => {
  const s = setup();
  const g = spawnSync("git", ["init", "-q", s.dir]);
  assert.equal(g.status, 0);
  fs.writeFileSync(path.join(s.dir, ".gitignore"), "fake-envfile\n");
  const r = s.run([path.join(s.dir, "spec.json")], { JEVIN_BUDGET_USD: "5" });
  assert.equal(r.status, 7);
  assert.equal((r.out + r.err).includes(SECRET), false);
  const seen = fs.readFileSync(s.stubOut, "utf8");
  assert.equal(seen.includes(SECRET + " "), false);
  assert.equal(/^args=.*synthetic/m.test(seen), false, "key not in argv");
  assert.match(seen, /^keyset=yes$/m);
  assert.match(seen, /^keymatch=yes$/m);
  assert.match(seen, /^summary=unset$/m);
  assert.match(seen, /^jevspec=unset$/m);
  assert.match(seen, /^specfile=\/.*\/jevin-test-[^/]+\/spec\.json$/m);
  assert.match(seen, /^evaldir=.*\/\.jevin$/m);
  assert.match(seen, /^budget=5$/m);
});
