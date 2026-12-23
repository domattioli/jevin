import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { findContextFiles, renderContext } from "../src/context/agentsmd.ts";
import { tmpdir } from "./helpers.ts";

const read = (dir: string) => renderContext(findContextFiles(dir, tmpdir()));

test("CLAUDE.md is used when AGENTS.md is empty or cannot be read", () => {
  const empty = tmpdir();
  fs.writeFileSync(path.join(empty, "AGENTS.md"), " \n");
  const folder = tmpdir();
  fs.mkdirSync(path.join(folder, "AGENTS.md"));
  for (const dir of [empty, folder]) {
    fs.writeFileSync(path.join(dir, "CLAUDE.md"), "NEVER PUSH TO MAIN");
    assert.match(read(dir), /NEVER PUSH TO MAIN/);
  }
});

test("a file that is too long says that it was cut", () => {
  const dir = tmpdir();
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "a".repeat(40_000) + "\nLAST RULE");
  const text = read(dir);
  assert.doesNotMatch(text, /LAST RULE/);
  assert.match(text, /\[cut: 40010 characters, only the first 40000 are shown\]/);
  fs.writeFileSync(path.join(dir, "AGENTS.md"), "a".repeat(40_000));
  assert.doesNotMatch(read(dir), /\[cut/);
});
