// grep and glob walk through folders. The permission rules hold for every file they find, not only for the folder.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { Agent } from "../src/core/loop.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { Policy, type Rule } from "../src/permission/policy.ts";
import { SessionStore } from "../src/session/store.ts";
import { builtinTools } from "../src/tools/index.ts";
import { tmpdir } from "./helpers.ts";

/** src/a, src/in/deep, secrets/key and secrets/open/doc, each with the line "token". "alias" links to src, "link" to secrets. */
function space(): string {
  const ws = fs.realpathSync(tmpdir());
  for (const f of ["src/a", "src/in/deep", "secrets/key", "secrets/open/doc"]) {
    fs.mkdirSync(path.join(ws, path.dirname(f)), { recursive: true });
    fs.writeFileSync(path.join(ws, f), "token\n");
  }
  fs.symlinkSync("src", path.join(ws, "alias"));
  fs.symlinkSync("secrets", path.join(ws, "link"));
  return ws;
}

/** One call through the whole agent. Returns what the model gets, and how often a person was asked. */
async function call(ws: string, rules: Rule[], name: string, input: Record<string, unknown>) {
  let asked = 0;
  const agent = new Agent({
    provider: new MockProvider([{ content: [{ type: "tool_call", id: "c", name, input }], stop: "tool_use" }]),
    tools: builtinTools,
    policy: new Policy({ mode: "workspace-write", workspace: ws, rules }),
    session: new SessionStore(path.join(tmpdir(), "s.jsonl")),
    system: "",
    cwd: ws,
    emit: (e) => e.type === "tool_result" && (output = e.output),
    approve: async () => (asked++, true),
  });
  let output = "";
  await agent.run("x");
  return { output, asked };
}
const deny = (pattern: string, tool = "*"): Rule => ({ tool, pattern, action: "deny" });
const LEFT_OUT = (n: number) => new RegExp(`\\n\\[left out because of permission rules: ${n} files or folders\\]$`);

test("grep and glob neither read nor name a file that a deny rule covers, and say how many they left out", async (t) => {
  const ws = space();
  const read = t.mock.method(fsp, "readFile");
  const calls: [string, Record<string, unknown>][] = [
    ["grep", { pattern: "token" }],
    ["grep", { pattern: "token", path: ws }],
    ["grep", { pattern: "token", glob: "secrets/*" }],
    ["glob", { pattern: "**" }],
    ["glob", { pattern: "secrets/*" }],
    // The count is the same for a right and a wrong guess, so it does not tell which names exist.
    ["glob", { pattern: "secrets/k*" }],
    ["glob", { pattern: "secrets/z*" }],
  ];
  for (const [name, input] of calls) {
    const { output } = await call(ws, [deny("secrets/*")], name, input);
    assert.match(output, LEFT_OUT(2), JSON.stringify(input));
    assert.doesNotMatch(output, /key|doc/, JSON.stringify(input));
  }
  assert.deepEqual(read.mock.calls.map((c) => String(c.arguments[0])).filter((f) => f.includes("secrets")), []);
  assert.match((await call(ws, [deny("secrets/*")], "grep", { pattern: "token" })).output, /^src\/a:1: token$/m);
});

test("any spelling of the rule or of the searched folder counts", async () => {
  const ws = space();
  for (const pattern of ["./secrets/*", "src/../secrets/*", `${ws}/secrets/*`, "link/*", "*/key", "secrets/key"])
    assert.doesNotMatch((await call(ws, [deny(pattern)], "glob", { pattern: "**" })).output, /key/, pattern);
  // The folder is searched through a link, and the rule names the real place.
  const { output } = await call(ws, [deny("src/in/*")], "grep", { pattern: "token", path: "alias" });
  assert.equal(output, "alias/a:1: token\n[left out because of permission rules: 1 files or folders]");
});

test("the last matching rule wins for each file, and only rules for this tool count", async () => {
  const ws = space();
  const open: Rule = { tool: "*", pattern: "secrets/open/*", action: "allow" };
  const { output } = await call(ws, [deny("secrets/*"), open], "glob", { pattern: "secrets/**" });
  assert.match(output, /^secrets\/open\/doc\n\[left out .* 1 files/);
  assert.match((await call(ws, [open, deny("secrets/*")], "glob", { pattern: "**" })).output, LEFT_OUT(2));
  const all = await call(ws, [deny("secrets/*", "glob")], "grep", { pattern: "token" });
  assert.match(all.output, /secrets\/key/);
  assert.doesNotMatch(all.output, /left out/);
  // A misspelled action must not open the files.
  assert.match((await call(ws, [{ ...deny("secrets/*"), action: "Deny" as Rule["action"] }], "glob", { pattern: "**" })).output, LEFT_OUT(2));
});

test("files under an ask rule are left out, unless that rule asked for this call and got a yes", async () => {
  const ws = space();
  const ask = (pattern?: string): Rule => ({ tool: "*", ...(pattern ? { pattern } : {}), action: "ask" });
  const inside = await call(ws, [ask("secrets/*")], "grep", { pattern: "token" });
  assert.equal(inside.asked, 0);
  assert.match(inside.output, LEFT_OUT(2));
  const named = await call(ws, [ask("secrets/*")], "grep", { pattern: "token", path: "secrets" });
  assert.equal(named.asked, 1);
  assert.match(named.output, /^secrets\/key:1: token$/m);
  // A yes to one rule is no yes to a later one.
  const other = await call(ws, [ask(), ask("secrets/*")], "glob", { pattern: "**" });
  assert.equal(other.asked, 1);
  assert.match(other.output, /^src\/a$/m);
  assert.match(other.output, LEFT_OUT(2));
});

test("a refused folder that cannot be opened is counted and not named", async (t) => {
  const ws = space();
  const readdir = fsp.readdir;
  t.mock.method(fsp, "readdir", async (dir: string, o: { withFileTypes: true }) => {
    if (dir.endsWith("open")) throw new Error("EACCES");
    return readdir(dir, o);
  });
  const { output } = await call(ws, [deny("secrets/*")], "glob", { pattern: "**" });
  assert.match(output, LEFT_OUT(2));
  assert.doesNotMatch(output, /open|could not read/);
});
