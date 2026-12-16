import fs from "node:fs/promises";
import path from "node:path";
import { type Tool, ToolError, str } from "./types.ts";
import { resolvePath } from "./paths.ts";

export const writeTool: Tool = {
  readOnly: false,
  spec: {
    name: "write",
    description: "Create or overwrite a file with the given content. Makes parent folders.",
    inputSchema: {
      type: "object",
      properties: {
        path: { type: "string", description: "File path." },
        content: { type: "string", description: "Full file content." },
      },
      required: ["path", "content"],
      additionalProperties: false,
    },
  },
  target: (input) => str(input, "path"),
  async run(input, ctx) {
    const file = resolvePath(ctx.cwd, str(input, "path"));
    try {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file, str(input, "content"), "utf8");
    } catch (e) {
      throw new ToolError(`cannot write ${file}: ${(e as Error).message}`);
    }
    return `wrote ${str(input, "content").length} chars to ${file}`;
  },
};
