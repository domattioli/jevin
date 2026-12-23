import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { applyEdit, editTool } from "../src/tools/edit.ts";
import { ToolError } from "../src/tools/types.ts";
import { tmpdir } from "./helpers.ts";

function file(content: string | Buffer): { cwd: string; f: string } {
  const cwd = tmpdir();
  const f = path.join(cwd, "f");
  fs.writeFileSync(f, content);
  return { cwd, f };
}

test("edit refuses a file that is not UTF-8 and leaves its bytes alone", async () => {
  const bytes = Buffer.from("caf\xe9 x\n", "latin1");
  const { cwd, f } = file(bytes);
  await assert.rejects(editTool.run({ path: "f", old_text: "x", new_text: "y" }, { cwd }), (e: Error) => e instanceof ToolError && /not UTF-8/.test(e.message));
  assert.deepEqual(fs.readFileSync(f), bytes);
});

test("edit keeps the line ends of a CRLF file", async () => {
  const { cwd, f } = file("a\r\nb\r\nc\r\n");
  await editTool.run({ path: "f", old_text: "b", new_text: "b\nb2" }, { cwd });
  assert.equal(fs.readFileSync(f, "utf8"), "a\r\nb\r\nb2\r\nc\r\n");
  await editTool.run({ path: "f", old_text: "a\nb\n", new_text: "A\n" }, { cwd });
  assert.equal(fs.readFileSync(f, "utf8"), "A\r\nb2\r\nc\r\n");
  await editTool.run({ path: "f", old_text: "A\r\nb2", new_text: "A\nb2" }, { cwd });
  assert.equal(fs.readFileSync(f, "utf8"), "A\nb2\r\nc\r\n", "text with \\r is used as it is");
});

test("edit does not touch line ends in LF and mixed files", async () => {
  for (const before of ["a\nb\n", "a\r\nb\n", "\na\r\nb\r\n"]) {
    const { cwd, f } = file(before);
    await editTool.run({ path: "f", old_text: "b", new_text: "b\nc" }, { cwd });
    assert.equal(fs.readFileSync(f, "utf8"), before.replace("b", "b\nc"));
  }
});

test("applyEdit sees overlapping matches as more than one", () => {
  assert.throws(() => applyEdit("}\n}\n}\n", "}\n}\n", "}\n", false), /found 2 times/);
  assert.equal(applyEdit("}\n}\n}\n", "}\n}\n", "}\n", true), "}\n}\n");
});

test("edit reports a failed write as a tool error", async (t) => {
  const { cwd } = file("a");
  t.mock.method(fsp, "writeFile", async () => {
    throw new Error("ENOSPC: no space left on device");
  });
  await assert.rejects(editTool.run({ path: "f", old_text: "a", new_text: "b" }, { cwd }), (e: Error) => e instanceof ToolError && /cannot write .*ENOSPC/.test(e.message));
});

test("edit refuses a named pipe and does not wait for it", async () => {
  const cwd = tmpdir();
  const fifo = path.join(cwd, "fifo");
  execFileSync("mkfifo", [fifo]);
  const result = editTool.run({ path: "fifo", old_text: "a", new_text: "b" }, { cwd }).then(
    () => "edited",
    (e: Error) => e.message,
  );
  const first = await Promise.race([result, sleep(1000).then(() => "still waiting")]);
  // Let a waiting read go, so a failure here does not hang the test run.
  fs.closeSync(fs.openSync(fifo, fs.constants.O_RDWR | fs.constants.O_NONBLOCK));
  assert.match(first, /not a regular file/);
});
