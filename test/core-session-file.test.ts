import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { SessionStore } from "../src/session/store.ts";
import { tmpdir } from "./helpers.ts";

const msg = (text: string) => ({ role: "user" as const, content: [{ type: "text" as const, text }] });
const texts = (s: SessionStore) => s.path().map((m) => (m.content[0] as { text: string }).text);

function saved(...lines: string[]): { file: string; content: string } {
  const file = path.join(tmpdir(), "s.jsonl");
  const s = new SessionStore(file);
  for (const l of lines) s.append(msg(l));
  return { file, content: fs.readFileSync(file, "utf8") };
}

test("a crash in the middle of a write does not lock the session", () => {
  const { file, content } = saved("one", "two", "three");
  const lines = content.trimEnd().split("\n");
  fs.writeFileSync(file, `${lines[0]}\n${lines[1]}\n${lines[2].slice(0, 40)}`);
  const s = new SessionStore(file);
  assert.deepEqual(texts(s), ["one", "two"]);
  // The next write must not land on the broken line.
  s.append(msg("four"));
  assert.deepEqual(texts(new SessionStore(file)), ["one", "two", "four"]);
});

test("a last line without a line break is kept, and the next write starts a new line", () => {
  const { file, content } = saved("one", "two");
  fs.writeFileSync(file, content.trimEnd());
  const s = new SessionStore(file);
  s.append(msg("three"));
  s.append(msg("four"));
  assert.deepEqual(texts(new SessionStore(file)), ["one", "two", "three", "four"]);
});

test("a loop of parent ids is an error, not an endless loop", () => {
  const entry = (id: string, parentId: string | null) => JSON.stringify({ id, parentId, at: "", message: msg(id) });
  for (const lines of [[entry("a", "a")], [entry("a", "b"), entry("b", "a")], [entry("a", null), entry("b", "a"), entry("a", "b")]]) {
    const file = path.join(tmpdir(), "s.jsonl");
    fs.writeFileSync(file, lines.join("\n") + "\n");
    assert.throws(() => new SessionStore(file), /damaged session/);
  }
});

test("a line lost from the middle is an error at load, not a shorter history", () => {
  const { file, content } = saved("one", "two", "three");
  const lines = content.split("\n");
  lines[1] = lines[1].slice(0, 40);
  fs.writeFileSync(file, lines.join("\n"));
  assert.throws(() => new SessionStore(file), /damaged session/);
});

test("a file that is not a session is refused, so nothing is added to it", () => {
  for (const content of ['{\n  "name": "x"\n}\n', '{"id":1}\n', "null\n", "# Notes\n"]) {
    const file = path.join(tmpdir(), "other");
    fs.writeFileSync(file, content);
    assert.throws(() => new SessionStore(file), /not a session/);
  }
});
