import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { applyEdit } from "../src/tools/edit.ts";
import { readTool } from "../src/tools/read.ts";
import { editTool } from "../src/tools/edit.ts";
import { writeTool } from "../src/tools/write.ts";
import { bashTool, clip } from "../src/tools/bash.ts";
import { globTool, grepTool, globToRegExp } from "../src/tools/search.ts";
import { validateInput, ToolError } from "../src/tools/types.ts";
import { tmpdir } from "./helpers.ts";

test("applyEdit replaces one unique match", () => {
  assert.equal(applyEdit("a b c", "b", "X", false), "a X c");
});

test("applyEdit refuses missing, ambiguous, and no-op edits", () => {
  assert.throws(() => applyEdit("a b", "z", "y", false), ToolError);
  assert.throws(() => applyEdit("b b", "b", "y", false), ToolError);
  assert.throws(() => applyEdit("a", "a", "a", false), ToolError);
  assert.throws(() => applyEdit("a", "", "y", false), ToolError);
  assert.equal(applyEdit("b b", "b", "y", true), "y y");
});

test("write, read with line numbers, edit", async () => {
  const cwd = tmpdir();
  await writeTool.run({ path: "dir/f.txt", content: "one\ntwo\nthree\n" }, { cwd });
  const out = await readTool.run({ path: "dir/f.txt", offset: 2, limit: 1 }, { cwd });
  assert.match(out, /2\s*\S?\s*two/);
  assert.doesNotMatch(out, /three/);
  await editTool.run({ path: "dir/f.txt", old_text: "two", new_text: "2" }, { cwd });
  assert.equal(fs.readFileSync(path.join(cwd, "dir/f.txt"), "utf8"), "one\n2\nthree\n");
});

test("bash runs in cwd and reports exit code", async () => {
  const cwd = tmpdir();
  const out = await bashTool.run({ command: "pwd; exit 3" }, { cwd });
  assert.match(out, new RegExp(fs.realpathSync(cwd).replace(/[/.]/g, "\\$&")));
  assert.match(out, /3/);
});

test("clip keeps short text and cuts long text", () => {
  assert.equal(clip("abc"), "abc");
  assert.ok(clip("x".repeat(100_000)).length < 40_000);
});

test("glob and grep find files and skip node_modules", async () => {
  const cwd = tmpdir();
  fs.mkdirSync(path.join(cwd, "src"));
  fs.mkdirSync(path.join(cwd, "node_modules"));
  fs.writeFileSync(path.join(cwd, "src", "a.ts"), "const needle = 1;\n");
  fs.writeFileSync(path.join(cwd, "node_modules", "b.ts"), "const needle = 2;\n");
  const g = await globTool.run({ pattern: "**/*.ts" }, { cwd });
  assert.match(g, /a\.ts/);
  assert.doesNotMatch(g, /b\.ts/);
  const r = await grepTool.run({ pattern: "needle" }, { cwd });
  assert.match(r, /a\.ts/);
  assert.doesNotMatch(r, /node_modules/);
  assert.ok(globToRegExp("*.ts").test("x.ts"));
  assert.ok(!globToRegExp("*.ts").test("dir/x.ts"));
});

test("validateInput checks required keys, types, and extra keys", () => {
  const schema = readTool.spec.inputSchema;
  assert.equal(validateInput(schema, { path: "a" }), null);
  assert.ok(validateInput(schema, {}));
  assert.ok(validateInput(schema, { path: 1 }));
  assert.ok(validateInput(schema, { path: "a", nope: true }));
});
