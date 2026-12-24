// usage: budget.ts <src root>. Offline: real SDK client on a fake fetch.
import path from "node:path"; import os from "node:os"; import fs from "node:fs";
const W = process.argv[2];
const { TypeSafeClient } = await import(W + "/node_modules/@typesafe-ai/sdk/dist/index.mjs");
const { Budget, JEV_USD_PER_INPUT_TOKEN: P } = await import(W + "/src/judge/budget.ts");
const { JevJudge } = await import(W + "/src/judge/jev.ts");
const { loadProject } = await import(W + "/src/project/load.ts");
const { runExperiment } = await import(W + "/src/project/run.ts");
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bud-"));
let n = 0;
const G = (id: string) => ({ id, question: "Is it kept?", flip: "Is it lost?", state: { text: "hello" } });
const good = (tok: any = 100) => new Response(JSON.stringify({ model: "m", answers: { question: { type: "noul", noul: 0.95 }, flip: { type: "noul", noul: 0.05 } }, usage: { input_tokens: tok, output_tokens: 1 } }), { status: 200, headers: { "content-type": "application/json" } });
async function go(name: string, fetch: any, o: any = {}) {
  const d = path.join(dir, String(n++)); fs.mkdirSync(d);
  const f = path.join(d, "c.json");
  fs.writeFileSync(f, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: o.maxSeconds ?? 60, maxUsd: o.maxUsd ?? 0.05 }, checks: [], gates: o.gates ?? [G("a"), G("b")] }));
  const ledger = new Budget(path.join(d, "ledger.json"), o.cap ?? 10);
  const client = new TypeSafeClient({ apiKey: "made-up-key-1234567890", baseURL: "http://127.0.0.1:9", fetch: (...a: any[]) => fetch(ledger, ...a), ...(o.client ?? {}) });
  const judge = new JevJudge({ budget: ledger, client });
  const t0 = Date.now();
  const { record: r } = await runExperiment(loadProject(f), { judge, stateDir: path.join(d, "s"), ledgerUsd: () => ledger.ledger.spentUsd });
  const T = (u: number) => Math.round(u / P);
  console.log(`${name.padEnd(34)} ${Date.now() - t0}ms run=${T(r.spentUsd)}tok ledger=${T(ledger.ledger.spentUsd)}tok calls=${ledger.ledger.calls} | ${r.gates.map((g: any) => `${g.id}:${g.outcome} (${g.reason.slice(0, 90)})`).join(" ; ")}`);
  return { ledger, r };
}
const hang = (_l: any, _u: any, init: any) => new Promise((_, no) => init.signal?.addEventListener("abort", () => no(init.signal.reason)));
await go("good", async () => good());
await go("usage null", async () => good(null));
await go("usage string", async () => good("100"));
await go("hang, 1s limit", hang, { maxSeconds: 1 });
await go("500 with retries", async () => new Response("{}", { status: 500 }));
await go("500, long retry-after, 1s limit", async () => new Response("{}", { status: 500, headers: { "retry-after": "30" } }), { maxSeconds: 1 });
await go("401", async () => new Response("{}", { status: 401 }));
await go("body stalls, 1s limit", async (_l: any, _u: any, init: any) => new Response(new ReadableStream({ start(c) { c.enqueue(new TextEncoder().encode("{")); } }), { status: 200, headers: { "content-type": "application/json" } }), { maxSeconds: 1 });
await go("ledger cap 0", async () => good(), { cap: 0 });
await go("run cap 0", async () => good(), { maxUsd: 0 });
await go("answer missing", async () => new Response(JSON.stringify({ model: "m", answers: {}, usage: { input_tokens: 100 } }), { status: 200, headers: { "content-type": "application/json" } }));
// Another process that shares the ledger spends $1 while this run is going. Then a call of this run fails with 401.
const other = (l: any) => { const o = new Budget(l.file, 10); o.record(Math.round(1 / P)); };
let k = 0;
await go("other process spends $1, then 401", async (l: any) => { if (k++ === 0) { other(l); return good(); } return new Response("{}", { status: 401 }); }, { gates: [G("a"), G("b"), G("c")] });
let k2 = 0;
await go("other spends $1 during b, b gets 500", async (l: any) => { if (k2++ === 1) other(l); return k2 === 1 ? good() : new Response("{}", { status: 500 }); }, { gates: [G("a"), G("b"), G("c")], client: { retry: { maxRetries: 0 } } });
let k3 = 0;
await go("other spends $1 during b, b is good", async (l: any) => { if (k3++ === 1) other(l); return good(); }, { gates: [G("a"), G("b"), G("c")] });
fs.rmSync(dir, { recursive: true });
