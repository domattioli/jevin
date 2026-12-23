// bin/jevin.js starts the CLI as a second process. Stopping the first one must stop the second one too.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { tmpdir } from "./helpers.ts";

const BIN = fileURLToPath(new URL("../bin/jevin.js", import.meta.url));

function start(args: string[], replies: string[][]) {
  const cwd = tmpdir();
  const preload = path.join(tmpdir(), "preload.mjs");
  // fetch answers with shell commands to run, one list per call. Nothing reaches the network.
  fs.writeFileSync(
    preload,
    `const replies = ${JSON.stringify(replies)};
globalThis.fetch = async () => {
  const calls = (replies.shift() ?? []).map((command, i) => ({ id: "c" + i, type: "function", function: { name: "bash", arguments: JSON.stringify({ command }) } }));
  return Response.json({ choices: [{ message: { content: "ok", tool_calls: calls }, finish_reason: "stop" }] });
};`,
  );
  const child = spawn(process.execPath, [BIN, ...args], {
    cwd,
    env: { PATH: process.env.PATH, HOME: tmpdir(), OPENAI_BASE_URL: "http://fake.invalid/v1", NODE_OPTIONS: `--import ${pathToFileURL(preload)}` },
    stdio: ["ignore", "pipe", "pipe"],
  });
  return { cwd, child, exited: new Promise<number | null>((yes) => child.on("exit", (code) => yes(code))) };
}
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = async (file: string) => {
  for (let i = 0; !fs.existsSync(file); i++) {
    assert.ok(i < 200, `${file} never appeared`);
    await sleep(50);
  }
};

test("a stop signal to the launcher stops the agent", async () => {
  for (const signal of ["SIGTERM", "SIGHUP", "SIGINT"] as const) {
    const args = ["exec", "x", "--provider", "openai", "--model", "m", "--mode", "full", "--judge", "none"];
    const r = start(args, [["touch started; sleep 1"], ["touch late"]]);
    await until(path.join(r.cwd, "started"));
    r.child.kill(signal);
    assert.notEqual(await r.exited, 0, signal);
    await sleep(1800);
    assert.ok(!fs.existsSync(path.join(r.cwd, "late")), `${signal}: the agent went on after its launcher was stopped`);
  }
});

test("the launcher passes on the exit code", async () => {
  assert.equal(await start(["--help"], []).exited, 0);
  assert.equal(await start(["--no-such-flag"], []).exited, 1);
});
