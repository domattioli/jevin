// Fold the Actions spend into the local ledger (.jevin/budget.json) so one cap covers both.
// Needs `gh` signed in. Reads one run log. Makes no Jev call.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { actionsBudgetUsd, localOnlyUsd, mergeActions, parseActionsLog, type SharedLedger } from "../src/translate/ledger.ts";

const REPO = "domattioli/jevin";
const WORKFLOW = "jev-ask.yml";
const CACHE_PREFIX = "jev-ledger-";
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".jevin", "budget.json");

function gh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
}

// An unreadable ledger is an error, never a reset.
let existing: SharedLedger | undefined;
if (fs.existsSync(file)) {
  let parsed: unknown;
  try {
    parsed = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch (e) {
    throw new Error(`cannot read ${file}: ${(e as Error).message}. Fix or move it; not resetting.`);
  }
  if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error(`${file} is not a JSON object. Not resetting.`);
  existing = parsed as SharedLedger;
}

const runs = JSON.parse(
  gh(["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--status", "completed", "--limit", "50", "--json", "databaseId,conclusion,createdAt"]),
) as { databaseId: number; conclusion: string; createdAt: string }[];
const ok = runs.filter((r) => r.conclusion === "success").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
if (!ok[0]) throw new Error(`no successful ${WORKFLOW} run found in the last 50 completed runs`);
const runId = String(ok[0].databaseId);

const totals = parseActionsLog(gh(["run", "view", runId, "--repo", REPO, "--log"]));
const merged = mergeActions(existing, { ...totals, runId });

const caches = JSON.parse(gh(["cache", "list", "--repo", REPO, "--key", CACHE_PREFIX, "--limit", "100", "--json", "key,createdAt"])) as {
  key: string;
  createdAt: string;
}[];
const newest = caches.filter((c) => c.key.startsWith(CACHE_PREFIX)).sort((a, b) => b.createdAt.localeCompare(a.createdAt))[0];
const newestRun = newest?.key.slice(CACHE_PREFIX.length);
if (newestRun && newestRun !== runId) {
  console.warn(
    `WARNING: newest ledger cache is from run ${newestRun}, not run ${runId}. Another workflow spent after run ${runId}, so the synced total may be low.`,
  );
}

fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(file, JSON.stringify(merged, null, 2));

const usd = (n: number) => "$" + n.toFixed(6);
console.log(`synced from Actions run ${runId}`);
console.log(`combined spend:   ${usd(merged.spentUsd)} over ${merged.calls} calls (cap $${merged.capUsd})`);
console.log(`Actions spend:    ${usd(merged.actions!.spentUsd)} over ${merged.actions!.calls} calls`);
console.log(`local-only spend: ${usd(localOnlyUsd(merged))}`);
console.log(`remaining:        ${usd(Math.max(0, merged.capUsd - merged.spentUsd))}`);
console.log(`budget_usd for the next Actions run: ${actionsBudgetUsd(merged)}`);
