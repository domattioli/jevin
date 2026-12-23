import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { bashTool, clip } from "../src/tools/bash.ts";
import { ToolError } from "../src/tools/types.ts";
import { tmpdir } from "./helpers.ts";

const BASH_TS = new URL("../src/tools/bash.ts", import.meta.url).href;

/** Run a script that uses bashTool in its own Node process, for tests that can end the process. */
function node(script: string, cwd: string) {
  return spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", `const { bashTool } = await import(${JSON.stringify(BASH_TS)});\n${script}`], {
    cwd,
    stdio: ["ignore", "pipe", "inherit"],
  });
}

test("bash timeout kills child processes and returns on time", async () => {
  const cwd = tmpdir();
  const t0 = Date.now();
  const out = await bashTool.run({ command: "(sleep 1; touch survived) & sleep 6", timeout_ms: 200 }, { cwd });
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  assert.match(out, /timed out after 200 ms/);
  await sleep(1500);
  assert.equal(fs.existsSync(path.join(cwd, "survived")), false);
});

test("bash timeout also ends a command that left only background work", async () => {
  const t0 = Date.now();
  const out = await bashTool.run({ command: "sleep 6 & echo started", timeout_ms: 200 }, { cwd: tmpdir() });
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`);
  assert.match(out, /timed out after 200 ms/);
  assert.match(out, /started/);
});

test("bash returns after the timeout when a process left the group and holds the output", async () => {
  // A Node child with detached: true calls setsid. The setsid command does not exist on macOS.
  const command = `"${process.execPath}" -e 'require("child_process").spawn("sleep", ["6"], { detached: true, stdio: "inherit" })'`;
  const t0 = Date.now();
  await bashTool.run({ command, timeout_ms: 1000 }, { cwd: tmpdir() });
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`);
});

test("bash abort kills child processes and is reported as an abort", async () => {
  const cwd = tmpdir();
  const ac = new AbortController();
  setTimeout(() => ac.abort(), 200);
  const run = bashTool.run({ command: "(sleep 1; touch survived) & sleep 6" }, { cwd, signal: ac.signal });
  await assert.rejects(run, (e: Error) => e instanceof ToolError && /^aborted/.test(e.message));
  await sleep(1500);
  assert.equal(fs.existsSync(path.join(cwd, "survived")), false);
  await assert.rejects(bashTool.run({ command: "touch ran" }, { cwd, signal: ac.signal }), /did not run/);
  assert.equal(fs.existsSync(path.join(cwd, "ran")), false);
});

test("a signal that ends jevin also ends the running command", async () => {
  const cwd = tmpdir();
  const child = node(`await bashTool.run({ command: "touch started; (sleep 1; touch survived) & sleep 6" }, { cwd: process.cwd() });`, cwd);
  for (let i = 0; i < 500 && !fs.existsSync(path.join(cwd, "started")); i++) await sleep(20);
  const ended = new Promise((resolve) => child.on("exit", (_code, signal) => resolve(signal)));
  child.kill("SIGINT");
  assert.equal(await ended, "SIGINT");
  await sleep(1500);
  assert.equal(fs.existsSync(path.join(cwd, "survived")), false);
});

test("bash leaves no signal listeners behind", async () => {
  const before = process.listenerCount("SIGINT");
  await bashTool.run({ command: "true" }, { cwd: tmpdir() });
  assert.equal(process.listenerCount("SIGINT"), before);
});

test("bash gives a command that reads stdin an end of input", async () => {
  const out = await bashTool.run({ command: "cat; echo done", timeout_ms: 5000 }, { cwd: tmpdir() });
  assert.match(out, /^exit 0/);
  assert.match(out, /done/);
});

test("bash timeout_ms: too large still runs, below 1 is refused", async () => {
  const cwd = tmpdir();
  assert.match(await bashTool.run({ command: "sleep 0.2; echo ok", timeout_ms: 3_000_000_000 }, { cwd }), /^exit 0\n[^]*ok/);
  for (const timeout_ms of [0, -5]) await assert.rejects(async () => bashTool.run({ command: "touch ran", timeout_ms }, { cwd }), ToolError);
  assert.equal(fs.existsSync(path.join(cwd, "ran")), false);
});

test("bash keeps a character that is split over two chunks", async () => {
  const command = `printf 'a\\303'; sleep 0.3; printf '\\251b'`;
  assert.match(await bashTool.run({ command }, { cwd: tmpdir() }), /aéb/);
});

test("endless output does not end the process and stays small in memory", async () => {
  const script = `const out = await bashTool.run({ command: "echo first; yes 0123456789012345678901234567890123456789", timeout_ms: 1500 }, { cwd: process.cwd() });
console.log(JSON.stringify({ length: out.length, first: out.includes("first"), cut: Number(/(\\d+) chars cut/.exec(out)?.[1]), rss: process.resourceUsage().maxRSS }));`;
  const child = node(script, tmpdir());
  let text = "";
  child.stdout.on("data", (d) => (text += d));
  const code = await new Promise((resolve) => child.on("close", resolve));
  assert.equal(code, 0);
  const r = JSON.parse(text);
  assert.ok(r.length <= 30_000 && r.first && r.cut > 1_000_000, text);
  assert.ok(r.rss < 400_000, `max memory ${r.rss} KB`);
});

test("bash reports the exact number of chars that it cut from long output", async () => {
  // 1 long line of 300000 chars: more than the tool keeps in memory.
  const out = await bashTool.run({ command: "head -c 300000 /dev/zero | tr '\\0' x" }, { cwd: tmpdir() });
  const shown = out.replace(/\n\[… \d+ chars cut …\]\n/, "").length;
  const full = "exit 0\n--- stdout ---\n".length + 300_000 + "\n--- stderr ---\n".length;
  assert.equal(shown + Number(/(\d+) chars cut/.exec(out)![1]), full);
});

test("clip: a second clip changes nothing, so the count stays true", () => {
  const once = clip("x".repeat(100_000));
  assert.ok(once.length <= 30_000);
  assert.equal(clip(once), once);
  assert.equal(once.replace(/\n\[… \d+ chars cut …\]\n/, "").length + Number(/(\d+) chars cut/.exec(once)![1]), 100_000);
});

test("clip never cuts a character in half", () => {
  for (const pad of ["", "a"]) assert.ok(!/\p{Surrogate}/u.test(clip(pad + "😀".repeat(20_000) + pad + pad)));
});
