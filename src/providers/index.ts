import type { Provider } from "../core/types.ts";
import { AnthropicProvider } from "./anthropic.ts";
import { OpenAICompatProvider } from "./openai-compat.ts";
import { MockProvider } from "./mock.ts";

export function makeProvider(name: string, model?: string): Provider {
  if (name === "anthropic") return new AnthropicProvider(model ? { model } : {});
  if (name === "openai") {
    if (!model) throw new Error("--model is required for the openai provider");
    return new OpenAICompatProvider({ model });
  }
  if (name === "mock") return new MockProvider([]);
  throw new Error(`unknown provider "${name}" (use anthropic, openai or mock)`);
}
