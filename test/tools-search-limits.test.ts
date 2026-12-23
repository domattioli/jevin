import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { globTool, grepTool } from "../src/tools/search.ts";
import { ToolError } from "../src/tools/types.ts";
import { tmpdir } from "./helpers.ts";

function folder(files: Record<string, string>): string {
  const cwd = tmpdir();
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(cwd, name)), { recursive: true });
    fs.writeFileSync(path.join(cwd, name), text);
  }
  return cwd;
}

const toolError = (re: RegExp) => (e: Error) => e instanceof ToolError && re.test(e.message);

test("grep searches a single file when a glob is set too", async () => {
  const cwd = folder({ "src/a.ts": "needle\n" });
  for (const glob of ["*.ts", "**/*.ts", "src/*.ts"]) {
    assert.equal(await grepTool.run({ pattern: "needle", path: "src/a.ts", glob }, { cwd }), "src/a.ts:1: needle", glob);
  }
  assert.match(await grepTool.run({ pattern: "needle", path: "src/a.ts", glob: "*.py" }, { cwd }), /^no matches \(0 files searched\)/);
});

test("grep says how many files it searched when nothing matches", async () => {
  const cwd = folder({ "src/a.ts": "needle\n", "top.ts": "" });
  assert.match(await grepTool.run({ pattern: "needle", glob: "*.ts" }, { cwd }), /^no matches \(1 files searched\)/);
});

test("grep and glob say that they stopped at the file limit", async () => {
  const cwd = tmpdir();
  for (let i = 0; i < 5001; i++) fs.writeFileSync(path.join(cwd, `f${i}`), "");
  assert.match(await grepTool.run({ pattern: "needle" }, { cwd }), /no matches[^]*stopped after 5000 files/);
  assert.match(await globTool.run({ pattern: "nothing" }, { cwd }), /no files match[^]*stopped after 5000 files/);
});

test("grep says that it stopped at the hit limit, and only when files were left", async () => {
  const cwd = folder({ a: "x\n".repeat(600), b: "x\n".repeat(600) });
  assert.match(await grepTool.run({ pattern: "x" }, { cwd }), /\n\[stopped at 600 hits; other files were not searched/);
  assert.doesNotMatch(await grepTool.run({ pattern: "x", path: "a" }, { cwd }), /stopped/);
});

test("grep says that a file could not be read", async (t) => {
  const cwd = folder({ a: "needle\n" });
  t.mock.method(fsp, "readFile", async () => {
    throw new Error("EACCES: permission denied");
  });
  assert.match(await grepTool.run({ pattern: "needle" }, { cwd }), /could not read 1 files or folders, first .*a\]/);
});

test("glob refuses a path that is missing or not a folder", async () => {
  const cwd = folder({ f: "" });
  await assert.rejects(globTool.run({ pattern: "*", path: "nope" }, { cwd }), toolError(/no such folder/));
  await assert.rejects(globTool.run({ pattern: "*", path: "f" }, { cwd }), toolError(/not a folder/));
});

test("grep refuses a path that is not a file or folder", async () => {
  const cwd = tmpdir();
  execFileSync("mkfifo", [path.join(cwd, "fifo")]);
  await assert.rejects(grepTool.run({ pattern: "x", path: "fifo" }, { cwd }), toolError(/not a file or folder/));
});

test("a glob may start with ./ and may not point outside path", async () => {
  const cwd = folder({ "src/a.ts": "" });
  assert.equal(await globTool.run({ pattern: "./src/*.ts" }, { cwd }), "src/a.ts");
  for (const pattern of [`${cwd}/src/*.ts`, "../x/*.ts"]) {
    await assert.rejects(globTool.run({ pattern }, { cwd }), toolError(/relative to path/));
  }
});

test("glob says that brackets and braces are plain characters when nothing matches", async () => {
  const cwd = folder({ "a.ts": "", "pages/[id].tsx": "" });
  assert.match(await globTool.run({ pattern: "*.{ts,js}" }, { cwd }), /no files match\n.*plain characters/);
  assert.equal(await globTool.run({ pattern: "pages/[id].tsx" }, { cwd }), "pages/[id].tsx");
});

test("grep stops a pattern that backtracks without end", async () => {
  const cwd = folder({ a: "a".repeat(32) + "!" });
  await assert.rejects(grepTool.run({ pattern: "^(a+)+$" }, { cwd }), toolError(/pattern took more than/));
});

test("grep matches the end of a line in a CRLF file", async () => {
  const cwd = folder({ a: "foo\r\nbar\r\n" });
  assert.equal(await grepTool.run({ pattern: "foo$" }, { cwd }), "a:1: foo");
});

test("grep shows that a long line was cut and keeps characters whole", async () => {
  const cwd = folder({ a: "x" + "😀".repeat(400) });
  const out = await grepTool.run({ pattern: "x" }, { cwd });
  assert.ok(out.endsWith("…"));
  assert.ok(!/\p{Surrogate}/u.test(out));
});
