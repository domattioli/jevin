import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { readTool } from "../src/tools/read.ts";
import { ToolError } from "../src/tools/types.ts";
import { tmpdir } from "./helpers.ts";

function fiveLines(): string {
  const cwd = tmpdir();
  fs.writeFileSync(path.join(cwd, "f"), "l1\nl2\nl3\nl4\nl5\n");
  return cwd;
}

test("read counts lines like wc -l, without one more for the last newline", async () => {
  const cwd = fiveLines();
  assert.match(await readTool.run({ path: "f", limit: 2 }, { cwd }), /l2\n\[3 more lines; use offset\]$/);
  assert.match(await readTool.run({ path: "f", limit: 5 }, { cwd }), /5\tl5$/);
  assert.match(await readTool.run({ path: "f" }, { cwd }), /5\tl5$/);
  fs.writeFileSync(path.join(cwd, "blank-end"), "a\n\n");
  assert.equal(await readTool.run({ path: "blank-end" }, { cwd }), "     1\ta\n     2\t");
  fs.writeFileSync(path.join(cwd, "empty"), "");
  assert.equal(await readTool.run({ path: "empty" }, { cwd }), "     1\t");
});

test("read refuses a range that holds no lines and says why", async () => {
  const cwd = fiveLines();
  await assert.rejects(readTool.run({ path: "f", offset: 99 }, { cwd }), (e: Error) => e instanceof ToolError && /offset 99 is past the end.*5 lines/.test(e.message));
  for (const limit of [0, -2]) await assert.rejects(readTool.run({ path: "f", limit }, { cwd }), (e: Error) => e instanceof ToolError && /limit/.test(e.message));
});

test("read refuses a named pipe and does not wait for it", async () => {
  const cwd = tmpdir();
  const fifo = path.join(cwd, "fifo");
  execFileSync("mkfifo", [fifo]);
  const result = readTool.run({ path: "fifo" }, { cwd }).then(
    () => "read",
    (e: Error) => e.message,
  );
  const first = await Promise.race([result, sleep(1000).then(() => "still waiting")]);
  // Let a waiting read go, so a failure here does not hang the test run.
  fs.closeSync(fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
  assert.match(first, /not a regular file/);
  await assert.rejects(readTool.run({ path: "." }, { cwd }), /folder/);
});

test("read never cuts a character in half", async () => {
  const cwd = tmpdir();
  fs.writeFileSync(path.join(cwd, "emoji"), "a" + "😀".repeat(3000));
  const out = await readTool.run({ path: "emoji" }, { cwd });
  assert.ok(out.endsWith("…"));
  assert.ok(!/\p{Surrogate}/u.test(out));
});
