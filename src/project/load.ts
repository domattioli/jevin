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
