// The stop hook, as a function. First version only RECORDS what it would have done: it never blocks a stop.
// scripts/stop-check.ts calls runHook and then exits 0 with empty stdout.
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { Budget, JEV_USD_PER_INPUT_TOKEN } from "../judge/budget.ts";
import { JevDecider, type Decider } from "../patterns/decider.ts";
import {
  decide, insideDirs, isOpenWatch, isUsageLimit, lastAssistantText, parseStopAnswer, prepareMessage, redact, stopRequest, topLabel,
  type Action, type Label, type RedactCounts,
} from "./check.ts";

export const ABORT_MS = 8000;

export interface HookEnv {
  JEVIN_STOP_DIRS?: string;
  JEVIN_REDACT_NAMES?: string;
  /** Folder for log.jsonl. Default: <repo>/.jevin/stop-check. */
  JEVIN_STOP_DATA?: string;
  /** Spend ledger. Default: <repo>/.jevin/budget.json. */
  JEVIN_STOP_LEDGER?: string;
  JEVIN_BUDGET_USD?: string;
  HOME?: string;
}

export interface LogRow {
  at: string;
  session: string;
  action: Action;
  probs?: Record<Label, number>;
  top?: Label;
  usageLimit: boolean;
  openWatch: boolean;
  stopHookActive: boolean;
  redaction?: RedactCounts;
  latencyMs: number;
  inputTokens?: number | null;
  usd?: number | null;
  error?: string;
}

const repoRoot = path.resolve(import.meta.dirname, "..", "..");

/** Open watches: eta-watch records are <root>/.scratch/eta-watch/<id>.json, where root is the folder the watch was opened in.
 *  Look in cwd and each parent up to the listed folder that holds cwd. Read-only. */
export function hasOpenWatch(cwd: string, dirs: string): boolean {
  const tops = dirs.split(":").filter((d) => path.isAbsolute(d)).map((d) => path.resolve(d)).filter((d) => insideDirs(cwd, d));
  const stop = tops.sort((a, b) => b.length - a.length)[0] ?? path.resolve(cwd);
  let dir = path.resolve(cwd);
  for (;;) {
    const watchDir = path.join(dir, ".scratch", "eta-watch");
    let names: string[] = [];
    try {
      names = fs.readdirSync(watchDir).filter((n) => n.endsWith(".json"));
    } catch {
      // no watch folder here
    }
    for (const n of names) {
      try {
        if (isOpenWatch(JSON.parse(fs.readFileSync(path.join(watchDir, n), "utf8")))) return true;
      } catch {
        // unreadable record: skip, as eta_watch.py list does
      }
    }
    if (dir === stop || path.dirname(dir) === dir) return false;
    dir = path.dirname(dir);
  }
}

/** Names to redact: one per line in <data folder>/names.txt, merged with JEVIN_REDACT_NAMES (comma-separated).
 *  Null when names.txt is missing AND the env var is empty: callers must not send anything then. */
export function loadNameList(dataDir: string, envNames: string | undefined): string[] | null {
  const fromEnv = (envNames ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  let fromFile: string[] | null = null;
  try {
    fromFile = fs.readFileSync(path.join(dataDir, "names.txt"), "utf8").split("\n").map((s) => s.trim()).filter(Boolean);
  } catch {
    // missing
  }
  if (fromFile === null && fromEnv.length === 0) return null;
  return [...new Set([...(fromFile ?? []), ...fromEnv])].sort((a, b) => b.length - a.length);
}

export interface HookDeps {
  decider?: Decider;
  now?: () => Date;
}

function appendLog(dataDir: string, row: LogRow): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.appendFileSync(path.join(dataDir, "log.jsonl"), JSON.stringify(row) + "\n");
}

/** Never throws. Writes at most one log row. Prints nothing. */
export async function runHook(stdinText: string, env: HookEnv, deps: HookDeps = {}): Promise<void> {
  const t0 = performance.now();
  const dataDir = env.JEVIN_STOP_DATA || path.join(repoRoot, ".jevin", "stop-check");
  const nameList = loadNameList(dataDir, env.JEVIN_REDACT_NAMES);
  const names = nameList ?? [];
  const base: Pick<LogRow, "at" | "session" | "usageLimit" | "openWatch" | "stopHookActive"> = {
    at: (deps.now?.() ?? new Date()).toISOString(), session: "none", usageLimit: false, openWatch: false, stopHookActive: false,
  };
  let input: { session_id?: unknown; transcript_path?: unknown; cwd?: unknown; stop_hook_active?: unknown; last_assistant_message?: unknown };
  try {
    input = JSON.parse(stdinText);
    if (!input || typeof input !== "object") throw new Error("not an object");
  } catch {
    // Bad input is not tied to a listed folder, so it is not logged. Silence and exit 0.
    return;
  }
  try {
    const cwd = typeof input.cwd === "string" ? input.cwd : undefined;
    if (!insideDirs(cwd, env.JEVIN_STOP_DIRS)) return;
    base.session = crypto.createHash("sha256").update(String(input.session_id ?? "")).digest("hex").slice(0, 16);
    base.stopHookActive = input.stop_hook_active === true;
    try {
      if (nameList === null) throw new Error("no name list");
      let message = typeof input.last_assistant_message === "string" ? input.last_assistant_message : undefined;
      if (!message && typeof input.transcript_path === "string") message = lastAssistantText(fs.readFileSync(input.transcript_path, "utf8"));
      if (!message || !message.trim()) throw new Error("no message to check");

      const usageLimit = isUsageLimit(message);
      const openWatch = !usageLimit && hasOpenWatch(cwd!, env.JEVIN_STOP_DIRS!);
      const prepared = prepareMessage(message, names);
      const row: LogRow = { ...base, usageLimit, openWatch, action: "let_stop", redaction: prepared.counts, latencyMs: 0 };

      // Usage limit and open watch decide without a Jev call.
      if (usageLimit || openWatch) {
        row.action = decide({ usageLimit, openWatch });
      } else {
        const t = performance.now();
        const ctl = new AbortController();
        const timer = setTimeout(() => ctl.abort(), ABORT_MS);
        try {
          const decider =
            deps.decider ??
            new JevDecider({
              budget: new Budget(env.JEVIN_STOP_LEDGER || path.join(repoRoot, ".jevin", "budget.json"), Number(env.JEVIN_BUDGET_USD) || 10),
            });
          const req = stopRequest(prepared.text);
          const timedOut = new Promise<never>((_, reject) => ctl.signal.addEventListener("abort", () => reject(new Error(`timed out after ${ABORT_MS} ms`))));
          const r = await Promise.race([decider.ask(req.state, req.questions, ctl.signal), timedOut]);
          row.probs = parseStopAnswer(r.answers.stop);
          row.top = topLabel(row.probs).label;
          row.inputTokens = r.inputTokens;
          row.usd = r.inputTokens === null ? null : r.inputTokens * JEV_USD_PER_INPUT_TOKEN;
          row.action = decide({ usageLimit, openWatch, probs: row.probs });
        } catch (e) {
          row.error = redact(`${(e as Error).name}: ${(e as Error).message}`.slice(0, 200), names).text;
          row.action = decide({ usageLimit, openWatch });
        } finally {
          clearTimeout(timer);
          row.latencyMs = Math.round(performance.now() - t);
        }
      }
      appendLog(dataDir, row);
    } catch (e) {
      appendLog(dataDir, {
        ...base, action: "let_stop", latencyMs: Math.round(performance.now() - t0), error: (e as Error).message === "no name list" ? "no name list" : redact(`${(e as Error).name}: ${(e as Error).message}`.slice(0, 200), names).text,
      });
    }
  } catch {
    // Even logging failed. The stop still happens.
  }
}
