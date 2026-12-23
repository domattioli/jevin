// Permission rules see a call only through its target, so the target must hold everything the call sends.
import { test } from "node:test";
import assert from "node:assert/strict";
import { serviceTools } from "../src/services/index.ts";
import { Policy, type Rule } from "../src/permission/policy.ts";
import { tmpdir } from "./helpers.ts";

const { tools } = serviceTools({ KEENABLE_API_KEY: "k", FIRECRAWL_API_KEY: "k", SUPERMEMORY_API_KEY: "k", AGENTMAIL_API_KEY: "k" });
const memoryAdd = tools.find((t) => t.spec.name === "memory_add")!;
const decide = async (rule: Omit<Rule, "tool">, input: Record<string, unknown>) =>
  (await new Policy({ mode: "full", workspace: tmpdir(), rules: [{ tool: "memory_add", ...rule }] }).decide(memoryAdd, input)).action;

test("a deny rule on memory_add sees the whole text and the id", async () => {
  const rule = { pattern: "*password*", action: "deny" } as const;
  const padding = "x".repeat(200);
  assert.equal(await decide(rule, { content: `${padding} the password is made-up` }), "deny");
  assert.equal(await decide(rule, { content: "a fact", id: "password-made-up" }), "deny");
  assert.equal(await decide(rule, { content: `${padding} a fact`, id: "fact-1" }), "allow");
});

test("a rule for the start of the text also works when the call has an id", async () => {
  assert.equal(await decide({ pattern: "secret:*", action: "deny" }, { content: "secret: made-up", id: "fact-1" }), "deny");
});

test("the rules see all text that a service tool gets", () => {
  for (const t of tools) {
    const names = Object.entries(t.spec.inputSchema.properties).filter(([, p]) => p.type === "string").map(([name]) => name);
    const input = Object.fromEntries(names.map((name) => [name, `${name} ${"x".repeat(5000)} end of ${name}`]));
    for (const name of names) assert.ok(t.target(input).includes(input[name]!), `${t.spec.name} hides part of "${name}" from the rules`);
  }
});
