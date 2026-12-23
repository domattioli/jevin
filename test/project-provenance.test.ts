import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { tmpdir } from "./helpers.ts";
import { loadProject } from "../src/project/load.ts";
import { runExperiment } from "../src/project/run.ts";

/** Commit everything in a new repo. Returns the commit. */
function commitAll(dir: string): string {
  const git = (...args: string[]) => execFileSync("git", ["-C", dir, "-c", "user.name=t", "-c", "user.email=t@example.com", "-c", "commit.gpgsign=false", ...args], { encoding: "utf8" }).trim();
  git("init", "-q");
  git("add", "-A");
  git("commit", "-q", "-m", "x");
  return git("rev-parse", "HEAD");
}

test("provenance: the record says what was tested, not what the checks left behind", async () => {
  const dir = tmpdir();
  const file = path.join(dir, "jevin.project.json");
  const run = `echo ' ' >> jevin.project.json && echo built > build.txt && git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -q --allow-empty -m later`;
  fs.writeFileSync(file, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0 }, checks: [{ id: "a", run, pass: { exit: 0 } }] }));
  const commit = commitAll(dir);
  const loaded = crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  const { record } = await runExperiment(loadProject(file), { stateDir: path.join(dir, ".jevin") });
  assert.equal(record.checks[0].outcome, "pass");
  assert.equal(record.provenance?.configSha256, loaded);
  assert.equal(record.provenance?.workdirCommit, commit);
  assert.equal(record.provenance?.workdirDirty, false);
});

test("provenance: jevin's commit is found when its folder has a space in the name", async () => {
  const dir = path.join(tmpdir(), "my tools");
  fs.mkdirSync(dir);
  fs.copyFileSync(path.join(import.meta.dirname, "..", "src", "project", "provenance.ts"), path.join(dir, "provenance.ts"));
  fs.writeFileSync(path.join(dir, "config.json"), "{}");
  const commit = commitAll(dir);
  const { provenance } = await import(pathToFileURL(path.join(dir, "provenance.ts")).href);
  assert.equal(provenance(path.join(dir, "config.json"), dir).jevinCommit, commit);
});
