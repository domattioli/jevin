// Luna-vs-Haiku tier-picker eval, Stage 1. Spec: docs/specs/10-luna-tier-eval.md.
// Usage: npm run bench:luna -- --stage smoke|effort|scored|report|context [--max-calls 600] [--seed 20261216]
// Rows go to .jevin/tier-luna/<stage>.jsonl after each call. A rerun resumes; transport failures are retried.
// Calls run one at a time. Subscription logins only: API-key env vars are removed. Env values are never logged.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { parseCliOutput, parseEval, type Tier, type TierCase, type TierEval } from "../src/bench/tier.ts";
import {
  checkNoLeak, chooseEffort, codexArgv, codexContextArgv, isQuota, lunaCatalog, LUNA_MODEL, neutralPrompt, parseCodexJsonl, parseNeutral,
  pendingItems, PICKER_SYSTEM, renderLunaReport, schedule, scoreRun,
  type Item, type LunaArm, type LunaRow, type LunaStage,
} from "../src/bench/tier-luna.ts";

const root = path.resolve(import.meta.dirname, "..");
const outDir = path.join(root, ".jevin", "tier-luna");
const args = process.argv.slice(2);
const opt = (name: string) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);

function die(msg: string): never {
  console.error(`tier-luna: ${msg}`);
  process.exit(2);
}

const stage = opt("--stage");
if (!["smoke", "effort", "scored", "report", "context"].includes(stage ?? "")) die("--stage must be smoke, effort, scored, report or context");
const maxCalls = Number(opt("--max-calls") ?? 600);
if (!Number.isInteger(maxCalls) || maxCalls < 1) die("--max-calls needs a whole number of 1 or more");
const seed = Number(opt("--seed") ?? 20261216);
if (!Number.isInteger(seed)) die("--seed needs a whole number");

const evalData: TierEval = parseEval(JSON.parse(fs.readFileSync(path.join(root, "examples", "patterns", "tier-eval.json"), "utf8")));
checkNoLeak(evalData.tiers);
const byId = new Map<string, TierCase>(evalData.cases.map((c) => [c.id, c]));

// ---- Rows ----

const rowFile = (s: LunaStage) => path.join(outDir, `${s}.jsonl`);
function loadRows(s: LunaStage): LunaRow[] {
  if (!fs.existsSync(rowFile(s))) return [];
  return fs.readFileSync(rowFile(s), "utf8").split("\n").filter(Boolean).map((l) => JSON.parse(l) as LunaRow);
}
function saveRow(row: LunaRow): void {
  fs.mkdirSync(outDir, { recursive: true });
  fs.appendFileSync(rowFile(row.stage), JSON.stringify(row) + "\n");
}
function writeReport(): void {
  const rows = [...loadRows("effort"), ...loadRows("scored")];
  fs.mkdirSync(outDir, { recursive: true });
  const md = renderLunaReport(evalData.cases, rows, [1, 2, 3]);
  fs.writeFileSync(path.join(outDir, "report.md"), md);
  console.log(md);
}

if (stage === "report") {
  writeReport();
  process.exit(0);
}

// ---- Process helper ----

interface Ran { code: number | null; out: string; err: string; timedOut: boolean }
function run(cmd: string, argv: string[], o: { cwd: string; env: NodeJS.ProcessEnv; stdin?: string; timeoutMs: number }): Promise<Ran> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, argv, { cwd: o.cwd, env: o.env, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "", timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, o.timeoutMs);
    child.stdout.on("data", (d) => (out += d));
    child.stderr.on("data", (d) => (err += d));
    child.on("error", (e) => { clearTimeout(timer); reject(e); });
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, out, err, timedOut }); });
    child.stdin.on("error", () => {});
    child.stdin.end(o.stdin ?? "");
  });
}

// ---- Workspace: empty cwd, temporary CODEX_HOME, instruction file, one-model catalog ----

const work = fs.mkdtempSync(path.join(os.tmpdir(), "tier-luna-"));
const emptyDir = path.join(work, "cwd");
const codexHome = path.join(work, "home");
const instructionsFile = path.join(work, "instructions.txt");
const catalogFile = path.join(work, "catalog.json");
const authLink = path.join(codexHome, "auth.json");
fs.mkdirSync(emptyDir);
fs.mkdirSync(codexHome);
fs.chmodSync(codexHome, 0o700);
// The login is linked, never read.
fs.symlinkSync(path.join(os.homedir(), ".codex", "auth.json"), authLink);
fs.writeFileSync(path.join(codexHome, "config.toml"), "");
fs.writeFileSync(instructionsFile, PICKER_SYSTEM);
const cache = JSON.parse(fs.readFileSync(path.join(os.homedir(), ".codex", "models_cache.json"), "utf8"));
fs.writeFileSync(catalogFile, JSON.stringify(lunaCatalog(cache, LUNA_MODEL)));

const STRIP = ["ANTHROPIC_API_KEY", "ANTHROPIC_AUTH_TOKEN", "TYPESAFE_API_KEY", "OPENAI_API_KEY", "CODEX_API_KEY"];
const baseEnv = { ...process.env };
for (const k of STRIP) delete baseEnv[k];
const codexEnv = { ...baseEnv, CODEX_HOME: codexHome };

let keepWork = false;
function finish(code: number): never {
  if (!keepWork) fs.rmSync(work, { recursive: true, force: true });
  process.exit(code);
}
function authIntact(): boolean {
  try {
    return fs.lstatSync(authLink).isSymbolicLink();
  } catch {
    return false;
  }
}
function guardAuth(): void {
  if (authIntact()) return;
  keepWork = true;
  console.error(`tier-luna: auth.json in the temporary Codex home is no longer a symlink. Kept for inspection: ${work}`);
  finish(3);
}

// ---- Context check: the model must see exactly the instruction and the task ----

interface CtxItem { role?: string; internal_chat_message_metadata_passthrough?: { content_item_kinds?: string[] } }
async function contextCheck(): Promise<boolean> {
  const first = evalData.cases[0];
  const prompt = neutralPrompt(first.task, evalData.tiers);
  const r = await run("codex", codexContextArgv({ instructionsFile, catalogFile, effort: "low" }, prompt), { cwd: emptyDir, env: codexEnv, timeoutMs: 60_000 });
  guardAuth();
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(path.join(outDir, "luna-context.json"), r.out);
  if (r.code !== 0) { console.error(`context: codex debug prompt-input exited ${r.code}: ${r.err.slice(-300)}`); return false; }
  let items: CtxItem[];
  try {
    items = JSON.parse(r.out);
    if (!Array.isArray(items)) throw new Error("not an array");
  } catch {
    console.error("context: output is not a JSON array");
    return false;
  }
  const kindsOf = (i: CtxItem) => i.internal_chat_message_metadata_passthrough?.content_item_kinds ?? [];
  console.error(`context items: ${items.map((i) => `${i.role ?? "?"}:${kindsOf(i).join("+") || "?"}`).join(", ")}`);
  const dev = items.filter((i) => i.role === "developer" && kindsOf(i).includes("model.base_instructions"));
  const usr = items.filter((i) => i.role === "user" && kindsOf(i).includes("user.text"));
  const ok = items.length === 2 && dev.length === 1 && usr.length === 1;
  if (!ok) console.error("context: expected exactly one developer model.base_instructions and one user user.text item");
  return ok;
}

if (stage === "context") {
  const ok = await contextCheck();
  finish(ok ? 0 : 1);
}

// ---- Calls ----

const cut = (s: string) => s.slice(0, 400);

async function callHaiku(c: TierCase, item: Item, st: LunaStage): Promise<LunaRow> {
  const base = { arm: "haiku" as const, stage: st, run: item.run, effort: "default", id: item.id, at: new Date().toISOString(), seq: item.seq };
  const t = performance.now();
  const argv = [
    "-p", "--model", "haiku", "--output-format", "json", "--system-prompt", PICKER_SYSTEM, "--tools", "", "--no-session-persistence",
    "--safe-mode", "--restricted", "--strict-mcp-config", "--disable-slash-commands",
  ];
  let cli: ReturnType<typeof parseCliOutput>;
  try {
    const r = await run("claude", argv, { cwd: emptyDir, env: baseEnv, stdin: neutralPrompt(c.task, evalData.tiers), timeoutMs: 180_000 });
    // A failed run still prints a JSON result; parseCliOutput turns it into a readable error.
    if (r.timedOut) throw new Error("claude timed out after 180 s");
    if (r.code !== 0 && !r.out.trimStart().startsWith("{")) throw new Error(`claude exited ${r.code}: ${(r.err || r.out).slice(0, 300)}`);
    cli = parseCliOutput(r.out);
  } catch (e) {
    return { ...base, status: "transport", error: (e as Error).message, latencyMs: performance.now() - t };
  }
  const latencyMs = performance.now() - t;
  const meta = {
    apiMs: cli.apiMs ?? undefined, inputTokens: cli.inputTokens, cachedInputTokens: cli.cacheReadTokens, cacheCreationTokens: cli.cacheCreationTokens,
    outputTokens: cli.outputTokens, usd: cli.costUsd, model: cli.model ?? undefined,
  };
  try {
    const p = parseNeutral(cli.text);
    return { ...base, status: "ok", pick: p.pick as Tier, probs: p.probs, confidence: p.confidence, reply: cut(cli.text), latencyMs, ...meta };
  } catch (e) {
    return { ...base, status: "invalid", error: (e as Error).message, reply: cut(cli.text), latencyMs, ...meta };
  }
}

async function callLuna(c: TierCase, item: Item, st: LunaStage, effort: string): Promise<LunaRow> {
  const base = { arm: "luna" as const, stage: st, run: item.run, effort, id: item.id, at: new Date().toISOString(), seq: item.seq, model: LUNA_MODEL };
  const t = performance.now();
  let text: string;
  let res: ReturnType<typeof parseCodexJsonl>;
  try {
    const r = await run("codex", codexArgv({ emptyDir, effort, instructionsFile, catalogFile }), { cwd: emptyDir, env: codexEnv, stdin: neutralPrompt(c.task, evalData.tiers), timeoutMs: 180_000 });
    if (r.timedOut) throw new Error("codex timed out after 180 s");
    res = parseCodexJsonl(r.out);
    if (res.failed !== null || res.text === null) {
      const why = res.failed ?? (r.code !== 0 ? `codex exited ${r.code}` : "no agent message");
      throw new Error(`${why} | stderr: ${r.err.slice(-300)}`);
    }
    text = res.text;
  } catch (e) {
    return { ...base, status: "transport", error: (e as Error).message, latencyMs: performance.now() - t };
  }
  const latencyMs = performance.now() - t;
  const meta = { inputTokens: res.inputTokens, cachedInputTokens: res.cachedInputTokens, outputTokens: res.outputTokens, reasoningTokens: res.reasoningTokens };
  try {
    const p = parseNeutral(text);
    return { ...base, status: "ok", pick: p.pick as Tier, probs: p.probs, confidence: p.confidence, reply: cut(text), latencyMs, ...meta };
  } catch (e) {
    return { ...base, status: "invalid", error: (e as Error).message, reply: cut(text), latencyMs, ...meta };
  }
}

// ---- Plan and run ----

if (!(await contextCheck())) {
  console.error("tier-luna: context check failed; refusing to run");
  finish(1);
}

const st = stage as LunaStage;
const allIds = evalData.cases.map((c) => c.id);
const choiceFile = path.join(outDir, "effort-choice.json");
interface Pass { items: Item[]; lunaEffort: string }
let passes: Pass[];
if (st === "smoke") {
  passes = [{ items: schedule(allIds.slice(0, 2), ["haiku", "luna"], [1], seed), lunaEffort: "low" }];
} else if (st === "effort") {
  passes = ["low", "medium"].map((e) => ({ items: schedule(allIds, ["luna"], [1], seed), lunaEffort: e }));
} else {
  if (!fs.existsSync(choiceFile)) { console.error("tier-luna: effort-choice.json is missing; run --stage effort first"); finish(2); }
  const choice = JSON.parse(fs.readFileSync(choiceFile, "utf8")).effort;
  if (choice !== "low" && choice !== "medium") { console.error("tier-luna: effort-choice.json has no valid effort"); finish(2); }
  passes = [{ items: schedule(allIds, ["haiku", "luna"], [1, 2, 3], seed), lunaEffort: choice }];
}

let calls = 0, consecutive = 0, exitCode = 0;
outer: for (const pass of passes) {
  const effortOf = (arm: LunaArm) => (arm === "luna" ? pass.lunaEffort : "default");
  const todo = pendingItems(pass.items, loadRows(st), st, effortOf);
  console.error(`${st} (luna ${pass.lunaEffort}): ${todo.length} to run`);
  for (const item of todo) {
    if (calls >= maxCalls) { console.error(`--max-calls ${maxCalls} reached`); break outer; }
    const c = byId.get(item.id)!;
    const row = item.arm === "haiku" ? await callHaiku(c, item, st) : await callLuna(c, item, st, pass.lunaEffort);
    calls++;
    saveRow(row);
    console.error(`${calls} ${item.arm} run${item.run} ${item.id} ${row.status}${row.pick ? ` ${row.pick}` : ""}${row.status === "transport" ? ` ${(row.error ?? "").slice(0, 120)}` : ""}`);
    guardAuth();
    if (row.status === "transport") {
      consecutive++;
      if (isQuota(row.error ?? "")) { console.error("quota or rate limit; stopping"); exitCode = 1; break outer; }
      if (consecutive >= 5) { console.error("5 transport errors in a row; stopping"); exitCode = 1; break outer; }
    } else {
      consecutive = 0;
    }
  }
}

if (st === "effort") {
  const rows = loadRows("effort");
  const right = (e: string) => scoreRun(evalData.cases, rows.filter((r) => r.effort === e), "luna", 1);
  const low = right("low"), med = right("medium");
  if (low.n === allIds.length && med.n === allIds.length) {
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(choiceFile, JSON.stringify({ effort: chooseEffort(low.strictRight, med.strictRight), lowRight: low.strictRight, mediumRight: med.strictRight, at: new Date().toISOString() }, null, 2) + "\n");
  } else {
    console.error("effort passes incomplete; effort-choice.json not written");
  }
}
if (st !== "smoke") writeReport();
finish(exitCode);
