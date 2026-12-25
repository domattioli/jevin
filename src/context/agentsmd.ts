// Project instructions (Gemini CLI / Claude Code / AGENTS.md convention):
// global file first, then each folder from the filesystem root down to the work folder.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const CONTEXT_FILES = ["AGENTS.md", "CLAUDE.md"];
const MAX_CHARS = 40_000;

export interface ContextFile {
  path: string;
  text: string;
}

export function findContextFiles(cwd: string, home = os.homedir()): ContextFile[] {
  const found: ContextFile[] = [];
  const tryAdd = (p: string): boolean => {
    try {
      const text = fs.readFileSync(p, "utf8");
      if (!text.trim()) return false;
      const cut = text.length > MAX_CHARS ? `\n[cut: ${text.length} characters, only the first ${MAX_CHARS} are shown]` : "";
      found.push({ path: p, text: text.slice(0, MAX_CHARS) + cut });
      return true;
    } catch {
      return false; // not there
    }
  };
  tryAdd(path.join(home, ".jevin", "AGENTS.md"));
  const dirs: string[] = [];
  let dir = path.resolve(cwd);
  while (true) {
    dirs.unshift(dir);
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  for (const d of dirs) {
    // One file per folder: AGENTS.md wins over CLAUDE.md, unless it is empty or cannot be read.
    CONTEXT_FILES.some((n) => tryAdd(path.join(d, n)));
  }
  return found;
}

export function renderContext(files: ContextFile[]): string {
  return files.map((f) => `<instructions file="${f.path}">\n${f.text}\n</instructions>`).join("\n\n");
}
