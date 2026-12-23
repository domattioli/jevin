// Agent loop: turn loop calls the model, inner loop runs tools until the model stops (pi / Codex shape).
import type { Message, Part, Provider } from "./types.ts";
import type { Approver, EventSink } from "./events.ts";
import { type Tool, ToolError, validateInput } from "../tools/types.ts";
import type { Decision, Policy } from "../permission/policy.ts";
import type { SessionStore } from "../session/store.ts";
import { clip } from "../tools/bash.ts";

export interface AgentOptions {
  provider: Provider;
  tools: Tool[];
  policy: Policy;
  session: SessionStore;
  system: string;
  cwd: string;
  emit?: EventSink;
  approve?: Approver;
  maxSteps?: number;
}

export class Agent {
  private readonly o: AgentOptions;
  private readonly byName: Map<string, Tool>;

  constructor(o: AgentOptions) {
    this.o = o;
    this.byName = new Map(o.tools.map((t) => [t.spec.name, t]));
  }

  private emit: EventSink = (e) => this.o.emit?.(e);

  async run(text: string, signal?: AbortSignal): Promise<void> {
    const { provider, session, system } = this.o;
    this.emit({ type: "turn_start", text });
    session.append({ role: "user", content: [{ type: "text", text }] });
    const maxSteps = this.o.maxSteps ?? 100;

    for (let step = 0; step < maxSteps; step++) {
      if (signal?.aborted) return this.emit({ type: "turn_end", reason: "aborted" });
      let res;
      try {
        res = await provider.complete({ system, messages: session.path(), tools: this.o.tools.map((t) => t.spec), signal });
      } catch (e) {
        return this.emit({ type: "turn_end", reason: "error", detail: (e as Error).message });
      }
      const assistant: Message = { role: "assistant", content: res.content, ...(res.raw ? { raw: res.raw } : {}) };
      session.append(assistant);
      if (res.usage) this.emit({ type: "usage", ...res.usage });
      for (const p of res.content) if (p.type === "text" && p.text.trim()) this.emit({ type: "assistant_text", text: p.text });

      if (res.stop === "refusal") return this.emit({ type: "turn_end", reason: "refusal" });
      const calls = res.content.filter((p): p is Extract<Part, { type: "tool_call" }> => p.type === "tool_call");
      // A cut-off response can hold a half-written tool call: never run it.
      if (res.stop === "max_tokens") return this.emit({ type: "turn_end", reason: "max_tokens" });
      if (calls.length === 0) return this.emit({ type: "turn_end", reason: "done" });

      const results: Part[] = [];
      for (const call of calls) results.push(await this.runCall(call, signal));
      // All results in one user message, so the model keeps making parallel calls.
      session.append({ role: "user", content: results });
    }
    this.emit({ type: "turn_end", reason: "max_steps" });
  }

  private async runCall(call: Extract<Part, { type: "tool_call" }>, signal?: AbortSignal): Promise<Part> {
    const fail = (output: string): Part => {
      this.emit({ type: "tool_result", id: call.id, name: call.name, output, isError: true });
      return { type: "tool_result", id: call.id, output, isError: true };
    };
    this.emit({ type: "tool_call", id: call.id, name: call.name, input: call.input });
    const tool = this.byName.get(call.name);
    if (!tool) return fail(`unknown tool "${call.name}"`);
    const bad = validateInput(tool.spec.inputSchema, call.input);
    if (bad) return fail(`invalid input: ${bad}`);

    // Fail closed: a call runs only on "allow" or on an approved "ask". An error, a stopped turn or any other
    // action is a no.
    const stopped = "not run: the turn was stopped";
    if (signal?.aborted) return fail(stopped);
    let decision: Decision;
    try {
      decision = await this.o.policy.decide(tool, call.input, signal);
    } catch (e) {
      return fail(`blocked by policy: permission check failed (${(e as Error).message})`);
    }
    if (signal?.aborted) return fail(stopped);
    this.emit({ type: "permission", id: call.id, name: call.name, decision });
    if (decision.action === "ask") {
      let ok = false;
      try {
        ok = this.o.approve ? await this.o.approve({ name: call.name, input: call.input, reason: decision.reason }) : false;
      } catch {
        // The question could not be asked or answered.
      }
      if (ok !== true) return fail(`the user declined this call (${decision.reason})`);
      if (signal?.aborted) return fail(stopped);
    } else if (decision.action !== "allow") {
      return fail(`blocked by policy: ${decision.reason}`);
    }
    try {
      const output = clip(await tool.run(call.input, { cwd: this.o.cwd, signal, mayUse: this.o.policy.fileCheck(tool, decision) }));
      this.emit({ type: "tool_result", id: call.id, name: call.name, output, isError: false });
      return { type: "tool_result", id: call.id, output };
    } catch (e) {
      return fail(e instanceof ToolError ? e.message : `tool crashed: ${(e as Error).message}`);
    }
  }
}
