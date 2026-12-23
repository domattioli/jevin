// Permission policy: rules (OpenCode) + modes (Codex) + Jev risk judge for shell commands.
import fs from "node:fs";
import path from "node:path";
import type { Tool } from "../tools/types.ts";
import { isInside, realPath, resolvePath } from "../tools/paths.ts";
import type { Judge } from "../judge/types.ts";
import { judgeBash } from "../judge/bash-risk.ts";

export type Mode = "read-only" | "workspace-write" | "full";
export type Action = "allow" | "ask" | "deny";

export interface Rule {
  /** Tool name, or "*". */
  tool: string;
  /** Pattern on the tool's target (path or command). "*" matches any text. Default: any. */
  pattern?: string;
  action: Action;
}

export interface Decision {
  action: Action;
  reason: string;
  source: "rule" | "mode" | "safe-list" | "judge";
  /** The rule that decided, when source is "rule". */
  rule?: Rule;
  probabilities?: Record<string, number>;
}

export interface PolicyOptions {
  mode: Mode;
  workspace: string;
  rules?: Rule[];
  judge?: Judge;
}

const escape = (s: string) => s.replace(/[*.+?^${}()|[\]\\]/g, "\\$&");

/** `base` is plain text in front of the pattern: a "*" in it is only a star. */
export function patternToRegExp(pattern: string, base = ""): RegExp {
  return new RegExp(`^${escape(base)}${pattern.split("*").map(escape).join(".*")}$`, "s");
}

/** Plain read-only commands that need no judge call. No shell operators allowed. */
const SAFE_COMMANDS = [
  /^(ls|pwd|cat|head|tail|wc|echo|which|whoami|date|tree|file|stat|du|df)(\s|$)/,
  /^git (status|diff|log|show|branch|remote -v|rev-parse)(\s|$)/,
  /^(rg|grep)\s/,
  /^(node|npm|python3?|git|tsc) --version$/,
];
const SHELL_OPERATORS = /[;&|<>`$(){}\n\\]|\s-(delete|exec)\b/;

export function isSafeCommand(command: string): boolean {
  const c = command.trim();
  if (SHELL_OPERATORS.test(c)) return false;
  return SAFE_COMMANDS.some((re) => re.test(c));
}

export class Policy {
  readonly opts: PolicyOptions;

  constructor(opts: PolicyOptions) {
    this.opts = opts;
  }

  /** Last matching rule wins, so later, more specific rules override earlier ones. */
  matchRule(tool: string, target: string, isPath = false): Rule | undefined {
    const covers = isPath ? pathMatcher(this.opts.workspace, target) : textMatcher(target);
    let hit: Rule | undefined;
    for (const r of this.opts.rules ?? []) {
      if (r.tool !== "*" && r.tool !== tool) continue;
      if (r.pattern && !covers(r.pattern, r.action)) continue;
      hit = r;
    }
    return hit;
  }

  /**
   * The rules for files that a tool finds by itself in a folder. `call` is the decision on the call, which runs.
   * So an "ask" rule that decided the call has its yes, for all files it covers. Nobody was asked about any other.
   */
  fileCheck(tool: Tool, call: Decision): (file: string) => boolean {
    const name = tool.spec.name;
    const canStop = (this.opts.rules ?? []).some((r) => (r.tool === "*" || r.tool === name) && r.action !== "allow");
    if (!canStop) return () => true;
    return (file) => {
      const rule = this.matchRule(name, path.relative(this.opts.workspace, file) || ".", true);
      return !rule || rule.action === "allow" || (rule.action === "ask" && rule === call.rule);
    };
  }

  async decide(tool: Tool, input: Record<string, unknown>, signal?: AbortSignal): Promise<Decision> {
    const name = tool.spec.name;
    const target = tool.target(input);
    const rule = this.matchRule(name, target, name !== "bash" && !tool.network);
    if (rule) {
      const reason = `rule ${rule.tool} ${rule.pattern ?? "*"}`;
      // The caller runs anything that is not "ask" or "deny", so a misspelled action must not get through.
      if (!["allow", "ask", "deny"].includes(rule.action)) return { action: "deny", reason: `${reason} has the unknown action "${rule.action}"`, source: "rule", rule };
      return { action: rule.action, reason, source: "rule", rule };
    }

    const { mode, workspace } = this.opts;
    if (tool.readOnly) return { action: "allow", reason: tool.network ? "read-only network tool" : "read-only tool", source: "mode" };
    if (mode === "full") return { action: "allow", reason: "full mode", source: "mode" };
    if (mode === "read-only") return { action: "deny", reason: "read-only mode", source: "mode" };
    if (mode !== "workspace-write") return { action: "deny", reason: `unknown mode "${mode as string}"`, source: "mode" };

    // workspace-write
    if (tool.network) return { action: "ask", reason: "writes to an outside service", source: "mode" };
    if (name !== "bash") {
      const file = resolvePath(workspace, target);
      if (!isInside(workspace, file)) return { action: "ask", reason: "file outside workspace", source: "mode" };
      if (isGuarded(workspace, file)) return { action: "ask", reason: "file holds settings of jevin or git", source: "mode" };
      return { action: "allow", reason: "file inside workspace", source: "mode" };
    }
    if (isSafeCommand(target)) return { action: "allow", reason: "plain read-only command", source: "safe-list" };
    if (!this.opts.judge) return { action: "ask", reason: "shell command (no judge set)", source: "mode" };
    if (GUARDED_IN_COMMAND.test(target)) return { action: "ask", reason: "command names settings of jevin or git", source: "mode" };
    try {
      const v = await judgeBash(this.opts.judge, target, workspace, signal);
      if (v.action === "allow") return { action: "allow", reason: "judge: no risk found", source: "judge", probabilities: v.probabilities };
      const parts = [];
      if (v.flags.length) parts.push(`risks: ${v.flags.join(", ")}`);
      if (v.unsure.length) parts.push(`not sure: ${v.unsure.join(", ")}`);
      return { action: "ask", reason: `judge: ${parts.join("; ")}`, source: "judge", probabilities: v.probabilities };
    } catch (e) {
      // The user stopped the turn: do not open a prompt for a call that will not run.
      if (signal?.aborted) return { action: "deny", reason: "stopped before the judge answered", source: "judge" };
      // A failed judge call is no answer. Fall back to asking.
      return { action: "ask", reason: `judge unavailable (${(e as Error).message})`, source: "judge" };
    }
  }
}

/**
 * Says whether a rule pattern covers the target of a call.
 * A call can spell one target in many ways, so "deny" and "ask" rules match when any spelling does.
 * An "allow" rule must match what the call really touches.
 */
type Matcher = (pattern: string, action: Action) => boolean;

/** Commands, URLs, search text. */
function textMatcher(target: string): Matcher {
  const exact = [target, target.trim()];
  const wide = [...exact, target.trim().replace(/\s+/g, " ")];
  if (URL.canParse(target)) {
    // One page, many spellings: HTTPS://Host:443/a, https://user@host/a, https://host./a
    const url = new URL(target);
    url.username = url.password = "";
    url.hostname = url.hostname.replace(/\.$/, "");
    wide.push(url.href);
  }
  return (pattern, action) => (action === "allow" ? exact : wide).some((t) => patternToRegExp(pattern).test(t));
}

/** Files and folders. Relative patterns start at the workspace. */
function pathMatcher(workspace: string, target: string): Matcher {
  const follow = (p: string) => {
    try {
      return realPath(p);
    } catch {
      return undefined;
    }
  };
  const root = follow(workspace) ?? workspace;
  const written = resolvePath(workspace, target);
  const real = follow(written);
  // "secrets/*" also covers a listing or search of the folder "secrets", so a folder counts with a "/" at its end too.
  const isFolder = real !== undefined && (fs.lstatSync(real, { throwIfNoEntry: false })?.isDirectory() ?? false);
  const forms = (files: string[]) => (isFolder ? files.flatMap((f) => [f, f + path.sep]) : files);
  const isUnder = (dir: string, p: string) => p === dir || p.startsWith(dir.endsWith(path.sep) ? dir : dir + path.sep);
  // The usual file systems of macOS and Windows treat Secrets/a and secrets/a as one file.
  const oneCase = process.platform === "darwin" || process.platform === "win32";
  const fold = (s: string) => (oneCase ? s.normalize("NFC").toLowerCase() : s);

  /** `files`: absolute paths of the target. `same`: how to compare names. */
  const covers = (pattern: string, files: string[], bases: (dir: string) => string[], same: (s: string) => string): boolean => {
    if (pattern.startsWith("*")) {
      const re = patternToRegExp(same(pattern));
      return files.some((f) => {
        const top = isUnder(root, f) ? root : workspace;
        if (re.test(same(path.relative(top, f) || "."))) return true;
        // "*secret*" must not cover every file only because the workspace is /home/me/secret-project.
        const useAbsolute = !isUnder(top, f) || /^\*+\//.test(pattern) || !re.test(same(top + path.sep));
        return useAbsolute && re.test(same(f));
      });
    }
    // Split at the last "/" before the first "*": a plain folder, then the part with wildcards.
    const star = pattern.indexOf("*");
    const cut = star < 0 ? pattern.length : pattern.lastIndexOf("/", star) + 1;
    const dir = pattern.slice(0, cut);
    return bases(resolvePath(workspace, dir)).some((base) => {
      const slash = (star >= 0 || dir.endsWith("/")) && !base.endsWith(path.sep) ? path.sep : "";
      const re = patternToRegExp(same(pattern.slice(cut)), same(base + slash));
      return files.some((f) => re.test(same(f)));
    });
  };

  return (pattern, action) => {
    if (action === "allow") {
      if (real === undefined) return false;
      // A symlink must not carry an allow rule for a workspace folder to a place outside the workspace.
      const entersWorkspace = (dir: string): boolean => isUnder(root, follow(dir) ?? "") || (path.dirname(dir) !== dir && entersWorkspace(path.dirname(dir)));
      const bases = (dir: string) => {
        const to = follow(dir);
        return to === undefined || (!isUnder(root, to) && entersWorkspace(dir)) ? [] : [to];
      };
      return covers(pattern, forms([real]), bases, (s) => s);
    }
    if (patternToRegExp(fold(pattern)).test(fold(target))) return true;
    return covers(pattern, forms(real === undefined ? [written] : [written, real]), (dir) => [dir, follow(dir) ?? dir], fold);
  };
}

/**
 * Files that decide what runs without a question: jevin's rules, mode and spend ledger, and git's settings and hooks
 * (git runs programs named in .git/config, even for `git status`).
 */
function isGuarded(workspace: string, file: string): boolean {
  const rel = path.relative(realPath(workspace), realPath(file));
  const names = [...path.relative(workspace, file).split(path.sep), ...rel.split(path.sep)].map((n) => n.toLowerCase());
  if (names.includes(".jevin") || names.includes(".git")) return true;
  // HEAD at the top turns the workspace itself into a git folder, and git then obeys the file "config" next to it.
  if (rel.toLowerCase() === "head") return true;
  // The same files under another name, when the usual name is a symlink.
  return [".jevin", ".jevin/config.json", ".jevin/budget.json", ".git", ".git/config", ".git/hooks"].some((g) => isInside(path.join(workspace, g), file));
}

/** The same files named in a shell command. The judge has no question about them. */
const GUARDED_IN_COMMAND = /\.jevin\b|\.git\/+(config|hooks)\b/i;
