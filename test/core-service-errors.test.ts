import { test } from "node:test";
import assert from "node:assert/strict";
import { callJson } from "../src/services/http.ts";
import { ToolError } from "../src/tools/types.ts";

const KEY = "sk-made-up-0123456789";

/** The error text of one failed call. The fake service sees the headers as the real fetch sends them. */
async function failure(apiKey: string, reply: (key: string) => Response): Promise<string> {
  const f = (async (_url: string, init: RequestInit) => reply(new Headers(init.headers).get("x-api-key")!)) as typeof fetch;
  let text = "";
  await assert.rejects(callJson("svc", { apiKey, fetch: f }, "http://fake.invalid", { method: "GET", headers: { "X-API-Key": apiKey } }), (e: Error) => {
    assert.ok(e instanceof ToolError, `must be a ToolError, got ${e.name}`);
    text = e.message;
    return true;
  });
  return text;
}

test("a key across the 300-character cut does not leak its first part", async () => {
  for (const before of [280, 290, 299]) {
    const text = await failure(KEY, (key) => new Response("x".repeat(before) + key, { status: 500 }));
    assert.match(text, /^svc: HTTP 500: x+\[?k?e?y?\]?$/);
  }
});

test("a key saved with a line break at the end is still removed", async () => {
  // Header values lose outer whitespace, so the service sees and echoes the key without it.
  const text = await failure(`${KEY}\n`, (key) => new Response(`bad key ${key}`, { status: 401 }));
  assert.equal(text, "svc: HTTP 401: bad key [key]");
});

test("a reply that breaks off is a tool error with the service's name", async () => {
  const text = await failure(KEY, () => {
    return new Response(new ReadableStream({ start: (c) => c.error(new Error(`terminated ${KEY}`)) }));
  });
  assert.equal(text, "svc: request failed: terminated [key]");
});
