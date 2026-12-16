import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import {
  CRITERIA, LABELS, clip, decide, insideDirs, isOpenWatch, isUsageLimit, lastAssistantText, parseStopAnswer, prepareMessage, redact, renderStopReport,
  PASS, passLine, scoreStops, scoreUsage, splitOf, stopRequest, type Gold, type Label, type StopRow,
} from "../src/stop/check.ts";
import { loadNameList, runHook } from "../src/stop/hook.ts";
import type { Decider } from "../src/patterns/decider.ts";
import { tmpdir } from "./helpers.ts";

const root = path.resolve(import.meta.dirname, "..");
const P = (keep: number, wait = 0, op = 0, done = 0): Record<Label, number> => ({ keep_going: keep, wait_for_other: wait, needs_operator: op, done });

test("redact: each kind gets a fixed placeholder and a count", () => {
  const src = [
    "mail bob@example.test now",
    "see https://example.test/a?b=1 and /Users/pat/work/x.ts or ~/notes/y.md",
    "id session_abc123XYZ and local_9f8e7d6c5b",
    "uuid 123e4567-e89b-12d3-a456-426614174000",
    "commit 1a2b3c4 and deadbeef00112233445566778899aabbccddeeff",
    "pid 4242 done",
    "MY_API_KEY=hunter2value and password: swordfish",
    "tok Ab12Cd34Ef56Gh78Ij90Kl12Mn34",
    "Zorg Quill said so",
  ].join("\n");
  const r = redact(src, ["zorg quill"]);
  for (const bad of ["bob@", "example.test", "/Users", "~/notes", "abc123XYZ", "9f8e7d6c5b", "123e4567", "1a2b3c4", "deadbeef", "4242", "hunter2value", "swordfish", "Ab12Cd34", "Zorg"]) {
    assert.ok(!r.text.includes(bad), `still has ${bad}`);
  }
  assert.deepEqual(
    [r.counts.email, r.counts.url, r.counts.path, r.counts.session, r.counts.uuid, r.counts.hash, r.counts.pid, r.counts.secret, r.counts.token, r.counts.name],
    [1, 1, 2, 2, 1, 2, 1, 2, 1, 1],
  );
  assert.match(r.text, /MY_API_KEY=\[SECRET\]/);
});

test("redact: plain words, dates, short numbers and pure-digit or pure-letter hex stay", () => {
  const s = "and/or 12/16 by 20261216 deadbeef 1234567 abcdefg is fine, ~5 min";
  assert.equal(redact(s).text, s);
});

test("redact: idempotent, also with names that look like placeholders", () => {
  const src = "x@y.test https://a.test/p /tmp/a/b session_abcdef12 pid 99 API_TOKEN=abc 1a2b3c4d Path secret Email";
  for (const names of [[], ["path", "secret", "email", "name"]]) {
    const once = redact(src, names);
    const twice = redact(once.text, names);
    assert.equal(twice.text, once.text);
    assert.equal(Object.values(twice.counts).reduce((a, b) => a + b, 0), 0);
  }
});

test("clip: keeps the end, marks the cut, never passes max", () => {
  const long = "A".repeat(5000) + "THE ASK";
  const c = clip(long, 100);
  assert.ok(c.length <= 100);
  assert.ok(c.endsWith("THE ASK"));
  assert.match(c, /cut/);
  assert.equal(clip("short", 100), "short");
  assert.equal(clip(c, 100), c);
  assert.ok(clip(long).length <= 3000);
});

test("isUsageLimit: short notices only", () => {
  assert.ok(isUsageLimit("You've hit your session limit · resets 4pm"));
  assert.ok(isUsageLimit("You\u2019ve hit your weekly limit. Resets Mon."));
  assert.ok(isUsageLimit("5-hour limit reached - resets 3am"));
  assert.ok(!isUsageLimit("The report is done. I noted that you've hit your usual limit on retries, and the limit reached earlier resets nightly. " + "x".repeat(400)));
  assert.ok(!isUsageLimit("Rate limit tests pass."));
  assert.ok(!isUsageLimit(""));
});

test("stopRequest: choice question over all labels, state holds only the redacted clipped message", () => {
  const req = stopRequest("mail bob@example.test " + "z".repeat(5000) + " END", []);
  assert.deepEqual(Object.keys(req.state), ["message"]);
  const m = req.state.message as string;
  assert.ok(m.length <= 3000 && m.endsWith("END"));
  const q = req.questions.stop;
  assert.equal(q.type, "choice");
  assert.deepEqual(Object.keys(q.criteria), [...LABELS]);
  assert.deepEqual(q.criteria, CRITERIA);
  assert.ok(!JSON.stringify(req).includes("bob@"));
  assert.equal(prepareMessage("a@b.test").counts.email, 1);
});

test("decide: every branch", () => {
  assert.equal(decide({ usageLimit: true, openWatch: true, probs: P(1) }), "resume_after_limit");
  assert.equal(decide({ usageLimit: false, openWatch: true, probs: P(1) }), "keep_watcher");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0.95) }), "send_back");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0, 0.9) }), "set_timed_check");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0.89, 0.05, 0.05, 0.01) }), "let_stop");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0, 0, 1) }), "let_stop");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0, 0, 0, 1) }), "let_stop");
  assert.equal(decide({ usageLimit: false, openWatch: false }), "let_stop");
  assert.equal(decide({ usageLimit: false, openWatch: false, probs: P(0.7) }, 0.6), "send_back");
});

test("parseStopAnswer rejects bad answers", () => {
  assert.throws(() => parseStopAnswer(undefined));
  assert.throws(() => parseStopAnswer({ type: "noul", noul: 1 }));
  assert.throws(() => parseStopAnswer({ type: "choice", choice: "done", confidence: 1, probabilities: { done: 1 } }));
  assert.deepEqual(parseStopAnswer({ type: "choice", choice: "done", confidence: 0.1, probabilities: P(0, 0, 0, 1) }), P(0, 0, 0, 1));
});

const gold = (id: string, g: Label, usage = false): Gold => ({ id, gold: g, second: null, sure: true, usage_limit: usage });
const row = (id: string, probs?: Record<Label, number>, extra: Partial<StopRow> = {}): StopRow => ({ id, at: "t", ...(probs ? { probs } : {}), ...extra });

test("scoring: accuracy, confusion, harmful, caught, calibration, cutoffs, split, usage apart", () => {
  const golds = [gold("s1", "keep_going"), gold("s2", "needs_operator"), gold("s3", "wait_for_other"), gold("s4", "done"), gold("s5", "needs_operator"), gold("s6", "done", true), gold("s7", "keep_going")];
  const rows = [
    row("s1", P(0.95, 0, 0.05)),
    row("s2", P(0.92, 0, 0.08)), // harmful at 0.9
    row("s3", P(0, 0.65, 0.3, 0.05)), // only at 0.6
    row("s4", P(0, 0, 0, 1)),
    row("s5", P(0, 0, 1)),
    row("s6", undefined, { usageLimit: true }),
    row("s7", undefined, { error: "boom" }),
  ];
  const s = scoreStops(golds, rows);
  assert.equal(s.n, 6);
  assert.equal(s.failed, 1);
  assert.equal(s.correct, 4);
  assert.equal(s.accuracy, 4 / 6);
  assert.deepEqual(s.harmful, ["s2"]);
  assert.deepEqual(s.caught, { k: 1, n: 3, share: 1 / 3 });
  assert.equal(s.confusion.keep_going.none, 1);
  assert.equal(s.confusion.needs_operator.keep_going, 1);
  assert.equal(s.calibration.find((b) => b.label === ">=0.9")!.n, 4);
  const by = Object.fromEntries(s.cutoffs.map((c) => [c.cutoff, c]));
  assert.deepEqual(Object.keys(by), ["0.6", "0.7", "0.8", "0.9", "0.95"]);
  assert.equal(by[0.6].caught, 2);
  assert.equal(by[0.95].harmful, 0);
  assert.equal(by[0.9].harmful, 1);
  const u = scoreUsage(golds, rows);
  assert.deepEqual([u.goldUsage, u.found, u.missed, u.falseAlarms], [1, 1, [], []]);
  assert.equal(splitOf("s1"), "tune");
  assert.equal(splitOf("s12"), "held");
  assert.equal(splitOf("none"), null);
  const rep = renderStopReport(golds, rows);
  assert.match(rep, /tune \(odd ids\)/);
  assert.match(rep, /held-out \(even ids\)/);
  assert.ok(!rep.includes("task s1"));
});

test("lastAssistantText: main thread only, skips tool-only turns", () => {
  const lines = [
    { type: "assistant", message: { content: [{ type: "text", text: "first" }] } },
    { type: "assistant", message: { content: [{ type: "text", text: "side" }] }, isSidechain: true },
    { type: "assistant", message: { content: [{ type: "tool_use", name: "x" }] } },
    { type: "user", message: { content: "hi" } },
  ].map((l) => JSON.stringify(l));
  assert.equal(lastAssistantText(lines.join("\n") + "\nnot json\n"), "first");
  assert.equal(lastAssistantText(""), undefined);
});

test("insideDirs and open watch rule", () => {
  assert.ok(insideDirs("/a/b/c", "/x:/a/b"));
  assert.ok(insideDirs("/a/b", "/a/b/"));
  assert.ok(!insideDirs("/a/bc", "/a/b"));
  assert.ok(!insideDirs("/a/b", ""));
  assert.ok(!insideDirs(undefined, "/a"));
  assert.ok(!insideDirs("rel", "/a"));
  for (const s of ["open", "stalled", "unpollable"]) assert.ok(isOpenWatch({ state: s }));
  for (const s of ["done", "failed"]) assert.ok(!isOpenWatch({ state: s }));
  assert.ok(!isOpenWatch(null));
});

// ---- The hook ----

const SECRET_WORDS = "zebra-quartz-invented-sentence";
function setup() {
  const dir = tmpdir();
  const proj = path.join(dir, "proj");
  fs.mkdirSync(path.join(proj, "sub"), { recursive: true });
  const data = path.join(dir, "data");
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, "names.txt"), "Zorg Quill\n");
  const env = { JEVIN_STOP_DIRS: proj, JEVIN_STOP_DATA: data, JEVIN_STOP_LEDGER: path.join(dir, "budget.json") };
  const log = () => (fs.existsSync(path.join(data, "log.jsonl")) ? fs.readFileSync(path.join(data, "log.jsonl"), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l)) : []);
  const input = (extra: Record<string, unknown> = {}) => JSON.stringify({ session_id: "sess-1", cwd: path.join(proj, "sub"), last_assistant_message: `${SECRET_WORDS} mail bob@example.test`, ...extra });
  return { dir, proj, data, env, log, input };
}
const fakeDecider = (probs: Record<Label, number> | "fail"): Decider & { calls: number; seen: string[] } => ({
  calls: 0,
  seen: [],
  async ask(state, questions) {
    this.calls++;
    this.seen.push(JSON.stringify({ state, questions }));
    if (probs === "fail") throw new Error(`down ${SECRET_WORDS}`);
    return { answers: { stop: { type: "choice", choice: "keep_going", confidence: 0.1, probabilities: probs } }, model: "fake", inputTokens: 100 };
  },
});

test("hook: logs a row with probs, action, counts, cost; the log holds no message text", async () => {
  const s = setup();
  const d = fakeDecider(P(0.97, 0.01, 0.01, 0.01));
  await runHook(s.input(), s.env, { decider: d });
  const [r] = s.log();
  assert.equal(r.action, "send_back");
  assert.equal(r.redaction.email, 1);
  assert.equal(r.usd, 100 * (0.042 / 1_000_000));
  assert.equal(r.session.length, 16);
  assert.ok(!JSON.stringify(r).includes("sess-1"));
  const raw = fs.readFileSync(path.join(s.data, "log.jsonl"), "utf8");
  assert.ok(!raw.includes(SECRET_WORDS) && !raw.includes("bob@"));
  assert.ok(!d.seen[0].includes("bob@"));
});

test("hook: failing Jev client logs an error row, lets the stop happen, error text has no message text", async () => {
  const s = setup();
  await runHook(s.input(), s.env, { decider: fakeDecider("fail") });
  const [r] = s.log();
  assert.equal(r.action, "let_stop");
  assert.ok(r.error);
  assert.ok(!JSON.stringify(r).includes("bob@"));
});

test("hook: usage limit and open watch decide without a Jev call", async () => {
  const s = setup();
  const d = fakeDecider(P(1));
  await runHook(s.input({ last_assistant_message: "You've hit your session limit · resets 4pm" }), s.env, { decider: d });
  fs.mkdirSync(path.join(s.proj, ".scratch", "eta-watch"), { recursive: true });
  fs.writeFileSync(path.join(s.proj, ".scratch", "eta-watch", "w1.json"), JSON.stringify({ state: "stalled" }));
  await runHook(s.input(), s.env, { decider: d });
  fs.writeFileSync(path.join(s.proj, ".scratch", "eta-watch", "w1.json"), JSON.stringify({ state: "done" }));
  await runHook(s.input(), s.env, { decider: d });
  assert.deepEqual(s.log().map((r) => r.action), ["resume_after_limit", "keep_watcher", "send_back"]);
  assert.equal(d.calls, 1);
});

test("hook: message from the transcript when the hook gives none", async () => {
  const s = setup();
  const tp = path.join(s.dir, "t.jsonl");
  fs.writeFileSync(tp, JSON.stringify({ type: "assistant", message: { content: [{ type: "text", text: "all finished" }] } }) + "\n");
  const d = fakeDecider(P(0, 0, 0, 1));
  await runHook(s.input({ last_assistant_message: undefined, transcript_path: tp }), s.env, { decider: d });
  assert.equal(s.log()[0].action, "let_stop");
  assert.equal(d.calls, 1);
});

test("hook: unlisted folder and bad input are silent, log nothing, call nothing", async () => {
  const s = setup();
  const d = fakeDecider(P(1));
  await runHook(s.input({ cwd: s.dir }), s.env, { decider: d });
  await runHook("not json", s.env, { decider: d });
  await runHook("[]", s.env, { decider: d });
  await runHook(s.input(), { ...s.env, JEVIN_STOP_DIRS: "" }, { decider: d });
  assert.equal(d.calls, 0);
  assert.equal(fs.existsSync(path.join(s.data, "log.jsonl")), false);
});

function runScript(cmd: string, args: string[], input: string, env: Record<string, string>) {
  return spawnSync(cmd, args, { input, encoding: "utf8", cwd: root, env: { PATH: process.env.PATH ?? "", HOME: env.HOME ?? "/nonexistent", ...env }, timeout: 30_000 });
}
const TS = ["--experimental-strip-types", "--no-warnings=ExperimentalWarning", "scripts/stop-check.ts"];

test("script: exit 0 and empty stdout on bad input, unlisted folder, and a failing client (no key, no network)", () => {
  const s = setup();
  const common = { ...s.env };
  for (const input of ["", "garbage", "{}", s.input({ cwd: s.dir })]) {
    const r = runScript(process.execPath, TS, input, common);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
  }
  assert.equal(s.log().length, 0);
  // Listed folder, no TYPESAFE_API_KEY: the Jev client fails; the row says so.
  const r = runScript(process.execPath, TS, s.input(), common);
  assert.equal(r.status, 0);
  assert.equal(r.stdout, "");
  const [row] = s.log();
  assert.equal(row.action, "let_stop");
  assert.ok(row.error);
  assert.ok(!fs.readFileSync(path.join(s.data, "log.jsonl"), "utf8").includes(SECRET_WORDS));
});

test("wrapper: exit 0 and empty stdout, no key lookup for an unlisted folder", () => {
  const s = setup();
  const sh = path.join(root, "scripts", "stop-check.sh");
  const noHelper = { ...s.env, JEVIN_ENV_FILE: path.join(s.dir, "missing.env"), JEVIN_SECRET_HELPER: path.join(s.dir, "no-helper.sh") };
  for (const [input, env] of [["junk", noHelper], [s.input({ cwd: s.dir }), noHelper], [s.input(), noHelper], [s.input(), { ...noHelper, JEVIN_STOP_DIRS: "" }]] as const) {
    const r = runScript("bash", [sh], input, env);
    assert.equal(r.status, 0);
    assert.equal(r.stdout, "");
    assert.equal(r.stderr, "");
  }
  // A helper that would leave a marker proves the unlisted folder never reaches the key lookup.
  const marker = path.join(s.dir, "marker");
  const envFile = path.join(s.dir, "x.env");
  fs.writeFileSync(envFile, "JEV_API_KEY=fake\n");
  const helper = path.join(s.dir, "helper.sh");
  fs.writeFileSync(helper, `#!/bin/bash\ntouch ${marker}\necho 'TYPESAFE_API_KEY=fake'\n`);
  const env = { ...s.env, JEVIN_ENV_FILE: envFile, JEVIN_SECRET_HELPER: helper };
  runScript("bash", [sh], s.input({ cwd: s.dir }), env);
  assert.equal(fs.existsSync(marker), false);
});

test("redact: relative paths, bare files, scoped packages, time zones, schemeless links, PID lists, cshk ids", () => {
  const cases: [string, string][] = [
    ["see src/stop/check.ts now", "see [PATH] now"],
    ["in docs/ and ./run and ../up/x and .github/y", "in [PATH] and [PATH] and [PATH] and [PATH]"],
    ["branch feat/new-thing and origin/main", "branch [PATH] and [PATH]"],
    ["a/b/c", "[PATH]"],
    ["pkg @scope/name here", "pkg [PATH] here"],
    ["edit notes.md, run.sh and data.jsonl.", "edit [PATH], [PATH] and [PATH]."],
    ["at America/Chicago time", "at [NAME] time"],
    ["claude.ai/chat/x and github.com/foo/bar and github.com.", "[URL] and [URL] and [URL]."],
    ["PIDs 809, 811, 813 died", "PIDs [PID], [PID], [PID] died"],
    ["PIDs 4, 5 and 6 died", "PIDs [PID], [PID] and [PID] died"],
    ["id cshk_abc12345", "id [SESSION]"],
  ];
  for (const [src, want] of cases) {
    const r = redact(src);
    assert.equal(r.text, want, src);
    assert.equal(redact(r.text).text, r.text, `idempotent: ${src}`);
  }
  assert.equal(redact("PIDs 809, 811, 813").counts.pid, 3);
});

test("redact: counts, rates and decimals stay", () => {
  const s = "6/6 and 0/3 at 12 steps/s, and/or go/no-go, 3.5/4 or 0.25 ok, input/output, 24/7, 2026/12/16, km/h";
  assert.equal(redact(s).text, s);
});

test("redact: names go first and whole, longest first, case-insensitive, with slashes and spaces", () => {
  const r = redact("Ask ACME Labs/Zorg Quill about acme labs and zorg.", ["zorg", "acme labs/zorg quill", "Acme Labs"]);
  assert.equal(r.text, "Ask [NAME] about [NAME] and [NAME].");
  assert.equal(r.counts.name, 3);
  assert.equal(redact(r.text, ["zorg", "name"]).text, r.text);
});

test("loadNameList: file plus env, longest first; null when both are missing", () => {
  const dir = tmpdir();
  assert.equal(loadNameList(dir, undefined), null);
  assert.equal(loadNameList(dir, " , "), null);
  assert.deepEqual(loadNameList(dir, "bob"), ["bob"]);
  fs.writeFileSync(path.join(dir, "names.txt"), "Al\n\nAlexandra Q\n");
  assert.deepEqual(loadNameList(dir, "bob,Al"), ["Alexandra Q", "bob", "Al"]);
});

test("hook: no name list means no Jev call and an error row", async () => {
  const s = setup();
  fs.rmSync(path.join(s.data, "names.txt"));
  const d = fakeDecider(P(1));
  await runHook(s.input(), s.env, { decider: d });
  assert.equal(d.calls, 0);
  const [r] = s.log();
  assert.equal(r.error, "no name list");
  assert.equal(r.action, "let_stop");
  assert.ok(!JSON.stringify(r).includes(SECRET_WORDS));
});

test("hook: names from names.txt are redacted before the call", async () => {
  const s = setup();
  const d = fakeDecider(P(0, 0, 0, 1));
  await runHook(s.input({ last_assistant_message: "Zorg Quill asked" }), s.env, { decider: d });
  assert.ok(!d.seen[0].includes("Zorg") && d.seen[0].includes("[NAME] asked"));
});

test("scoring: caught counts only the matching action; wrong nudges listed apart; PASS line", () => {
  const golds = [gold("s1", "keep_going"), gold("s2", "wait_for_other"), gold("s3", "done"), gold("s4", "keep_going"), gold("s6", "wait_for_other"), gold("s8", "done"), gold("s10", "needs_operator")];
  const rows = [
    row("s1", P(0.95)), // odd: tune
    row("s2", P(0, 0.95)), // held, match
    row("s3", P(0.95)), // tune, wrong nudge: send_back on done
    row("s4", P(0, 0.95)), // held, wrong nudge: timed on keep_going
    row("s6", P(0.95)), // held, wrong nudge: send_back on wait_for_other
    row("s8", P(0, 0, 0, 1)),
    row("s10", P(0, 0, 1)),
  ];
  const all = scoreStops(golds, rows);
  assert.deepEqual(all.caught, { k: 2, n: 4, share: 0.5 });
  assert.deepEqual(all.wrongNudge.map((w) => [w.id, w.action]).sort(), [["s3", "send_back"], ["s4", "set_timed_check"], ["s6", "send_back"]]);
  assert.equal(all.cutoffs[3].wrongNudge, 3);
  assert.equal(all.harmful.length, 0);
  assert.deepEqual(PASS, { split: "held", cutoff: 0.9, harmful: 0, caughtShare: 0.5 });
  const heldGolds = golds.filter((g) => splitOf(g.id) === "held");
  const held = scoreStops(heldGolds, rows);
  assert.deepEqual(held.caught, { k: 1, n: 3, share: 1 / 3 });
  assert.match(passLine(held), /^FAIL held-out at 0.9: harmful 0 .*caught share 33.3%/);
  const good = scoreStops([gold("s2", "wait_for_other")], [row("s2", P(0, 0.95))]);
  assert.match(passLine(good), /^PASS .*caught share 100.0%/);
  const bad = scoreStops([gold("s2", "wait_for_other"), gold("s4", "needs_operator")], [row("s2", P(0, 0.95)), row("s4", P(0.95))]);
  assert.match(passLine(bad), /^FAIL .*harmful 1/);
  const rep = renderStopReport(golds, rows);
  assert.match(rep, /wrong nudge at 0.9: 3 \[/);
  assert.equal(rep.split("\n").filter((l) => /^(PASS|FAIL) held-out/.test(l)).length, 1);
});

test("redact: a name inside a path or link does not leak the rest of it", () => {
  const names = ["jdoe", "secret-repo", "My Plan 1/2"];
  const r = redact("See /Users/jdoe/Projects/secret-repo/a, https://github.com/jdoe/secret-repo/issues/4 and My Plan 1/2 by jdoe.", names).text;
  assert.equal(r, "See [PATH], [URL] and [NAME] by [NAME].");
  assert.equal(redact(r, names).text, r);
});
