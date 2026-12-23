import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { tmpdir } from "./helpers.ts";
import { runCommand } from "../src/project/checks.ts";

const MAIN = path.join(import.meta.dirname, "..", "src", "cli", "main.ts");

/** Start `jevin project run` on one check in its own process group, as a terminal does, and send the signal to that group. */
async function interrupt(signal: NodeJS.Signals) {
  const cwd = tmpdir();
  const check = { id: "a", run: 'echo $$ > pid.tmp && mv pid.tmp pid; (sleep 2; touch survived) & sleep 20', pass: { exit: 0 } };
  fs.writeFileSync(path.join(cwd, "jevin.project.json"), JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0 }, checks: [check] }));
  const jevin = spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", MAIN, "project", "run", "jevin.project.json", "--judge", "none"], { cwd, detached: true, stdio: "ignore" });
  const ended = new Promise((resolve) => jevin.on("exit", (code, sig) => resolve(sig ?? code)));
  while (!fs.existsSync(path.join(cwd, "pid"))) {
    assert.equal(jevin.exitCode, null, "jevin ended before the check started");
    await sleep(20);
  }
  process.kill(-jevin.pid!, signal);
  const how = await ended;
  await sleep(2500);
  const survived = fs.existsSync(path.join(cwd, "survived"));
  if (survived) process.kill(-Number(fs.readFileSync(path.join(cwd, "pid"), "utf8")), "SIGKILL"); // leave nothing behind
  return { how, survived };
}

test("check signal: a signal that ends jevin also ends the running check and its children", async () => {
  const signals: NodeJS.Signals[] = ["SIGINT", "SIGTERM", "SIGHUP"];
  // The signal itself must still end jevin.
  assert.deepEqual(await Promise.all(signals.map(interrupt)), signals.map((how) => ({ how, survived: false })));
});

test("check signal: a finished check leaves no signal listener behind", async () => {
  const count = () => ["SIGINT", "SIGTERM", "SIGHUP"].map((s) => process.listenerCount(s));
  const before = count();
  const cwd = tmpdir();
  await runCommand("true", { cwd, timeoutMs: 5000 });
  await runCommand("sleep 5", { cwd, timeoutMs: 100 });
  await runCommand("true", { cwd: path.join(cwd, "gone"), timeoutMs: 5000 }); // does not start
  assert.deepEqual(count(), before);
});

test("check signal: a signal right after the start does not leave the check running", async () => {
  const cwd = tmpdir();
  // The check's first act is to send the signal to jevin. Several at once, because the gap is only a few ms.
  const script = `const { runCommand } = await import(${JSON.stringify(new URL("../src/project/checks.ts", import.meta.url).href)});
await runCommand('kill -INT $PPID; sleep 1; touch "survived-$PPID"', { cwd: process.cwd(), timeoutMs: 20000 });`;
  const run = () => new Promise((resolve) => spawn(process.execPath, ["--experimental-strip-types", "--no-warnings", "--input-type=module", "-e", script], { cwd, stdio: "ignore" }).on("exit", (_code, sig) => resolve(sig)));
  assert.deepEqual(await Promise.all(Array.from({ length: 8 }, run)), Array(8).fill("SIGINT"));
  await sleep(1500);
  assert.deepEqual(fs.readdirSync(cwd), []);
});
