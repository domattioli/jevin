// grep, glob and ls without outside binaries, so they work anywhere.
import fs from "node:fs/promises";
import path from "node:path";
import vm from "node:vm";
import { type Tool, type ToolContext, ToolError, str } from "./types.ts";
import { resolvePath } from "./paths.ts";
import { clip } from "./bash.ts";

const SKIP = new Set([".git", "node_modules", ".jevin", "dist", "build", ".venv", "__pycache__"]);
const SKIP_TEXT = [...SKIP].join(", ");
const MAX_FILES = 5000;
const MAX_HITS = 500;
const MAX_HIT_CHARS = 300;
/** Longest time that one tool call may spend in pattern matching. */
const MATCH_MS = 5000;

/** Every file under root. Folders that cannot be read are added to `unread`. */
export async function* walk(root: string, unread: string[] = []): AsyncGenerator<string> {
  const stack = [root];
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      unread.push(dir);
      continue;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) stack.push(p);
      } else if (e.isFile()) {
        yield p;
      }
    }
  }
}

/**
 * Files under root up to the cap. `notes` and `unread` say what is missing: a search must not hide that.
 * Files that the permission rules refuse are left out here, before any pattern is tried, and only counted. A count that
 * depends on the pattern would let the model guess their names.
 */
async function listFiles(root: string, mayUse: ToolContext["mayUse"] = () => true): Promise<{ files: string[]; unread: string[]; notes: string }> {
  const found: string[] = [];
  const closed: string[] = [];
  let notes = "";
  for await (const f of walk(root, closed)) {
    if (found.length === MAX_FILES) {
      notes = CAP_NOTE;
      break;
    }
    found.push(f);
  }
  const files = found.filter(mayUse);
  const unread = closed.filter(mayUse);
  const refused = found.length - files.length + closed.length - unread.length;
  if (refused) notes += `\n[left out because of permission rules: ${refused} files or folders]`;
  return { files, unread, notes };
}

const CAP_NOTE = `\n[stopped after ${MAX_FILES} files; the rest was not searched. Set path to a smaller folder]`;
const unreadNote = (unread: string[]) => (unread.length ? `\n[could not read ${unread.length} files or folders, first ${unread[0]}]` : "");

const slashes = (p: string) => p.split(path.sep).join("/");

const sandbox = vm.createContext({ re: /x/, items: [] as string[] });
const testItems = new vm.Script("items.map((s) => re.test(s))");

/** Tests a pattern on many strings. A pattern can backtrack almost without end and block the whole agent, so vm stops it. */
function matcher(re: RegExp): (items: string[]) => boolean[] {
  let left = MATCH_MS;
  return (items) => {
    const t0 = performance.now();
    sandbox.re = re;
    sandbox.items = items;
    try {
      return testItems.runInContext(sandbox, { timeout: Math.max(1, Math.ceil(left)) }) as boolean[];
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== "ERR_SCRIPT_EXECUTION_TIMEOUT") throw e;
      throw new ToolError(`the pattern took more than ${MATCH_MS} ms; use a simpler pattern (no nested repeats) or a smaller path`);
    } finally {
      left -= performance.now() - t0;
      sandbox.items = [];
    }
  };
}

/** A glob from the model. File paths here never start with "./", "/" or "..", so handle those before matching. */
function modelGlob(glob: string): RegExp {
  const g = glob.replace(/^(\.\/+)+/, "");
  if (/^(\/|\.\.(\/|$))/.test(g)) throw new ToolError(`a glob is relative to path; put the folder in path, not in the glob: ${glob}`);
  return globToRegExp(g);
}

/** Tells the model why a pattern with shell syntax found nothing. */
const literalNote = (glob: string) => (/[[{]/.test(glob) ? "\n[in this glob, [ ] and { } are plain characters; only **, * and ? are special]" : "");

/** Glob to RegExp: ** any folders, * any chars but /, ? one char. */
export function globToRegExp(glob: string): RegExp {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i]!;
    if (c === "*") {
      if (glob[i + 1] === "*") {
        re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
        i += glob[i + 2] === "/" ? 2 : 1;
      } else re += "[^/]*";
    } else if (c === "?") re += "[^/]";
    else re += c.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`);
}

export const globTool: Tool = {
  readOnly: true,
  spec: {
    name: "glob",
    description: `Find files by glob pattern, like src/**/*.ts. Only **, * and ? are special. Skips links and these folders: ${SKIP_TEXT}.`,
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Glob pattern relative to path." },
        path: { type: "string", description: "Folder to search. Default: work folder." },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path") || ".",
  async run(input, ctx) {
    const root = resolvePath(ctx.cwd, str(input, "path") || ".");
    const test = matcher(modelGlob(str(input, "pattern")));
    const stat = await fs.stat(root).catch(() => null);
    if (!stat?.isDirectory()) throw new ToolError(`${stat ? "not a folder" : "no such folder"}: ${root}`);
    const { files, unread, notes } = await listFiles(root, ctx.mayUse);
    const names = files.map((f) => slashes(path.relative(root, f)));
    const ok = test(names);
    const hits = names.filter((_, i) => ok[i]).sort();
    return clip((hits.length ? hits.join("\n") : "no files match" + literalNote(str(input, "pattern"))) + notes + unreadNote(unread));
  },
};

/** Cut a long line and show that it was cut. Half of a surrogate pair is not valid text, so drop it. */
function cutLine(line: string): string {
  return line.length <= MAX_HIT_CHARS ? line : line.slice(0, MAX_HIT_CHARS).replace(/[\uD800-\uDBFF]$/, "") + "…";
}

export const grepTool: Tool = {
  readOnly: true,
  spec: {
    name: "grep",
    description: `Search file contents with a JavaScript regular expression. Returns path:line: text. In a folder, skips links, binary files and these folders: ${SKIP_TEXT}.`,
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression." },
        path: { type: "string", description: "Folder or file. Default: work folder." },
        glob: { type: "string", description: "Only files whose path from the searched folder matches this glob, like **/*.ts. *.ts means the top folder only." },
        ignore_case: { type: "boolean", description: "Case-insensitive." },
      },
      required: ["pattern"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path") || ".",
  async run(input, ctx) {
    let re: RegExp;
    try {
      re = new RegExp(str(input, "pattern"), input.ignore_case === true ? "i" : "");
    } catch (e) {
      throw new ToolError(`bad pattern: ${(e as Error).message}`);
    }
    const root = resolvePath(ctx.cwd, str(input, "path") || ".");
    const only = str(input, "glob") ? matcher(modelGlob(str(input, "glob"))) : null;
    const stat = await fs.stat(root).catch(() => null);
    if (!stat) throw new ToolError(`no such path: ${root}`);
    if (!stat.isFile() && !stat.isDirectory()) throw new ToolError(`not a file or folder: ${root}`);
    let { files, unread, notes } = stat.isFile() ? { files: [root], unread: [], notes: "" } : await listFiles(root, ctx.mayUse);
    if (only && stat.isFile()) {
      // One file has no path from a searched folder. Use its name, or its path from the work folder.
      if (!only([path.basename(root), slashes(path.relative(ctx.cwd, root))]).includes(true)) files = [];
    } else if (only) {
      const ok = only(files.map((f) => slashes(path.relative(root, f))));
      files = files.filter((_, i) => ok[i]);
    }
    const test = matcher(re);
    const hits: string[] = [];
    let searched = 0;
    for (const f of files) {
      if (hits.length > MAX_HITS) {
        notes = `\n[stopped at ${hits.length} hits; other files were not searched. Narrow the pattern, path or glob]` + notes;
        break;
      }
      const rel = slashes(path.relative(ctx.cwd, f));
      const text = await fs.readFile(f, "utf8").catch(() => null);
      if (text === null) {
        unread.push(f);
        continue;
      }
      if (text.includes("\u0000")) continue; // binary
      searched++;
      const lines = text.split(/\r?\n/);
      test(lines).forEach((hit, i) => {
        if (hit) hits.push(`${rel}:${i + 1}: ${cutLine(lines[i]!)}`);
      });
    }
    const none = `no matches (${searched} files searched)` + literalNote(str(input, "glob"));
    return clip((hits.length ? hits.join("\n") : none) + notes + unreadNote(unread));
  },
};

export const lsTool: Tool = {
  readOnly: true,
  spec: {
    name: "ls",
    description: "List a folder. Folders end with /.",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string", description: "Folder. Default: work folder." } },
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path") || ".",
  async run(input, ctx) {
    const dir = resolvePath(ctx.cwd, str(input, "path") || ".");
    try {
      const entries = await fs.readdir(dir, { withFileTypes: true });
      return entries.map((e) => (e.isDirectory() ? e.name + "/" : e.name)).sort().join("\n") || "(empty)";
    } catch (e) {
      throw new ToolError(`cannot list ${dir}: ${(e as Error).message}`);
    }
  },
};
