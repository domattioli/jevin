// A response cut off by the context window can hold a half-written tool call, just as one cut off by max_tokens.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { Agent } from "../src/core/loop.ts";
import type { AgentEvent } from "../src/core/events.ts";
import { AnthropicProvider } from "../src/providers/anthropic.ts";
import { Policy } from "../src/permission/policy.ts";
import { SessionStore } from "../src/session/store.ts";
import { builtinTools } from "../src/tools/index.ts";
import { tmpdir } from "./helpers.ts";

test("model_context_window_exceeded never runs a half tool call", async () => {
  const cwd = tmpdir();
  const replies = [
    { stop_reason: "model_context_window_exceeded", content: [{ type: "tool_use", id: "t", name: "write", input: { path: "half.txt", content: "first half of the f" } }] },
    { stop_reason: "end_turn", content: [{ type: "text", text: "ok" }] },
  ];
  const create = async () => ({ ...replies.shift()!, usage: { input_tokens: 1, output_tokens: 1 } });
  const provider = new AnthropicProvider({ client: { beta: { messages: { create } } } as unknown as Anthropic });
  const events: AgentEvent[] = [];
  const session = new SessionStore(path.join(cwd, "s.jsonl"));
  await new Agent({ provider, tools: builtinTools, policy: new Policy({ mode: "workspace-write", workspace: cwd }), session, system: "", cwd, emit: (e) => events.push(e) }).run("x");
  assert.ok(!fs.existsSync(path.join(cwd, "half.txt")));
  assert.deepEqual(events.at(-1), { type: "turn_end", reason: "max_tokens" });
});
