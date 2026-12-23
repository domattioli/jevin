// Checks runner. A command scores the work. Code, not a model, decides pass or fail.
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { CheckSpec, PassRule, ScoreSpec } from "./schema.ts";
import { fill } from "./load.ts";

export interface CheckResult {
  id: string;
  outcome: "pass" | "fail" | "skipped";
  reason: string;
  exitCode: number | null;
  score: number | null;
  ms: number;
  /** End of the output when the check failed. Stored in history. */
  tail?: string;
  /** Full stdout and stderr, for gates that read a check's output. Not stored in history. */
  stdout: string;
  stderr: string;
}

const MAX_CAPTURE = 2_000_000;
const TAIL = 1500;
/** Names that hold a secret. The short words count only at the end of a name, so PATH, PWD, GIT_ASKPASS, SSH_AUTH_SOCK and GIT_CONFIG_KEY_0 stay. */
const SECRET = /API_?KEY|TOKEN|SECRET|PASSWORD|PASSWD|PASSPHRASE|CREDENTIAL|CREDS|PRIVATE_KEY|ACCESS_KEY|CONNECTION_STRING|WEBHOOK|(^|_)(KEY|PAT|PASS|AUTH)$|_PWD$/i;
/** Values that hold a secret under any name: a URL with a password (DATABASE_URL), or an Authorization header. */
const SECRET_VALUE = /:\/\/[^\s/?#]*:[^\s/?#@]+@|^\s*authorization:/i;
/** Builds cannot reach the network without these, so a proxy URL stays even with a password in it. */
const PROXY = /(^|_)PROXY$/i;

/** Child env: the parent's env minus anything that looks like a secret, plus the check's own env. */
export function childEnv(parent: NodeJS.ProcessEnv, extra: Record<string, string> = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(parent)) if (!SECRET.test(k) && (PROXY.test(k) || !SECRET_VALUE.test(v ?? ""))) env[k] = v;
  // git refuses to start when GIT_CONFIG_COUNT names a pair that was removed. Without the count it ignores the pairs.
  if (Object.keys(parent).some((k) => /^GIT_CONFIG_(KEY|VALUE)_\d+$/.test(k) && !(k in env))) delete env.GIT_CONFIG_COUNT;
  return { ...env, ...extra };
}

/** Last part of the output, for the history record when a check fails. */
export function tail(stdout: string, stderr: string): string {
  const both = [stdout.trimEnd(), stderr.trimEnd()].filter(Boolean).join("\n--- stderr ---\n");
  return both.length <= TAIL ? both : `[...] ${both.slice(-TAIL)}`;
}

export interface RunOpts {
  cwd: string;
  vars: Record<string, string>;
  /** Hard limit in ms. The smaller of this and the check's own timeout wins. */
  timeoutMs: number;
  env?: NodeJS.ProcessEnv;
}

export function runCommand(cmd: string, opts: { cwd: string; timeoutMs: number; env?: NodeJS.ProcessEnv }) {
  return new Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }>((resolve) => {
    const child = spawn("bash", ["-c", cmd], { cwd: opts.cwd, env: opts.env ?? process.env, detached: true, stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    let timedOut = false;
    child.stdout.on("data", (d: Buffer) => {
      if (stdout.length < MAX_CAPTURE) stdout += d.toString();
    });
    child.stderr.on("data", (d: Buffer) => {
      if (stderr.length < MAX_CAPTURE) stderr += d.toString();
    });
    const timer = setTimeout(() => {
      timedOut = true;
      try {
        process.kill(-child.pid!, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    }, Math.max(1, opts.timeoutMs));
    child.on("error", (e) => {
      clearTimeout(timer);
      resolve({ code: null, stdout, stderr: stderr + String(e), timedOut });
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      resolve({ code, stdout, stderr, timedOut });
    });
  });
}

/** Read a value by dotted path, e.g. "records.0.composite.value". */
export function getPath(obj: unknown, dotted: string): unknown {
  let cur: unknown = obj;
  for (const part of dotted.split(".").filter(Boolean)) {
    if (cur === null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function toNumber(v: unknown): number | null {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() !== "" && Number.isFinite(Number(v))) return Number(v);
  if (typeof v === "boolean") return v ? 1 : 0;
  return null;
}

export function extractScore(spec: ScoreSpec | undefined, r: { code: number | null; stdout: string }, cwd: string, vars: Record<string, string>): { score: number | null; why?: string } {
  if (!spec || spec.from === "exit") return { score: r.code };
  try {
    if (spec.from === "json-file") {
      const f = path.resolve(cwd, fill(spec.file, vars));
      const v = toNumber(getPath(JSON.parse(fs.readFileSync(f, "utf8")), spec.path));
      return v === null ? { score: null, why: `no number at ${spec.path} in ${path.basename(f)}` } : { score: v };
    }
    if (spec.from === "stdout-json") {
      const v = toNumber(getPath(JSON.parse(r.stdout), spec.path));
      return v === null ? { score: null, why: `no number at ${spec.path} in stdout` } : { score: v };
    }
    const m = new RegExp(spec.regex, "m").exec(r.stdout);
    const v = m ? toNumber(m[1] ?? m[0]) : null;
    return v === null ? { score: null, why: "regex found no number in stdout" } : { score: v };
  } catch (e) {
    return { score: null, why: `cannot read score: ${(e as Error).message}` };
  }
}

/** Pure decision. Every rule that is set must hold. */
export function decide(rule: PassRule, code: number | null, score: number | null): { pass: boolean; reason: string } {
  if (rule.exit !== undefined && code !== rule.exit) return { pass: false, reason: `exit ${code}, want ${rule.exit}` };
  if (rule.min !== undefined || rule.max !== undefined) {
    if (score === null) return { pass: false, reason: "no score" };
    if (rule.min !== undefined && score < rule.min) return { pass: false, reason: `score ${score} < min ${rule.min}` };
    if (rule.max !== undefined && score > rule.max) return { pass: false, reason: `score ${score} > max ${rule.max}` };
  }
  return { pass: true, reason: "all rules hold" };
}

export async function runCheck(spec: CheckSpec, opts: RunOpts): Promise<CheckResult> {
  const t0 = Date.now();
  const limit = Math.min(opts.timeoutMs, (spec.timeoutSec ?? Infinity) * 1000);
  const cwd = spec.cwd ? path.resolve(opts.cwd, fill(spec.cwd, opts.vars)) : opts.cwd;
  const env = childEnv(opts.env ?? process.env, Object.fromEntries(Object.entries(spec.env ?? {}).map(([k, v]) => [k, fill(v, opts.vars)])));
  const r = await runCommand(fill(spec.run, opts.vars), { cwd, timeoutMs: limit, env });
  const ms = Date.now() - t0;
  const base = { id: spec.id, exitCode: r.code, ms, stdout: r.stdout, stderr: r.stderr };
  if (r.timedOut) return { ...base, outcome: "fail", reason: `timeout after ${Math.round(limit / 1000)}s`, score: null, tail: tail(r.stdout, r.stderr) };
  const { score, why } = extractScore(spec.score, r, cwd, opts.vars);
  const d = decide(spec.pass, r.code, score);
  let reason = !d.pass && why ? `${d.reason} (${why})` : d.reason;
  if (r.code === 127) reason += " (command not found)";
  return { ...base, outcome: d.pass ? "pass" : "fail", reason, score, ...(d.pass ? {} : { tail: tail(r.stdout, r.stderr) }) };
}
