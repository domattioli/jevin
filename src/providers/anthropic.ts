// Claude via the official Anthropic SDK. Credentials: ANTHROPIC_API_KEY or an `ant auth login` profile.
import Anthropic from "@anthropic-ai/sdk";
import type { Message, ModelRequest, ModelResponse, Part, Provider, StopReason } from "../core/types.ts";

export const DEFAULT_CLAUDE_MODEL = "claude-opus-5-5";

export interface AnthropicOptions {
  model?: string;
  effort?: "low" | "medium" | "high" | "xhigh" | "max";
  maxTokens?: number;
  /** Server-side refusal fallback (Claude API only). Default on. */
  fallbacks?: boolean;
  client?: Anthropic;
}

export function toAnthropicMessages(messages: Message[]): Anthropic.Beta.BetaMessageParam[] {
  const out = messages.map((m): Anthropic.Beta.BetaMessageParam => {
    if (m.role === "assistant" && m.raw?.provider === "anthropic") {
      // Send back exactly what the model produced (thinking blocks must stay unchanged).
      return { role: "assistant", content: m.raw.content as Anthropic.Beta.BetaContentBlockParam[] };
    }
    const content: Anthropic.Beta.BetaContentBlockParam[] = m.content.filter((p) => p.type !== "text" || p.text.trim()).map((p) => { // blank text is rejected too
      if (p.type === "text") return { type: "text", text: p.text };
      if (p.type === "tool_call") return { type: "tool_use", id: p.id, name: p.name, input: p.input };
      return { type: "tool_result", tool_use_id: p.id, content: p.output, is_error: p.isError ?? false };
    });
    return { role: m.role, content };
  });
  // The API rejects a message without content. A refusal can leave one.
  return out.filter((m) => m.content?.length);
}

export function fromAnthropicContent(blocks: Anthropic.Beta.BetaContentBlock[]): Part[] {
  const parts: Part[] = [];
  for (const b of blocks) {
    if (b.type === "text") parts.push({ type: "text", text: b.text });
    else if (b.type === "tool_use") parts.push({ type: "tool_call", id: b.id, name: b.name, input: (b.input ?? {}) as Record<string, unknown> });
  }
  return parts;
}

function mapStop(s: string | null): StopReason {
  if (s === "end_turn" || s === "stop_sequence") return "end";
  if (s === "tool_use") return "tool_use";
  // Both mean the output was cut off, so a tool call in it can be half-written.
  if (s === "max_tokens" || s === "model_context_window_exceeded") return "max_tokens";
  if (s === "refusal") return "refusal";
  return "other";
}

export class AnthropicProvider implements Provider {
  readonly name = "anthropic";
  readonly model: string;
  private readonly client: Anthropic;
  private readonly opts: AnthropicOptions;

  constructor(opts: AnthropicOptions = {}) {
    this.opts = opts;
    this.model = opts.model ?? DEFAULT_CLAUDE_MODEL;
    this.client = opts.client ?? new Anthropic();
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const useFallbacks = this.opts.fallbacks ?? true;
    const res = await this.client.beta.messages.create(
      {
        model: this.model,
        max_tokens: this.opts.maxTokens ?? 16000,
        system: req.system,
        messages: toAnthropicMessages(req.messages),
        tools: req.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema })),
        thinking: { type: "adaptive" },
        output_config: { effort: this.opts.effort ?? "high" },
        ...(useFallbacks ? { betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" as const } : {}),
      },
      { signal: req.signal },
    );
    return {
      content: fromAnthropicContent(res.content),
      stop: mapStop(res.stop_reason),
      raw: { provider: "anthropic", content: res.content },
      usage: { input: res.usage.input_tokens, output: res.usage.output_tokens },
    };
  }
}
