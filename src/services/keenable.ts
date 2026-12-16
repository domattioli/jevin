// Keenable web search. Docs: https://docs.keenable.ai/api-reference/search
import type { Tool } from "../tools/types.ts";
import { num, str } from "../tools/types.ts";
import { asArray, asRecord, callJson, s, type ServiceConfig } from "./http.ts";

export function keenableSearchTool(cfg: ServiceConfig): Tool {
  const base = cfg.baseUrl ?? "https://api.keenable.ai";
  return {
    spec: {
      name: "web_search",
      description: "Search the web (Keenable). Returns titles, URLs and snippets. Supports site: and quoted phrases.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query" },
          max_results: { type: "integer", description: "1 to 20, default 5" },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
    readOnly: true,
    network: true,
    target: (input) => str(input, "query"),
    async run(input, ctx) {
      const max = Math.min(20, Math.max(1, num(input, "max_results") ?? 5));
      const data = asRecord(
        await callJson("keenable", cfg, `${base}/v1/search`, {
          method: "POST",
          headers: { "X-API-Key": cfg.apiKey },
          body: { query: str(input, "query"), max_results: max },
          signal: ctx.signal,
        }),
      );
      const results = asArray(data.results).map(asRecord);
      if (!results.length) return "no results";
      return results
        .map((r, i) => `${i + 1}. ${s(r.title)}\n   ${s(r.url)}\n   ${s(r.snippet).replace(/\s+/g, " ").slice(0, 500)}`)
        .join("\n");
    },
  };
}
