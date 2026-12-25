import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { Policy, isSafeCommand } from "../src/permission/policy.ts";
import { bashTool } from "../src/tools/bash.ts";
import { FakeJudge, tmpdir } from "./helpers.ts";

const ws = "/work/proj";

const goesToJudge = (commands: string[]) => {
  for (const c of commands) assert.equal(isSafeCommand(c, ws), false, JSON.stringify(c));
};

test("safe list: options that write a file or run a program go to the judge", () => {
  goesToJudge([
    "git diff --output=/etc/x",
    "git log --output=x",
    "git show --output x",
    "git diff --ext-diff",
    "git log --textconv",
    "git diff --no-index a b",
    "tree -o /etc/x",
    "tree -R -L 1",
    "rg --pre ./evil.sh x",
    "rg --pre=./evil.sh x",
    "rg --hostname-bin ./evil.sh x",
    "rg -z x",
    "file -C -m x",
    "wc --files0-from=list",
    "date -s 2020-01-01",
    "date --set=2020-01-01",
    "date 010100002020",
  ]);
});

test("safe list: git branch and git remote that change something go to the judge", () => {
  goesToJudge([
    "git branch -D main",
    "git branch -f main HEAD~5",
    "git branch new",
    "git branch -v new",
    "git branch --sort=refname new",
    // --format takes --list as its value, so git creates the branch.
    "git branch --format --list new",
    "git branch -m old new",
    "git branch --edit-description",
    "git remote -v add evil https://example.com/x",
    "git remote -v update",
  ]);
});

test("safe list: quotes, -- and wildcards do not hide an option", () => {
  goesToJudge([
    'git diff "--output=x"',
    "git diff --out'put'=x",
    "rg -e -- --pre=./evil.sh x",
    "git diff *",
    "git diff ?-output=x",
    "wc *",
  ]);
});

test("safe list: secret files and files outside the workspace go to the judge", () => {
  goesToJudge([
    "cat /proc/self/environ",
    "cat ~/.ssh/id_rsa",
    "cat .env",
    "cat ./config/.env.production",
    "cat .en?",
    "head -5 certs/server.pem",
    "grep x secrets/a",
    // These reach .env without naming it.
    "grep -r x .",
    "rg -u x",
    "rg --hidden x",
    "rg -g '*' x",
    "rg x .git",
    "git show HEAD:.env",
    "cat .git/config",
    "cat /etc/hosts",
    "tail ../other/notes.txt",
    "git diff /dev/null /root/notes",
  ]);
});

test("safe list: other shell features go to the judge", () => {
  goesToJudge(["ls\r", "ls\rrm x", "X=1 ls", "! ls", "cat 'a", "ls a # b", "cat a=~/notes", "constructor", "git constructor", "git -c a=b status"]);
});

test("safe list: everyday read-only commands still need no judge call", () => {
  for (const c of [
    "ls -la src",
    "ls src/*.ts",
    "pwd",
    "cat src/a.ts",
    `cat ${ws}/src/a.ts`,
    "cat .env.example",
    "head -n 20 README.md",
    "tail -50 out.txt",
    "wc -l src/a.ts",
    "echo 'all done!'",
    "which node",
    "date",
    "date -u +%Y-%m-%d",
    "tree -L 2 src",
    "file bin/tool",
    "stat a",
    "du -sh .",
    "df -h",
    "git status --short",
    "git diff",
    "git diff --stat HEAD~1 -- src/a.ts",
    "git log --oneline -5",
    "git log --since='2 days ago' --author=ann",
    "git show HEAD~1:src/a.ts",
    "git branch",
    "git branch -a",
    "git branch --show-current",
    "git branch --list 'feat/*'",
    "git branch --merged main",
    "git remote -v",
    "git rev-parse --abbrev-ref HEAD",
    'rg -n "foo bar" src',
    "rg --files -t ts",
    "grep -n foo src/a.ts",
    "node --version",
  ])
    assert.equal(isSafeCommand(c, ws), true, c);
});

test("safe list: the policy asks the judge about a command that left the list", async () => {
  const judge = new FakeJudge({ "*": 0.01, reads_secrets: 0.9 });
  const p = new Policy({ mode: "workspace-write", workspace: ws, judge });
  const d = await p.decide(bashTool, { command: "cat .env" });
  assert.equal(d.action, "ask");
  assert.match(d.reason, /reads_secrets/);
  assert.equal(judge.calls, 1);
});

test("safe list: no listed git branch form changes the branches of a real repository", () => {
  const cwd = tmpdir();
  const git = (...args: string[]) => execFileSync("git", args, { cwd, stdio: ["ignore", "pipe", "ignore"] }).toString();
  git("init", "-q", "-b", "main");
  git("-c", "user.name=t", "-c", "user.email=t@example.com", "commit", "-q", "--allow-empty", "-m", "x");
  const before = git("for-each-ref");
  const options = ["", "-a", "-v", "-vv", "--list", "--sort=refname", "--format=x", "--format", "--color", "--no-color", "--column", "--contains", "--merged", "--points-at HEAD", "--show-current", "--abbrev"];
  let ran = 0;
  for (const a of options)
    for (const b of options) {
      const words = `branch ${a} ${b} new`.split(" ").filter(Boolean);
      if (!isSafeCommand(`git ${words.join(" ")}`, cwd)) continue;
      ran++;
      try {
        git(...words);
      } catch {
        // git refuses some mixes; only the branches matter
      }
    }
  assert.ok(ran > 20);
  assert.equal(git("for-each-ref"), before);
});
