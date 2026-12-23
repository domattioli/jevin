// Load one project config file. Resolve workdir from the file's folder unless the caller overrides it.
import fs from "node:fs";
import path from "node:path";
import { ConfigError, validateProject, type ProjectConfig } from "./schema.ts";

export interface LoadedProject {
  config: ProjectConfig;
  configFile: string;
  configDir: string;
  /** Absolute folder where commands run. */
  workdir: string;
}

export function loadProject(file: string, overrides: { workdir?: string } = {}): LoadedProject {
  const configFile = path.resolve(file);
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(configFile, "utf8"));
  } catch (e) {
    throw new ConfigError([`cannot read ${configFile}: ${(e as Error).message}`]);
  }
  const config = validateProject(raw);
  const configDir = path.dirname(configFile);
  const workdir = path.resolve(overrides.workdir ?? path.resolve(configDir, config.workdir));
  return { config, configFile, configDir, workdir };
}

/** Fill {workdir} {out} {config_dir} in a command or path. Unknown placeholders stay as they are. */
export function fill(text: string, vars: Record<string, string>): string {
  return text.replace(/\{(workdir|out|config_dir)\}/g, (m, k: string) => vars[k] ?? m);
}

/** A path made only of these characters means the same to the shell with or without quotes. */
const PLAIN = /^[\w@%+=:,./-]*$/;

/**
 * Fill placeholders in a shell command. A path with a space or a shell character is quoted for the place it lands in
 * (bare, in "..." or in '...'), so the shell reads it as one word and never runs a part of it.
 */
export function fillCommand(cmd: string, vars: Record<string, string>): string {
  if (Object.values(vars).every((v) => PLAIN.test(v))) return fill(cmd, vars);
  const open: string[] = []; // what the text is inside of, innermost last: ' " ` (
  return cmd.replace(/\{(workdir|out|config_dir)\}|\\(?!\{(?:workdir|out|config_dir)\})[\s\S]|\$\(|["'`()]/g, (m, k?: string) => {
    const inside = open.at(-1);
    if (k !== undefined) {
      const v = vars[k];
      if (v === undefined) return m;
      const single = v.replace(/'/g, "'\\''");
      const text = inside === "'" ? single : inside === '"' ? v.replace(/[\\"$`]/g, "\\$&") : `'${single}'`;
      return open.includes("`") ? text.replace(/[\\`]/g, "\\$&") : text;
    }
    // Nothing but the next quote ends '...', and a backslash before it does not count.
    if (inside === "'") {
      if (m.endsWith("'")) open.pop();
    } else if (m === '"' || m === "`") inside === m ? open.pop() : open.push(m);
    else if (m === "$(") open.push("(");
    else if (inside !== '"') {
      if (m === "'" || m === "(") open.push(m);
      else if (m === ")" && inside === "(") open.pop();
    }
    return m;
  });
}
