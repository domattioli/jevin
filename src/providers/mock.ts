// Scripted provider for tests and offline demos.
import type { ModelRequest, ModelResponse, Provider } from "../core/types.ts";

export class MockProvider implements Provider {
  readonly name = "mock";
  readonly model = "mock";
  readonly requests: ModelRequest[] = [];
  private readonly script: ((req: ModelRequest) => ModelResponse)[];

  constructor(script: (ModelResponse | ((req: ModelRequest) => ModelResponse))[]) {
    this.script = script.map((s) => (typeof s === "function" ? s : () => s));
  }

  async complete(req: ModelRequest): Promise<ModelResponse> {
    this.requests.push(structuredClone({ ...req, signal: undefined }));
    const next = this.script.shift();
    if (!next) return { content: [{ type: "text", text: "(mock script ended)" }], stop: "end" };
    return next(req);
  }
}
