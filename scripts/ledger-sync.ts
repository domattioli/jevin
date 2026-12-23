// Fold the Actions spend into the local ledger (.jevin/budget.json) so one cap covers both.
// Needs `gh` signed in. Reads the newest run log that has a result. Makes no Jev call.
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { readLedger, updateLedger } from "../src/judge/budget.ts";
import { actionsBudgetUsd, hasResult, localOnlyUsd, mergeActions, parseActionsLog, type SharedLedger } from "../src/translate/ledger.ts";

const REPO = "domattioli/jevin";
const WORKFLOW = "jev-ask.yml";
const CACHE_PREFIX = "jev-ledger-";
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", ".jevin", "budget.json");

function gh(args: string[]): string {
  return execFileSync("gh", args, { encoding: "utf8", maxBuffer: 512 * 1024 * 1024 });
}

// An unreadable ledger is an error, never a reset.
readLedger(file);

const runs = JSON.parse(
  gh(["run", "list", "--repo", REPO, "--workflow", WORKFLOW, "--status", "completed", "--limit", "50", "--json", "databaseId,conclusion,createdAt"]),
) as { databaseId: number; conclusion: string; createdAt: string }[];
// A failed run counts too: a batch exits 1 when one record has no answer, after it paid for all the others.
const ended = runs.filter((r) => r.conclusion === "success" || r.conclusion === "failure").sort((a, b) => b.createdAt.localeCompare(a.createdAt));
let runId: string | undefined;
let log = "";
for (const r of ended) {
  log = gh(["run", "view", String(r.databaseId), "--repo", REPO, "--log"]);
  if (r.conclusion === "failure" && !hasResult(log)) continue;
  runId = String(r.databaseId);
  break;
}
if (!runId) throw new Error(`no ${WORKFLOW} run with a result found in the last 50 completed runs`);
const actions = { ...parseActionsLog(log), runId };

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

// Merge into the ledger as it is now: a local call may have been recorded since the check above.
const merged = updateLedger(file, (now) => mergeActions(now as SharedLedger | undefined, actions));

const usd = (n: number) => "$" + n.toFixed(6);
console.log(`synced from Actions run ${runId}`);
console.log(`combined spend:   ${usd(merged.spentUsd)} over ${merged.calls} calls (cap $${merged.capUsd})`);
console.log(`Actions spend:    ${usd(merged.actions!.spentUsd)} over ${merged.actions!.calls} calls`);
console.log(`local-only spend: ${usd(localOnlyUsd(merged))}`);
console.log(`remaining:        ${usd(Math.max(0, merged.capUsd - merged.spentUsd))}`);
console.log(`budget_usd for the next Actions run: ${actionsBudgetUsd(merged)}`);
