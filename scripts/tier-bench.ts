// Score three tier classifiers (Jev, Claude Haiku, keyword rules) on examples/patterns/tier-eval.json.
// Usage: npm run bench:tier -- [--arms jev,haiku,rules] [--limit N] [--report] [--unsure-rule] [--eval FILE] [--out DIR] [--ledger FILE]
// --unsure-rule also scores Jev with "top probability below 0.6: one tier up" against Haiku as it is. Use a separate --out per task file.
// Rows go to .jevin/tier-bench/<arm>.jsonl right after each call. Reruns skip answered ids and retry errors.
// --report renders from saved rows only and makes no calls. Jev needs TYPESAFE_API_KEY and the shared ledger.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { Budget, BudgetExceeded, JEV_USD_PER_INPUT_TOKEN } from "../src/judge/budget.ts";
import { JevDecider } from "../src/patterns/index.ts";
import {
  ARMS, HAIKU_SYSTEM, haikuPrompt, jevRequest, keywordRule, parseCliOutput, parseEval, parseProbs, pendingCases, renderReport, TIERS,
  type Arm, type BenchRow, type TierCase, type TierEval,
} from "../src/bench/tier.ts";

const root = path.resolve(import.meta.dirname, "..");
const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const evalFile = path.resolve(root, opt("--eval") ?? path.join("examples", "patterns", "tier-eval.json"));
const outDir = path.resolve(root, opt("--out") ?? path.join(".jevin", "tier-bench"));
const ledgerFile = path.resolve(root, opt("--ledger") ?? path.join(".jevin", "budget.json"));

const armsArg = opt("--arms") ?? "jev,haiku,rules";
const arms = armsArg.split(",").map((a) => a.trim()).filter(Boolean) as Arm[];
for (const a of arms) if (!(ARMS as readonly string[]).includes(a)) die(`unknown arm "${a}" (use ${ARMS.join(", ")})`);
const limitArg = opt("--limit");
const limit = limitArg === undefined ? undefined : Number(limitArg);
if (limit !== undefined && (!Number.isInteger(limit) || limit < 1)) die("--limit needs a whole number of 1 or more");

function die(msg: string): never {
  console.error(`tier-bench: ${msg}`);
  process.exit(2);
}

const evalData: TierEval = parseEval(JSON.parse(fs.readFileSync(evalFile, "utf8")));

function loadRows(arm: Arm): BenchRow[] {
  const f = path.join(outDir, `${arm}.jsonl`);
  if (!fs.existsSync(f)) return [];
  return fs.readFileSync(f, "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as BenchRow);
}
function saveRow(row: BenchRow): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.appendFileSync(path.join(outDir, `${row.arm}.jsonl`), JSON.stringify(row) + "\n");
}

function report(): void {
  const byArm: Partial<Record<Arm, BenchRow[]>> = {};
  for (const a of ARMS) if (arms.includes(a) || args.includes("--report")) byArm[a] = loadRows(a);
  const shown = Object.fromEntries(Object.entries(byArm).filter(([, r]) => (r as BenchRow[]).length > 0));
  console.log(renderReport(evalData.cases, shown, { unsureRule: args.includes("--unsure-rule") }));
}

async function runRules(todo: TierCase[]): Promise<void> {
  for (const c of todo) {
    const t = performance.now();
    const pick = keywordRule(c.task);
    saveRow({ arm: "rules", id: c.id, at: new Date().toISOString(), pick, latencyMs: performance.now() - t, usd: 0 });
  }
}

async function runJev(todo: TierCase[]): Promise<void> {
  if (!process.env.TYPESAFE_API_KEY) die("TYPESAFE_API_KEY is not set");
  let ledger: { actions?: { spentUsd?: unknown } };
  try {
    ledger = JSON.parse(fs.readFileSync(ledgerFile, "utf8"));
  } catch {
    die(`ledger ${ledgerFile} is missing or unreadable; refusing to start the jev arm`);
  }
  if (typeof ledger.actions?.spentUsd !== "number") die("ledger has no actions.spentUsd; run ledger:sync first. Refusing to start the jev arm");
  const budget = new Budget(ledgerFile, 10);
  const decider = new JevDecider({ budget });
  for (const c of todo) {
    const base = { arm: "jev" as const, id: c.id, at: new Date().toISOString() };
    const t = performance.now();
    try {
      const req = jevRequest(c.task, evalData.tiers);
      const r = await decider.ask(req.state, req.questions);
      const latencyMs = performance.now() - t;
      const a = r.answers.tier;
      if (a.type !== "choice") throw new Error("no choice answer");
      const probs = Object.fromEntries(TIERS.map((k) => [k, a.probabilities[k]])) as Record<(typeof TIERS)[number], number>;
      if (!(TIERS as readonly string[]).includes(a.choice) || TIERS.some((k) => typeof probs[k] !== "number")) throw new Error(`bad Jev answer: ${a.choice}`);
      saveRow({
        ...base, pick: a.choice as BenchRow["pick"], probs, confidence: Math.max(...TIERS.map((k) => probs[k])), jevConfidence: a.confidence, latencyMs, model: r.model,
        inputTokens: r.inputTokens, usd: r.inputTokens === null ? null : r.inputTokens * JEV_USD_PER_INPUT_TOKEN,
      });
    } catch (e) {
      saveRow({ ...base, error: (e as Error).message, latencyMs: performance.now() - t });
      if (e instanceof BudgetExceeded) {
        console.error("budget stop; ending the jev arm");
        return;
      }
    }
  }
}

/** Argv for the claude CLI. The prompt goes in on stdin. */
const CLAUDE_ARGV = [
  "-p", "--model", "haiku", "--output-format", "json", "--system-prompt", HAIKU_SYSTEM, "--tools", "", "--no-session-persistence",
  "--safe-mode", "--restricted", "--strict-mcp-config", "--disable-slash-commands",
];

function runClaude(prompt: string, cwd: string, env: NodeJS.ProcessEnv): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("claude", CLAUDE_ARGV, { cwd, env, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), 180_000);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => {
      clearTimeout(timer);
      // A failed run still prints a JSON result; parseCliOutput turns it into a readable error.
      code === 0 || out.trimStart().startsWith("{") ? resolve(out) : reject(new Error(`claude exited ${code}: ${(err || out).slice(0, 300)}`));
    });
    child.stdin.end(prompt);
  });
}

async function runHaiku(todo: TierCase[]): Promise<void> {
  const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "tier-bench-"));
  const env = { ...process.env };
  for (const k of ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "TYPESAFE_API_KEY"]) delete env[k];
  try {
    for (const c of todo) {
      const base = { arm: "haiku" as const, id: c.id, at: new Date().toISOString() };
      const t = performance.now();
      let cli: ReturnType<typeof parseCliOutput> | undefined;
      try {
        cli = parseCliOutput(await runClaude(haikuPrompt(c.task, evalData.tiers), cwd, env));
        const p = parseProbs(cli.text);
        saveRow({
          ...base, pick: p.pick, probs: p.probs, confidence: p.confidence, latencyMs: performance.now() - t, apiMs: cli.apiMs ?? undefined,
          inputTokens: cli.inputTokens, outputTokens: cli.outputTokens, cacheReadTokens: cli.cacheReadTokens, cacheCreationTokens: cli.cacheCreationTokens,
          usd: cli.costUsd, model: cli.model ?? undefined,
        });
      } catch (e) {
        saveRow({ ...base, error: (e as Error).message, latencyMs: performance.now() - t, ...(cli ? { usd: cli.costUsd, model: cli.model ?? undefined } : {}) });
      }
    }
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
}

if (args.includes("--report")) {
  report();
} else {
  const runners: Record<Arm, (todo: TierCase[]) => Promise<void>> = { jev: runJev, haiku: runHaiku, rules: runRules };
  for (const arm of arms) {
    const todo = pendingCases(evalData.cases, loadRows(arm), limit);
    console.error(`${arm}: ${todo.length} to run`);
    await runners[arm](todo);
  }
  report();
}
