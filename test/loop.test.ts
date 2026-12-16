import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Agent } from "../src/core/loop.ts";
import type { AgentEvent } from "../src/core/events.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { Policy } from "../src/permission/policy.ts";
import { SessionStore } from "../src/session/store.ts";
import { builtinTools } from "../src/tools/index.ts";
import { tmpdir } from "./helpers.ts";

function setup(script: ConstructorParameters<typeof MockProvider>[0], approve = false, mode: "workspace-write" | "read-only" = "workspace-write") {
  const cwd = tmpdir();
  const provider = new MockProvider(script);
  const events: AgentEvent[] = [];
  const session = new SessionStore(path.join(cwd, ".jevin", "s.jsonl"));
  const agent = new Agent({
    provider,
    tools: builtinTools,
    policy: new Policy({ mode, workspace: cwd }),
    session,
    system: "test",
    cwd,
    emit: (e) => events.push(e),
    approve: async () => approve,
  });
  return { cwd, provider, events, session, agent };
}

test("tool call, result fed back, then done", async () => {
  const { cwd, provider, events, agent } = setup([
    { content: [{ type: "tool_call", id: "t1", name: "write", input: { path: "hello.txt", content: "hi" } }], stop: "tool_use" },
    { content: [{ type: "text", text: "wrote it" }], stop: "end" },
  ]);
  await agent.run("make hello.txt");
  assert.equal(fs.readFileSync(path.join(cwd, "hello.txt"), "utf8"), "hi");
  const second = provider.requests[1].messages;
  const last = second[second.length - 1];
  assert.equal(last.role, "user");
  assert.equal(last.content[0].type, "tool_result");
  assert.deepEqual(events.at(-1), { type: "turn_end", reason: "done" });
});

test("declined call returns an error result and the loop goes on", async () => {
  const { provider, events, agent } = setup([
    { content: [{ type: "tool_call", id: "t1", name: "bash", input: { command: "npm test" } }], stop: "tool_use" },
    { content: [{ type: "text", text: "ok, I need permission" }], stop: "end" },
  ]);
  await agent.run("run tests");
  const res = provider.requests[1].messages.at(-1)!.content[0];
  assert.equal(res.type, "tool_result");
  assert.equal((res as { isError?: boolean }).isError, true);
  assert.ok(events.some((e) => e.type === "permission" && e.decision.action === "ask"));
});

test("read-only mode denies writes", async () => {
  const { cwd, agent } = setup(
    [
      { content: [{ type: "tool_call", id: "t1", name: "write", input: { path: "x.txt", content: "no" } }], stop: "tool_use" },
      { content: [{ type: "text", text: "blocked" }], stop: "end" },
    ],
    true,
    "read-only",
  );
  await agent.run("write x");
  assert.ok(!fs.existsSync(path.join(cwd, "x.txt")));
});

test("bad input and unknown tools come back as errors, not crashes", async () => {
  const { provider, agent } = setup([
    {
      content: [
        { type: "tool_call", id: "a", name: "read", input: {} },
        { type: "tool_call", id: "b", name: "nope", input: {} },
      ],
      stop: "tool_use",
    },
    { content: [{ type: "text", text: "done" }], stop: "end" },
  ]);
  await agent.run("x");
  const results = provider.requests[1].messages.at(-1)!.content;
  assert.equal(results.length, 2); // both results in one message
  assert.ok(results.every((r) => r.type === "tool_result" && (r as { isError?: boolean }).isError));
});

test("refusal stops the turn; max_tokens never runs a half tool call", async () => {
  const r = setup([{ content: [], stop: "refusal" }]);
  await r.agent.run("x");
  assert.deepEqual(r.events.at(-1), { type: "turn_end", reason: "refusal" });

  const m = setup([{ content: [{ type: "tool_call", id: "t", name: "write", input: { path: "y", content: "z" } }], stop: "max_tokens" }]);
  await m.agent.run("x");
  assert.ok(!fs.existsSync(path.join(m.cwd, "y")));
  assert.deepEqual(m.events.at(-1), { type: "turn_end", reason: "max_tokens" });
});

test("max steps ends a runaway loop", async () => {
  const step = () => ({ content: [{ type: "tool_call" as const, id: "t", name: "ls", input: {} }], stop: "tool_use" as const });
  const cwd = tmpdir();
  const agent = new Agent({
    provider: new MockProvider(Array.from({ length: 10 }, () => step)),
    tools: builtinTools,
    policy: new Policy({ mode: "workspace-write", workspace: cwd }),
    session: new SessionStore(path.join(cwd, "s.jsonl")),
    system: "",
    cwd,
    maxSteps: 3,
    emit: (e) => e.type === "turn_end" && assert.equal(e.reason, "max_steps"),
  });
  await agent.run("loop");
});
