import type { Tool } from "./types.ts";
import { readTool } from "./read.ts";
import { writeTool } from "./write.ts";
import { editTool } from "./edit.ts";
import { bashTool } from "./bash.ts";
import { globTool, grepTool, lsTool } from "./search.ts";

export const builtinTools: Tool[] = [readTool, writeTool, editTool, bashTool, grepTool, globTool, lsTool];

/** Plan agent (OpenCode/Cline idea): read-only tools only. */
export const readOnlyTools: Tool[] = builtinTools.filter((t) => t.readOnly);

export type { Tool } from "./types.ts";
