// Optional outside services. Each turns on only when its key is in the environment.
import type { Tool } from "../tools/types.ts";
import type { FetchFn } from "./http.ts";
import { keenableSearchTool } from "./keenable.ts";
import { firecrawlScrapeTool } from "./firecrawl.ts";
import { memoryAddTool, memorySearchTool } from "./supermemory.ts";
import { mailListTool, mailReadTool } from "./agentmail.ts";

export interface ServiceStatus {
  name: string;
  envKey: string;
  on: boolean;
  tools: string[];
}

export function serviceTools(env: Record<string, string | undefined> = process.env, f?: FetchFn): { tools: Tool[]; status: ServiceStatus[] } {
  const defs: { name: string; envKey: string; make: (apiKey: string) => Tool[] }[] = [
    { name: "keenable", envKey: "KEENABLE_API_KEY", make: (apiKey) => [keenableSearchTool({ apiKey, fetch: f })] },
    { name: "firecrawl", envKey: "FIRECRAWL_API_KEY", make: (apiKey) => [firecrawlScrapeTool({ apiKey, fetch: f })] },
    {
      name: "supermemory",
      envKey: "SUPERMEMORY_API_KEY",
      make: (apiKey) => {
        const cfg = { apiKey, fetch: f, namespace: env.SUPERMEMORY_NAMESPACE || "jevin" };
        return [memorySearchTool(cfg), memoryAddTool(cfg)];
      },
    },
    {
      name: "agentmail",
      envKey: "AGENTMAIL_API_KEY",
      make: (apiKey) => {
        const cfg = { apiKey, fetch: f, inbox: env.AGENTMAIL_INBOX || undefined };
        return [mailListTool(cfg), mailReadTool(cfg)];
      },
    },
  ];
  const tools: Tool[] = [];
  const status: ServiceStatus[] = [];
  for (const d of defs) {
    const key = env[d.envKey];
    const made = key ? d.make(key) : [];
    tools.push(...made);
    status.push({ name: d.name, envKey: d.envKey, on: Boolean(key), tools: made.map((t) => t.spec.name) });
  }
  return { tools, status };
}
