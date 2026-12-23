import { test, beforeEach, afterEach } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { DEFAULTS, loadConfig, type Config } from "../src/config.ts";
import { tmpdir } from "./helpers.ts";

// loadConfig also reads ~/.jevin/config.json, so each test gets its own empty home.
const realHome = process.env.HOME;
let home = "";
let cwd = "";
beforeEach(() => {
  home = tmpdir();
  cwd = tmpdir();
  process.env.HOME = home;
});
afterEach(() => {
  if (realHome === undefined) delete process.env.HOME;
  else process.env.HOME = realHome;
});

function put(dir: string, text: string): void {
  fs.mkdirSync(path.join(dir, ".jevin"), { recursive: true });
  fs.writeFileSync(path.join(dir, ".jevin", "config.json"), text);
}

test("config: no file means defaults", () => {
  assert.deepEqual(loadConfig(cwd), DEFAULTS);
  fs.mkdirSync(path.join(cwd, ".jevin"));
  assert.deepEqual(loadConfig(cwd), DEFAULTS);
});

test("config: good files merge, with rules added up in order", () => {
  put(home, JSON.stringify({ mode: "read-only", judgeBudgetUsd: 2, rules: [{ tool: "bash", pattern: "rm *", action: "deny" }] }));
  put(cwd, JSON.stringify({ $schema: "x", judge: "none", rules: [{ tool: "write", action: "ask" }] }));
  const cfg = loadConfig(cwd, { mode: "full" });
  assert.equal(cfg.mode, "full");
  assert.equal(cfg.judge, "none");
  assert.equal(cfg.judgeBudgetUsd, 2);
  assert.deepEqual(cfg.rules.map((r) => r.action), ["deny", "ask"]);
});

test("config: a broken file is an error, not an empty config", () => {
  const rules = '{"rules":[{"tool":"bash","action":"deny"}],}';
  for (const dir of [home, cwd])
    for (const text of [rules, "", "{broken", "null", "[]", '"text"']) {
      put(dir, text);
      assert.throws(() => loadConfig(cwd), new RegExp(path.join(dir, ".jevin", "config.json")), text);
      fs.rmSync(path.join(dir, ".jevin"), { recursive: true });
    }
});

test("config: the error does not quote the file", () => {
  put(cwd, "sk-made-up-key");
  assert.throws(() => loadConfig(cwd), (e: Error) => /not valid JSON/.test(e.message) && !e.message.includes("sk-"));
});

test("config: a file that is there but cannot be read is an error", () => {
  fs.mkdirSync(path.join(cwd, ".jevin", "config.json"), { recursive: true });
  assert.throws(() => loadConfig(cwd), /cannot read .*EISDIR/);
  fs.rmSync(path.join(cwd, ".jevin"), { recursive: true });
  // A link to a file or folder that is gone.
  fs.symlinkSync(path.join(cwd, "gone"), path.join(cwd, ".jevin"));
  assert.throws(() => loadConfig(cwd), /cannot read/);
  fs.rmSync(path.join(cwd, ".jevin"));
  fs.mkdirSync(path.join(cwd, ".jevin"));
  fs.symlinkSync(path.join(cwd, "gone"), path.join(cwd, ".jevin", "config.json"));
  assert.throws(() => loadConfig(cwd), /cannot read/);
});

test("config: bad values and misspelled settings are errors", () => {
  const bad: [string, RegExp][] = [
    ['{"mode":"readonly"}', /"mode" must be one of read-only, workspace-write, full/],
    ['{"judge":"Jev"}', /"judge" must be/],
    ['{"judgeBudgetUsd":"10"}', /"judgeBudgetUsd" must be a number/],
    ['{"judgeBudgetUsd":-1}', /"judgeBudgetUsd" must be/],
    ['{"judgeBudgetUsd":1e999}', /"judgeBudgetUsd" must be/],
    ['{"judgeBudgetUsd":null}', /"judgeBudgetUsd" must be/],
    ['{"rules":{}}', /"rules" must be a list/],
    ['{"rules":[null]}', /rule 1 must be an object/],
    ['{"rules":[{"tool":"bash","action":"block"}]}', /rule 1: "action" must be one of allow, ask, deny/],
    ['{"rules":[{"tool":"bash"}]}', /rule 1 has no "action"/],
    ['{"rules":[{"action":"deny"}]}', /rule 1 has no "tool"/],
    // Without its pattern this rule would allow every command.
    ['{"rules":[{"tool":"bash","patern":"npm *","action":"allow"}]}', /rule 1 has an unknown setting "patern"/],
    ['{"rules":[{"tool":"bash","pattern":"","action":"allow"}]}', /rule 1: "pattern" must be/],
    ['{"rule":[{"tool":"bash","action":"deny"}]}', /unknown setting "rule"/],
    ['{"constructor":1}', /unknown setting "constructor"/],
  ];
  for (const [text, message] of bad) {
    put(cwd, text);
    assert.throws(() => loadConfig(cwd), message, text);
  }
});

test("config: bad flags are errors", () => {
  assert.throws(() => loadConfig(cwd, { mode: "readonly" as Config["mode"] }), /command line: "mode" must be/);
  assert.throws(() => loadConfig(cwd, { judgeBudgetUsd: NaN }), /command line: "judgeBudgetUsd" must be/);
});
