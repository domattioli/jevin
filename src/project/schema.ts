// Project config: one JSON file per project. Checks (code decides), gates (narrow Jev yes/no), budget, plot.
// The core never knows what a project is about. All project facts live in this file.

export type ScoreSpec =
  | { from: "exit" }
  | { from: "json-file"; file: string; path: string }
  | { from: "stdout-json"; path: string }
  | { from: "stdout-regex"; regex: string };

/** Code decides pass/fail. Every rule that is set must hold. */
export interface PassRule {
  exit?: number;
  min?: number;
  max?: number;
}

export interface CheckSpec {
  id: string;
  /** Shell command. Placeholders: {workdir} {out} {config_dir}. */
  run: string;
  pass: PassRule;
  score?: ScoreSpec;
  timeoutSec?: number;
  /** Subfolder of workdir to run in. */
  cwd?: string;
  /** Extra environment variables. Secrets in jevin's own env (API keys, tokens) are never passed on. */
  env?: Record<string, string>;
  enabled?: boolean;
  note?: string;
}

/** Where a gate's state value comes from. A plain string is used as is. */
export type StateSource = string | { file: string } | { check: string; stream?: "stdout" | "stderr" };

export interface Criteria {
  true?: string;
  false?: string;
}

export interface GateControl {
  id: string;
  /** State values to replace for this control. Other values stay as in the gate. */
  state: Record<string, StateSource>;
  /** The right answer for this input. */
  expect: "yes" | "no";
  note?: string;
}

export interface GateSpec {
  id: string;
  /** One narrow yes/no question about the state. Never "will this work?". */
  question: string;
  /** The same question with opposite framing. Its answer must be the opposite, or the gate is unusable. */
  flip: string;
  /** The answer that counts as a pass. Default yes. */
  expect?: "yes" | "no";
  criteria?: Criteria;
  flipCriteria?: Criteria;
  state: Record<string, StateSource>;
  /** Known-answer runs of the same question. Each replaces some state values. All must answer right, or the gate is unusable. */
  controls?: GateControl[];
  /** Checks that must run first, for example one that writes a file into {out}. State that names a check adds it too. */
  needs?: string[];
  /** Cut each state value to this many characters, to bound spend. Default 20000. */
  maxChars?: number;
  enabled?: boolean;
  note?: string;
}

export interface BudgetSpec {
  /** Wall-clock limit for one experiment run, all checks and gates. */
  maxSeconds: number;
  /** Jev spend limit for one experiment run, in US dollars. The global ledger cap still holds. */
  maxUsd: number;
}

export interface PlotSpec {
  /** "first" = first run in history. "label:<name>" = newest run with that label. Default: label baseline, else first. */
  baseline?: string;
  title?: string;
}

export interface ProjectConfig {
  name: string;
  /** Folder where commands run. Relative paths resolve from the config file's folder. */
  workdir: string;
  checks: CheckSpec[];
  gates: GateSpec[];
  budget: BudgetSpec;
  plot: PlotSpec;
  description?: string;
}

export class ConfigError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`project config has ${problems.length} problem(s):\n- ${problems.join("\n- ")}`);
    this.problems = problems;
  }
}

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/;
const BROAD = /\b(will (this|it) work|is (this|it) (good|correct|right)|should (we|i) ship)\b/i;

const TOP_KEYS = ["$schema", "name", "description", "workdir", "checks", "gates", "budget", "plot"];
const CHECK_KEYS = ["id", "run", "pass", "score", "timeoutSec", "cwd", "env", "enabled", "note"];
const GATE_KEYS = ["id", "question", "flip", "expect", "criteria", "flipCriteria", "state", "controls", "needs", "maxChars", "enabled", "note"];
const BUDGET_KEYS = ["maxSeconds", "maxUsd"];
const PLOT_KEYS = ["baseline", "title"];
const SCORE_KEYS: Record<string, string[]> = { exit: ["from"], "json-file": ["from", "file", "path"], "stdout-json": ["from", "path"], "stdout-regex": ["from", "regex"] };

/** Unknown keys are almost always typos ("timeout" for "timeoutSec"). Refuse them. */
function unknownKeys(obj: Record<string, unknown>, allowed: string[], where: string, out: string[]): void {
  for (const k of Object.keys(obj)) if (!allowed.includes(k)) out.push(`${where}${where ? "." : ""}${k} is not a known key (known: ${allowed.join(", ")})`);
}

function isObj(v: unknown): v is Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v);
}

/** A number JSON can hold. JSON.parse turns 1e999 into Infinity, which would switch a limit off. */
function isNum(v: unknown): v is number {
  return typeof v === "number" && Number.isFinite(v);
}

/** `"enabled": "false"` is a string, and code that asks `=== false` would run the item and spend on it. */
function checkEnabled(v: unknown, where: string, out: string[]): void {
  if (v !== undefined && typeof v !== "boolean") out.push(`${where}.enabled must be true or false, without quotes`);
}

function checkCriteria(c: unknown, where: string, out: string[]): void {
  if (c === undefined) return;
  if (!isObj(c)) return void out.push(`${where} must be an object with true and false`);
  unknownKeys(c, ["true", "false"], where, out);
  for (const k of ["true", "false"]) if (c[k] !== undefined && typeof c[k] !== "string") out.push(`${where}.${k} must be text`);
}

function checkPass(p: unknown, where: string, out: string[]): void {
  if (!isObj(p)) return void out.push(`${where}.pass must be an object`);
  const keys = Object.keys(p);
  if (keys.length === 0) out.push(`${where}.pass needs at least one of exit, min, max`);
  for (const k of keys) {
    if (!["exit", "min", "max"].includes(k)) out.push(`${where}.pass.${k} is not a known rule`);
    else if (typeof p[k] !== "number" || !Number.isFinite(p[k])) out.push(`${where}.pass.${k} must be a number`);
  }
}

function checkScore(s: unknown, where: string, out: string[]): void {
  if (s === undefined) return;
  if (!isObj(s)) return void out.push(`${where}.score must be an object`);
  if (typeof s.from === "string" && Object.hasOwn(SCORE_KEYS, s.from)) unknownKeys(s, SCORE_KEYS[s.from], `${where}.score`, out);
  switch (s.from) {
    case "exit":
      return;
    case "json-file":
      if (typeof s.file !== "string" || !s.file) out.push(`${where}.score.file is required`);
      if (typeof s.path !== "string") out.push(`${where}.score.path is required`);
      return;
    case "stdout-json":
      if (typeof s.path !== "string") out.push(`${where}.score.path is required`);
      return;
    case "stdout-regex":
      if (typeof s.regex !== "string") return void out.push(`${where}.score.regex is required`);
      try {
        new RegExp(s.regex);
      } catch {
        out.push(`${where}.score.regex is not a valid regular expression`);
      }
      return;
    default:
      out.push(`${where}.score.from must be exit, json-file, stdout-json or stdout-regex`);
  }
}

function checkState(st: unknown, where: string, checkIds: Set<string>, off: Set<string>, out: string[]): void {
  if (!isObj(st) || Object.keys(st).length === 0) return void out.push(`${where}.state needs at least one value`);
  for (const [k, v] of Object.entries(st)) {
    if (typeof v === "string") continue;
    if (isObj(v) && typeof v.file === "string") {
      unknownKeys(v, ["file"], `${where}.state.${k}`, out);
      continue;
    }
    if (isObj(v) && typeof v.check === "string") {
      unknownKeys(v, ["check", "stream"], `${where}.state.${k}`, out);
      if (!checkIds.has(v.check)) out.push(`${where}.state.${k} names unknown check "${v.check}"`);
      else if (off.has(v.check)) out.push(`${where}.state.${k} names check "${v.check}", which is not enabled`);
      if (v.stream !== undefined && v.stream !== "stdout" && v.stream !== "stderr") out.push(`${where}.state.${k}.stream must be stdout or stderr`);
      continue;
    }
    out.push(`${where}.state.${k} must be a string, {file} or {check}`);
  }
}

/** Validate raw JSON. Returns a typed config with defaults, or throws ConfigError with every problem found. */
export function validateProject(raw: unknown): ProjectConfig {
  const out: string[] = [];
  if (!isObj(raw)) throw new ConfigError(["config must be a JSON object"]);
  unknownKeys(raw, TOP_KEYS, "", out);
  if (typeof raw.name !== "string" || !ID.test(raw.name)) out.push("name must be lower-case letters, digits, . _ or -");
  if (typeof raw.workdir !== "string" || !raw.workdir) out.push("workdir is required");
  const checks = Array.isArray(raw.checks) ? raw.checks : (out.push("checks must be a list"), []);
  const gates = raw.gates === undefined ? [] : Array.isArray(raw.gates) ? raw.gates : (out.push("gates must be a list"), []);
  const ids = new Set<string>();
  const checkIds = new Set<string>();
  const offIds = new Set<string>();
  checks.forEach((c: unknown, i: number) => {
    const where = `checks[${i}]`;
    if (!isObj(c)) return void out.push(`${where} must be an object`);
    unknownKeys(c, CHECK_KEYS, where, out);
    if (typeof c.id !== "string" || !ID.test(c.id)) out.push(`${where}.id must be lower-case letters, digits, . _ or -`);
    else if (ids.has(c.id)) out.push(`${where}.id "${c.id}" is used twice`);
    else {
      ids.add(c.id);
      checkIds.add(c.id);
      if (c.enabled === false) offIds.add(c.id);
    }
    checkEnabled(c.enabled, where, out);
    if (typeof c.run !== "string" || !c.run.trim()) out.push(`${where}.run is required`);
    checkPass(c.pass, where, out);
    checkScore(c.score, where, out);
    if (isObj(c.pass) && (c.pass.min !== undefined || c.pass.max !== undefined) && (c.score === undefined || (isObj(c.score) && c.score.from === "exit")))
      out.push(`${where}.pass has min/max but no score source`);
    if (c.timeoutSec !== undefined && (!isNum(c.timeoutSec) || c.timeoutSec <= 0)) out.push(`${where}.timeoutSec must be a positive number`);
    if (c.cwd !== undefined && (typeof c.cwd !== "string" || !c.cwd)) out.push(`${where}.cwd must be a folder path`);
    if (c.env !== undefined && (!isObj(c.env) || Object.values(c.env).some((v) => typeof v !== "string"))) out.push(`${where}.env must map names to strings`);
  });
  gates.forEach((g: unknown, i: number) => {
    const where = `gates[${i}]`;
    if (!isObj(g)) return void out.push(`${where} must be an object`);
    unknownKeys(g, GATE_KEYS, where, out);
    if (typeof g.id !== "string" || !ID.test(g.id)) out.push(`${where}.id must be lower-case letters, digits, . _ or -`);
    else if (ids.has(g.id)) out.push(`${where}.id "${g.id}" is used twice`);
    else ids.add(g.id);
    for (const k of ["question", "flip"] as const) {
      if (typeof g[k] !== "string" || !String(g[k]).trim().endsWith("?")) out.push(`${where}.${k} must be one question that ends with "?"`);
      else if (BROAD.test(String(g[k]))) out.push(`${where}.${k} is too broad; ask one narrow yes/no fact`);
    }
    if (typeof g.question === "string" && g.question === g.flip) out.push(`${where}.flip must differ from question`);
    if (g.expect !== undefined && g.expect !== "yes" && g.expect !== "no") out.push(`${where}.expect must be yes or no`);
    checkEnabled(g.enabled, where, out);
    checkCriteria(g.criteria, `${where}.criteria`, out);
    checkCriteria(g.flipCriteria, `${where}.flipCriteria`, out);
    if (g.maxChars !== undefined && !(Number.isInteger(g.maxChars) && (g.maxChars as number) >= 1)) out.push(`${where}.maxChars must be a whole number, 1 or more`);
    // A gate that is off may name a check that is off. A gate that runs would get no output from it.
    const off = g.enabled === false ? new Set<string>() : offIds;
    checkState(g.state, where, checkIds, off, out);
    if (g.controls !== undefined) {
      if (!Array.isArray(g.controls)) out.push(`${where}.controls must be a list`);
      else
        g.controls.forEach((c: unknown, j: number) => {
          const cw = `${where}.controls[${j}]`;
          if (!isObj(c)) return void out.push(`${cw} must be an object`);
          unknownKeys(c, ["id", "state", "expect", "note"], cw, out);
          if (typeof c.id !== "string" || !ID.test(c.id)) out.push(`${cw}.id must be lower-case letters, digits, . _ or -`);
          if (c.expect !== "yes" && c.expect !== "no") out.push(`${cw}.expect must be yes or no`);
          checkState(c.state, cw, checkIds, off, out);
          if (isObj(c.state) && isObj(g.state)) for (const k of Object.keys(c.state)) if (!(k in g.state)) out.push(`${cw}.state.${k} is not a state key of the gate`);
        });
    }
    if (g.needs !== undefined) {
      if (!Array.isArray(g.needs)) out.push(`${where}.needs must be a list of check ids`);
      else
        for (const n of g.needs) {
          if (typeof n !== "string" || !checkIds.has(n)) out.push(`${where}.needs names unknown check "${String(n)}"`);
          else if (off.has(n)) out.push(`${where}.needs names check "${n}", which is not enabled`);
        }
    }
  });
  const b = raw.budget;
  if (!isObj(b)) out.push("budget must be an object with maxSeconds and maxUsd");
  else {
    unknownKeys(b, BUDGET_KEYS, "budget", out);
    if (!isNum(b.maxSeconds) || b.maxSeconds <= 0) out.push("budget.maxSeconds must be a positive number");
    if (typeof b.maxUsd !== "number" || b.maxUsd < 0) out.push("budget.maxUsd must be zero or more");
    else if (b.maxUsd > 10) out.push("budget.maxUsd must not pass the $10 total cap");
  }
  const plot = raw.plot === undefined ? {} : raw.plot;
  if (!isObj(plot)) out.push("plot must be an object");
  else {
    unknownKeys(plot, PLOT_KEYS, "plot", out);
    if (plot.baseline !== undefined && (typeof plot.baseline !== "string" || !/^(first|label:.+)$/.test(plot.baseline)))
      out.push('plot.baseline must be "first" or "label:<name>"');
    if (plot.title !== undefined && typeof plot.title !== "string") out.push("plot.title must be text");
  }
  if (out.length) throw new ConfigError(out);
  return {
    ...(raw as unknown as ProjectConfig),
    gates: gates as GateSpec[],
    plot: plot as PlotSpec,
  };
}
