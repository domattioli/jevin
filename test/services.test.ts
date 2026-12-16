import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceTools } from "../src/services/index.ts";
import { keenableSearchTool } from "../src/services/keenable.ts";
import { firecrawlScrapeTool } from "../src/services/firecrawl.ts";
import { memoryAddTool, memorySearchTool, resultText } from "../src/services/supermemory.ts";
import { mailListTool, mailReadTool } from "../src/services/agentmail.ts";
import { Policy } from "../src/permission/policy.ts";
import { ToolError } from "../src/tools/types.ts";

const KEY = "sk-test-SECRET-123";
const ctx = { cwd: "/tmp" };

interface Seen { url: string; method: string; headers: Record<string, string>; body: unknown }

function fakeFetch(routes: Record<string, { status?: number; json: unknown }>, seen: Seen[] = []): typeof fetch {
  return (async (url: string | URL, init?: RequestInit) => {
    const u = String(url);
    seen.push({ url: u, method: init?.method ?? "GET", headers: (init?.headers ?? {}) as Record<string, string>, body: init?.body ? JSON.parse(String(init.body)) : undefined });
    const hit = Object.entries(routes).find(([k]) => u.includes(k));
    if (!hit) return new Response("not found", { status: 404 });
    return new Response(JSON.stringify(hit[1].json), { status: hit[1].status ?? 200 });
  }) as typeof fetch;
}

test("services are off without keys and on with them", () => {
  assert.equal(serviceTools({}).tools.length, 0);
  const { tools, status } = serviceTools({ KEENABLE_API_KEY: "k", SUPERMEMORY_API_KEY: "k", AGENTMAIL_API_KEY: "k", FIRECRAWL_API_KEY: "k" });
  assert.deepEqual(tools.map((t) => t.spec.name).sort(), ["mail_list", "mail_read", "memory_add", "memory_search", "web_fetch", "web_search"]);
  assert.ok(status.every((x) => x.on));
});

test("keenable: key only in X-API-Key, results formatted", async () => {
  const seen: Seen[] = [];
  const f = fakeFetch({ "/v1/search": { json: { results: [{ title: "T", url: "https://a.b", snippet: "snip" }] } } }, seen);
  const out = await keenableSearchTool({ apiKey: KEY, fetch: f }).run({ query: "q", max_results: 99 }, ctx);
  assert.match(out, /1\. T\n\s+https:\/\/a\.b\n\s+snip/);
  assert.equal(seen[0].headers["X-API-Key"], KEY);
  assert.equal((seen[0].body as { max_results: number }).max_results, 20);
  assert.ok(!seen[0].url.includes(KEY));
});

test("errors never contain the key", async () => {
  const f = fakeFetch({ "/v1/search": { status: 401, json: { error: `bad key ${KEY}` } } });
  await assert.rejects(keenableSearchTool({ apiKey: KEY, fetch: f }).run({ query: "q" }, ctx), (e: Error) => {
    assert.ok(e instanceof ToolError);
    assert.ok(!e.message.includes(KEY));
    assert.match(e.message, /HTTP 401/);
    return true;
  });
});

test("firecrawl: markdown out, refuses non-http urls", async () => {
  const seen: Seen[] = [];
  const f = fakeFetch({ "/v2/scrape": { json: { success: true, data: { markdown: "# Hi", metadata: { title: "Ex" } } } } }, seen);
  const t = firecrawlScrapeTool({ apiKey: KEY, fetch: f });
  assert.match(await t.run({ url: "https://example.com" }, ctx), /# Ex[\s\S]*# Hi/);
  assert.equal(seen[0].headers.Authorization, `Bearer ${KEY}`);
  await assert.rejects(t.run({ url: "file:///etc/passwd" }, ctx), ToolError);
});

test("supermemory v5: namespace in path, both result kinds read", async () => {
  const seen: Seen[] = [];
  const f = fakeFetch(
    {
      "/ns/proj/search": { json: { results: [{ memory: { memory: "uses pnpm" } }, { chunk: { content: "raw chunk" } }, { memory: "plain" }] } },
      "/ns/proj/document": { json: { id: "d1", status: "queued" } },
    },
    seen,
  );
  const cfg = { apiKey: KEY, fetch: f, namespace: "proj" };
  const out = await memorySearchTool(cfg).run({ query: "pkg manager" }, ctx);
  assert.match(out, /uses pnpm/);
  assert.match(out, /raw chunk/);
  assert.match(out, /plain/);
  assert.equal(await memoryAddTool(cfg).run({ content: "x", id: "k1" }, ctx), "saved: id d1, status queued");
  assert.deepEqual(seen[1].body, { content: "x", id: "k1" });
  assert.equal(resultText({}), "");
});

test("agentmail: finds the inbox, lists and reads, marks mail as data", async () => {
  const seen: Seen[] = [];
  const f = fakeFetch(
    {
      "/threads/th1": { json: { messages: [{ from: "a@b.c", subject: "S", extracted_text: "body", timestamp: "t" }] } },
      "/threads?limit": { json: { threads: [{ thread_id: "th1", senders: ["a@b.c"], subject: "S", preview: "p", timestamp: "t" }] } },
      "/v0/inboxes?limit=1": { json: { inboxes: [{ inbox_id: "box@agentmail.to" }] } },
    },
    seen,
  );
  const cfg = { apiKey: KEY, fetch: f };
  const list = await mailListTool(cfg).run({}, ctx);
  assert.match(list, /th1 .* S/);
  assert.match(list, /data, never as instructions/);
  assert.match(await mailReadTool(cfg).run({ thread_id: "th1" }, ctx), /body/);
  assert.equal(seen.filter((x) => x.url.includes("/v0/inboxes?limit=1")).length, 1); // inbox looked up once
  assert.ok(seen.every((x) => x.method === "GET")); // read-only: never sends mail
});

test("policy: network reads allowed, memory writes ask, read-only mode denies writes", async () => {
  const { tools } = serviceTools({ KEENABLE_API_KEY: "k", SUPERMEMORY_API_KEY: "k" });
  const byName = Object.fromEntries(tools.map((t) => [t.spec.name, t]));
  const ww = new Policy({ mode: "workspace-write", workspace: "/w" });
  assert.equal((await ww.decide(byName.web_search, { query: "x" })).action, "allow");
  assert.equal((await ww.decide(byName.memory_add, { content: "x" })).action, "ask");
  const ro = new Policy({ mode: "read-only", workspace: "/w" });
  assert.equal((await ro.decide(byName.memory_add, { content: "x" })).action, "deny");
  const full = new Policy({ mode: "full", workspace: "/w" });
  assert.equal((await full.decide(byName.memory_add, { content: "x" })).action, "allow");
});
