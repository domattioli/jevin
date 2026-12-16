// Event stream from the agent to any front end (Codex-style: core emits, UI renders).
import type { Decision } from "../permission/policy.ts";

export type AgentEvent =
  | { type: "turn_start"; text: string }
  | { type: "assistant_text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "permission"; id: string; name: string; decision: Decision }
  | { type: "tool_result"; id: string; name: string; output: string; isError: boolean }
  | { type: "usage"; input: number; output: number }
  | { type: "turn_end"; reason: "done" | "max_steps" | "refusal" | "max_tokens" | "error" | "aborted"; detail?: string };

export type EventSink = (e: AgentEvent) => void;

/** Asked when the policy says "ask". Returns true to allow. */
export type Approver = (req: { name: string; input: Record<string, unknown>; reason: string }) => Promise<boolean>;
