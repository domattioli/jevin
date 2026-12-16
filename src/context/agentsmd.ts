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
  const tryAdd = (p: string) => {
    try {
      const text = fs.readFileSync(p, "utf8");
      if (text.trim()) found.push({ path: p, text: text.slice(0, MAX_CHARS) });
    } catch {
      // not there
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
    // One file per folder: AGENTS.md wins over CLAUDE.md.
    const name = CONTEXT_FILES.find((n) => fs.existsSync(path.join(d, n)));
    if (name) tryAdd(path.join(d, name));
  }
  return found;
}

export function renderContext(files: ContextFile[]): string {
  return files.map((f) => `<instructions file="${f.path}">\n${f.text}\n</instructions>`).join("\n\n");
}
