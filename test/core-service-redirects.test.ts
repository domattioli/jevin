// A redirect must not carry the key or the request to another origin.
import { test } from "node:test";
import assert from "node:assert/strict";
import { callJson } from "../src/services/http.ts";
import { ToolError } from "../src/tools/types.ts";

const KEY = "sk-made-up-0123456789";
const API = "https://api.invalid";

interface Sent { url: string; method: string; key: string | null; type: string | null; body: unknown }

/** Like the real fetch: unless told not to, it follows a redirect itself and keeps the X-API-Key header. */
function fakeFetch(routes: Record<string, [number, string]>, sent: Sent[]): typeof fetch {
  const f = async (url: string, init: RequestInit): Promise<Response> => {
    init.signal?.throwIfAborted();
    const headers = new Headers(init.headers);
    sent.push({ url, method: init.method!, key: headers.get("x-api-key"), type: headers.get("content-type"), body: init.body });
    const [status, location] = routes[url] ?? [200, ""];
    if (status === 200) return Response.json({ ok: true });
    if (init.redirect !== "manual" && location) return f(new URL(location, url).href, init);
    return new Response("moved", { status, headers: location ? { location } : {} });
  };
  return f as typeof fetch;
}
const call = (f: typeof fetch, more: { signal?: AbortSignal; timeoutMs?: number } = {}) =>
  callJson("svc", { apiKey: KEY, fetch: f, timeoutMs: more.timeoutMs }, `${API}/v1`, { method: "POST", headers: { "X-API-Key": KEY }, body: { q: 1 }, signal: more.signal });

test("a redirect to another origin is a tool error, and nothing is sent there", async () => {
  const cases: [string, string][] = [
    ["https://other.invalid/v1", "https://other.invalid"],
    ["//other.invalid/v1", "https://other.invalid"],
    ["http://api.invalid/v1", "http://api.invalid"],
    ["https://api.invalid:8443/v1", "https://api.invalid:8443"],
    ["https://api.invalid.other.invalid/v1", "https://api.invalid.other.invalid"],
    [`https://${KEY}@other.invalid/${KEY}?k=${KEY}`, "https://other.invalid"],
    [`https://${KEY}.other.invalid/`, "https://[key].other.invalid"],
  ];
  for (const status of [301, 302, 303, 307, 308])
    for (const [location, origin] of cases) {
      const sent: Sent[] = [];
      const text = `svc: request failed: the service redirects to another origin, ${origin}; the request was not sent there`;
      await assert.rejects(call(fakeFetch({ [`${API}/v1`]: [status, location] }, sent)), (e: Error) => e instanceof ToolError && (assert.equal(e.message, text), true));
      assert.deepEqual(sent.map((s) => s.url), [`${API}/v1`]);
    }
});

test("a second redirect is checked too", async () => {
  const sent: Sent[] = [];
  const f = fakeFetch({ [`${API}/v1`]: [307, "/v2"], [`${API}/v2`]: [307, "https://other.invalid/"] }, sent);
  await assert.rejects(call(f), /another origin, https:\/\/other\.invalid;/);
  assert.deepEqual(sent.map((s) => s.url), [`${API}/v1`, `${API}/v2`]);
});

test("a redirect within the origin is followed as fetch does it", async () => {
  for (const status of [301, 302, 303, 307, 308]) {
    const sent: Sent[] = [];
    assert.deepEqual(await call(fakeFetch({ [`${API}/v1`]: [status, "/v2?a=1"] }, sent)), { ok: true });
    const repeat = status >= 307;
    assert.deepEqual(sent[1], { url: `${API}/v2?a=1`, method: repeat ? "POST" : "GET", key: KEY, type: repeat ? "application/json" : null, body: repeat ? '{"q":1}' : undefined });
  }
  // Without a new address there is nothing to follow.
  await assert.rejects(call(fakeFetch({ [`${API}/v1`]: [302, ""] }, [])), /^Error: svc: HTTP 302: moved$/);
});

test("a redirect loop ends, and an abort or the timeout stops it between two steps", async () => {
  const loop = { [`${API}/v1`]: [307, "/v1"] as [number, string] };
  const sent: Sent[] = [];
  await assert.rejects(call(fakeFetch(loop, sent)), /svc: request failed: more than 20 redirects/);
  assert.equal(sent.length, 21);

  const stop = new AbortController();
  const until: Sent[] = [];
  const f = fakeFetch(loop, until);
  const aborting = (async (u: string, i: RequestInit) => (until.length === 2 && stop.abort(), f(u, i))) as typeof fetch;
  await assert.rejects(call(aborting, { signal: stop.signal }), /svc: request failed: .*abort/);
  assert.equal(until.length, 2);

  const slow: Sent[] = [];
  const g = fakeFetch(loop, slow);
  const waiting = (async (u: string, i: RequestInit) => (await new Promise((r) => setTimeout(r, 30)), g(u, i))) as typeof fetch;
  await assert.rejects(call(waiting, { timeoutMs: 100 }), /svc: request failed: .*timeout/);
  assert.ok(slow.length < 6, `one timeout for all steps, got ${slow.length} requests`);
});
