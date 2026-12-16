// Exact search/replace edit (Aider's edit format, pi/Claude Code style tool).
import fs from "node:fs/promises";
import { type Tool, ToolError, str } from "./types.ts";
import { resolvePath } from "./paths.ts";

export function applyEdit(text: string, oldText: string, newText: string, replaceAll: boolean): string {
  if (oldText === "") throw new ToolError("old_text is empty; use write to create a file");
  if (oldText === newText) throw new ToolError("old_text and new_text are the same");
  const count = text.split(oldText).length - 1;
  if (count === 0) throw new ToolError("old_text not found; read the file and copy the text exactly");
  if (count > 1 && !replaceAll) throw new ToolError(`old_text found ${count} times; add more context or set replace_all`);
  return replaceAll ? text.split(oldText).join(newText) : text.replace(oldText, () => newText);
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
    let text: string;
    try {
      text = await fs.readFile(file, "utf8");
    } catch (e) {
      throw new ToolError(`cannot read ${file}: ${(e as Error).message}`);
    }
    const next = applyEdit(text, str(input, "old_text"), str(input, "new_text"), input.replace_all === true);
    await fs.writeFile(file, next, "utf8");
    return `edited ${file}`;
  },
};
