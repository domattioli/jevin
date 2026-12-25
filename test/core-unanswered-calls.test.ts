// The Anthropic and OpenAI APIs reject a history in which a tool call has no result in the next message.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Agent } from "../src/core/loop.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { Message, ModelResponse, Part, Provider } from "../src/core/types.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { toAnthropicMessages } from "../src/providers/anthropic.ts";
import { toChatMessages } from "../src/providers/openai-compat.ts";
import { Policy } from "../src/permission/policy.ts";
import { SessionStore } from "../src/session/store.ts";
import { builtinTools } from "../src/tools/index.ts";
import { tmpdir } from "./helpers.ts";

const call = (id: string): Part => ({ type: "tool_call", id, name: "ls", input: {} });
const text = (t: string): Part => ({ type: "text", text: t });

function agentOn(session: SessionStore, provider: Provider, events: AgentEvent[] = []) {
  const cwd = path.dirname(session.file);
  return new Agent({ provider, tools: builtinTools, policy: new Policy({ mode: "workspace-write", workspace: cwd }), session, system: "", cwd, emit: (e) => events.push(e) });
}
const newSession = () => new SessionStore(path.join(tmpdir(), "s.jsonl"));

/** Every tool_use must be answered in the very next message, as both APIs demand. */
function assertAnswered(messages: Message[]) {
  const a = toAnthropicMessages(messages);
  a.forEach((m, i) => {
    if (m.role !== "assistant") return;
    const blocks = (k: number) => (a[k]?.content ?? []) as { type: string; id?: string; tool_use_id?: string }[];
    const uses = blocks(i).filter((b) => b.type === "tool_use").map((b) => b.id);
    const results = blocks(i + 1).filter((b) => b.type === "tool_result").map((b) => b.tool_use_id);
    assert.deepEqual(results.toSorted(), uses.toSorted());
  });
  const c = toChatMessages("", messages);
  c.forEach((m, i) => {
    const ids = (m.tool_calls ?? []).map((x) => x.id);
    assert.deepEqual(c.slice(i + 1, i + 1 + ids.length).map((x) => x.tool_call_id).toSorted(), ids.toSorted());
  });
}

test("a tool call cut off by max_tokens is answered in the next request", async () => {
  const provider = new MockProvider([{ content: [text("hm"), call("t1")], stop: "max_tokens" }]);
  const agent = agentOn(newSession(), provider);
  await agent.run("one");
  await agent.run("two");
  const sent = provider.requests[1].messages;
  assertAnswered(sent);
  const last = sent.at(-1)!.content;
  assert.deepEqual(last.map((p) => p.type), ["tool_result", "text"]); // results first, then the user's words
  assert.equal((last[0] as { isError?: boolean }).isError, true);
  assert.equal((last[1] as { text: string }).text, "two");
});

test("a session that ended between the calls and their results can be resumed", async () => {
  const session = newSession();
  session.append({ role: "user", content: [text("one")] });
  session.append({ role: "assistant", content: [call("a"), call("b")] });
  const file = fs.readFileSync(session.file, "utf8");
  const provider = new MockProvider([]);
  await agentOn(new SessionStore(session.file), provider).run("go on");
  assertAnswered(provider.requests[0].messages);
  assert.ok(fs.readFileSync(session.file, "utf8").startsWith(file)); // the record itself is not rewritten
});

test("answered calls are sent as they are", async () => {
  const provider = new MockProvider([{ content: [call("a"), call("b")], stop: "tool_use" }]);
  const session = newSession();
  await agentOn(session, provider).run("one");
  assertAnswered(provider.requests[1].messages);
  assert.deepEqual(provider.requests[1].messages, session.path().slice(0, 3));
});

test("a model call that fails because the turn was stopped ends as aborted, not as an error", async () => {
  const ctl = new AbortController();
  const events: AgentEvent[] = [];
  const provider: Provider = {
    name: "p",
    model: "m",
    complete: async (): Promise<ModelResponse> => {
      ctl.abort();
      throw new Error("Request was aborted.");
    },
  };
  await agentOn(newSession(), provider, events).run("x", ctl.signal);
  assert.deepEqual(events.at(-1), { type: "turn_end", reason: "aborted" });
});
