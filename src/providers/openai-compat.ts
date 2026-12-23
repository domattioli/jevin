// Any OpenAI-compatible chat endpoint: OpenAI, OpenRouter, Ollama, vLLM, LM Studio.
// Env: OPENAI_BASE_URL (default https://api.openai.com/v1), OPENAI_API_KEY (optional for local servers).
import type { Message, ModelRequest, ModelResponse, Part, Provider, StopReason } from "../core/types.ts";

interface ChatMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string | null;
  tool_calls?: { id: string; type: "function"; function: { name: string; arguments: string } }[];
  tool_call_id?: string;
}

export function toChatMessages(system: string, messages: Message[]): ChatMessage[] {
  const out: ChatMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    const text = m.content.filter((p) => p.type === "text").map((p) => (p as { text: string }).text).join("\n");
    if (m.role === "assistant") {
      const calls = m.content.filter((p) => p.type === "tool_call");
      if (!text && !calls.length) continue; // the API rejects an assistant message with neither
      out.push({
        role: "assistant",
        content: text || null,
        ...(calls.length
          ? { tool_calls: calls.map((c) => ({ id: c.id, type: "function" as const, function: { name: c.name, arguments: JSON.stringify(c.input) } })) }
          : {}),
      });
    } else {
      for (const p of m.content) if (p.type === "tool_result") out.push({ role: "tool", tool_call_id: p.id, content: p.isError ? `ERROR: ${p.output}` : p.output });
      if (text) out.push({ role: "user", content: text });
    }
  }
  return out;
}

export class OpenAICompatProvider implements Provider {
  readonly name = "openai";
  readonly model: string;
  private readonly baseUrl: string;
  private readonly apiKey: string | undefined;

  constructor(opts: { model: string; baseUrl?: string; apiKey?: string }) {
    this.model = opts.model;
    this.baseUrl = (opts.baseUrl ?? process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "");
    this.apiKey = opts.apiKey ?? process.env.OPENAI_API_KEY;
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    const body = {
      model: this.model,
      messages: toChatMessages(req.system, req.messages),
      tools: req.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.inputSchema } })),
    };
    const res = await fetch(`${this.baseUrl}/chat/completions`, {
      method: "POST",
      headers: { "content-type": "application/json", ...(this.apiKey ? { authorization: `Bearer ${this.apiKey}` } : {}) },
      body: JSON.stringify(body),
      signal: req.signal,
    });
    if (!res.ok) throw new Error(`${this.baseUrl} returned ${res.status}: ${(await res.text()).slice(0, 500)}`);
    const data = (await res.json()) as {
      choices: { message: ChatMessage; finish_reason: string }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
    };
    const choice = data.choices[0];
    if (!choice) throw new Error("no choices in response");
    const parts: Part[] = [];
    if (choice.message.content) parts.push({ type: "text", text: choice.message.content });
    for (const c of choice.message.tool_calls ?? []) {
      let input: Record<string, unknown> = {};
      try {
        input = JSON.parse(c.function.arguments || "{}");
      } catch {
        input = { __unparsed: c.function.arguments };
      }
      parts.push({ type: "tool_call", id: c.id, name: c.function.name, input });
    }
    const map: Record<string, StopReason> = { stop: "end", tool_calls: "tool_use", length: "max_tokens", content_filter: "refusal" };
    return {
      content: parts,
      stop: map[choice.finish_reason] ?? "other",
      usage: data.usage ? { input: data.usage.prompt_tokens, output: data.usage.completion_tokens } : undefined,
    };
  }
}
