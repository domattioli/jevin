// Provenance: what exactly was tested, so any run can be traced and repeated.
import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface Provenance {
  configSha256: string;
  /** Commit of the project under test, or null when workdir is not a git repo. */
  workdirCommit: string | null;
  /** True when the project has uncommitted changes. Null when unknown. */
  workdirDirty: boolean | null;
  jevinCommit: string | null;
  node: string;
}

function git(cwd: string, args: string[]): string | null {
  try {
    return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 10_000 }).trim();
  } catch {
    return null;
  }
}

export function provenance(configFile: string, workdir: string): Provenance {
  const commit = fs.existsSync(workdir) ? git(workdir, ["rev-parse", "HEAD"]) : null;
  const status = commit ? git(workdir, ["status", "--porcelain"]) : null;
  return {
    configSha256: crypto.createHash("sha256").update(fs.readFileSync(configFile)).digest("hex"),
    workdirCommit: commit,
    workdirDirty: status === null ? null : status.length > 0,
    jevinCommit: git(path.dirname(new URL(import.meta.url).pathname), ["rev-parse", "HEAD"]),
    node: process.version,
  };
}
