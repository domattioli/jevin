import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Policy, type Mode, type PolicyOptions, type Rule } from "../src/permission/policy.ts";
import { isInside } from "../src/tools/paths.ts";
import { bashTool } from "../src/tools/bash.ts";
import { writeTool } from "../src/tools/write.ts";
import { readTool } from "../src/tools/read.ts";
import { lsTool } from "../src/tools/search.ts";
import { firecrawlScrapeTool } from "../src/services/firecrawl.ts";
import { FakeJudge, tmpdir } from "./helpers.ts";

const real = () => fs.realpathSync(tmpdir());

/** A workspace with a folder src, next to a folder "outside". */
function space(): { ws: string; outside: string } {
  const root = real();
  const ws = path.join(root, "ws");
  const outside = path.join(root, "outside");
  fs.mkdirSync(path.join(ws, "src"), { recursive: true });
  fs.mkdirSync(outside);
  return { ws, outside };
}

const policy = (workspace: string, rules: Rule[] = [], more: Partial<PolicyOptions> = {}) =>
  new Policy({ mode: "workspace-write", workspace, rules, ...more });
const write = async (p: Policy, file: string) => (await p.decide(writeTool, { path: file, content: "" })).action;

test("paths: a symlink that leaves the workspace asks, also when the file or its folder does not exist yet", async () => {
  const { ws, outside } = space();
  fs.writeFileSync(path.join(outside, "file"), "");
  const link = (to: string, name: string) => fs.symlinkSync(to, path.join(ws, name));
  link(outside, "folder");
  link(path.join(outside, "file"), "file");
  link(path.join(outside, "new-file"), "dangling-file");
  link(path.join(outside, "new-folder"), "dangling-folder");
  link("../outside", "relative");
  link("folder", "chain");
  link("loop", "loop");
  const p = policy(ws);
  for (const f of ["folder/x", "folder/new/deep/x", "file", "dangling-file", "dangling-folder/x", "relative/x", "chain/x", "loop", "loop/x", "src/../folder/x", "a\0b"])
    assert.equal(await write(p, f), "ask", f);
});

test("paths: a symlink that stays in the workspace, and names that start with two dots, are allowed", async () => {
  const { ws } = space();
  fs.symlinkSync("src", path.join(ws, "alias"));
  const p = policy(ws);
  for (const f of ["alias/x", "src/new/deep/x", "..foo", "..foo/x", "...", path.join(ws, "src/x")]) assert.equal(await write(p, f), "allow", f);
  for (const f of ["..", "../x", "../ws-other/x", "/", "../outside/x"]) assert.equal(await write(p, f), "ask", f);
});

test("paths: a workspace that is itself reached through a symlink", async () => {
  const { ws, outside } = space();
  const alias = path.join(path.dirname(ws), "alias");
  fs.symlinkSync(ws, alias);
  fs.symlinkSync(outside, path.join(ws, "out"));
  for (const root of [ws, alias])
    for (const dir of [ws, alias]) {
      assert.ok(isInside(root, path.join(dir, "src/new")));
      assert.ok(!isInside(root, path.join(dir, "out/new")));
      const deny = policy(root, [{ tool: "write", pattern: `${dir}/secrets/*`, action: "deny" }]);
      for (const f of ["secrets/a", `${ws}/secrets/a`, `${alias}/secrets/a`]) assert.equal(await write(deny, f), "deny", f);
      const allow = policy(root, [{ tool: "write", pattern: `${dir}/src/*`, action: "allow" }], { mode: "read-only" });
      for (const f of ["src/a", `${ws}/src/a`, `${alias}/src/a`]) assert.equal(await write(allow, f), "allow", f);
      // The rule names a folder in the workspace. A symlink there must not widen it.
      const out = policy(root, [{ tool: "write", pattern: `${dir}/out/*`, action: "allow" }]);
      assert.equal(await write(out, "out/a"), "ask");
    }
});

test("rules: a deny rule holds for every spelling of the path", async () => {
  const { ws, outside } = space();
  fs.mkdirSync(path.join(ws, "secrets"));
  fs.symlinkSync("secrets", path.join(ws, "s"));
  fs.symlinkSync(path.join(ws, "secrets"), path.join(outside, "back"));
  const spellings = ["secrets/a", "./secrets/a", "secrets//a", "x/../secrets/a", "../ws/secrets/a", `${ws}/secrets/a`, `${ws}/src/../secrets/a`, "s/a", "../outside/back/a"];
  for (const pattern of ["secrets/*", "./secrets/*", "src/../secrets/*", `${ws}/secrets/*`, "sec*", "*crets/a", "*/a", "s/*"]) {
    const p = policy(ws, [{ tool: "*", pattern, action: "deny" }]);
    for (const f of spellings) assert.equal(await write(p, f), "deny", `${pattern} on ${f}`);
    assert.equal((await p.decide(readTool, { path: "./secrets/a" })).action, "deny", pattern);
    assert.equal(await write(p, "src/b"), "allow", pattern);
  }
  const p = policy(ws, [{ tool: "ls", pattern: "secrets/*", action: "deny" }]);
  for (const f of ["secrets", "secrets/", "s"]) assert.equal((await p.decide(lsTool, { path: f })).action, "deny", f);
  assert.equal((await p.decide(lsTool, {})).action, "allow");
});

test("rules: an allow rule covers only what the call really touches", async () => {
  const { ws, outside } = space();
  fs.symlinkSync(outside, path.join(ws, "src", "link"));
  fs.symlinkSync(outside, path.join(ws, "docs"));
  const p = policy(ws, [
    { tool: "write", pattern: "src/*", action: "allow" },
    { tool: "write", pattern: "docs/*", action: "allow" },
  ]);
  for (const f of ["src/../../outside/x", "src/link/x", "docs/x"]) assert.equal(await write(p, f), "ask", f);
  assert.equal(await write(policy(ws, [{ tool: "write", pattern: "src/*", action: "allow" }], { mode: "read-only" }), "src/../b"), "deny");
});

test("rules: relative, absolute and * patterns keep working in allow rules", async () => {
  const { ws, outside } = space();
  const cases: [string, string[]][] = [
    ["src/*", ["src/a", "./src/a", `${ws}/src/a`]],
    ["./src/*", ["src/a", "./src/a"]],
    ["*.md", ["a.md", "src/a.md", `${ws}/a.md`]],
    ["*", ["a", `${outside}/a`]],
    ["../outside/*", ["../outside/a", `${outside}/a`]],
    [`${outside}/*`, ["../outside/a", `${outside}/a`]],
    ["/*", ["a", `${outside}/a`]],
    ["*/outside/*", [`${outside}/a`, "../outside/a"]],
    ["*/ws/*", [`${ws}/a`]],
    ["src/a", ["src/a", "src/./a"]],
  ];
  for (const [pattern, files] of cases) {
    const p = policy(ws, [{ tool: "write", pattern, action: "allow" }], { mode: "read-only" });
    for (const f of files) assert.equal(await write(p, f), "allow", `${pattern} on ${f}`);
    if (!["*", "/*", "*/ws/*"].includes(pattern)) assert.equal(await write(p, "other/b"), "deny", pattern);
  }
});

test("rules: the name of the workspace folder does not trigger a * pattern", async () => {
  const ws = path.join(real(), "secret-project");
  fs.mkdirSync(ws);
  const p = policy(ws, [{ tool: "write", pattern: "*secret*", action: "deny" }]);
  assert.equal(await write(p, "src/a"), "allow");
  assert.equal(await write(p, "src/secret.txt"), "deny");
});

test("rules: deny ignores letter case where the file system does", async () => {
  const { ws } = space();
  const p = policy(ws, [{ tool: "write", pattern: "Secrets/*", action: "deny" }]);
  const platform = Object.getOwnPropertyDescriptor(process, "platform")!;
  try {
    Object.defineProperty(process, "platform", { ...platform, value: "darwin" });
    assert.equal(await write(p, "secrets/a"), "deny");
    Object.defineProperty(process, "platform", { ...platform, value: "linux" });
    assert.equal(await write(p, "secrets/a"), "allow");
  } finally {
    Object.defineProperty(process, "platform", platform);
  }
});

test("rules: spaces and tabs do not hide a command, spelling does not hide a page", async () => {
  const p = policy("/work/proj", [
    { tool: "bash", pattern: "rm *", action: "deny" },
    { tool: "bash", pattern: "npm test", action: "allow" },
    { tool: "web_fetch", pattern: "https://evil.example/*", action: "deny" },
  ], { mode: "full" });
  for (const command of ["rm -rf x", " rm -rf x", "\n\trm -rf x", "rm\t-rf x"]) assert.equal((await p.decide(bashTool, { command })).action, "deny", command);
  assert.equal((await p.decide(bashTool, { command: " npm test" })).source, "rule");
  const fetchTool = firecrawlScrapeTool({ apiKey: "made-up" });
  for (const url of ["https://evil.example/a", "HTTPS://Evil.Example/a", "https://evil.example", "https://evil.example:443/a", "https://me@evil.example/a", "https://evil.example./a"])
    assert.equal((await p.decide(fetchTool, { url })).action, "deny", url);
  assert.equal((await p.decide(fetchTool, { url: "https://good.example/a" })).action, "allow");
});

test("policy: an unknown mode or rule action blocks", async () => {
  const ws = "/work/proj";
  const typo = policy(ws, [], { mode: "readonly" as Mode, judge: new FakeJudge({ "*": 0 }) });
  assert.equal(await write(typo, "a"), "deny");
  assert.equal((await typo.decide(bashTool, { command: "make x" })).action, "deny");
  assert.equal((await typo.decide(readTool, { path: "a" })).action, "allow");
  for (const action of ["block", "Allow", undefined]) {
    const d = await policy(ws, [{ tool: "write", action: action as Rule["action"] }], { mode: "full" }).decide(writeTool, { path: "a", content: "" });
    assert.equal(d.action, "deny");
    assert.match(d.reason, /unknown action/);
  }
});

test("policy: writes to jevin's own settings and to git's settings ask", async () => {
  const { ws } = space();
  // The rules file kept in a tracked folder, reached through a symlink.
  fs.mkdirSync(path.join(ws, ".jevin"));
  fs.symlinkSync("../src/rules.json", path.join(ws, ".jevin", "config.json"));
  fs.symlinkSync(".git", path.join(ws, "g"));
  const p = policy(ws, [], { judge: new FakeJudge({ "*": 0 }) });
  for (const f of [".jevin/config.json", ".jevin/budget.json", ".JEVIN/config.json", "src/rules.json", ".git/hooks/pre-commit", ".git/config", ".git", "g/config", "sub/.git/config", "HEAD"])
    assert.equal(await write(p, f), "ask", f);
  for (const f of [".gitignore", ".github/workflows/ci.yml", "jevin.md", "src/HEAD"]) assert.equal(await write(p, f), "allow", f);
  for (const command of ["cp a .jevin/config.json", "tee .git/hooks/pre-commit", "sed -i s/a/b/ .git/config"])
    assert.equal((await p.decide(bashTool, { command })).action, "ask", command);
  for (const command of ["make x", "find . -not -path './.git/*'", "git add .gitignore"]) assert.equal((await p.decide(bashTool, { command })).action, "allow", command);
});

test("policy: a stopped turn does not open a prompt", async () => {
  const stop = new AbortController();
  const judge = new FakeJudge("error");
  const p = policy("/work/proj", [], { judge });
  assert.equal((await p.decide(bashTool, { command: "make x" }, stop.signal)).action, "ask");
  stop.abort();
  const d = await p.decide(bashTool, { command: "make x" }, stop.signal);
  assert.equal(d.action, "deny");
  assert.match(d.reason, /stopped/);
});
