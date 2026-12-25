// Both APIs reject an assistant message without content, and Anthropic rejects blank text blocks.
import { test } from "node:test";
import assert from "node:assert/strict";
import { toAnthropicMessages } from "../src/providers/anthropic.ts";
import { toChatMessages } from "../src/providers/openai-compat.ts";
import type { Message, Part } from "../src/core/types.ts";

const user = (text: string): Message => ({ role: "user", content: [{ type: "text", text }] });
const bot = (content: Part[], raw?: unknown): Message => ({ role: "assistant", content, ...(raw ? { raw: { provider: "anthropic", content: raw } } : {}) });

test("a refusal without content is left out of the next request", () => {
  for (const empty of [bot([]), bot([], [])]) {
    const history = [user("one"), empty, user("two")];
    assert.deepEqual(toAnthropicMessages(history).map((m) => m.role), ["user", "user"]);
    assert.deepEqual(toChatMessages("s", history).map((m) => m.role), ["system", "user", "user"]);
  }
});

test("blank text is dropped, and the tool call beside it stays", () => {
  const history = [user("one"), bot([{ type: "text", text: "\n\n" }, { type: "tool_call", id: "c", name: "ls", input: {} }]), bot([{ type: "text", text: " " }])];
  const a = toAnthropicMessages(history);
  assert.equal(a.length, 2);
  assert.deepEqual((a[1].content as { type: string }[]).map((b) => b.type), ["tool_use"]);
});

test("a turn that holds only the provider's own blocks is still sent back unchanged", () => {
  const raw = [{ type: "thinking", thinking: "", signature: "sig" }];
  const out = toAnthropicMessages([user("one"), bot([], raw), user("two")]);
  assert.deepEqual(out[1].content, raw);
  // The other API has nothing to show for that turn.
  assert.deepEqual(toChatMessages("s", [user("one"), bot([], raw)]).map((m) => m.role), ["system", "user"]);
});
