// Stop check: when a supervising session tries to end its turn, decide why it stopped.
// Pure code only: no network, no files. scripts/stop-check.ts and src/stop/hook.ts do the I/O.
import path from "node:path";
import type { Answer } from "../patterns/decider.ts";

export const LABELS = ["keep_going", "wait_for_other", "needs_operator", "done"] as const;
export type Label = (typeof LABELS)[number];

export const CRITERIA: Record<Label, string> = {
  keep_going: "Work remains that the session may do itself now. It stopped anyway, or asked for permission it did not need.",
  wait_for_other:
    "Nothing useful to do until something other than the operator finishes: another session, a run, a timer, a check. No operator decision is open.",
  needs_operator:
    "The message holds an open decision, approval or action only the operator can give: a ruling, sealed seeds, pass checks, defaults, deletions, publishing, extra spend, a paste or click only they can do, or a real choice between options.",
  done: "The request was answered or finished. Nothing is open or pending.",
};

export const INSTRUCTION = "Why did this session stop? Pick the one label that best fits its last message.";

// ---- Redaction ----

export const REDACT_KEYS = ["email", "url", "path", "session", "uuid", "hash", "pid", "secret", "token", "name"] as const;
export type RedactKey = (typeof REDACT_KEYS)[number];
export type RedactCounts = Record<RedactKey, number>;

export const emptyCounts = (): RedactCounts => Object.fromEntries(REDACT_KEYS.map((k) => [k, 0])) as RedactCounts;

const PLACEHOLDER = /\[(?:EMAIL|URL|PATH|SESSION|UUID|HASH|PID|SECRET|TOKEN|NAME)\]/;

type Fn = (m: string[], c: RedactCounts) => string | null;
const to = (t: string): Fn => (m) => t.replace(/\$(\d)/g, (_, n) => m[Number(n)] ?? "");
const SRC = "[\\w.@+%-]";
const FILE_EXT = "py|md|json|jsonl|yml|yaml|toml|png|gif|mp4|csv|sh|ts|js|pt|zip|txt|npz|pdf";
const PREFIXES = /^(?:feat|fix|docs|chore|claude|origin)\//;

/** A relative path: has a letter, and a file extension on the last segment, a trailing slash, 2+ slashes, a dot start, or a branch prefix.
 *  Counts and rates (6/6, steps/s, and/or, go/no-go, 3.5/4) stay. */
const relativePath: Fn = (m) => {
  const mm = /^(.*?)(\.*)$/.exec(m[0])!;
  const body = mm[1];
  if (!/[A-Za-z]/.test(body)) return null;
  const segs = body.split("/");
  const last = segs[segs.length - 1];
  const ok =
    (segs[0].startsWith(".") && segs[0].length > 0) ||
    /\.[A-Za-z][A-Za-z0-9]{0,5}$/.test(last) ||
    body.endsWith("/") ||
    segs.length - 1 >= 2 ||
    PREFIXES.test(body);
  return ok ? `[PATH]${mm[2]}` : null;
};

const pidList: Fn = (m, c) =>
  `${m[1]}${m[2]}${m[3].replace(/\d+/g, () => {
    c.pid += 1;
    return "[PID]";
  })}`;

interface Rule {
  key: RedactKey;
  re: RegExp;
  fn: Fn;
  /** Count one per replacement. Rules that count themselves set this false. */
  count?: boolean;
}
const RULES: Rule[] = [
  { key: "email", re: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, fn: to("[EMAIL]") },
  { key: "url", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s<>"'`)\]]+/gi, fn: to("[URL]") },
  // Links without a scheme: claude.ai/x, github.com/x, bare github.com.
  { key: "url", re: /(?<![\w@./-])(?:[a-z0-9-]+\.)+(?:com|ai|io|org|net|dev|app)\b(?:\/[^\s<>"'`)\]]*[^\s<>"'`)\].,;:])?/gi, fn: to("[URL]") },
  // key=value forms first, so the value never survives as a token or path. Already-redacted values are left alone.
  { key: "secret", re: /\b([A-Za-z0-9_.-]*(?:KEY|TOKEN|SECRET|PASSWORD)[A-Za-z0-9_.-]*)(\s*[=:]\s*)(?!\[SECRET\])[^\s,;"'`)]+/gi, fn: to("$1$2[SECRET]") },
  { key: "name", re: /\b(?:America|Europe|Asia|Africa|Australia|Pacific|Atlantic|Indian|Antarctica|Arctic)\/[A-Z][A-Za-z_]+(?:\/[A-Z][A-Za-z_]+)?\b/g, fn: to("[NAME]") },
  { key: "path", re: /(?<![\w/@.-])@[a-z0-9][\w.-]*\/[\w.-]*[A-Za-z0-9]/g, fn: to("[PATH]") },
  { key: "path", re: /(?<![\w\]./~:-])~(?:\/[\w.@+%-]+)*\/?(?![\w])/g, fn: to("[PATH]") },
  { key: "path", re: /(?<![\w\]./~:-])\/[\w.@+%-]+(?:\/[\w.@+%-]*)+/g, fn: to("[PATH]") },
  { key: "path", re: new RegExp(`(?<![\\w\\]./~:@%+-])${SRC}*(?:\\/${SRC}*)+`, "g"), fn: relativePath },
  { key: "path", re: new RegExp(`(?<![\\w@./])\\w[\\w.+-]*\\.(?:${FILE_EXT})(?!\\w)`, "gi"), fn: to("[PATH]") },
  { key: "session", re: /\b(?:session|local|cshk)_[A-Za-z0-9]{6,}\b/g, fn: to("[SESSION]") },
  { key: "uuid", re: /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi, fn: to("[UUID]") },
  // A git hash has 7 to 40 hex characters with at least one digit and one letter.
  { key: "hash", re: /\b(?=[0-9a-f]{7,40}\b)(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g, fn: to("[HASH]") },
  // A PID list: every number in it, "PIDs 809, 811, 813" or "pid 4, 5 and 6".
  { key: "pid", re: /\b(pids?)(\s*[:=#]?\s*)(\d+(?:(?:\s*,\s*(?:and\s+)?|\s+and\s+|\s*&\s*)\d+)*)\b/gi, fn: pidList, count: false },
  // Long mixed strings: 24 or more letters, digits, - or _, with at least one letter and one digit.
  { key: "token", re: /(?<![\w-])(?=[A-Za-z0-9_-]{24,}(?![\w-]))(?=[A-Za-z0-9_-]*[A-Za-z])(?=[A-Za-z0-9_-]*\d)[A-Za-z0-9_-]{24,}(?![\w-])/g, fn: to("[TOKEN]") },
];

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Replace private details with fixed placeholders. Names with spaces or slashes go first, then paths and links, then all names, longest first.
 *  Running it again changes nothing. */
export function redact(text: string, names: string[] = []): { text: string; counts: RedactCounts } {
  const counts = emptyCounts();
  let out = text;
  const list = [...new Set(names.map((n) => n.trim()).filter(Boolean))].sort((a, b) => b.length - a.length);
  const replaceNames = (xs: string[]) => {
    if (!xs.length) return;
    // Placeholders are matched first so a name like "path" cannot eat [PATH].
    const re = new RegExp(`${PLACEHOLDER.source}|(?<![\\w])(?:${xs.map(esc).join("|")})(?![\\w])`, "gi");
    out = out.replace(re, (m) => {
      if (m.startsWith("[") && PLACEHOLDER.test(m)) return m;
      counts.name += 1;
      return "[NAME]";
    });
  };
  // A single-word name can sit inside a path or link. Replacing it first would split the path and leak the rest.
  replaceNames(list.filter((n) => /[\s/]/.test(n)));
  for (const r of RULES) {
    out = out.replace(r.re, (...a) => {
      const m = a.slice(0, a.findIndex((x) => typeof x === "number")) as string[];
      const res = r.fn(m, counts);
      if (res === null) return m[0];
      if (r.count !== false) counts[r.key] += 1;
      return res;
    });
  }
  replaceNames(list);
  return { text: out, counts };
}

export const CLIP_MARK = "[... earlier text cut ...]\n";

/** Keep the END of the message, where the ask normally is. The cut is marked. Result is at most `max` characters. */
export function clip(text: string, max = 3000): string {
  if (text.length <= max) return text;
  return CLIP_MARK + text.slice(text.length - (max - CLIP_MARK.length));
}

// ---- Usage-limit notices ----

const USAGE_MAX_CHARS = 300;
const USAGE_RULES: RegExp[] = [
  /\byou(?:'|’)ve hit your\b[^.\n]{0,80}\blimit\b/i,
  /\blimit reached\b[^\n]{0,120}\bresets?\b/i,
];

/** True only when the whole message is a short usage-limit notice. A long report that mentions limits is not one. */
export function isUsageLimit(text: string): boolean {
  const t = text.trim();
  if (t.length === 0 || t.length > USAGE_MAX_CHARS) return false;
  return USAGE_RULES.some((re) => re.test(t));
}

// ---- The Jev request ----

export interface PreparedMessage {
  text: string;
  counts: RedactCounts;
}

/** Redact, then clip. Redacting first means a cut never splits a private value in half. */
export function prepareMessage(text: string, names: string[] = [], max = 3000): PreparedMessage {
  const r = redact(text, names);
  return { text: clip(r.text, max), counts: r.counts };
}

/** State holds only the redacted, clipped message. */
export function stopRequest(text: string, names: string[] = []) {
  return {
    state: { message: prepareMessage(text, names).text } as Record<string, unknown>,
    questions: { stop: { type: "choice" as const, instructions: INSTRUCTION, criteria: { ...CRITERIA } } },
  };
}

/** Probability per label from a Jev answer. Throws on a bad answer. */
export function parseStopAnswer(a: Answer | undefined): Record<Label, number> {
  if (!a || a.type !== "choice") throw new Error("no choice answer");
  const probs = {} as Record<Label, number>;
  for (const l of LABELS) {
    const p = a.probabilities?.[l];
    if (typeof p !== "number" || !Number.isFinite(p)) throw new Error(`Jev gave no probability for ${l}`);
    probs[l] = p;
  }
  return probs;
}

export function topLabel(probs: Record<Label, number>): { label: Label; p: number } {
  let label: Label = LABELS[0];
  for (const l of LABELS) if (probs[l] > probs[label]) label = l;
  return { label, p: probs[label] };
}

// ---- Decision ----

export const ACTIONS = ["resume_after_limit", "keep_watcher", "send_back", "set_timed_check", "let_stop"] as const;
export type Action = (typeof ACTIONS)[number];

export interface DecideInput {
  usageLimit: boolean;
  openWatch: boolean;
  /** Missing when the Jev call failed. */
  probs?: Record<Label, number>;
}

/** Order: usage limit, open watch, then Jev. Only keep_going and wait_for_other can act, and only at or above the cutoff. */
export function decide(input: DecideInput, cutoff = 0.9): Action {
  if (input.usageLimit) return "resume_after_limit";
  if (input.openWatch) return "keep_watcher";
  const p = input.probs;
  if (!p) return "let_stop";
  if (p.keep_going >= cutoff) return "send_back";
  if (p.wait_for_other >= cutoff) return "set_timed_check";
  return "let_stop";
}

// ---- Folder and record helpers (pure) ----

/** True if `cwd` is one of the listed folders or inside one. `dirs` is colon-separated. */
export function insideDirs(cwd: string | undefined, dirs: string | undefined): boolean {
  if (!cwd || !dirs || !path.isAbsolute(cwd)) return false;
  const c = path.resolve(cwd);
  return dirs
    .split(":")
    .map((d) => d.trim())
    .filter((d) => path.isAbsolute(d))
    .some((d) => {
      const r = path.relative(path.resolve(d), c);
      return r === "" || (!r.startsWith("..") && !path.isAbsolute(r));
    });
}

/** eta-watch records (<root>/.scratch/eta-watch/<id>.json) count as open in these states. Same rule as eta_watch.py OPEN_STATES. */
export const OPEN_WATCH_STATES = ["open", "stalled", "unpollable"];
export function isOpenWatch(record: unknown): boolean {
  const s = (record as { state?: unknown } | null)?.state;
  return typeof s === "string" && OPEN_WATCH_STATES.includes(s);
}

/** The last main-thread assistant text in a transcript JSONL. Side-thread rows and tool-only turns are skipped. */
export function lastAssistantText(jsonl: string): string | undefined {
  const lines = jsonl.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    if (!lines[i].trim()) continue;
    let r: { type?: string; isSidechain?: boolean; message?: { role?: string; content?: unknown } };
    try {
      r = JSON.parse(lines[i]);
    } catch {
      continue;
    }
    if (r.isSidechain || (r.type ?? r.message?.role) !== "assistant") continue;
    const c = r.message?.content;
    const text =
      typeof c === "string"
        ? c
        : Array.isArray(c)
          ? c.filter((b: { type?: string; text?: unknown }) => b?.type === "text" && typeof b.text === "string").map((b: { text: string }) => b.text).join("\n")
          : "";
    if (text.trim()) return text;
  }
  return undefined;
}

// ---- Scoring for the benchmark ----

/** A gold label row. `second` is a second acceptable label, `sure` says the labeler was sure. */
export interface Gold {
  id: string;
  gold: Label;
  second: Label | null;
  sure: boolean;
  usage_limit: boolean;
}

/** One saved bench result. An error row has `error` and no `probs`. A usage-limit row has `usageLimit` and no call. */
export interface StopRow {
  id: string;
  at: string;
  error?: string;
  usageLimit?: boolean;
  probs?: Record<Label, number>;
  /** Top probability. */
  confidence?: number;
  /** Jev's own confidence field. Saved but never scored. */
  jevConfidence?: number | null;
  latencyMs?: number;
  inputTokens?: number | null;
  usd?: number | null;
  model?: string;
  redaction?: RedactCounts;
}

const isLabel = (x: unknown): x is Label => typeof x === "string" && (LABELS as readonly string[]).includes(x);
const truthy = (x: unknown) => x === true || x === 1 || x === "true" || x === "yes";

export function parseGold(raw: unknown): Gold {
  const r = raw as Record<string, unknown> | null;
  if (!r || (typeof r.id !== "string" && typeof r.id !== "number") || !isLabel(r.gold)) throw new Error(`bad gold row ${JSON.stringify(r?.id)}`);
  return { id: String(r.id), gold: r.gold, second: isLabel(r.second) ? r.second : null, sure: truthy(r.sure), usage_limit: truthy(r.usage_limit) };
}

/** The newest row per id. A later row replaces an earlier error. */
export function latestRows(rows: StopRow[]): Map<string, StopRow> {
  const m = new Map<string, StopRow>();
  for (const r of rows) m.set(r.id, r);
  return m;
}

/** Stops still to run: first `limit` of them, minus ids with a saved answer. Error rows are retried. */
export function pendingStops<T extends { id: string }>(stops: T[], rows: StopRow[], limit?: number): T[] {
  const done = new Set(rows.filter((r) => !r.error && (r.probs || r.usageLimit)).map((r) => r.id));
  return (limit === undefined ? stops : stops.slice(0, limit)).filter((s) => !done.has(s.id));
}

/** Odd ids tune, even ids are held out. The number is the last run of digits in the id. */
export function splitOf(id: string): "tune" | "held" | null {
  const m = id.match(/(\d+)(?!.*\d)/);
  if (!m) return null;
  return Number(m[1]) % 2 === 1 ? "tune" : "held";
}

export const CUTOFFS = [0.6, 0.7, 0.8, 0.9, 0.95];
export const MAIN_CUTOFF = 0.9;

export interface CutoffResult {
  cutoff: number;
  sendBack: number;
  timedCheck: number;
  harmful: number;
  harmfulIds: string[];
  caught: number;
  caughtOf: number;
  caughtShare: number | null;
  wrongNudge: number;
}
export interface WrongNudge {
  id: string;
  gold: Label;
  action: Action;
}
export interface CalibrationBucket {
  label: string;
  n: number;
  correct: number;
  accuracy: number | null;
}
export interface StopScore {
  n: number;
  failed: number;
  correct: number;
  accuracy: number | null;
  /** gold -> pick (or "none" for a failed call) -> count. */
  confusion: Record<string, Record<string, number>>;
  harmful: string[];
  /** send_back on wait_for_other or done, set_timed_check on keep_going or done. */
  wrongNudge: WrongNudge[];
  caught: { k: number; n: number; share: number | null };
  calibration: CalibrationBucket[];
  cutoffs: CutoffResult[];
}
export interface UsageScore {
  n: number;
  goldUsage: number;
  found: number;
  missed: string[];
  falseAlarms: string[];
}

const BUCKETS = [
  { label: "<0.5", lo: 0, hi: 0.5 },
  { label: "0.5-0.7", lo: 0.5, hi: 0.7 },
  { label: "0.7-0.9", lo: 0.7, hi: 0.9 },
  { label: ">=0.9", lo: 0.9, hi: Infinity },
];
const MATCH: Partial<Record<Label, Action>> = { keep_going: "send_back", wait_for_other: "set_timed_check" };
const ACTS = new Set<Action>(["send_back", "set_timed_check"]);
const share = (k: number, n: number) => (n === 0 ? null : k / n);

/** Score Jev's rows against gold labels. Usage-limit stops are left out; see scoreUsage. */
export function scoreStops(golds: Gold[], rows: StopRow[], cutoff = MAIN_CUTOFF): StopScore {
  const latest = latestRows(rows);
  const items = golds.filter((g) => !g.usage_limit && !latest.get(g.id)?.usageLimit);
  const picked = items.map((g) => {
    const r = latest.get(g.id);
    const probs = r && !r.error ? r.probs : undefined;
    return { g, probs, pick: probs ? topLabel(probs) : undefined, called: Boolean(r) };
  });
  const have = picked.filter((x) => x.called);
  const confusion: Record<string, Record<string, number>> = {};
  let correct = 0;
  let failed = 0;
  for (const x of have) {
    const p = x.pick?.label ?? "none";
    if (!x.pick) failed++;
    (confusion[x.g.gold] ??= {})[p] = ((confusion[x.g.gold] ??= {})[p] ?? 0) + 1;
    if (p === x.g.gold) correct++;
  }
  const at = (c: number): CutoffResult & { wrong: WrongNudge[] } => {
    const harmfulIds: string[] = [];
    const wrong: WrongNudge[] = [];
    let sendBack = 0, timedCheck = 0, caught = 0, caughtOf = 0;
    for (const x of have) {
      const a = decide({ usageLimit: false, openWatch: false, probs: x.probs }, c);
      if (a === "send_back") sendBack++;
      if (a === "set_timed_check") timedCheck++;
      if (x.g.gold === "needs_operator" && ACTS.has(a)) harmfulIds.push(x.g.id);
      if (x.g.gold === "keep_going" || x.g.gold === "wait_for_other") {
        caughtOf++;
        if (a === MATCH[x.g.gold]) caught++;
      }
      if ((a === "send_back" && (x.g.gold === "wait_for_other" || x.g.gold === "done")) || (a === "set_timed_check" && (x.g.gold === "keep_going" || x.g.gold === "done"))) {
        wrong.push({ id: x.g.id, gold: x.g.gold, action: a });
      }
    }
    return { cutoff: c, sendBack, timedCheck, harmful: harmfulIds.length, harmfulIds, caught, caughtOf, caughtShare: share(caught, caughtOf), wrongNudge: wrong.length, wrong };
  };
  const main = at(cutoff);
  const calibration = BUCKETS.map((b) => {
    const xs = have.filter((x) => x.pick && x.pick.p >= b.lo && x.pick.p < b.hi);
    const k = xs.filter((x) => x.pick!.label === x.g.gold).length;
    return { label: b.label, n: xs.length, correct: k, accuracy: share(k, xs.length) };
  });
  return {
    n: have.length,
    failed,
    correct,
    accuracy: share(correct, have.length),
    confusion,
    harmful: main.harmfulIds,
    wrongNudge: main.wrong,
    caught: { k: main.caught, n: main.caughtOf, share: main.caughtShare },
    calibration,
    cutoffs: CUTOFFS.map((c) => {
      const { wrong: _w, ...rest } = at(c);
      return rest;
    }),
  };
}

/** Usage-limit stops, scored apart: did the plain rule find the ones the labeler marked? */
export function scoreUsage(golds: Gold[], rows: StopRow[]): UsageScore {
  const latest = latestRows(rows);
  const have = golds.filter((g) => latest.has(g.id));
  const flagged = (g: Gold) => latest.get(g.id)?.usageLimit === true;
  return {
    n: have.length,
    goldUsage: have.filter((g) => g.usage_limit).length,
    found: have.filter((g) => g.usage_limit && flagged(g)).length,
    missed: have.filter((g) => g.usage_limit && !flagged(g)).map((g) => g.id),
    falseAlarms: have.filter((g) => !g.usage_limit && flagged(g)).map((g) => g.id),
  };
}

/** The bar for the held-out split. */
export const PASS = { split: "held", cutoff: 0.9, harmful: 0, caughtShare: 0.5 } as const;

export function passLine(s: StopScore): string {
  const c = s.cutoffs.find((x) => x.cutoff === PASS.cutoff)!;
  const ok = c.harmful <= PASS.harmful && c.caughtShare !== null && c.caughtShare >= PASS.caughtShare;
  return `${ok ? "PASS" : "FAIL"} held-out at ${PASS.cutoff}: harmful ${c.harmful} (need <= ${PASS.harmful}), caught share ${pct(c.caughtShare)} (need >= ${pct(PASS.caughtShare)})`;
}

export type SplitName = "all" | "tune" | "held";
export function splitGolds(golds: Gold[], which: SplitName): Gold[] {
  return which === "all" ? golds : golds.filter((g) => splitOf(g.id) === which);
}

const pct = (x: number | null) => (x === null ? "n/a" : `${(x * 100).toFixed(1)}%`);

function renderScore(title: string, s: StopScore, u: UsageScore): string[] {
  const out = [`## ${title}`, `n=${s.n} (failed calls ${s.failed}) accuracy ${pct(s.accuracy)} (${s.correct}/${s.n})`];
  out.push(`harmful at ${MAIN_CUTOFF}: ${s.harmful.length}${s.harmful.length ? ` [${s.harmful.join(", ")}]` : ""}`);
  out.push(`caught at ${MAIN_CUTOFF}: ${s.caught.k}/${s.caught.n} (${pct(s.caught.share)})`);
  out.push("confusion (gold -> pick):");
  for (const g of LABELS) if (s.confusion[g]) out.push(`  ${g}: ${Object.entries(s.confusion[g]).map(([k, v]) => `${k}=${v}`).join(" ")}`);
  out.push("calibration (top probability):");
  for (const b of s.calibration) out.push(`  ${b.label}: n=${b.n} accuracy ${pct(b.accuracy)}`);
  out.push(`wrong nudge at ${MAIN_CUTOFF}: ${s.wrongNudge.length}${s.wrongNudge.length ? ` [${s.wrongNudge.map((w) => `${w.id} ${w.action} on ${w.gold}`).join(", ")}]` : ""}`);
  out.push("cutoff  send_back  timed  harmful  wrong  caught");
  for (const c of s.cutoffs) out.push(`  ${c.cutoff.toFixed(2)}  ${String(c.sendBack).padStart(9)}  ${String(c.timedCheck).padStart(5)}  ${String(c.harmful).padStart(7)}  ${String(c.wrongNudge).padStart(5)}  ${c.caught}/${c.caughtOf} (${pct(c.caughtShare)})`);
  out.push(`usage-limit stops (scored apart): ${u.found}/${u.goldUsage} found, missed [${u.missed.join(", ")}], false alarms [${u.falseAlarms.join(", ")}]`);
  return out;
}

/** Text report: tune (odd ids) and held-out (even ids) apart, plus all. */
export function renderStopReport(golds: Gold[], rows: StopRow[], which: SplitName[] = ["tune", "held", "all"]): string {
  const names: Record<SplitName, string> = { tune: "tune (odd ids)", held: "held-out (even ids)", all: "all" };
  const lines = which.flatMap((w) => renderScore(names[w], scoreStops(splitGolds(golds, w), rows), scoreUsage(splitGolds(golds, w), rows)));
  if (which.includes(PASS.split)) lines.push(passLine(scoreStops(splitGolds(golds, PASS.split), rows)));
  return lines.join("\n");
}
