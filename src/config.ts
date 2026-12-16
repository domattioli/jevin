// Config: defaults, then ~/.jevin/config.json, then ./.jevin/config.json, then CLI flags.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Mode, Rule } from "./permission/policy.ts";

export interface Config {
  provider: string;
  model?: string;
  mode: Mode;
  rules: Rule[];
  judge: "jev" | "none";
  judgeModel?: string;
  /** Cap on live judge spend, in US dollars. */
  judgeBudgetUsd: number;
}

export const DEFAULTS: Config = {
  provider: "anthropic",
  mode: "workspace-write",
  rules: [],
  judge: "jev",
  judgeBudgetUsd: 10,
};

function readJson(p: string): Partial<Config> {
  try {
    return JSON.parse(fs.readFileSync(p, "utf8"));
  } catch {
    return {};
  }
}

export function loadConfig(cwd: string, flags: Partial<Config> = {}): Config {
  const global = readJson(path.join(os.homedir(), ".jevin", "config.json"));
  const local = readJson(path.join(cwd, ".jevin", "config.json"));
  const rules = [...(global.rules ?? []), ...(local.rules ?? []), ...(flags.rules ?? [])];
  return { ...DEFAULTS, ...global, ...local, ...flags, rules };
}
