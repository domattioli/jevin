// Config: defaults, then ~/.jevin/config.json, then ./.jevin/config.json, then CLI flags.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Action, Mode, Rule } from "./permission/policy.ts";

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

const MODES: Mode[] = ["read-only", "workspace-write", "full"];
const ACTIONS: Action[] = ["allow", "ask", "deny"];

type Checks = Map<string, { ok: (v: unknown) => boolean; want: string }>;
const text = { ok: (v: unknown) => typeof v === "string", want: "text" };
const filledText = { ok: (v: unknown) => typeof v === "string" && v !== "", want: "text that is not empty" };
const oneOf = (values: string[]) => ({ ok: (v: unknown) => typeof v === "string" && values.includes(v), want: `one of ${values.join(", ")}` });

const SETTINGS: Checks = new Map([
  ["$schema", text],
  ["provider", text],
  ["model", text],
  ["mode", oneOf(MODES)],
  ["rules", { ok: Array.isArray, want: "a list" }],
  ["judge", oneOf(["jev", "none"])],
  ["judgeModel", text],
  ["judgeBudgetUsd", { ok: (v: unknown) => typeof v === "number" && Number.isFinite(v) && v >= 0, want: "a number, 0 or more" }],
]);
const RULE: Checks = new Map([
  ["tool", filledText],
  ["pattern", filledText],
  ["action", oneOf(ACTIONS)],
]);

/** Every problem in one set of settings. A bad or misspelled setting could be a deny rule or the spend cap, so none is skipped. */
function problems(o: unknown, checks: Checks, where: string, required: string[] = []): string[] {
  if (typeof o !== "object" || o === null || Array.isArray(o)) return [`${where} must be an object`];
  const out = required.filter((k) => !Object.hasOwn(o, k)).map((k) => `${where} has no "${k}"`);
  for (const [key, value] of Object.entries(o)) {
    const check = checks.get(key);
    if (!check) out.push(`${where} has an unknown setting "${key}"`);
    else if (!check.ok(value)) out.push(`${where}: "${key}" must be ${check.want}`);
  }
  return out;
}

function validated(o: unknown, where: string): Partial<Config> {
  const out = problems(o, SETTINGS, where);
  const rules = (o as Partial<Config> | null)?.rules;
  if (Array.isArray(rules)) rules.forEach((r, i) => out.push(...problems(r, RULE, `${where} rule ${i + 1}`, ["tool", "action"])));
  if (out.length) throw new Error(`bad jevin config:\n${out.map((l) => `- ${l}`).join("\n")}`);
  return o as Partial<Config>;
}

/** A missing file is an empty config. A file that is there but cannot be used is an error: its deny rules must not vanish. */
function readJson(p: string): Partial<Config> {
  let raw: string;
  try {
    raw = fs.readFileSync(p, "utf8");
  } catch (e) {
    const code = (e as NodeJS.ErrnoException).code;
    // A link whose target is gone also reads as ENOENT, but the config was there.
    const isBrokenLink = (f: string) => !fs.existsSync(f) && fs.lstatSync(f, { throwIfNoEntry: false }) !== undefined;
    if (code === "ENOENT" && !isBrokenLink(p) && !isBrokenLink(path.dirname(p))) return {};
    throw new Error(`cannot read ${p}: ${code}`);
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (e) {
    // The parser's own message can quote the file, so keep only the position.
    const at = /line \d+ column \d+/.exec((e as Error).message)?.[0];
    throw new Error(`${p} is not valid JSON${at ? ` (${at})` : ""}`);
  }
  return validated(parsed, p);
}

export function loadConfig(cwd: string, flags: Partial<Config> = {}): Config {
  const global = readJson(path.join(os.homedir(), ".jevin", "config.json"));
  const local = readJson(path.join(cwd, ".jevin", "config.json"));
  validated(flags, "command line");
  const rules = [...(global.rules ?? []), ...(local.rules ?? []), ...(flags.rules ?? [])];
  return { ...DEFAULTS, ...global, ...local, ...flags, rules };
}
