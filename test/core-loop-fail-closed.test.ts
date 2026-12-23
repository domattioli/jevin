// The loop runs a tool call only on "allow" or on an approved "ask". Everything else is a no.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { Agent, type AgentOptions } from "../src/core/loop.ts";
import type { AgentEvent } from "../src/core/events.ts";
import type { Message, Part } from "../src/core/types.ts";
import { MockProvider } from "../src/providers/mock.ts";
import { Policy } from "../src/permission/policy.ts";
import { SessionStore } from "../src/session/store.ts";
import { builtinTools } from "../src/tools/index.ts";
import { tmpdir } from "./helpers.ts";

const write = (id: string, file: string): Part => ({ type: "tool_call", id, name: "write", input: { path: file, content: "x" } });

function setup(calls: Part[], o: Partial<AgentOptions> & { decide?: () => Promise<unknown> }) {
  const cwd = tmpdir();
  const provider = new MockProvider([{ content: calls, stop: "tool_use" }]);
  const events: AgentEvent[] = [];
  const policy = new Policy({ mode: "workspace-write", workspace: cwd });
  if (o.decide) policy.decide = o.decide as Policy["decide"];
  const session = new SessionStore(path.join(cwd, "s.jsonl"));
  const agent = new Agent({ provider, tools: builtinTools, policy, session, system: "", cwd, emit: (e) => events.push(e), ...o });
  const files = () => fs.readdirSync(cwd).filter((f) => f !== "s.jsonl");
  return { agent, events, files, provider, session };
}
const outputs = (m: Message[]) => m.flatMap((x) => x.content).filter((p) => p.type === "tool_result");

for (const action of ["block", "Deny", "", undefined]) {
  test(`policy action ${JSON.stringify(action)} does not run the call`, async () => {
    const t = setup([write("a", "ran.txt")], { decide: async () => ({ action, reason: "r", source: "rule" }), approve: async () => true });
    await t.agent.run("go");
    assert.deepEqual(t.files(), []);
    assert.match(outputs(t.session.path())[0].output, /blocked by policy/);
  });
}

test("a policy that throws blocks the call, and the turn goes on", async () => {
  const t = setup([write("a", "ran.txt")], {
    decide: async () => {
      throw new Error("bad rule");
    },
  });
  await t.agent.run("go");
  assert.deepEqual(t.files(), []);
  assert.match(outputs(t.session.path())[0].output, /permission check failed \(bad rule\)/);
  assert.deepEqual(t.events.at(-1), { type: "turn_end", reason: "done" });
});

test("an approval question that throws is a no, and the turn goes on", async () => {
  const t = setup([write("a", "ran.txt")], {
    decide: async () => ({ action: "ask", reason: "r", source: "mode" }),
    approve: async () => {
      throw new Error("readline was closed");
    },
  });
  await t.agent.run("go");
  assert.deepEqual(t.files(), []);
  assert.match(outputs(t.session.path())[0].output, /declined/);
  assert.deepEqual(t.events.at(-1), { type: "turn_end", reason: "done" });
});

test("only a real true approves", async () => {
  const t = setup([write("a", "ran.txt")], {
    decide: async () => ({ action: "ask", reason: "r", source: "mode" }),
    approve: (async () => "no") as never,
  });
  await t.agent.run("go");
  assert.deepEqual(t.files(), []);
});

test("after a stop, the remaining calls neither run nor ask", async () => {
  const ctl = new AbortController();
  let asked = 0;
  const t = setup([write("a", "a.txt"), write("b", "b.txt"), write("c", "c.txt")], {
    decide: async () => ({ action: "ask", reason: "r", source: "mode" }),
    approve: async () => {
      if (++asked === 2) ctl.abort(); // stopped while the second question is open
      return true;
    },
  });
  await t.agent.run("go", ctl.signal);
  assert.deepEqual(t.files(), ["a.txt"]);
  assert.equal(asked, 2);
  assert.equal(outputs(t.session.path()).length, 3); // every call still gets its result
  assert.deepEqual(t.events.at(-1), { type: "turn_end", reason: "aborted" });
});
