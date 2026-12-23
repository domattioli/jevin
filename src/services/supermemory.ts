// Supermemory long-term memory, API v5 (v3/v4 shut down Dec 31 2026). Docs: https://supermemory.ai/docs/migration/api-v5
import type { Tool } from "../tools/types.ts";
import { num, str } from "../tools/types.ts";
import { asArray, asRecord, callJson, s, type ServiceConfig } from "./http.ts";

export interface SupermemoryConfig extends ServiceConfig {
  /** Isolation boundary, one per project. Default "jevin". */
  namespace?: string;
}

const base = (cfg: SupermemoryConfig) => cfg.baseUrl ?? "https://api.supermemory.ai";
const ns = (cfg: SupermemoryConfig) => encodeURIComponent(cfg.namespace ?? "jevin");

/** Text of one v5 search result. Results hold `memory`, `chunk`, or both; shapes vary, so read both kinds. */
export function resultText(r: Record<string, unknown>): string {
  const pick = (v: unknown): string => {
    if (typeof v === "string") return v;
    const o = asRecord(v);
    return s(o.memory) || s(o.content) || s(o.text) || s(o.chunk);
  };
  return [pick(r.memory), pick(r.chunk)].filter(Boolean).join(" | ") || s(r.content) || s(r.text);
}

export function memorySearchTool(cfg: SupermemoryConfig): Tool {
  return {
    spec: {
      name: "memory_search",
      description: "Search long-term memory (Supermemory) for facts and decisions saved in earlier sessions.",
      inputSchema: {
        type: "object",
        properties: {
          query: { type: "string" },
          limit: { type: "integer", description: "1 to 20, default 5" },
        },
        required: ["query"],
        additionalProperties: false,
      },
    },
    readOnly: true,
    network: true,
    target: (input) => str(input, "query"),
    async run(input, ctx) {
      const limit = Math.min(20, Math.max(1, num(input, "limit") ?? 5));
      const data = asRecord(
        await callJson("supermemory", cfg, `${base(cfg)}/ns/${ns(cfg)}/search`, {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          body: { query: str(input, "query"), limit, searchMode: "hybrid" },
          signal: ctx.signal,
        }),
      );
      const rows = asArray(data.results).map(asRecord).map(resultText).filter(Boolean);
      return rows.length ? rows.map((t, i) => `${i + 1}. ${t.slice(0, 800)}`).join("\n") : "no memories found";
    },
  };
}

export function memoryAddTool(cfg: SupermemoryConfig): Tool {
  return {
    spec: {
      name: "memory_add",
      description: "Save a short fact or decision to long-term memory (Supermemory) for later sessions.",
      inputSchema: {
        type: "object",
        properties: {
          content: { type: "string", description: "The fact, in one or two plain sentences" },
          id: { type: "string", description: "Optional stable id; saving again with the same id updates it" },
        },
        required: ["content"],
        additionalProperties: false,
      },
    },
    readOnly: false,
    network: true,
    // All that is sent, uncut: a rule cannot match what it does not see.
    target: (input) => [str(input, "content"), str(input, "id")].filter(Boolean).join("\n"),
    async run(input, ctx) {
      const body: Record<string, unknown> = { content: str(input, "content") };
      if (str(input, "id")) body.id = str(input, "id");
      const data = asRecord(
        await callJson("supermemory", cfg, `${base(cfg)}/ns/${ns(cfg)}/document`, {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          body,
          signal: ctx.signal,
        }),
      );
      return `saved: id ${s(data.id) || "?"}, status ${s(data.status) || "?"}`;
    },
  };
}
