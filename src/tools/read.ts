import fs from "node:fs/promises";
import { type Tool, ToolError, str, num } from "./types.ts";
import { resolvePath } from "./paths.ts";

const MAX_LINES = 2000;
const MAX_LINE_CHARS = 2000;

export const readTool: Tool = {
  readOnly: true,
  spec: {
    name: "read",
    description: "Read a text file. Returns lines with line numbers. Use offset and limit for big files.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path, relative to the work folder or absolute." },
        offset: { type: "integer", description: "First line to read, from 1." },
        limit: { type: "integer", description: "Number of lines to read." },
      },
      required: ["path"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path"),
  async run(input, ctx) {
    const file = resolvePath(ctx.cwd, str(input, "path"));
    const start = Math.max(1, num(input, "offset") ?? 1);
    const limit = Math.min(MAX_LINES, num(input, "limit") ?? MAX_LINES);
    if (limit < 1) throw new ToolError("limit must be 1 or more");
    let text: string;
    try {
      // A pipe or a device can block forever or never end.
      const stat = await fs.stat(file);
      if (!stat.isFile()) throw new Error(stat.isDirectory() ? "it is a folder; use ls" : "not a regular file");
      text = await fs.readFile(file, "utf8");
    } catch (e) {
      throw new ToolError(`cannot read ${file}: ${(e as Error).message}`);
    }
    const lines = text.split("\n");
    // The newline that ends the last line does not start another line.
    if (lines.length > 1 && lines.at(-1) === "") lines.pop();
    if (start > lines.length) throw new ToolError(`offset ${start} is past the end; ${file} has ${lines.length} lines`);
    const slice = lines.slice(start - 1, start - 1 + limit);
    // Half of a surrogate pair is not valid text, so a cut line drops it.
    const cut = (l: string) => l.slice(0, MAX_LINE_CHARS).replace(/[\uD800-\uDBFF]$/, "") + "…";
    const out = slice.map((l, i) => `${String(start + i).padStart(6)}\t${l.length > MAX_LINE_CHARS ? cut(l) : l}`);
    const more = start - 1 + limit < lines.length ? `\n[${lines.length - (start - 1 + limit)} more lines; use offset]` : "";
    return out.join("\n") + more;
  },
};
