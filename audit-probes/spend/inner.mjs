import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url"; import { createRequire } from "node:module"; const src = process.argv[2];
const { TypeSafeClient } = await import(pathToFileURL(createRequire(path.join(src, "x.js")).resolve("@typesafe-ai/sdk").replace("index.cjs", "index.mjs")).href);
const { Budget, JEV_USD_PER_INPUT_TOKEN: P } = await import(src + "/src/judge/budget.ts"); const { runBatch } = await import(src + "/src/translate/batch.ts");
let n = 0; const sdk = new TypeSafeClient({ apiKey: "made-up", baseURL: "http://127.0.0.1:9", retry: { backoffInitialMs: 1, backoffMaxMs: 2 }, fetch: async () => (n++, new Response("{}", { status: 500 })) });
const b = new Budget(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "b-")), "b.json"), 10); const est = 200;
const r = await runBatch(sdk, { pubmed_ids: ["1"], rule: "r", question: { instructions: "q", criteria: { true: "y", false: "n" } }, max_usd: 1 }, { 1: { title: "t", abstract: "a" } }, b, { retryMs: 0 });
console.log("batch, 1 record, default SDK retry, server 500: http requests", n, "ledger calls", b.ledger.calls);
