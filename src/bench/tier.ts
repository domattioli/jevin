// Tier bench: three classifiers (Jev, Claude Haiku, keyword rules) pick the least capable model tier
// for a task. Pure code only: no network, no files. The script scripts/tier-bench.ts does the I/O.

export const TIERS = ["haiku", "sonnet", "opus"] as const;
export type Tier = (typeof TIERS)[number];
export const ARMS = ["jev", "haiku", "rules"] as const;
export type Arm = (typeof ARMS)[number];

export interface TierCase {
  id: string;
  task: string;
  gold: Tier;
  second_ok: Tier | null;
  kind: string;
}
export interface TierEval {
  tiers: Record<Tier, string>;
  cases: TierCase[];
}

/** One saved result: one call (or one rule run) for one case. An error row has `error` and no `pick`. */
export interface BenchRow {
  arm: Arm;
  id: string;
  at: string;
  error?: string;
  pick?: Tier;
  /** Probability per tier. Jev and Haiku only. */
  probs?: Record<Tier, number>;
  /** Top probability, for both models. */
  confidence?: number;
  /** Jev's own confidence field. It is not the top probability, so it is saved but not scored. */
  jevConfidence?: number | null;
  latencyMs?: number;
  /** Haiku: the CLI's API time. */
  apiMs?: number;
  inputTokens?: number | null;
  outputTokens?: number | null;
  cacheReadTokens?: number | null;
  cacheCreationTokens?: number | null;
  /** Jev: input tokens x list price. Haiku: the CLI's reported cost, a list-price equivalent and not a bill. */
  usd?: number | null;
  model?: string;
}

const isTier = (x: unknown): x is Tier => typeof x === "string" && (TIERS as readonly string[]).includes(x);
const rank = (t: Tier) => TIERS.indexOf(t);

export function parseEval(json: unknown): TierEval {
  const j = json as { tiers?: Record<string, unknown>; cases?: Record<string, unknown>[] };
  if (!j || typeof j !== "object" || !j.tiers || !Array.isArray(j.cases)) throw new Error("tier eval needs `tiers` and `cases`");
  const tiers = {} as Record<Tier, string>;
  for (const t of TIERS) {
    if (typeof j.tiers[t] !== "string") throw new Error(`tier eval has no definition for ${t}`);
    tiers[t] = j.tiers[t] as string;
  }
  const seen = new Set<string>();
  const cases = j.cases.map((c) => {
    if (typeof c.id !== "string" || typeof c.task !== "string" || !isTier(c.gold) || typeof c.kind !== "string") throw new Error(`bad case ${JSON.stringify(c.id)}`);
    if (c.second_ok !== null && !isTier(c.second_ok)) throw new Error(`bad second_ok in ${c.id}`);
    if (seen.has(c.id)) throw new Error(`duplicate id ${c.id}`);
    seen.add(c.id);
    // Only the fields the scorer needs. `why` is dropped here on purpose.
    return { id: c.id, task: c.task, gold: c.gold, second_ok: c.second_ok as Tier | null, kind: c.kind };
  });
  return { tiers, cases };
}

// ---- What the classifiers see: the task, one instruction, the tier definitions. ----

export const INSTRUCTION = "Which is the least capable model tier that does this coding task correctly end to end?";

export function tierDefinitions(tiers: Record<Tier, string>): string {
  return TIERS.map((t) => `- ${t}: ${tiers[t]}`).join("\n");
}

/** Jev: state holds only the task. The tier definitions are the choice criteria. */
export function jevRequest(task: string, tiers: Record<Tier, string>) {
  return {
    state: { task } as Record<string, unknown>,
    questions: { tier: { type: "choice" as const, instructions: INSTRUCTION, criteria: { ...tiers } } },
  };
}

export const HAIKU_SYSTEM = "You sort coding tasks by the least capable model tier that does them correctly end to end. Reply with one JSON object only.";

export function haikuPrompt(task: string, tiers: Record<Tier, string>): string {
  return [
    INSTRUCTION,
    "",
    "Tiers:",
    tierDefinitions(tiers),
    "",
    "Task:",
    task,
    "",
    'Reply with only a JSON object with your probability for each tier, summing to 1: {"haiku": p1, "sonnet": p2, "opus": p3}',
  ].join("\n");
}

// ---- Keyword rules. Fixed in advance. Do not tune. First match wins: opus words, then haiku words, else sonnet. ----

export const RULE_WORDS: { tier: Tier; words: string[] }[] = [
  { tier: "opus", words: ["design", "architecture", "debug", "why", "race", "leak", "intermittent", "intermittently", "concurrency", "invariant", "security", "migration"] },
  { tier: "haiku", words: ["rename", "typo", "misspelling", "bump", "version", "move", "format", "delete", "run", "constant"] },
];

export function keywordRule(task: string): Tier {
  for (const { tier, words } of RULE_WORDS) if (new RegExp(`\\b(?:${words.join("|")})\\b`, "i").test(task)) return tier;
  return "sonnet";
}

// ---- Haiku output ----

export interface TierProbs {
  probs: Record<Tier, number>;
  pick: Tier;
  confidence: number;
}

/** Strict: one JSON object, exactly the three tier keys, numbers in [0,1], sum 1 (within 0.02), a single top tier.
 *  One wrapping code fence is stripped as formatting; anything else is an error. */
export function parseProbs(text: string): TierProbs {
  let s = text.trim();
  const fence = /^```(?:json)?\s*\n([\s\S]*?)\n```$/.exec(s);
  if (fence) s = fence[1].trim();
  let o: unknown;
  try {
    o = JSON.parse(s);
  } catch {
    throw new Error("reply is not a JSON object");
  }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("reply is not a JSON object");
  const keys = Object.keys(o).sort();
  if (keys.join(",") !== [...TIERS].sort().join(",")) throw new Error(`reply keys must be exactly ${TIERS.join(", ")}`);
  const probs = {} as Record<Tier, number>;
  for (const t of TIERS) {
    const v = (o as Record<string, unknown>)[t];
    if (typeof v !== "number" || !Number.isFinite(v) || v < 0 || v > 1) throw new Error(`probability for ${t} is not a number in [0,1]`);
    probs[t] = v;
  }
  const sum = TIERS.reduce((a, t) => a + probs[t], 0);
  if (Math.abs(sum - 1) > 0.02) throw new Error(`probabilities sum to ${sum}, not 1`);
  const top = Math.max(...TIERS.map((t) => probs[t]));
  const tops = TIERS.filter((t) => Math.abs(probs[t] - top) < 1e-9);
  if (tops.length !== 1) throw new Error("tie for the top tier");
  return { probs, pick: tops[0], confidence: top };
}

export interface CliResult {
  text: string;
  durationMs: number | null;
  apiMs: number | null;
  costUsd: number | null;
  inputTokens: number | null;
  outputTokens: number | null;
  cacheReadTokens: number | null;
  cacheCreationTokens: number | null;
  model: string | null;
}

const num = (x: unknown): number | null => (typeof x === "number" && Number.isFinite(x) ? x : null);

/** Read the `claude -p --output-format json` result object. An error result throws. */
export function parseCliOutput(stdout: string): CliResult {
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(stdout);
  } catch {
    throw new Error("claude output is not JSON");
  }
  if (!o || typeof o !== "object") throw new Error("claude output is not a JSON object");
  if (o.is_error === true || (typeof o.subtype === "string" && o.subtype !== "success")) throw new Error(`claude reported an error: ${String(o.result ?? o.subtype).slice(0, 200)}`);
  if (typeof o.result !== "string") throw new Error("claude output has no result text");
  const u = (o.usage ?? {}) as Record<string, unknown>;
  const mu = o.modelUsage && typeof o.modelUsage === "object" ? Object.keys(o.modelUsage) : [];
  return {
    text: o.result,
    durationMs: num(o.duration_ms),
    apiMs: num(o.duration_api_ms),
    costUsd: num(o.total_cost_usd),
    inputTokens: num(u.input_tokens),
    outputTokens: num(u.output_tokens),
    cacheReadTokens: num(u.cache_read_input_tokens),
    cacheCreationTokens: num(u.cache_creation_input_tokens),
    model: mu.length ? mu.join("+") : null,
  };
}

// ---- Rows and resuming ----

/** The newest row per id. A later row replaces an earlier error. */
export function latestRows(rows: BenchRow[]): Map<string, BenchRow> {
  const m = new Map<string, BenchRow>();
  for (const r of rows) m.set(r.id, r);
  return m;
}

/** Cases still to run: the first `limit` cases, minus ids with a saved answer. Error rows are retried. */
export function pendingCases(cases: TierCase[], rows: BenchRow[], limit?: number): TierCase[] {
  const done = new Set(rows.filter((r) => !r.error && r.pick).map((r) => r.id));
  return (limit === undefined ? cases : cases.slice(0, limit)).filter((c) => !done.has(c.id));
}

// ---- Scoring ----

export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (n === 0) return [0, 0];
  const p = k / n;
  const d = 1 + (z * z) / n;
  const c = p + (z * z) / (2 * n);
  const h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}

export function percentile(xs: number[], q: number): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

const up = (t: Tier): Tier => TIERS[Math.min(rank(t) + 1, TIERS.length - 1)];
export const CUTOFF = 0.6;
const BUCKETS: { label: string; lo: number; hi: number }[] = [
  { label: "<0.5", lo: 0, hi: 0.5 },
  { label: "0.5-0.7", lo: 0.5, hi: 0.7 },
  { label: "0.7-0.9", lo: 0.7, hi: 0.9 },
  { label: ">=0.9", lo: 0.9, hi: Infinity },
];

export interface ArmScore {
  arm: Arm;
  total: number;
  /** Cases with a tier answer. */
  n: number;
  /** Cases whose newest row is an error. */
  errors: number;
  errorIds: string[];
  /** Cases with no row at all. */
  missing: number;
  strict: number;
  lenient: number;
  strictCi: [number, number];
  lenientCi: [number, number];
  tooWeak: string[];
  tooStrong: string[];
  byKind: Record<string, { n: number; strict: number }>;
  /** confusion[gold][pick], in TIERS order. */
  confusion: number[][];
  p50Ms: number | null;
  p95Ms: number | null;
  /** All attempts, error rows included. */
  totalUsd: number | null;
  callsWithCost: number;
  perCallUsd: number | null;
  calibration?: { bucket: string; n: number; meanConfidence: number | null; strict: number | null }[];
  brier?: number;
  cutoff?: { strict: number; tooWeak: string[]; moved: number };
}

function judge(c: TierCase, pick: Tier) {
  const ok2 = c.second_ok !== null && pick === c.second_ok;
  return {
    strict: pick === c.gold,
    lenient: pick === c.gold || ok2,
    weak: rank(pick) < rank(c.gold) && !ok2,
    strong: rank(pick) > rank(c.gold) && !ok2,
  };
}

export function scoreArm(arm: Arm, cases: TierCase[], rows: BenchRow[]): ArmScore {
  const latest = latestRows(rows.filter((r) => r.arm === arm));
  const answered = cases.filter((c) => latest.get(c.id)?.pick);
  const errorIds = cases.filter((c) => latest.has(c.id) && !latest.get(c.id)!.pick).map((c) => c.id);
  const confusion = TIERS.map(() => TIERS.map(() => 0));
  const byKind: ArmScore["byKind"] = {};
  const tooWeak: string[] = [], tooStrong: string[] = [];
  let strict = 0, lenient = 0;
  for (const c of answered) {
    const pick = latest.get(c.id)!.pick!;
    const j = judge(c, pick);
    confusion[rank(c.gold)][rank(pick)]++;
    byKind[c.kind] ??= { n: 0, strict: 0 };
    byKind[c.kind].n++;
    if (j.strict) { strict++; byKind[c.kind].strict++; }
    if (j.lenient) lenient++;
    if (j.weak) tooWeak.push(c.id);
    if (j.strong) tooStrong.push(c.id);
  }
  const n = answered.length;
  const lat = answered.map((c) => latest.get(c.id)!.latencyMs).filter((x): x is number => typeof x === "number");
  const costs = rows.filter((r) => r.arm === arm && typeof r.usd === "number").map((r) => r.usd as number);
  const totalUsd = arm === "rules" ? 0 : costs.length ? costs.reduce((a, b) => a + b, 0) : null;
  const s: ArmScore = {
    arm, total: cases.length, n, errors: errorIds.length, errorIds, missing: cases.length - n - errorIds.length,
    strict: n ? strict / n : 0, lenient: n ? lenient / n : 0, strictCi: wilson(strict, n), lenientCi: wilson(lenient, n),
    tooWeak, tooStrong, byKind, confusion, p50Ms: percentile(lat, 0.5), p95Ms: percentile(lat, 0.95),
    totalUsd, callsWithCost: costs.length, perCallUsd: arm === "rules" ? 0 : costs.length ? costs.reduce((a, b) => a + b, 0) / costs.length : null,
  };
  if (arm !== "rules") {
    const withP = answered.filter((c) => latest.get(c.id)!.probs && typeof latest.get(c.id)!.confidence === "number");
    s.calibration = BUCKETS.map((b) => {
      const inB = withP.filter((c) => { const x = latest.get(c.id)!.confidence!; return x >= b.lo && x < b.hi; });
      return {
        bucket: b.label, n: inB.length,
        meanConfidence: inB.length ? inB.reduce((a, c) => a + latest.get(c.id)!.confidence!, 0) / inB.length : null,
        strict: inB.length ? inB.filter((c) => latest.get(c.id)!.pick === c.gold).length / inB.length : null,
      };
    });
    if (withP.length) {
      s.brier = withP.reduce((a, c) => { const p = latest.get(c.id)!.probs!; return a + TIERS.reduce((b, t) => b + (p[t] - (t === c.gold ? 1 : 0)) ** 2, 0); }, 0) / withP.length;
      let cs = 0, moved = 0;
      const cw: string[] = [];
      for (const c of withP) {
        const r = latest.get(c.id)!;
        const pick = r.confidence! < CUTOFF ? up(r.pick!) : r.pick!;
        if (pick !== r.pick) moved++;
        const j = judge(c, pick);
        if (j.strict) cs++;
        if (j.weak) cw.push(c.id);
      }
      s.cutoff = { strict: cs / withP.length, tooWeak: cw, moved };
    }
  }
  return s;
}

export interface Comparison {
  both: number;
  agree: number;
  jevRightHaikuWrong: string[];
  haikuRightJevWrong: string[];
}

export function compareArms(cases: TierCase[], jevRows: BenchRow[], haikuRows: BenchRow[]): Comparison {
  const j = latestRows(jevRows), h = latestRows(haikuRows);
  const out: Comparison = { both: 0, agree: 0, jevRightHaikuWrong: [], haikuRightJevWrong: [] };
  for (const c of cases) {
    const a = j.get(c.id)?.pick, b = h.get(c.id)?.pick;
    if (!a || !b) continue;
    out.both++;
    if (a === b) out.agree++;
    if (a === c.gold && b !== c.gold) out.jevRightHaikuWrong.push(c.id);
    if (b === c.gold && a !== c.gold) out.haikuRightJevWrong.push(c.id);
  }
  return out;
}

export interface PassCheck {
  name: string;
  pass: boolean;
  detail: string;
}

/** Pass mark, fixed in advance: Jev strict accuracy within 3 points of Haiku, no more too-weak picks, cheaper per call, faster (p50). */
export function passMark(jev: ArmScore, haiku: ArmScore): { checks: PassCheck[]; complete: boolean } {
  const pct = (x: number) => `${(x * 100).toFixed(1)}%`;
  const diff = jev.strict - haiku.strict;
  const cheaper = jev.perCallUsd !== null && haiku.perCallUsd !== null && jev.perCallUsd < haiku.perCallUsd;
  const faster = jev.p50Ms !== null && haiku.p50Ms !== null && jev.p50Ms < haiku.p50Ms;
  return {
    complete: jev.n === jev.total && haiku.n === haiku.total,
    checks: [
      { name: "Jev strict accuracy within 3 points of Haiku", pass: diff >= -0.03 - 1e-9, detail: `Jev ${pct(jev.strict)} vs Haiku ${pct(haiku.strict)} (${diff >= 0 ? "+" : ""}${(diff * 100).toFixed(1)} points)` },
      { name: "no more too-weak picks than Haiku", pass: jev.tooWeak.length <= haiku.tooWeak.length, detail: `Jev ${jev.tooWeak.length} vs Haiku ${haiku.tooWeak.length}` },
      { name: "cheaper per call", pass: cheaper, detail: `Jev ${usd(jev.perCallUsd)} vs Haiku ${usd(haiku.perCallUsd)} (Haiku is list-price equivalent)` },
      { name: "faster (p50)", pass: faster, detail: `Jev ${ms(jev.p50Ms)} vs Haiku ${ms(haiku.p50Ms)}` },
    ],
  };
}

// ---- Markdown ----

const usd = (x: number | null) => (x === null ? "n/a" : `$${x.toFixed(6)}`);
const ms = (x: number | null) => (x === null ? "n/a" : `${Math.round(x)} ms`);
const p1 = (x: number) => `${(x * 100).toFixed(1)}%`;
const ids = (xs: string[]) => (xs.length ? xs.join(", ") : "none");

function renderArm(s: ArmScore): string {
  const L: string[] = [];
  L.push(`## ${s.arm}`);
  L.push(`n answered ${s.n} of ${s.total}; errors ${s.errors}${s.errors ? ` (${s.errorIds.join(", ")})` : ""}; not yet run ${s.missing}`);
  L.push(`- strict accuracy (= gold): ${p1(s.strict)} (${Math.round(s.strict * s.n)}/${s.n}), 95% Wilson ${p1(s.strictCi[0])} to ${p1(s.strictCi[1])}`);
  L.push(`- lenient accuracy (gold or second_ok): ${p1(s.lenient)} (${Math.round(s.lenient * s.n)}/${s.n}), 95% Wilson ${p1(s.lenientCi[0])} to ${p1(s.lenientCi[1])}`);
  L.push(`- too-weak picks: ${s.tooWeak.length} (${ids(s.tooWeak)})`);
  L.push(`- too-strong picks: ${s.tooStrong.length} (${ids(s.tooStrong)})`);
  L.push(`- by kind (strict): ${Object.entries(s.byKind).map(([k, v]) => `${k} ${v.strict}/${v.n}`).join(", ") || "none"}`);
  L.push(`- latency p50 ${ms(s.p50Ms)}, p95 ${ms(s.p95Ms)}`);
  const note = s.arm === "haiku" ? " (list-price equivalent from the CLI, not a bill)" : "";
  L.push(`- cost, all attempts: total ${usd(s.totalUsd)}, per call ${usd(s.perCallUsd)} over ${s.arm === "rules" ? "no" : s.callsWithCost} costed calls${note}`);
  L.push("", "Confusion (rows gold, columns pick):", "", `| gold \\ pick | ${TIERS.join(" | ")} |`, `|---|${TIERS.map(() => "---").join("|")}|`);
  TIERS.forEach((t, i) => L.push(`| ${t} | ${s.confusion[i].join(" | ")} |`));
  if (s.calibration) {
    L.push("", "Calibration:", "", "| confidence | n | mean confidence | strict accuracy |", "|---|---|---|---|");
    for (const b of s.calibration) L.push(`| ${b.bucket} | ${b.n} | ${b.meanConfidence === null ? "-" : b.meanConfidence.toFixed(3)} | ${b.strict === null ? "-" : p1(b.strict)} |`);
    if (s.brier !== undefined) L.push("", `Brier score against gold (3 classes, lower is better, 0 to 2): ${s.brier.toFixed(4)}`);
    if (s.cutoff) L.push(`Cutoff rule (top probability < ${CUTOFF}: one tier up, opus stays): moved ${s.cutoff.moved} picks; strict accuracy ${p1(s.cutoff.strict)}; too-weak picks ${s.cutoff.tooWeak.length} (${ids(s.cutoff.tooWeak)})`);
  }
  return L.join("\n");
}

/** The same rows with the cutoff rule applied to every pick. Cost and time do not change. */
export function applyUnsureRule(rows: BenchRow[]): BenchRow[] {
  return rows.map((r) => (r.pick && r.confidence !== undefined && r.confidence < CUTOFF ? { ...r, pick: up(r.pick) } : r));
}

export function renderReport(cases: TierCase[], rowsByArm: Partial<Record<Arm, BenchRow[]>>, opts: { unsureRule?: boolean } = {}): string {
  const L: string[] = [`# Tier bench`, "", `${cases.length} cases in file. Gold is the least capable tier that does the task. Costs for Haiku are list-price equivalents.`, ""];
  const scores: Partial<Record<Arm, ArmScore>> = {};
  for (const arm of ARMS) {
    const rows = rowsByArm[arm];
    if (!rows) continue;
    scores[arm] = scoreArm(arm, cases, rows);
    L.push(renderArm(scores[arm]!), "");
  }
  const jev = scores.jev, haiku = scores.haiku;
  if (jev && haiku) {
    const c = compareArms(cases, rowsByArm.jev!, rowsByArm.haiku!);
    L.push("## Jev vs Haiku", `Cases both answered: ${c.both}. Agree: ${c.agree}.`);
    L.push(`- Jev right, Haiku wrong (strict): ${c.jevRightHaikuWrong.length} (${ids(c.jevRightHaikuWrong)})`);
    L.push(`- Haiku right, Jev wrong (strict): ${c.haikuRightJevWrong.length} (${ids(c.haikuRightJevWrong)})`, "");
    const mark = (title: string, j: ArmScore) => {
      const pm = passMark(j, haiku);
      L.push(title);
      for (const k of pm.checks) L.push(`- ${k.pass ? "PASS" : "FAIL"}: ${k.name}. ${k.detail}`);
      const all = pm.checks.every((k) => k.pass);
      L.push(pm.complete ? `Overall: ${all ? "PASS" : "FAIL"}` : `Overall: INCOMPLETE. Jev answered ${j.n}/${j.total}, Haiku ${haiku.n}/${haiku.total}; the checks above use only answered cases and are not a verdict.`, "");
    };
    mark(opts.unsureRule ? "## Jev without the rule, for comparison" : "## Pass mark (fixed in advance)", jev);
    if (opts.unsureRule) mark(`## Pass mark (fixed in advance): Jev with the rule, top probability < ${CUTOFF} goes one tier up`, scoreArm("jev", cases, applyUnsureRule(rowsByArm.jev!)));
  }
  return L.join("\n");
}
