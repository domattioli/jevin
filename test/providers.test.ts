import { test } from "node:test";
import assert from "node:assert/strict";
import { toAnthropicMessages, fromAnthropicContent } from "../src/providers/anthropic.ts";
import { toChatMessages } from "../src/providers/openai-compat.ts";
import type { Message } from "../src/core/types.ts";

const history: Message[] = [
  { role: "user", content: [{ type: "text", text: "hi" }] },
  { role: "assistant", content: [{ type: "tool_call", id: "c1", name: "ls", input: {} }] },
  { role: "user", content: [{ type: "tool_result", id: "c1", output: "a.txt", isError: false }] },
];

test("anthropic mapping round-trips tool calls and results", () => {
  const out = toAnthropicMessages(history);
  assert.equal(out.length, 3);
  const call = (out[1].content as { type: string }[])[0];
  assert.equal(call.type, "tool_use");
  const res = (out[2].content as { type: string; tool_use_id?: string }[])[0];
  assert.equal(res.type, "tool_result");
  assert.equal(res.tool_use_id, "c1");
  const parts = fromAnthropicContent([
    { type: "text", text: "hey", citations: null },
    { type: "tool_use", id: "x", name: "read", input: { path: "a" } },
  ] as never);
  assert.deepEqual(parts.map((p) => p.type), ["text", "tool_call"]);
});

test("anthropic replays raw assistant content unchanged (keeps thinking blocks)", () => {
  const raw = [{ type: "thinking", thinking: "", signature: "sig" }, { type: "text", text: "x" }];
  const out = toAnthropicMessages([
    { role: "user", content: [{ type: "text", text: "q" }] },
    { role: "assistant", content: [{ type: "text", text: "x" }], raw: { provider: "anthropic", content: raw } },
  ]);
  assert.deepEqual(out[1].content, raw);
});

test("openai mapping uses tool_calls and tool messages", () => {
  const out = toChatMessages("sys", history) as { role: string; tool_calls?: unknown[]; tool_call_id?: string }[];
  assert.equal(out[0].role, "system");
  assert.ok(out.find((m) => m.role === "assistant")?.tool_calls?.length);
  assert.equal(out.find((m) => m.role === "tool")?.tool_call_id, "c1");
});
