import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { tmpdir } from "./helpers.ts";
import { childEnv, runCheck } from "../src/project/checks.ts";

/** Names from `parent` that reach the check. */
const kept = (parent: Record<string, string>) => Object.keys(childEnv(parent));

test("check env: names that hold a secret are removed", () => {
  const names = [
    "GH_PAT", "PAT", "MY_KEY", "STRIPE_KEY", "OPENAI_APIKEY", "AWS_ACCESS_KEY_ID", "AWS_SECRET_ACCESS_KEY", "SSH_PRIVATE_KEY_B64", "DB_PASS", "MYSQL_PWD",
    "DB_PASSWD", "GPG_PASSPHRASE", "npm_config__auth", "AZURE_STORAGE_CONNECTION_STRING", "SLACK_WEBHOOK_URL", "DEPLOY_CREDS", "TYPESAFE_API_KEY", "GH_TOKEN",
  ];
  assert.deepEqual(kept(Object.fromEntries(names.map((n) => [n, "made-up"]))), []);
});

test("check env: names that builds need stay", () => {
  const names = [
    "PATH", "HOME", "PWD", "OLDPWD", "SHELL", "LANG", "TMPDIR", "CI", "NODE_OPTIONS", "NODE_ENV", "PYTHONPATH", "JAVA_HOME", "CARGO_HOME", "GOPATH", "VIRTUAL_ENV",
    "GIT_ASKPASS", "SSH_AUTH_SOCK", "GIT_CONFIG_COUNT", "GIT_CONFIG_KEY_0", "GIT_CONFIG_VALUE_0", "GIT_AUTHOR_NAME", "GITHUB_REPOSITORY", "XDG_SESSION_ID", "KEYBOARD", "BYPASS",
  ];
  assert.deepEqual(kept(Object.fromEntries(names.map((n) => [n, "1"]))), names);
});

test("check env: a URL with a password is removed under any name, a plain URL and a proxy stay", () => {
  const parent = {
    DATABASE_URL: "postgres://app:made-up@db:5432/app",
    REDIS: "redis://:made-up@cache:6379",
    GIT_HEADER: "Authorization: Bearer made-up",
    HTTPS_PROXY: "http://user:made-up@proxy:8080",
    npm_config_https_proxy: "http://user:made-up@proxy:8080",
    API_URL: "https://localhost:8080/@scope/a:b@c",
    REPO: "ssh://git@example.com:22/a/b.git",
  };
  assert.deepEqual(kept(parent), ["HTTPS_PROXY", "npm_config_https_proxy", "API_URL", "REPO"]);
});

test("check env: git still works after a git setting with a password in it is removed", async () => {
  const dir = tmpdir();
  execFileSync("git", ["init", "-q", dir]);
  const env = { PATH: process.env.PATH, HOME: dir, GIT_CONFIG_COUNT: "1", GIT_CONFIG_KEY_0: "url.https://x:made-up@example.com/.insteadOf", GIT_CONFIG_VALUE_0: "https://example.com/" };
  const r = await runCheck({ id: "g", run: "git status --short; env", pass: { exit: 0 } }, { cwd: dir, vars: {}, timeoutMs: 10_000, env });
  assert.equal(r.stderr, "");
  assert.ok(!r.stdout.includes("made-up"));
});
