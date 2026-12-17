// Luna-vs-Haiku tier-picker eval, Stage 1. Pure code only: no network, no files.
// scripts/tier-luna.ts does the I/O. Spec: docs/specs/10-luna-tier-eval.md.
import {
  HAIKU_SYSTEM, INSTRUCTION, parseProbsKeys, percentile, TIERS,
  type Tier, type TierCase,
} from "./tier.ts";

// ---- Neutral names ----

export type NeutralName = "small" | "medium" | "large";
export const NEUTRAL: Record<Tier, NeutralName> = { haiku: "small", sonnet: "medium", opus: "large" };
export const FROM_NEUTRAL: Record<NeutralName, Tier> = { small: "haiku", medium: "sonnet", large: "opus" };
const NEUTRAL_KEYS: readonly NeutralName[] = ["small", "medium", "large"];

/** Same system text for both models. */
export const PICKER_SYSTEM = HAIKU_SYSTEM;

const LEAK = /haiku|sonnet|opus|claude|anthropic|gpt|luna|codex|openai/i;

/** Tier definitions must not name a model or vendor. */
export function checkNoLeak(tiers: Record<Tier, string>): void {
  for (const t of TIERS) if (LEAK.test(tiers[t])) throw new Error(`tier definition for ${t} names a model or vendor`);
}

/** The only text a model sees besides the system instruction: instruction, neutral tier definitions, task. */
export function neutralPrompt(task: string, tiers: Record<Tier, string>): string {
  return [
    INSTRUCTION,
    "",
    "Tiers:",
    TIERS.map((t) => `- ${NEUTRAL[t]}: ${tiers[t]}`).join("\n"),
    "",
    "Task:",
    task,
    "",
    'Reply with only a JSON object with your probability for each tier, summing to 1: {"small": p1, "medium": p2, "large": p3}',
  ].join("\n");
}

export interface NeutralPick {
  pick: Tier;
  probs: Record<Tier, number>;
  confidence: number;
}

/** Strict parse with the neutral keys, mapped back to tiers. */
export function parseNeutral(text: string): NeutralPick {
  const p = parseProbsKeys(text, NEUTRAL_KEYS);
  const probs = {} as Record<Tier, number>;
  for (const t of TIERS) probs[t] = p.probs[NEUTRAL[t]];
  return { pick: FROM_NEUTRAL[p.pick], probs, confidence: p.confidence };
}

// ---- Codex JSONL ----

export interface CodexResult {
  text: string | null;
  inputTokens: number | null;
  cachedInputTokens: number | null;
  outputTokens: number | null;
  reasoningTokens: number | null;
  failed: string | null;
}

const isNum = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x);

export function parseCodexJsonl(stdout: string): CodexResult {
  let text: string | null = null;
  let hardFail: string | null = null;
  let reconnect: string | null = null;
  let completed = 0;
  const sum: Record<"input" | "cached" | "output" | "reasoning", number | null> = { input: null, cached: null, output: null, reasoning: null };
  const add = (k: keyof typeof sum, v: unknown) => {
    if (isNum(v)) sum[k] = (sum[k] ?? 0) + v;
  };
  const errMsg = (x: unknown): string => (typeof x === "string" && x ? x : "codex reported an error");
  for (const line of stdout.split("\n")) {
    const s = line.trim();
    if (!s.startsWith("{")) continue;
    let o: Record<string, unknown>;
    try {
      o = JSON.parse(s);
    } catch {
      continue;
    }
    if (!o || typeof o !== "object") continue;
    if (o.type === "item.completed") {
      const item = o.item as Record<string, unknown> | undefined;
      if (item && item.type === "agent_message" && typeof item.text === "string") text = item.text;
    } else if (o.type === "turn.completed") {
      completed++;
      const u = (o.usage ?? {}) as Record<string, unknown>;
      add("input", u.input_tokens);
      add("cached", u.cached_input_tokens);
      add("output", u.output_tokens);
      add("reasoning", u.reasoning_output_tokens);
    } else if (o.type === "turn.failed") {
      const e = o.error as Record<string, unknown> | undefined;
      hardFail = errMsg(e?.message);
    } else if (o.type === "error") {
      const m = errMsg(o.message);
      if (/^reconnecting/i.test(m)) reconnect = m;
      else hardFail = m;
    }
  }
  const failed = hardFail ?? (reconnect !== null && completed === 0 ? reconnect : null);
  return { text, inputTokens: sum.input, cachedInputTokens: sum.cached, outputTokens: sum.output, reasoningTokens: sum.reasoning, failed };
}

// ---- Rows ----

export type LunaArm = "haiku" | "luna";
export type LunaStage = "smoke" | "effort" | "scored";
export type LunaStatus = "ok" | "invalid" | "transport";

/** One call. ok = parsed. invalid = the model replied but the strict parse failed (scored wrong, not retried).
 *  transport = no usable reply (login, quota, timeout, CLI error): retried, not scored. */
export interface LunaRow {
  arm: LunaArm;
  stage: LunaStage;
  run: number;
  effort: string;
  id: string;
  at: string;
  seq: number;
  status: LunaStatus;
  pick?: Tier;
  probs?: Record<Tier, number>;
  confidence?: number;
  /** Raw reply, cut to 400 characters. */
  reply?: string;
  error?: string;
  latencyMs: number;
  apiMs?: number;
  inputTokens?: number | null;
  cachedInputTokens?: number | null;
  cacheCreationTokens?: number | null;
  outputTokens?: number | null;
  reasoningTokens?: number | null;
  usd?: number | null;
  model?: string;
}

export function isQuota(msg: string): boolean {
  return /usage limit|rate limit|quota|429|too many requests/i.test(msg);
}

// ---- Schedule ----

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export interface Item {
  run: number;
  id: string;
  arm: LunaArm;
  seq: number;
}

/** Per run: shuffle the case ids, then for each case push both arms in a seeded order. */
export function schedule(caseIds: string[], arms: LunaArm[], runs: number[], seed: number): Item[] {
  const rng = mulberry32(seed);
  const out: Item[] = [];
  let seq = 0;
  for (const run of runs) {
    const ids = [...caseIds];
    for (let i = ids.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [ids[i], ids[j]] = [ids[j], ids[i]];
    }
    for (const id of ids) {
      const order = [...arms];
      if (order.length === 2 && rng() < 0.5) order.reverse();
      for (const arm of order) out.push({ run, id, arm, seq: seq++ });
    }
  }
  return out;
}

/** Items with no row (same stage, arm, run, id, effort) that is ok or invalid. Transport rows do not count. */
export function pendingItems(items: Item[], rows: LunaRow[], stage: LunaStage, effortOf: (arm: LunaArm) => string): Item[] {
  const done = new Set(rows.filter((r) => r.stage === stage && r.status !== "transport").map((r) => `${r.arm}|${r.run}|${r.id}|${r.effort}`));
  return items.filter((it) => !done.has(`${it.arm}|${it.run}|${it.id}|${effortOf(it.arm)}`));
}

// ---- Scoring ----

const rank = (t: Tier) => TIERS.indexOf(t);

/** Newest non-transport row per case id for one arm and run. Rows are in file order. */
function latestAnswered(rows: LunaRow[], arm: LunaArm, run: number): Map<string, LunaRow> {
  const m = new Map<string, LunaRow>();
  for (const r of rows) if (r.arm === arm && r.run === run && r.status !== "transport") m.set(r.id, r);
  return m;
}

export interface RunScore {
  /** Cases with an ok or invalid answer. */
  n: number;
  strictRight: number;
  strict: number;
  invalid: number;
  invalidIds: string[];
  transportFails: number;
  tooWeak: string[];
  tooStrong: string[];
  /** Cases with no ok or invalid answer. */
  missing: number;
}

export function scoreRun(cases: TierCase[], rows: LunaRow[], arm: LunaArm, run: number): RunScore {
  const latest = latestAnswered(rows, arm, run);
  const s: RunScore = { n: 0, strictRight: 0, strict: 0, invalid: 0, invalidIds: [], transportFails: rows.filter((r) => r.arm === arm && r.run === run && r.status === "transport").length, tooWeak: [], tooStrong: [], missing: 0 };
  for (const c of cases) {
    const r = latest.get(c.id);
    if (!r) { s.missing++; continue; }
    s.n++;
    if (r.status === "invalid" || !r.pick) { s.invalid++; s.invalidIds.push(c.id); continue; }
    if (r.pick === c.gold) s.strictRight++;
    // Too weak or too strong by rank only. second_ok is ignored here.
    if (rank(r.pick) < rank(c.gold)) s.tooWeak.push(c.id);
    if (rank(r.pick) > rank(c.gold)) s.tooStrong.push(c.id);
  }
  s.strict = s.n ? s.strictRight / s.n : 0;
  return s;
}

/** Sum over runs. Ids are tagged with the run, for example "t02#2". */
export function scorePooled(cases: TierCase[], rows: LunaRow[], arm: LunaArm, runs: number[]): RunScore {
  const out: RunScore = { n: 0, strictRight: 0, strict: 0, invalid: 0, invalidIds: [], transportFails: 0, tooWeak: [], tooStrong: [], missing: 0 };
  for (const run of runs) {
    const s = scoreRun(cases, rows, arm, run);
    out.n += s.n; out.strictRight += s.strictRight; out.invalid += s.invalid; out.transportFails += s.transportFails; out.missing += s.missing;
    out.invalidIds.push(...s.invalidIds.map((i) => `${i}#${run}`));
    out.tooWeak.push(...s.tooWeak.map((i) => `${i}#${run}`));
    out.tooStrong.push(...s.tooStrong.map((i) => `${i}#${run}`));
  }
  out.strict = out.n ? out.strictRight / out.n : 0;
  return out;
}

/** Case ids whose outcome (pick or "invalid") differs across runs. Only cases answered in every run. */
export function flips(cases: TierCase[], rows: LunaRow[], arm: LunaArm, runs: number[]): string[] {
  const per = runs.map((run) => latestAnswered(rows, arm, run));
  const out: string[] = [];
  for (const c of cases) {
    const outs = per.map((m) => m.get(c.id)).map((r) => (r ? (r.status === "invalid" || !r.pick ? "invalid" : r.pick) : null));
    if (outs.some((o) => o === null)) continue;
    if (new Set(outs).size > 1) out.push(c.id);
  }
  return out;
}

export interface Discordance {
  lunaOnly: number;
  haikuOnly: number;
  rate: number;
}
export interface Paired {
  n: number;
  /** Cases with at least one answered pair. */
  k: number;
  acc: Discordance;
  weak: Discordance;
  /** Luna strict rate minus Haiku strict rate, over pairs. */
  diff: number;
  /** One-sided 95% lower bound on the accuracy difference, clustered by case. null if fewer than 2 cases. */
  lowerBound: number | null;
  /** Luna too-weak rate minus Haiku too-weak rate. */
  weakDiff: number;
  /** One-sided 95% upper bound on the too-weak difference, clustered by case. */
  weakUpper: number | null;
}

function clusterBound(perCase: number[], sign: 1 | -1): number | null {
  const k = perCase.length;
  if (k < 2) return null;
  const mean = perCase.reduce((a, b) => a + b, 0) / k;
  const sd = Math.sqrt(perCase.reduce((a, b) => a + (b - mean) ** 2, 0) / (k - 1));
  return mean + sign * 1.645 * (sd / Math.sqrt(k));
}

/** (case, run) pairs where both arms have an ok or invalid answer. */
export function paired(cases: TierCase[], rows: LunaRow[], runs: number[]): Paired {
  const L = runs.map((r) => latestAnswered(rows, "luna", r));
  const H = runs.map((r) => latestAnswered(rows, "haiku", r));
  let n = 0, lc = 0, hc = 0, lw = 0, hw = 0;
  let accL = 0, accH = 0, weakL = 0, weakH = 0;
  const dAcc: number[] = [], dWeak: number[] = [];
  for (const c of cases) {
    const da: number[] = [], dw: number[] = [];
    runs.forEach((_, i) => {
      const a = L[i].get(c.id), b = H[i].get(c.id);
      if (!a || !b) return;
      n++;
      const lRight = a.status === "ok" && a.pick === c.gold ? 1 : 0;
      const hRight = b.status === "ok" && b.pick === c.gold ? 1 : 0;
      const lWeak = a.status === "ok" && a.pick !== undefined && rank(a.pick) < rank(c.gold) ? 1 : 0;
      const hWeak = b.status === "ok" && b.pick !== undefined && rank(b.pick) < rank(c.gold) ? 1 : 0;
      lc += lRight; hc += hRight; lw += lWeak; hw += hWeak;
      if (lRight && !hRight) accL++;
      if (hRight && !lRight) accH++;
      if (lWeak && !hWeak) weakL++;
      if (hWeak && !lWeak) weakH++;
      da.push(lRight - hRight);
      dw.push(lWeak - hWeak);
    });
    if (da.length) {
      dAcc.push(da.reduce((x, y) => x + y, 0) / da.length);
      dWeak.push(dw.reduce((x, y) => x + y, 0) / dw.length);
    }
  }
  const r = (x: number) => (n ? x / n : 0);
  return {
    n, k: dAcc.length,
    acc: { lunaOnly: accL, haikuOnly: accH, rate: r(accL + accH) },
    weak: { lunaOnly: weakL, haikuOnly: weakH, rate: r(weakL + weakH) },
    diff: r(lc) - r(hc),
    lowerBound: clusterBound(dAcc, -1),
    weakDiff: r(lw) - r(hw),
    weakUpper: clusterBound(dWeak, 1),
  };
}

/** n = ceil((zA + zB)^2 * p / margin^2). zB 0.842 is the usual 80% power value. */
export function sampleSize(p: number, margin: number, zA = 1.645, zB = 0.842): number {
  return Math.ceil(((zA + zB) ** 2 * p) / margin ** 2 - 1e-9);
}

/** Medium only if it gets at least 3 more tasks strictly right than low. */
export function chooseEffort(lowRight: number, mediumRight: number): "low" | "medium" {
  return mediumRight - lowRight >= 3 ? "medium" : "low";
}

/** Stage 1 stop rule: Luna at least 10 points below Haiku in pooled strict accuracy. */
export function stopRule(luna: number, haiku: number): boolean {
  return luna - haiku <= -0.1 + 1e-9;
}

// ---- Codex setup (argv and catalog) ----

export const OFF_FEATURES = [
  "shell_tool", "unified_exec", "code_mode_host", "apps", "browser_use", "computer_use", "in_app_browser", "goals", "image_generation",
  "multi_agent", "plugins", "skill_search", "sleep_tool", "tool_suggest", "view_image", "memories",
] as const;
export const LUNA_MODEL = "gpt-6-luna";

export interface CodexOpts {
  emptyDir: string;
  effort: string;
  instructionsFile: string;
  catalogFile: string;
}

/** The -c flags that strip Codex context. Shared by exec and debug prompt-input. */
export function codexConfigArgs(o: Pick<CodexOpts, "instructionsFile" | "catalogFile">): string[] {
  const a: string[] = [];
  for (const f of OFF_FEATURES) a.push("-c", `features.${f}=false`);
  a.push(
    "-c", "include_permissions_instructions=false",
    "-c", "include_collaboration_mode_instructions=false",
    "-c", "skills.include_instructions=false",
    "-c", "project_doc_max_bytes=0",
    "-c", "include_environment_context=false",
    "-c", "tools.experimental_request_user_input={enabled=false}",
    "-c", 'web_search="disabled"',
    "-c", 'shell_environment_policy.inherit="none"',
    "-c", `model_instructions_file="${o.instructionsFile}"`,
    "-c", `model_catalog_json="${o.catalogFile}"`,
  );
  return a;
}

export function codexArgv(o: CodexOpts): string[] {
  return [
    "exec", "--json", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-C", o.emptyDir, "-m", LUNA_MODEL,
    "-c", `model_reasoning_effort=${o.effort}`,
    ...codexConfigArgs(o),
    "-",
  ];
}

/** Argv for `codex debug prompt-input`. It rejects -m, -s, -C and --json, so the model goes in via -c. */
export function codexContextArgv(o: Pick<CodexOpts, "instructionsFile" | "catalogFile" | "effort">, prompt: string): string[] {
  return ["debug", "prompt-input", "-c", `model="${LUNA_MODEL}"`, "-c", `model_reasoning_effort=${o.effort}`, ...codexConfigArgs(o), prompt];
}

/** Keep only the Luna entry and drop its tool surface. The cache object is not changed. */
export function lunaCatalog(cache: { models?: unknown }, slug: string): Record<string, unknown> {
  const models = Array.isArray(cache.models) ? (cache.models as Record<string, unknown>[]) : [];
  const found = models.find((m) => m && m.slug === slug);
  if (!found) throw new Error(`model ${slug} is not in the Codex model cache`);
  const entry: Record<string, unknown> = { ...found };
  entry.tool_mode = "direct";
  entry.shell_type = "disabled";
  entry.experimental_supported_tools = [];
  entry.multi_agent_version = "none";
  delete entry.apply_patch_tool_type;
  return { ...cache, models: [entry] };
}

// ---- Report ----

const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const pts = (x: number) => `${x >= 0 ? "+" : ""}${(x * 100).toFixed(1)} points`;
const ids = (xs: string[]) => (xs.length ? xs.join(", ") : "none");
const msS = (x: number | null) => (x === null ? "n/a" : `${Math.round(x)} ms`);
const bound = (x: number | null) => (x === null ? "n/a" : pts(x));
const sumOf = (rows: LunaRow[], f: (r: LunaRow) => number | null | undefined): number | null => {
  const v = rows.map(f).filter((x): x is number => typeof x === "number");
  return v.length ? v.reduce((a, b) => a + b, 0) : null;
};
const tok = (x: number | null) => (x === null ? "n/a" : String(x));

export function renderLunaReport(cases: TierCase[], rows: LunaRow[], runs: number[]): string {
  const L: string[] = ["# Luna vs Haiku tier picker, Stage 1", "", `${cases.length} cases. Strict = pick equals gold. Invalid replies count wrong. Transport failures are not scored. Numbers only.`, ""];

  // Effort passes: Luna only, run 1, stage "effort".
  const effRows = rows.filter((r) => r.stage === "effort" && r.arm === "luna");
  const low = scoreRun(cases, effRows.filter((r) => r.effort === "low"), "luna", 1);
  const med = scoreRun(cases, effRows.filter((r) => r.effort === "medium"), "luna", 1);
  L.push("## Effort passes (Luna only)");
  L.push(`- low: ${low.strictRight}/${low.n} strictly right`);
  L.push(`- medium: ${med.strictRight}/${med.n} strictly right`);
  L.push(`- choice (medium only if at least 3 more right): ${chooseEffort(low.strictRight, med.strictRight)}`, "");

  const scored = rows.filter((r) => r.stage === "scored");
  for (const arm of ["haiku", "luna"] as const) {
    const ar = scored.filter((r) => r.arm === arm);
    const answered = ar.filter((r) => r.status !== "transport");
    const pooled = scorePooled(cases, ar, arm, runs);
    L.push(`## ${arm}`);
    for (const run of runs) {
      const s = scoreRun(cases, ar, arm, run);
      L.push(`- run ${run}: strict ${p1(s.strict)} (${s.strictRight}/${s.n}), missing ${s.missing}`);
    }
    L.push(`- pooled: strict ${p1(pooled.strict)} (${pooled.strictRight}/${pooled.n})`);
    L.push(`- too-weak picks: ${pooled.tooWeak.length} (${ids(pooled.tooWeak)})`);
    L.push(`- too-strong picks: ${pooled.tooStrong.length} (${ids(pooled.tooStrong)})`);
    const fl = flips(cases, ar, arm, runs);
    L.push(`- flips across runs: ${fl.length} (${ids(fl)})`);
    L.push(`- invalid replies: ${pooled.invalid} (${ids(pooled.invalidIds)})`);
    L.push(`- transport failures: ${pooled.transportFails}`);
    const wall = answered.map((r) => r.latencyMs);
    L.push(`- wall time p50 ${msS(percentile(wall, 0.5))}, p95 ${msS(percentile(wall, 0.95))}`);
    const api = answered.map((r) => r.apiMs).filter((x): x is number => typeof x === "number");
    if (api.length) L.push(`- API time p50 ${msS(percentile(api, 0.5))}`);
    L.push(`- tokens: input ${tok(sumOf(ar, (r) => r.inputTokens))}, cached read ${tok(sumOf(ar, (r) => r.cachedInputTokens))}, cache creation ${tok(sumOf(ar, (r) => r.cacheCreationTokens))}, output ${tok(sumOf(ar, (r) => r.outputTokens))}, reasoning ${tok(sumOf(ar, (r) => r.reasoningTokens))}`);
    if (arm === "haiku") {
      const costed = ar.filter((r) => typeof r.usd === "number");
      const total = sumOf(ar, (r) => r.usd);
      L.push(`- cost (list-price equivalent reported by Claude CLI): total ${total === null ? "n/a" : `$${total.toFixed(6)}`}, per call ${total === null ? "n/a" : `$${(total / costed.length).toFixed(6)}`} over ${costed.length} costed calls`);
    } else {
      L.push("- cost: unknown (price not verified)");
    }
    L.push("");
  }

  const pr = paired(cases, scored, runs);
  const lp = scorePooled(cases, scored.filter((r) => r.arm === "luna"), "luna", runs);
  const hp = scorePooled(cases, scored.filter((r) => r.arm === "haiku"), "haiku", runs);
  L.push("## Paired (case, run) pairs answered by both");
  L.push(`- pairs: ${pr.n} over ${pr.k} cases`);
  L.push(`- accuracy discordance: Luna-only right ${pr.acc.lunaOnly}, Haiku-only right ${pr.acc.haikuOnly}, rate ${p1(pr.acc.rate)}`);
  L.push(`- too-weak discordance: Luna-only too weak ${pr.weak.lunaOnly}, Haiku-only too weak ${pr.weak.haikuOnly}, rate ${p1(pr.weak.rate)}`);
  L.push(`- accuracy diff (Luna strict minus Haiku strict): ${pts(pr.diff)}; one-sided 95% lower bound ${bound(pr.lowerBound)}`);
  L.push(`- too-weak diff (Luna minus Haiku rate): ${pts(pr.weakDiff)}; one-sided 95% upper bound ${bound(pr.weakUpper)}`);
  const nAcc = sampleSize(pr.acc.rate, 0.03), nWeak = sampleSize(pr.weak.rate, 0.02);
  L.push(`- Stage 2 n recomputed (accuracy margin 0.03: ${nAcc}; too-weak margin 0.02: ${nWeak}); max ${Math.max(nAcc, nWeak)}`);
  L.push(`- stop rule (pooled Luna ${p1(lp.strict)} minus Haiku ${p1(hp.strict)} at or below -10.0 points): ${stopRule(lp.strict, hp.strict) ? "fired: yes" : "fired: no"}`, "");
  return L.join("\n");
}
