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

/** One command on the safe list, with the options that only read. Any other option goes to the judge. */
interface SafeCommand {
  /** Letters allowed in short options such as -la. Digits are always allowed (-20, -n5). */
  short?: string;
  /** Long options, exact names. A name that ends in "=" must carry its value in the same word. */
  long?: string[];
  /** The command has no option that writes, runs a program or reads a list of names from a file. */
  anyOption?: boolean;
  /** The command prints what is inside the files it is given, so secret files and files outside the workspace go to the judge. */
  printsFiles?: boolean;
  /** Check on the words that are not options. Default: any words. */
  args?: (args: string[], options: string[]) => boolean;
}

const none = (args: string[]) => args.length === 0;

const DIFF_SHORT = "pusUwbMCRazSGWBcmqnitgEFP";
const DIFF_LONG = [
  "--stat", "--shortstat", "--numstat", "--dirstat", "--summary", "--compact-summary", "--name-only", "--name-status", "--raw",
  "--cached", "--staged", "--merge-base", "--patch", "--no-patch", "--unified", "--color", "--no-color", "--word-diff", "--color-words",
  "--diff-filter", "--find-renames", "--find-copies", "--no-renames", "--ignore-all-space", "--ignore-space-change", "--ignore-space-at-eol",
  "--ignore-blank-lines", "--ignore-submodules", "--minimal", "--patience", "--histogram", "--diff-algorithm", "--check", "--exit-code",
  "--quiet", "--relative", "--text", "--binary", "--full-index", "--abbrev", "--function-context", "--inter-hunk-context", "--no-prefix",
  "--pickaxe-all", "--pickaxe-regex", "--no-ext-diff", "--no-textconv",
];
const LOG_LONG = [
  ...DIFF_LONG,
  "--oneline", "--graph", "--all", "--branches", "--tags", "--remotes", "--decorate", "--no-decorate", "--author", "--committer", "--since",
  "--until", "--after", "--before", "--grep", "--invert-grep", "--all-match", "--regexp-ignore-case", "--format", "--pretty", "--date",
  "--abbrev-commit", "--no-abbrev-commit", "--merges", "--no-merges", "--first-parent", "--reverse", "--follow", "--max-count", "--skip",
  "--left-right", "--cherry-pick", "--cherry-mark", "--topo-order", "--date-order", "--walk-reflogs", "--full-history",
  "--simplify-by-decoration", "--source", "--parents", "--not", "--cc", "--notes", "--no-notes",
];

/** Plain read-only commands that need no judge call. No shell operators allowed. */
const SAFE_COMMANDS = new Map<string, SafeCommand>([
  ["ls", { anyOption: true }],
  ["echo", { anyOption: true }],
  ["cat", { anyOption: true, printsFiles: true }],
  ["pwd", { short: "LP", args: none }],
  ["whoami", { args: none }],
  ["which", { short: "a" }],
  ["head", { short: "ncqv", long: ["--lines", "--bytes", "--quiet", "--silent", "--verbose"], printsFiles: true }],
  ["tail", { short: "ncqv", long: ["--lines", "--bytes", "--quiet", "--silent", "--verbose"], printsFiles: true }],
  ["wc", { short: "lwcmL", long: ["--lines", "--words", "--bytes", "--chars", "--max-line-length"] }],
  // A word without a leading "+" sets the clock.
  ["date", { short: "uRI", long: ["--utc", "--universal", "--iso-8601", "--rfc-3339", "--rfc-email", "--date="], args: (args) => args.every((a) => a.startsWith("+")) }],
  // Not -o and -R: both write files.
  ["tree", { short: "adlfxLPIqNQpugshDFiASnCvtcUrJ", long: ["--noreport", "--dirsfirst", "--filesfirst", "--du", "--prune", "--gitignore", "--matchdirs", "--ignore-case", "--si", "--inodes", "--filelimit", "--sort", "--timefmt", "--charset"] }],
  ["file", { short: "biILhNkr", long: ["--brief", "--mime", "--mime-type", "--mime-encoding", "--dereference", "--no-dereference", "--keep-going", "--extension"] }],
  ["stat", { short: "cfLtxsrnqFl", long: ["--format", "--printf", "--terse", "--dereference", "--file-system"] }],
  ["du", { short: "shacdkmbxlLHS", long: ["--max-depth", "--summarize", "--human-readable", "--all", "--total", "--apparent-size", "--exclude", "--one-file-system", "--bytes", "--si"] }],
  ["df", { short: "hkmaiTPHl", long: ["--human-readable", "--total", "--type", "--inodes", "--print-type"] }],
  // Not -r: a recursive grep prints .env files too.
  ["grep", {
    short: "nilLcowxvEFPHhsqABCmeaITyb",
    long: ["--line-number", "--ignore-case", "--no-ignore-case", "--files-with-matches", "--files-without-match", "--count", "--only-matching", "--word-regexp", "--line-regexp", "--invert-match", "--extended-regexp", "--fixed-strings", "--basic-regexp", "--perl-regexp", "--with-filename", "--no-filename", "--no-messages", "--quiet", "--silent", "--after-context", "--before-context", "--context", "--max-count", "--regexp", "--text", "--binary-files", "--color", "--colour", "--null"],
    printsFiles: true,
  }],
  // Not --pre and --hostname-bin: both run a program. Not -z: it runs unpackers. Not -u, --hidden and -g: they reach .env files.
  ["rg", {
    short: "inwxvlcoFSsNHhABCmetTUPr0",
    long: ["--ignore-case", "--smart-case", "--case-sensitive", "--line-number", "--no-line-number", "--word-regexp", "--line-regexp", "--invert-match", "--files", "--files-with-matches", "--files-without-match", "--count", "--count-matches", "--only-matching", "--fixed-strings", "--with-filename", "--no-filename", "--no-heading", "--heading", "--after-context", "--before-context", "--context", "--max-count", "--max-depth", "--regexp", "--type", "--type-not", "--type-list", "--multiline", "--pcre2", "--replace", "--color", "--column", "--json", "--stats", "--sort", "--sortr", "--trim", "--vimgrep", "--null", "--quiet"],
    printsFiles: true,
  }],
]);

const SAFE_GIT = new Map<string, SafeCommand>([
  ["status", { short: "sbuvznoalrm", long: ["--short", "--branch", "--porcelain", "--untracked-files", "--ignored", "--long", "--verbose", "--show-stash", "--ahead-behind", "--no-ahead-behind", "--renames", "--no-renames", "--find-renames", "--ignore-submodules", "--column", "--no-column"] }],
  // Not --output (writes a file), not --ext-diff and --textconv (run a program), not --no-index (any file on disk).
  ["diff", { short: DIFF_SHORT, long: DIFF_LONG, printsFiles: true }],
  ["log", { short: DIFF_SHORT, long: LOG_LONG, printsFiles: true }],
  ["show", { short: DIFF_SHORT, long: LOG_LONG, printsFiles: true }],
  // A name creates a branch unless one of these options makes the command a listing.
  ["branch", {
    short: "arv",
    long: ["--all", "--remotes", "--verbose", "--list", "--show-current", "--sort=", "--format=", "--merged", "--no-merged", "--contains", "--no-contains", "--points-at", "--color", "--no-color", "--column", "--no-column", "--abbrev", "--no-abbrev", "--ignore-case"],
    args: (args, options) => none(args) || options.some((o) => /^--(list|(no-)?(merged|contains)|points-at)(=|$)/.test(o)),
  }],
  ["remote", { short: "v", long: ["--verbose"], args: (args, options) => none(args) && options.length > 0 }],
  ["rev-parse", { short: "q", long: ["--show-toplevel", "--show-prefix", "--show-cdup", "--git-dir", "--absolute-git-dir", "--git-common-dir", "--is-inside-work-tree", "--is-inside-git-dir", "--is-bare-repository", "--is-shallow-repository", "--abbrev-ref", "--short", "--verify", "--quiet", "--symbolic", "--symbolic-full-name", "--all", "--branches", "--tags", "--remotes"] }],
]);

const VERSION_COMMAND = /^(node|npm|python3?|git|tsc) --version$/;
const SHELL_OPERATORS = /[;&|<>`$(){}\n\\]|\s-(delete|exec)\b/;

/** Plain characters and closed quotes. Everything else (#, !, [, a stray quote, a control character) is not plain. */
const WORD = /(?:[\p{L}\p{N}_.,:=@%+^~/*?-]|'[^']*'|"[^"]*")+/u;
const PLAIN_COMMAND = new RegExp(`^${WORD.source}(?:[ \\t]+${WORD.source})*$`, "u");
const QUOTED = /'([^']*)'|"([^"]*)"/g;

/** Names of files that usually hold keys or passwords. A match only means "let the judge look". */
const SECRET_NAME = new RegExp(
  [
    String.raw`\.env(rc)?(?![a-z])(?!\.(example|sample|template)$)`,
    String.raw`(^|[/:=])\.(config|git)(/|$)`,
    String.raw`(^|[/:=])\.(ssh|aws|gnupg|kube|docker|azure|netrc|npmrc|yarnrc|pypirc|pgpass|htpasswd|git-credentials|\w+_history)(?![a-z-])`,
    String.raw`(^|[^a-z])id_(rsa|dsa|ecdsa|ed25519)`,
    String.raw`\.(pem|key|p12|pfx|jks|keystore|kdbx|ppk|tfstate)(?![a-z])`,
    String.raw`(^|[^a-z])(secrets?|credentials?|passwords?|passwd|tokens?|private[-_]?keys?|api[-_]?keys?)([^a-z]|$)`,
  ].join("|"),
  "i",
);

function isSafeOption(spec: SafeCommand, option: string): boolean {
  if (spec.anyOption) return true;
  if (!option.startsWith("--")) return [...option.slice(1)].every((ch) => /\d/.test(ch) || (spec.short ?? "").includes(ch));
  const eq = option.indexOf("=");
  const names = eq < 0 ? [option] : [option.slice(0, eq), option.slice(0, eq + 1)];
  return names.some((n) => spec.long?.includes(n));
}

/** True only when the command just reads, with exactly these arguments. Anything unclear is false and goes to the judge. */
export function isSafeCommand(command: string, workspace: string = process.cwd()): boolean {
  // trim() also drops characters that the shell keeps, such as a carriage return.
  if (/[^\S \t\n]/.test(command)) return false;
  const c = command.trim();
  if (SHELL_OPERATORS.test(c) || !PLAIN_COMMAND.test(c)) return false;
  if (VERSION_COMMAND.test(c)) return true;
  const raw = c.match(new RegExp(WORD, "gu")) ?? [];
  // The shell turns ~ at these places into a home folder.
  if (raw.some((w) => /(^|[=:])~/.test(w))) return false;
  const words = raw.map((w) => w.replace(QUOTED, (_, single?: string, double?: string) => single ?? double ?? ""));
  const isGit = words[0] === "git";
  const spec = isGit ? SAFE_GIT.get(words[1] ?? "") : SAFE_COMMANDS.get(words[0] ?? "");
  if (!spec) return false;
  // A wildcard can become an option (a file named --output=x) or a secret file.
  if (/[*?]/.test(c.replace(QUOTED, "")) && !(spec.anyOption && !spec.printsFiles)) return false;

  const rest = words.slice(isGit ? 2 : 1);
  // Options are checked after "--" too: "rg -e -- --pre=x" still reads --pre as an option.
  const options = rest.filter((w) => w.startsWith("-") && w !== "-" && w !== "--");
  const args = rest.filter((w) => !w.startsWith("-"));
  if (!options.every((o) => isSafeOption(spec, o))) return false;
  if (spec.args && !spec.args(args, options)) return false;
  if (!spec.printsFiles) return true;
  return rest.every((w) => {
    const value = w.startsWith("--") ? w.slice(w.indexOf("=") + 1) : w;
    return !SECRET_NAME.test(w) && isInside(workspace, resolvePath(workspace, value));
  });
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
    if (isSafeCommand(target, workspace)) return { action: "allow", reason: "plain read-only command", source: "safe-list" };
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
