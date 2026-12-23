// Exact search/replace edit (Aider's edit format, pi/Claude Code style tool).
import { isUtf8 } from "node:buffer";
import fs from "node:fs/promises";
import { type Tool, ToolError, str } from "./types.ts";
import { resolvePath } from "./paths.ts";

export function applyEdit(text: string, oldText: string, newText: string, replaceAll: boolean): string {
  if (oldText === "") throw new ToolError("old_text is empty; use write to create a file");
  if (oldText === newText) throw new ToolError("old_text and new_text are the same");
  const count = text.split(oldText).length - 1;
  if (count === 0) throw new ToolError("old_text not found; read the file and copy the text exactly");
  // Two matches can overlap ("}\n}\n" in "}\n}\n}\n"). split counts them as one.
  const unique = text.indexOf(oldText) === text.lastIndexOf(oldText);
  if (!unique && !replaceAll) throw new ToolError(`old_text found ${Math.max(2, count)} times; add more context or set replace_all`);
  return replaceAll ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
}

/** In a file with only CRLF line ends, plain \n in the model's text means that line end. Text with \r is used as it is. */
function matchLineEnds(text: string, oldText: string, newText: string): [string, string] {
  const crlfOnly = text.includes("\r\n") && !/(^|[^\r])\n/.test(text);
  if (!crlfOnly || oldText.includes("\r") || newText.includes("\r")) return [oldText, newText];
  return [oldText.replaceAll("\n", "\r\n"), newText.replaceAll("\n", "\r\n")];
}

export const editTool: Tool = {
  readOnly: false,
  spec: {
    name: "edit",
    description: "Replace exact text in a file. old_text must match once unless replace_all is true.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path." },
        old_text: { type: "string", description: "Exact text to find." },
        new_text: { type: "string", description: "Replacement text." },
        replace_all: { type: "boolean", description: "Replace every match." },
      },
      required: ["path", "old_text", "new_text"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path"),
  async run(input, ctx) {
    const file = resolvePath(ctx.cwd, str(input, "path"));
    let raw: Buffer;
    try {
      // A pipe or a device can block forever or never end.
      if (!(await fs.stat(file)).isFile()) throw new Error("not a regular file");
      raw = await fs.readFile(file);
    } catch (e) {
      throw new ToolError(`cannot read ${file}: ${(e as Error).message}`);
    }
    // Decoding other bytes as UTF-8 loses them, and the write would put that loss in the file.
    if (!isUtf8(raw)) throw new ToolError(`cannot edit ${file}: it is not UTF-8 text, and an edit would damage it`);
    const text = raw.toString("utf8");
    const [oldText, newText] = matchLineEnds(text, str(input, "old_text"), str(input, "new_text"));
    const next = applyEdit(text, oldText, newText, input.replace_all === true);
    try {
      await fs.writeFile(file, next, "utf8");
    } catch (e) {
      throw new ToolError(`cannot write ${file}: ${(e as Error).message}`);
    }
    return `edited ${file}`;
  },
};
