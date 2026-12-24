// Real fetch against two servers on loopback. argv: repo root
import http from "node:http";
const R = process.argv[2]!; const KEY = "sk-made-up-0123456789"; const env = { ...process.env }; for (const k of Object.keys(env)) if (/proxy/i.test(k)) delete process.env[k];
const { callJson } = await import(R + "/src/services/http.ts"); const { AnthropicProvider } = await import(R + "/src/providers/anthropic.ts"); const oa = await import(R + "/src/providers/openai-compat.ts");
let log: string[] = [];
const serve = (name: string, answer: (req: http.IncomingMessage, res: http.ServerResponse) => void) => new Promise<{ url: string; close: () => void }>((yes) => {
  const s = http.createServer((req, res) => { let b = ""; req.on("data", (d) => (b += d)); req.on("end", () => { const k = req.headers["x-api-key"], a = req.headers.authorization; log.push(`${name} ${req.method} ${req.url} key=${k ? "yes" : "no"} auth=${a === undefined ? "no" : a === "Bearer " + KEY ? "made-up key" : "something else"} type=${req.headers["content-type"] ?? "-"} body=${b.length ? "yes" : "no"}`); answer(req, res); }); });
  s.listen(0, "127.0.0.1", () => yes({ url: `http://127.0.0.1:${(s.address() as { port: number }).port}`, close: () => (s.closeAllConnections(), s.close()) }));
});
const other = await serve("OTHER", (_q, res) => { res.setHeader("content-type", "application/json"); res.end('{"ok":true}'); });
let status = 307; let to = "";
const api = await serve("API", (q, res) => { if (q.url!.endsWith("/done")) { res.setHeader("content-type", "application/json"); return res.end('{"ok":true}'); } res.statusCode = status; res.setHeader("location", to); res.end("moved"); });
const go = async (label: string, f: () => Promise<unknown>) => { log = []; let r; try { r = JSON.stringify(await f()); } catch (e) { r = "ERROR " + (e as Error).message; } console.log(`${label}: ${String(r).slice(0, 170)}\n    ${log.join("\n    ")}`); };
const svc = () => callJson("svc", { apiKey: KEY }, `${api.url}/v1`, { method: "POST", headers: { "X-API-Key": KEY }, body: { q: 1 } });
to = `${other.url}/x`; await go("service, other origin", svc);
for (status of [301, 302, 303, 307, 308]) { to = "/done"; await go(`service, same origin ${status}`, svc); }
status = 307; to = `${other.url}/x`;
const req = { system: "s", messages: [{ role: "user", content: [{ type: "text", text: "hi" }] }], tools: [] };
process.env.ANTHROPIC_BASE_URL = api.url; process.env.ANTHROPIC_API_KEY = KEY;
await go("Anthropic provider, other origin", async () => (await new AnthropicProvider({ model: "m", maxRetries: 0 } as never).complete(req as never)).stop).catch((e) => console.log(String(e)));
const Cls = Object.values(oa).find((v) => typeof v === "function" && /^class/.test(String(v))) as new (o: unknown) => { complete: (r: unknown) => Promise<unknown> };
await go("OpenAI-compatible provider, other origin", () => new Cls({ model: "m", baseUrl: `${api.url}/v1`, apiKey: KEY }).complete(req));
other.close(); api.close(); process.exit(0);
