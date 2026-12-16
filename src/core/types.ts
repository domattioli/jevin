// Internal message format. Provider adapters map to and from it.

export type Part =
  | { type: "text"; text: string }
  | { type: "tool_call"; id: string; name: string; input: Record<string, unknown> }
  | { type: "tool_result"; id: string; output: string; isError?: boolean };

export interface Message {
  role: "user" | "assistant";
  content: Part[];
  /**
   * The provider's own content blocks for this assistant turn, kept unchanged.
   * Some providers (Anthropic thinking blocks) need them sent back byte for byte.
   */
  raw?: { provider: string; content: unknown };
}

export interface JsonSchema {
  type: "object";
  properties: Record<string, { type: string; description?: string; items?: unknown; enum?: unknown[] }>;
  required?: string[];
  additionalProperties?: boolean;
}

export interface ToolSpec {
  name: string;
  description: string;
  inputSchema: JsonSchema;
}

export interface ModelRequest {
  system: string;
  messages: Message[];
  tools: ToolSpec[];
  signal?: AbortSignal;
}

export type StopReason = "end" | "tool_use" | "max_tokens" | "refusal" | "other";

export interface ModelResponse {
  content: Part[];
  stop: StopReason;
  raw?: { provider: string; content: unknown };
  usage?: { input: number; output: number };
}

export interface Provider {
  readonly name: string;
  readonly model: string;
  complete(req: ModelRequest): Promise<ModelResponse>;
}
