// Stop hook for Claude Code. Reads hook JSON on stdin and records what it would have done in
// .jevin/stop-check/log.jsonl. ALWAYS exits 0 with empty stdout: this version never blocks a stop.
// Acts only when cwd is inside a folder listed in JEVIN_STOP_DIRS (colon-separated). Use via scripts/stop-check.sh.
import { runHook } from "../src/stop/hook.ts";

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const c of process.stdin) chunks.push(c as Buffer);
  return Buffer.concat(chunks).toString("utf8");
}

try {
  await runHook(await readStdin(), process.env);
} catch {
  // never block, never print
}
process.exit(0);
