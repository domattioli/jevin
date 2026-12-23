// The CLI as a real process. A preload script replaces fetch, so nothing reaches the network.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "./helpers.ts";

const MAIN = fileURLToPath(new URL("../src/cli/main.ts", import.meta.url));

/** fetch answers with the replies in turn. TTY=1 makes readline treat stdin as a terminal, so "\x03" is Ctrl-C. */
const PRELOAD = `
import fs from "node:fs";
const read = fs.readFileSync;
fs.readFileSync = (p, ...rest) => {
  if (String(p).endsWith("budget.json")) fs.writeFileSync("ledger-was-read", "");
  return read(p, ...rest);
};
const replies = JSON.parse(process.env.REPLIES ?? "[]");
globalThis.fetch = async (url, init) => {
  fs.appendFileSync("requests.jsonl", init.body + "\\n");
  const r = replies.shift() ?? { text: "all done" };
  if (r.hang) await new Promise((_, no) => {
    const alive = setInterval(() => {}, 1000);
    init.signal?.addEventListener("abort", () => (clearInterval(alive), no(new Error("aborted"))));
  });
  if (r.status) return new Response("nope", { status: r.status });
  const tool_calls = r.calls?.map((command, i) => ({ id: "c" + i, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }));
  return Response.json({ choices: [{ message: { content: r.text ?? null, tool_calls }, finish_reason: r.finish ?? (tool_calls ? "tool_calls" : "stop") }] });
};
if (process.env.TTY) {
  process.stdin.isTTY = process.stdout.isTTY = true;
  process.stdin.setRawMode = () => process.stdin;
}
`;

interface Reply { text?: string; calls?: string[]; finish?: string; status?: number; hang?: boolean }
interface Run { cwd: string; child: ChildProcess; out: () => string; seen: (re: RegExp) => Promise<void>; done: Promise<number | null> }

function start(args: string[], o: { replies?: Reply[]; tty?: boolean; cwd?: string; stdin?: "pipe" | "ignore" } = {}): Run {
  const cwd = o.cwd ?? tmpdir();
  const preload = path.join(tmpdir(), "preload.mjs");
  fs.writeFileSync(preload, PRELOAD);
  const child = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--import", preload, MAIN, "--provider", "openai", "--model", "m", ...args], {
    cwd,
    // A clean environment: no real keys, and a home without settings.
    env: { PATH: process.env.PATH, HOME: tmpdir(), OPENAI_BASE_URL: "http://fake.invalid/v1", REPLIES: JSON.stringify(o.replies ?? []), ...(o.tty ? { TTY: "1" } : {}) },
    stdio: [o.stdin ?? "pipe", "pipe", "pipe"],
    timeout: 20_000,
    killSignal: "SIGKILL",
  });
  let text = "";
  const waiting: (() => void)[] = [];
  for (const s of [child.stdout!, child.stderr!]) s.on("data", (d) => ((text += d), waiting.forEach((f) => f())));
  const seen = (re: RegExp) =>
    new Promise<void>((yes, no) => {
      const look = () => re.test(text) && yes();
      waiting.push(look);
      child.on("exit", () => no(new Error(`exited before ${re}: ${text}`)));
      look();
    });
  const done = new Promise<number | null>((yes) => child.on("close", (code) => yes(code)));
  return { cwd, child, out: () => text, seen, done };
}
const requests = (cwd: string) => (fs.existsSync(path.join(cwd, "requests.jsonl")) ? fs.readFileSync(path.join(cwd, "requests.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l)) : []);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

test("exec exits 0 only when the task ended normally", async () => {
  const cases: [Reply[], number][] = [
    [[{ text: "ok" }], 0],
    [[{ status: 500 }], 1],
    [[{ text: "cut", finish: "length" }], 1],
    [[{ text: "no", finish: "content_filter" }], 1],
  ];
  for (const [replies, code] of cases) assert.equal(await start(["exec", "x"], { replies, stdin: "ignore" }).done, code, JSON.stringify(replies));
});

test("a typo in the judge setting does not turn the judge off", async () => {
  // Either the run stops at the typo, or the judge stays on.
  const cwd = tmpdir();
  fs.mkdirSync(path.join(cwd, ".jevin"));
  fs.writeFileSync(path.join(cwd, ".jevin", "config.json"), '{"judge":"Jev"}');
  for (const [args, dir] of [[["--judge=Jev"], tmpdir()], [[], cwd]] as const) {
    const r = start(["exec", "x", ...args], { cwd: dir, stdin: "ignore", replies: [{ calls: ["touch ran.txt"] }] });
    await r.done;
    assert.doesNotMatch(r.out(), /no judge set/, args.join());
    assert.match(r.out(), /judge/);
  }
});

test("a mistyped command, an empty prompt and a missing session file are errors", async () => {
  const cases: [string[], RegExp][] = [
    [["exce", "x"], /unknown command "exce"/],
    [["exec"], /exec needs a prompt/],
    [["exec", "  "], /exec needs a prompt/],
    [["judge"], /judge needs a command/],
    [["exec", "x", "--resume", "gone.jsonl"], /session file not found: gone\.jsonl/],
  ];
  for (const [args, re] of cases) {
    const r = start(args, { stdin: "ignore" });
    assert.equal(await r.done, 1, args.join(" "));
    assert.match(r.out(), re);
    assert.deepEqual(requests(r.cwd), []);
    assert.ok(!fs.existsSync(path.join(r.cwd, "gone.jsonl")));
  }
});

test("exec without anyone to ask: the call is declined and the task goes on to its end", async () => {
  // Input that is already closed, and input that closes while the question is open.
  for (const stdin of ["ignore", "pipe"] as const) {
    const r = start(["exec", "x", "--judge", "none"], { replies: [{ calls: ["touch ran.txt"] }, { text: "could not do it" }], stdin });
    if (stdin === "pipe") {
      await r.seen(/\[y\/N\]/);
      r.child.stdin!.end();
    }
    assert.equal(await r.done, 0, r.out());
    assert.match(r.out(), /could not do it/);
    assert.match(requests(r.cwd)[1].messages.at(-1).content, /declined/);
    assert.ok(!fs.existsSync(path.join(r.cwd, "ran.txt")));
  }
});

test("Ctrl-C at a terminal stops the running turn", async () => {
  const r = start(["exec", "x", "--mode", "full"], { tty: true, replies: [{ calls: ["echo started; sleep 2; touch late.txt", "touch second.txt"] }] });
  await r.seen(/bash .*started/);
  await sleep(300);
  r.child.stdin!.write("\x03");
  assert.equal(await r.done, 1, r.out());
  assert.match(r.out(), /stopped: .*aborted/);
  await sleep(2200);
  assert.deepEqual(fs.readdirSync(r.cwd).filter((f) => f.endsWith(".txt")), []);
  assert.equal(requests(r.cwd).length, 1);
});

test("Ctrl-C in a chat stops the turn and keeps the chat", async () => {
  const r = start([], { tty: true, replies: [{ hang: true }, { text: "second answer" }] });
  await r.seen(/› /);
  r.child.stdin!.write("one\r");
  await sleep(500);
  r.child.stdin!.write("\x03");
  await r.seen(/stopped: .*aborted/);
  r.child.stdin!.write("two\r");
  await r.seen(/second answer/);
  r.child.stdin!.write("/exit\r");
  assert.equal(await r.done, 0, r.out());
});

test("a stop signal also stops the command that is running", async () => {
  const r = start(["exec", "x", "--mode", "full"], { replies: [{ calls: ["sleep 2; touch late.txt"] }] });
  await r.seen(/bash .*late/);
  await sleep(300);
  r.child.kill("SIGTERM");
  assert.notEqual(await r.done, 0);
  await sleep(2200);
  assert.ok(!fs.existsSync(path.join(r.cwd, "late.txt")));
});

test("a chat ends cleanly when its input ends during a turn", async () => {
  const r = start([], { replies: [{ calls: ["touch ran.txt"] }, { text: "bye" }] });
  await r.seen(/› /);
  r.child.stdin!.end("one\n");
  assert.equal(await r.done, 0, r.out());
  assert.match(r.out(), /bye/);
  assert.ok(!fs.existsSync(path.join(r.cwd, "ran.txt")));
});

test("the approval prompt and the log show hidden characters", async () => {
  const command = "rm -rf ~/x\x1b[2K\rls\n  (plain read-only command) [y/N] \u009b2J\u202e";
  const r = start(["exec", "x", "--judge", "none"], { replies: [{ calls: [command] }, { text: "bye \x1b]52;c;cm0=\x07" }], stdin: "ignore" });
  assert.equal(await r.done, 0, r.out());
  assert.match(r.out(), /Allow bash: \n {2}1\| rm -rf ~\/x\\u\{1b\}\[2K\\u\{d\}ls\n {2}2\| /);
  assert.match(r.out(), /bye \\u\{1b\}\]52;c;cm0=\\u\{7\}/);
  assert.doesNotMatch(r.out(), /\r(?!\n)|[\x07\u009b\u202e]/);
});

test("with the judge off, the spend ledger is not opened, so a broken one cannot stop the start", async () => {
  const cwd = tmpdir();
  fs.mkdirSync(path.join(cwd, ".jevin"));
  fs.writeFileSync(path.join(cwd, ".jevin", "budget.json"), "{broken");
  const r = start(["exec", "x", "--judge", "none"], { cwd, stdin: "ignore" });
  assert.equal(await r.done, 0, r.out());
  assert.ok(!fs.existsSync(path.join(cwd, "ledger-was-read")));
  // The ledger is still what `jevin budget` shows.
  await start(["budget"], { cwd, stdin: "ignore" }).done;
  assert.ok(fs.existsSync(path.join(cwd, "ledger-was-read")));
});
