import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { writeTool } from "../src/tools/write.ts";
import { tmpdir } from "./helpers.ts";

test("write refuses a named pipe and does not wait for a reader", async () => {
  const cwd = tmpdir();
  const fifo = path.join(cwd, "fifo");
  execFileSync("mkfifo", [fifo]);
  const result = writeTool.run({ path: "fifo", content: "x" }, { cwd }).then(
    () => "written",
    (e: Error) => e.message,
  );
  const first = await Promise.race([result, sleep(1000).then(() => "still waiting")]);
  // Let a waiting write go, so a failure here does not hang the test run.
  fs.closeSync(fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
  assert.match(first, /not a regular file/);
});
