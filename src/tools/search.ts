// grep, glob and ls without outside binaries, so they work anywhere.
import fs from "node:fs/promises";
import path from "node:path";
import { type Tool, ToolError, str } from "./types.ts";
import { resolvePath } from "./paths.ts";
import { clip } from "./bash.ts";

const SKIP = new Set([".git", "node_modules", ".jevin", "dist", "build", ".venv", "__pycache__"]);
const MAX_FILES = 5000;

export async function* walk(root: string): AsyncGenerator<string> {
  const stack = [root];
  let n = 0;
  while (stack.length) {
    const dir = stack.pop()!;
    let entries;
    try {
      entries = await fs.readdir(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const e of entries) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (!SKIP.has(e.name)) stack.push(p);
      } else if (e.isFile()) {
        if (++n > MAX_FILES) return;
        yield p;
      }
    }
  }
}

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
    description: "Find files by glob pattern, like src/**/*.ts. Skips .git and node_modules.",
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
    const re = globToRegExp(str(input, "pattern"));
    const hits: string[] = [];
    for await (const f of walk(root)) {
      const rel = path.relative(root, f).split(path.sep).join("/");
      if (re.test(rel)) hits.push(rel);
    }
    return hits.length ? clip(hits.sort().join("\n")) : "no files match";
  },
};

export const grepTool: Tool = {
  readOnly: true,
  spec: {
    name: "grep",
    description: "Search file contents with a JavaScript regular expression. Returns path:line: text.",
    inputSchema: {
      type: "object",
      properties: {
        pattern: { type: "string", description: "Regular expression." },
        path: { type: "string", description: "Folder or file. Default: work folder." },
        glob: { type: "string", description: "Only files matching this glob." },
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
    const only = str(input, "glob") ? globToRegExp(str(input, "glob")) : null;
    const stat = await fs.stat(root).catch(() => null);
    if (!stat) throw new ToolError(`no such path: ${root}`);
    const files = stat.isFile() ? [root] : [];
    if (stat.isDirectory()) for await (const f of walk(root)) files.push(f);
    const hits: string[] = [];
    for (const f of files) {
      const rel = path.relative(ctx.cwd, f).split(path.sep).join("/");
      if (only && !only.test(path.relative(root, f).split(path.sep).join("/"))) continue;
      const text = await fs.readFile(f, "utf8").catch(() => "");
      if (text.includes("\u0000")) continue; // binary
      text.split("\n").forEach((line, i) => {
        if (re.test(line)) hits.push(`${rel}:${i + 1}: ${line.slice(0, 300)}`);
      });
      if (hits.length > 500) break;
    }
    return hits.length ? clip(hits.join("\n")) : "no matches";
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
