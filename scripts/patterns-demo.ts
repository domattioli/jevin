// Live demo of the four Jev patterns. One small run each, under the shared $10 ledger.
// Usage: node --experimental-strip-types scripts/patterns-demo.ts [route|verify|extract|rank|all] [--sg <structured-gist dir>]
// Needs TYPESAFE_API_KEY. Rank reads public CHILmesh issues from the GitHub API (GITHUB_TOKEN optional).
import fs from "node:fs";
import path from "node:path";
import { Budget } from "../src/judge/budget.ts";
import { parseCapUsd } from "../src/project/cap.ts";
import { evaluate, extractOne, JevDecider, mapToEnum, rankAgainst, route, verifyClaims, type RouteDef } from "../src/patterns/index.ts";

const args = process.argv.slice(2);
const sgAt = args.indexOf("--sg");
const sgDir = sgAt >= 0 ? args[sgAt + 1] : "sg";
// The word after --sg is a folder, not the pattern.
const which = args.find((a, i) => !a.startsWith("--") && (sgAt < 0 || i !== sgAt + 1)) ?? "all";
function die(msg: string): never {
  console.error(`patterns-demo: ${msg}`);
  process.exit(2);
}
if (!["all", "route", "verify", "extract", "rank"].includes(which)) die(`unknown pattern "${which}" (use route, verify, extract, rank or all)`);
let capUsd = 0;
try {
  capUsd = parseCapUsd(process.env.JEVIN_BUDGET_USD, "JEVIN_BUDGET_USD");
} catch (e) {
  die((e as Error).message);
}
const root = path.resolve(import.meta.dirname, "..");
const ex = (f: string) => JSON.parse(fs.readFileSync(path.join(root, "examples", "patterns", f), "utf8"));
const budget = new Budget(path.resolve(process.env.JEVIN_LEDGER ?? ".jevin/budget.json"), capUsd);
const decider = new JevDecider({ budget, logFile: path.resolve(".jevin/patterns/judge.log.jsonl") });
const out: string[] = [];
const say = (s = "") => {
  console.log(s);
  out.push(s);
};
const usd = () => budget.ledger.spentUsd;
let failed = false;
/** A failed Jev call falls back to another answer. The demo still exits 1, so a live run is not green by mistake. */
const failedCalls = (n: number) => {
  if (!n) return;
  failed = true;
  say(`- ERROR: no Jev answer for ${n} item(s)`);
};
const pc = (x: number | null) => (x === null ? "n/a" : `${Math.round(x * 100)}%`);

async function demoRoute() {
  const t0 = usd();
  const data = ex("routing-eval.json");
  const routes: RouteDef[] = data.routes.map((r: { id: string; description: string; match?: string[] }) => ({ ...r, match: r.match?.map((m) => new RegExp(m, "i")) }));
  // Existing router stand-in: first keyword hit, else null.
  const keywords: Record<string, RegExp> = {
    mesh_research: /mesh|quad|triang/i,
    dev_tooling: /\bci\b|deploy|repo|test/i,
    job_search: /recruit|resume|interview/i,
    travel: /flight|train|hotel/i,
    health_fitness: /calorie|sets?\b|workout/i,
  };
  const baseline = (m: string) => Object.keys(keywords).find((k) => keywords[k].test(m)) ?? null;
  const rep = await evaluate(
    data.cases.map((c: { id: string; message: string; gold: string }) => ({ id: c.id, input: c.message, gold: c.gold })),
    async (m: string) => {
      const d = await route(decider, { message: m }, { routes, threshold: 0.6, fallback: () => baseline(m) });
      return { value: d.route, source: d.source, ...(d.error ? { error: d.error } : {}) };
    },
    { baseline },
  );
  say(`## Routing (${rep.n} labeled messages, 5 routes)`);
  say(`- accuracy when decided: ${pc(rep.accuracy)} · misroutes: ${rep.wrong} · fallback rate: ${pc(rep.fallbackRate)} · rules only: ${pc(rep.ruleRate)} · errors: ${rep.errors}`);
  say(`- end to end: ${pc(rep.endToEndAccuracy)} · keyword router alone: ${pc(rep.baseline?.accuracy ?? null)} · agree: ${pc(rep.baseline?.agreeWithNew ?? null)}`);
  say(`- latency p50 ${rep.latencyMs.p50.toFixed(0)} ms, p95 ${rep.latencyMs.p95.toFixed(0)} ms · spend $${(usd() - t0).toFixed(6)}`);
  failedCalls(rep.errors);
  for (const m of rep.misses) say(`  - miss ${m.id}: gold ${m.gold}, got ${m.got ?? "none"} (${m.source})`);
}

async function demoVerify() {
  const t0 = usd();
  const data = ex("verify-sg.json");
  const passage = fs.readFileSync(path.join(sgDir, data.passage_file), "utf8");
  const items = data.claims.map((c: { id: string; claim: string }) => ({ id: c.id, claim: c.claim, passage }));
  const v = await verifyClaims(decider, items);
  const gold = Object.fromEntries(data.claims.map((c: { id: string; gold: string }) => [c.id, c.gold]));
  const right = v.filter((x) => x.verdict === gold[x.id]).length;
  say(`## Verification (${v.length} claims vs the structured-gist hook-fix-recap source)`);
  say(`- right: ${right}/${v.length} · unsure: ${v.filter((x) => x.verdict === "unsure").length} · errors: ${v.filter((x) => x.verdict === "error").length} · spend $${(usd() - t0).toFixed(6)}`);
  failedCalls(v.filter((x) => x.verdict === "error").length);
  for (const x of v) say(`  - ${x.id} ${x.verdict} (gold ${gold[x.id]}, ${x.source}): ${x.reason}`);
}

async function demoExtract() {
  const t0 = usd();
  const data = ex("extract-eval.json");
  const pattern = /\b(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec) \d{1,2}\b/;
  const d = await evaluate(
    data.dates.map((c: { id: string; text: string; gold: string | null }) => ({ id: c.id, input: c.text, gold: c.gold ?? "(none)" })),
    async (text: string) => {
      const r = await extractOne(decider, { field: "reply_by", description: "the date by which the reader must reply, pay or send something", text, pattern });
      return { value: r.value ?? (r.source === "fallback" ? null : "(none)"), source: r.source, ...(r.error ? { error: r.error } : {}) };
    },
  );
  const s = await evaluate(
    data.statuses.cases.map((c: { id: string; value: string; gold: string }) => ({ id: c.id, input: c.value, gold: c.gold })),
    async (value: string) => {
      const r = await mapToEnum(decider, { field: "status", value, allowed: data.statuses.allowed });
      return { value: r.value, source: r.source, ...(r.error ? { error: r.error } : {}) };
    },
  );
  say(`## Extraction`);
  say(`- reply-by date, ${d.n} messages: end to end ${pc(d.endToEndAccuracy)} · fallback ${pc(d.fallbackRate)} · rules only ${pc(d.ruleRate)}`);
  say(`- status to enum, ${s.n} values: end to end ${pc(s.endToEndAccuracy)} · fallback ${pc(s.fallbackRate)} · rules only ${pc(s.ruleRate)} · spend $${(usd() - t0).toFixed(6)}`);
  failedCalls(d.errors + s.errors);
  for (const m of [...d.misses, ...s.misses]) say(`  - miss ${m.id}: gold ${m.gold}, got ${m.got ?? "none"} (${m.source})`);
}

async function demoRank() {
  const t0 = usd();
  const query = "quad quality changes when vertex order changes";
  const headers: Record<string, string> = { accept: "application/vnd.github+json", "user-agent": "jevin-demo" };
  if (process.env.GITHUB_TOKEN) headers.authorization = `Bearer ${process.env.GITHUB_TOKEN}`;
  const res = await fetch("https://api.github.com/repos/domattioli/CHILmesh/issues?state=all&per_page=30", { headers });
  if (!res.ok) throw new Error(`GitHub issues: HTTP ${res.status}`);
  const issues = ((await res.json()) as { number: number; title: string; body: string | null; pull_request?: unknown }[]).filter((i) => !i.pull_request).slice(0, 18);
  const items = issues.map((i) => ({ id: `#${i.number}`, text: `${i.title}\n${(i.body ?? "").slice(0, 400)}` }));
  const r = await rankAgainst(decider, query, items);
  say(`## Ranking (${items.length} CHILmesh issues vs "${query}")`);
  say(`- labels: ${["same_bug", "related", "unrelated"].map((l) => `${l} ${r.filter((x) => x.label === l).length}`).join(", ")} · unsure: ${r.filter((x) => x.source === "fallback").length} · spend $${(usd() - t0).toFixed(6)}`);
  failedCalls(r.filter((x) => x.label === null).length);
  for (const x of r.slice(0, 5)) say(`  - ${x.id} ${x.label ?? "none"} score ${x.score?.toFixed(2) ?? "n/a"}: ${issues.find((i) => `#${i.number}` === x.id)?.title}`);
}

const demos: Record<string, () => Promise<void>> = { route: demoRoute, verify: demoVerify, extract: demoExtract, rank: demoRank };
for (const [name, fn] of Object.entries(demos)) {
  if (which !== "all" && which !== name) continue;
  try {
    await fn();
  } catch (e) {
    failed = true;
    say(`## ${name}: ERROR ${(e as Error).message}`);
  }
  say();
}
say(`total Jev spend $${usd().toFixed(6)} of $${budget.ledger.capUsd}`);
if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, out.join("\n") + "\n");
process.exit(failed ? 1 : 0);
