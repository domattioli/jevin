// Permission policy: rules (OpenCode) + modes (Codex) + Jev risk judge for shell commands.
import type { Tool } from "../tools/types.ts";
import { isInside, resolvePath } from "../tools/paths.ts";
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
  probabilities?: Record<string, number>;
}

export interface PolicyOptions {
  mode: Mode;
  workspace: string;
  rules?: Rule[];
  judge?: Judge;
}

export function patternToRegExp(pattern: string): RegExp {
  const body = pattern.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*");
  return new RegExp(`^${body}$`, "s");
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
  matchRule(tool: string, target: string): Rule | undefined {
    let hit: Rule | undefined;
    for (const r of this.opts.rules ?? []) {
      if (r.tool !== "*" && r.tool !== tool) continue;
      if (r.pattern && !patternToRegExp(r.pattern).test(target)) continue;
      hit = r;
    }
    return hit;
  }

  async decide(tool: Tool, input: Record<string, unknown>, signal?: AbortSignal): Promise<Decision> {
    const name = tool.spec.name;
    const target = tool.target(input);
    const rule = this.matchRule(name, target);
    if (rule) return { action: rule.action, reason: `rule ${rule.tool} ${rule.pattern ?? "*"}`, source: "rule" };

    const { mode, workspace } = this.opts;
    if (tool.readOnly) return { action: "allow", reason: tool.network ? "read-only network tool" : "read-only tool", source: "mode" };
    if (mode === "full") return { action: "allow", reason: "full mode", source: "mode" };
    if (mode === "read-only") return { action: "deny", reason: "read-only mode", source: "mode" };

    // workspace-write
    if (tool.network) return { action: "ask", reason: "writes to an outside service", source: "mode" };
    if (name !== "bash") {
      return isInside(workspace, resolvePath(workspace, target))
        ? { action: "allow", reason: "file inside workspace", source: "mode" }
        : { action: "ask", reason: "file outside workspace", source: "mode" };
    }
    if (isSafeCommand(target)) return { action: "allow", reason: "plain read-only command", source: "safe-list" };
    if (!this.opts.judge) return { action: "ask", reason: "shell command (no judge set)", source: "mode" };
    try {
      const v = await judgeBash(this.opts.judge, target, workspace, signal);
      if (v.action === "allow") return { action: "allow", reason: "judge: no risk found", source: "judge", probabilities: v.probabilities };
      const parts = [];
      if (v.flags.length) parts.push(`risks: ${v.flags.join(", ")}`);
      if (v.unsure.length) parts.push(`not sure: ${v.unsure.join(", ")}`);
      return { action: "ask", reason: `judge: ${parts.join("; ")}`, source: "judge", probabilities: v.probabilities };
    } catch (e) {
      // A failed judge call is no answer. Fall back to asking.
      return { action: "ask", reason: `judge unavailable (${(e as Error).message})`, source: "judge" };
    }
  }
}
