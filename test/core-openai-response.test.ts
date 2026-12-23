import { test } from "node:test";
import assert from "node:assert/strict";
import { OpenAICompatProvider } from "../src/providers/openai-compat.ts";
import type { ModelResponse } from "../src/core/types.ts";

const KEY = "sk-made-up-0123456789";

/** One call against a fake endpoint. Never touches the network. */
async function complete(reply: () => Response | Promise<Response>, apiKey = KEY): Promise<ModelResponse> {
  const real = globalThis.fetch;
  globalThis.fetch = (async (_url: string, init: RequestInit) => {
    new Headers(init.headers); // the real fetch checks header values first
    return reply();
  }) as typeof fetch;
  try {
    return await new OpenAICompatProvider({ model: "m", baseUrl: "http://fake.invalid/v1", apiKey }).complete({ system: "", messages: [], tools: [] });
  } finally {
    globalThis.fetch = real;
  }
}
const chat = (message: unknown, finish_reason = "tool_calls") => () => Response.json({ choices: [{ message, finish_reason }] });
const calls = (...c: { id?: unknown; args: unknown }[]) => ({ content: null, tool_calls: c.map((x) => ({ id: x.id, type: "function", function: { name: "ls", arguments: x.args } })) });
const message = (p: Promise<unknown>) => p.then(() => assert.fail("must reject"), (e: Error) => e.message);
/** No part of the key longer than its public prefix. */
const assertNoKey = (text: string) => assert.doesNotMatch(text, /sk-made-up-0/);

test("the key never shows in an error, also when it straddles the 500-character cut", async () => {
  assertNoKey(await message(complete(() => new Response(`bad key ${KEY}`, { status: 401 }))));
  assertNoKey(await message(complete(() => new Response("x".repeat(488) + KEY, { status: 500 }))));
  assertNoKey(await message(complete(() => new Response(`${KEY} rejected`)))); // status 200, not JSON
  assertNoKey(await message(complete(chat({}), `${KEY}\nX`))); // a key that is not a valid header value
});

test("a reply without choices names the server's own error", async () => {
  const text = await message(complete(() => Response.json({ error: { message: "model overloaded" } })));
  assert.match(text, /no choices in response/);
  assert.match(text, /model overloaded/);
});

test("tool arguments always arrive as an object", async () => {
  const res = await complete(chat(calls({ id: "a", args: "[1]" }, { id: "b", args: '"x"' }, { id: "c", args: "7" }, { id: "d", args: "{half" }, { id: "e", args: "null" }, { id: "f", args: "" }, { id: "g", args: '{"path":"p"}' })));
  assert.deepEqual(res.content.map((p) => p.type === "tool_call" && p.input), [
    { __unparsed: "[1]" }, { __unparsed: '"x"' }, { __unparsed: "7" }, { __unparsed: "{half" }, {}, {}, { path: "p" },
  ]);
});

test("missing or repeated tool call ids are replaced, good ones are kept", async () => {
  const res = await complete(chat(calls({ id: "", args: "{}" }, { args: "{}" }, { id: "x", args: "{}" }, { id: "x", args: "{}" })));
  const ids = res.content.map((p) => (p.type === "tool_call" ? p.id : ""));
  assert.equal(new Set(ids).size, 4);
  assert.ok(ids.every((id) => typeof id === "string" && id));
  assert.equal(ids[2], "x");
});

test("content sent as a list of chunks becomes text", async () => {
  const res = await complete(chat({ content: [{ type: "thinking", thinking: [] }, { type: "text", text: "hel" }, { type: "text", text: "lo" }] }, "stop"));
  assert.deepEqual(res.content, [{ type: "text", text: "hello" }]);
});
