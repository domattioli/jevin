// Live smoke test for the outside services. One or two small calls each. Skips any service without a key.
// Prints only status, counts and reported usage: never keys, never email text.
import fs from "node:fs";
import { serviceTools } from "../src/services/index.ts";

const ns = process.env.SUPERMEMORY_NAMESPACE || "jevin-test";
const { tools, status } = serviceTools({ ...process.env, SUPERMEMORY_NAMESPACE: ns });
const by = Object.fromEntries(tools.map((t) => [t.spec.name, t]));
const ctx = { cwd: process.cwd() };
const rows: { service: string; check: string; result: string }[] = [];
let failures = 0;

async function check(service: string, name: string, fn: () => Promise<string>) {
  try {
    const out = await fn();
    rows.push({ service, check: name, result: `ok: ${out}` });
  } catch (e) {
    failures++;
    rows.push({ service, check: name, result: `ERROR: ${(e as Error).message.slice(0, 300)}` });
  }
}
const lines = (t: string) => t.split("\n").filter((l) => /^\s*\d+\.|^- /.test(l)).length;

for (const st of status) if (!st.on) rows.push({ service: st.name, check: "-", result: `skipped: ${st.envKey} not set` });

if (by.web_search) await check("keenable", "web_search", async () => `${lines(await by.web_search.run({ query: "Node.js type stripping", max_results: 3 }, ctx))} results`);
if (by.web_fetch) await check("firecrawl", "web_fetch https://example.com", async () => `${(await by.web_fetch.run({ url: "https://example.com" }, ctx)).length} chars of markdown`);
if (by.memory_add) {
  await check("supermemory", `memory_add (namespace ${ns})`, () =>
    by.memory_add.run({ content: "jevin live test: the jevin harness is written in TypeScript and runs on Node 22.", id: "jevin-live-test" }, ctx),
  );
  await check("supermemory", "memory_search", async () => `${lines(await by.memory_search.run({ query: "what language is jevin written in", limit: 3 }, ctx))} results (new docs can take time to index)`);
}
if (by.mail_list) await check("agentmail", "mail_list (read only)", async () => {
  const out = await by.mail_list.run({ limit: 5 }, ctx);
  return out === "inbox is empty" ? "inbox reachable, 0 threads" : `inbox reachable, ${lines(out)} threads`;
});

for (const r of rows) console.log(`${r.service.padEnd(12)} ${r.check.padEnd(34)} ${r.result}`);
if (process.env.GITHUB_STEP_SUMMARY) {
  fs.appendFileSync(
    process.env.GITHUB_STEP_SUMMARY,
    `### Outside services\n\n| service | check | result |\n|---|---|---|\n${rows.map((r) => `| ${r.service} | ${r.check} | ${r.result.replace(/\|/g, "/")} |`).join("\n")}\n`,
  );
}
if (failures) process.exit(1);
