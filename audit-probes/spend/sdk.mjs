import fs from "node:fs"; import os from "node:os"; import path from "node:path"; import { pathToFileURL } from "node:url"; import { createRequire } from "node:module";
const src = process.argv[2];
const sdkPath = createRequire(path.join(src, "x.js")).resolve("@typesafe-ai/sdk").replace("index.cjs", "index.mjs");
const { TypeSafeClient } = await import(pathToFileURL(sdkPath).href);
const { Budget } = await import(src + "/src/judge/budget.ts"); const { JevJudge, callFailed } = await import(src + "/src/judge/jev.ts"); const { runBatch } = await import(src + "/src/translate/batch.ts"); const { runSpec } = await import(src + "/src/translate/run.ts");
const nb = (cap = 10) => new Budget(path.join(fs.mkdtempSync(path.join(os.tmpdir(), "b-")), "b.json"), cap);
const ok = () => new Response(JSON.stringify({ model: "m", answers: { q: { type: "noul", noul: 0.1 } }, usage: { input_tokens: 100, output_tokens: 0 } }), { status: 200, headers: { "content-type": "application/json" } });
const KEY = "made-up-key-1234567890-for-tests";
const cli = (seq, o = {}) => { let i = 0; const f = async (_u, init) => { const s = seq[Math.min(i++, seq.length - 1)]; if (s === "hang") return new Promise((_, no) => init.signal.addEventListener("abort", () => no(new Error("aborted")))); if (s instanceof Error) throw s; if (s === "ok") return ok(); if (typeof s === "string") return new Response(s, { status: 200 }); return new Response("{}", { status: s }); }; const c = new TypeSafeClient({ apiKey: KEY, baseURL: "http://127.0.0.1:9", fetch: f, timeout: 50, retry: { backoffInitialMs: 1, backoffMaxMs: 2 }, ...o }); return { c, n: () => i }; };
const ask = async (name, seq, o, signal) => { const { c, n } = cli(seq, o); const b = nb(); let r; try { r = JSON.stringify((await new JevJudge({ budget: b, client: c }).nouls({ a: "b" }, { q: { instructions: "x" } }, signal)).answers); } catch (e) { r = e.constructor.name + ": " + e.message; } console.log(name.padEnd(34), "http attempts", n(), "ledger calls", b.ledger.calls, "tokens", b.ledger.inputTokens, "|", r.slice(0, 110)); };
await ask("SDK default retry: hang,hang,ok", ["hang", "hang", "ok"]);
await ask("SDK default retry: 500,500,ok", [500, 500, "ok"]);
await ask("SDK default retry: hang,hang,429", ["hang", "hang", 429]);
await ask("SDK default retry: hang x3", ["hang"]);
await ask("200 not json", ["not json"], { retry: { maxRetries: 0 } });
await ask("200 null", ["null"], { retry: { maxRetries: 0 } });
await ask("200 empty", [""], { retry: { maxRetries: 0 } });
for (const s of [400, 401, 402, 408, 409, 413, 422, 429, 500, 502, 503, 529]) await ask("status " + s, [s], { retry: { maxRetries: 0 } });
const ac = new AbortController(); ac.abort(); await ask("aborted before send", ["ok"], {}, ac.signal);
const mk = (code) => Object.assign(new TypeError("fetch failed"), { cause: { code } });
for (const code of ["CERT_HAS_EXPIRED", "DEPTH_ZERO_SELF_SIGNED_CERT", "ERR_TLS_CERT_ALTNAME_INVALID", "ETIMEDOUT", "UND_ERR_SOCKET"]) await ask("net " + code, [mk(code)], { retry: { maxRetries: 0 } });
{ const b = nb(); const c = new TypeSafeClient({ apiKey: "bad\nkey-made-up", baseURL: "http://127.0.0.1:9", retry: { maxRetries: 0 } }); try { await new JevJudge({ budget: b, client: c }).nouls({ a: "b" }, { q: { instructions: "x" } }); } catch (e) { console.log("key with newline: never sent; ledger calls", b.ledger.calls, "|", e.message.slice(0, 100)); } }
// redaction
const red = (key, msg) => { process.env.TYPESAFE_API_KEY = key; try { return callFailed(new Error(msg)).message; } catch (e) { return "CRASH " + e.message; } };
console.log("short key", red("abc1234", "bad key abc1234")); console.log("empty key", red("", "x")); console.log("urlenc", red("ab+cd/ef==ghijkl", "u=ab%2Bcd%2Fef%3D%3Dghijkl")); console.log("json-escaped", red('ab"cd\\efghijkl', JSON.stringify({ k: 'ab"cd\\efghijkl' })));
console.log("tail of key", red("made-up-key-1234567890", "key ...up-key-1234567890")); console.log("lowercased", red("MADE-UP-KEY-1234567890", "made-up-key-1234567890")); console.log("prefix like typesafe", red("typesafe_live_abcdef123", "getaddrinfo ENOTFOUND api.typesafe.ai"));
{ const t = performance.now(); red("k".repeat(200), "k".repeat(200000)); console.log("200 kB error ms", Math.round(performance.now() - t)); }
for (const v of [null, undefined, "text"]) { try { console.log("reject", v, callFailed(v).message); } catch (e) { console.log("reject", v, "CRASH", e.constructor.name, e.message); } }
