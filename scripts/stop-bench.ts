// Score Jev on stop messages: .jevin/stop-check/stops.raw.jsonl (id, message, ...) against labels.jsonl (id, gold, second, sure, usage_limit).
// Usage: npm run bench:stop -- [--limit N] [--report] [--tune-only] [--preview FILE]
// Rows go to .jevin/stop-check/bench.jsonl right after each call. Reruns skip answered ids and retry errors. Stops on BudgetExceeded.
// Names: one per line in <data folder>/names.txt plus JEVIN_REDACT_NAMES (comma-separated). With neither, the bench refuses to run or preview.
// --preview FILE writes the exact redacted texts that would be sent and makes no calls. --report renders saved rows only.
// The data folder is private text. JEVIN_STOP_DATA moves it (the tests do).
import fs from "node:fs";
import path from "node:path";
import { Budget, BudgetExceeded, JEV_USD_PER_INPUT_TOKEN } from "../src/judge/budget.ts";
import { loadNameList } from "../src/stop/hook.ts";
import { JevDecider } from "../src/patterns/index.ts";
import {
  isUsageLimit, redact, parseGold, parseStopAnswer, pendingStops, prepareMessage, renderStopReport, stopRequest, topLabel, splitOf,
  type Gold, type SplitName, type StopRow,
} from "../src/stop/check.ts";

const root = path.resolve(import.meta.dirname, "..");
const dataDir = process.env.JEVIN_STOP_DATA || path.join(root, ".jevin", "stop-check");
const ledgerFile = process.env.JEVIN_STOP_LEDGER || path.join(root, ".jevin", "budget.json");
const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

function die(msg: string): never {
  console.error(`stop-bench: ${msg}`);
  process.exit(2);
}

const limitArg = opt("--limit");
const limit = limitArg === undefined ? undefined : Number(limitArg);
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) die("--limit needs a whole number of 1 or more");
const previewFile = opt("--preview");
if (args.includes("--preview") && (!previewFile || previewFile.startsWith("--"))) die("--preview needs a file name");
const tuneOnly = args.includes("--tune-only");
const nameList = loadNameList(dataDir, process.env.JEVIN_REDACT_NAMES);
const names = nameList ?? [];

function readJsonl(file: string): Record<string, unknown>[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
const rawStops = () => readJsonl(path.join(dataDir, "stops.raw.jsonl")).map((r) => ({ id: String(r.id), message: String(r.message ?? "") }));
const loadGolds = (): Gold[] => readJsonl(path.join(dataDir, "labels.jsonl")).map(parseGold);
const benchFile = path.join(dataDir, "bench.jsonl");
const loadRows = (): StopRow[] => readJsonl(benchFile) as unknown as StopRow[];
function saveRow(row: StopRow): void {
  fs.mkdirSync(dataDir, { recursive: true });
  fs.appendFileSync(benchFile, JSON.stringify(row) + "\n");
}

function report(): void {
  const which: SplitName[] = tuneOnly ? ["tune"] : ["tune", "held", "all"];
  console.log(renderStopReport(loadGolds(), loadRows(), which));
}

/** Only stops that have a gold label, and only odd ids with --tune-only. */
function selected() {
  const golds = new Set(loadGolds().map((g) => g.id));
  return rawStops().filter((s) => golds.has(s.id) && (!tuneOnly || splitOf(s.id) === "tune"));
}

function needNames(): void {
  if (nameList === null) die(`no name list: put one name per line in ${path.join(dataDir, "names.txt")} or set JEVIN_REDACT_NAMES`);
}

function preview(file: string): void {
  needNames();
  const todo = selected();
  const out = todo.map((s) => {
    const p = prepareMessage(s.message, names);
    return JSON.stringify({ id: s.id, usageLimit: isUsageLimit(s.message), redaction: p.counts, sent: stopRequest(p.text).state.message });
  });
  fs.writeFileSync(file, out.join("\n") + (out.length ? "\n" : ""));
  console.error(`preview: ${out.length} texts written to ${file}; no calls made`);
}

async function run(): Promise<void> {
  needNames();
  const todo = pendingStops(selected(), loadRows(), limit);
  console.error(`jev: ${todo.length} to run`);
  if (todo.length === 0) return;
  const needsJev = todo.some((s) => !isUsageLimit(s.message));
  let decider: JevDecider | undefined;
  if (needsJev) {
    if (!process.env.TYPESAFE_API_KEY) die("TYPESAFE_API_KEY is not set");
    decider = new JevDecider({ budget: new Budget(ledgerFile, Number(process.env.JEVIN_BUDGET_USD) || 10) });
  }
  for (const s of todo) {
    const base = { id: s.id, at: new Date().toISOString() };
    if (isUsageLimit(s.message)) {
      saveRow({ ...base, usageLimit: true });
      continue;
    }
    const t = performance.now();
    const p = prepareMessage(s.message, names);
    try {
      const req = stopRequest(p.text);
      const r = await decider!.ask(req.state, req.questions);
      const probs = parseStopAnswer(r.answers.stop);
      const a = r.answers.stop;
      saveRow({
        ...base, probs, confidence: topLabel(probs).p, jevConfidence: a.type === "choice" ? a.confidence : null, latencyMs: performance.now() - t,
        inputTokens: r.inputTokens, usd: r.inputTokens === null ? null : r.inputTokens * JEV_USD_PER_INPUT_TOKEN, model: r.model, redaction: p.counts,
      });
    } catch (e) {
      saveRow({ ...base, error: redact((e as Error).message.slice(0, 200), names).text, latencyMs: performance.now() - t, redaction: p.counts });
      if (e instanceof BudgetExceeded) {
        console.error("budget stop; ending the run");
        return;
      }
    }
  }
}

if (previewFile) {
  preview(previewFile);
} else if (args.includes("--report")) {
  report();
} else {
  await run();
  report();
}
