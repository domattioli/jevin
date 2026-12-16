// Firecrawl page fetch: a URL in, clean markdown out. Docs: https://docs.firecrawl.dev/api-reference/v2-introduction
import type { Tool } from "../tools/types.ts";
import { ToolError, str } from "../tools/types.ts";
import { asRecord, callJson, s, type ServiceConfig } from "./http.ts";

export function firecrawlScrapeTool(cfg: ServiceConfig): Tool {
  const base = cfg.baseUrl ?? "https://api.firecrawl.dev";
  return {
    spec: {
      name: "web_fetch",
      description: "Read one web page as markdown (Firecrawl). Use after web_search to read a result.",
      inputSchema: {
        type: "object",
        properties: { url: { type: "string", description: "Full http(s) URL" } },
        required: ["url"],
        additionalProperties: false,
      },
    },
    readOnly: true,
    network: true,
    target: (input) => str(input, "url"),
    async run(input, ctx) {
      const url = str(input, "url");
      if (!/^https?:\/\//i.test(url)) throw new ToolError("url must start with http:// or https://");
      const data = asRecord(
        await callJson("firecrawl", cfg, `${base}/v2/scrape`, {
          method: "POST",
          headers: { Authorization: `Bearer ${cfg.apiKey}` },
          body: { url, formats: ["markdown"], onlyMainContent: true },
          signal: ctx.signal,
        }),
      );
      const page = asRecord(data.data);
      const md = s(page.markdown);
      if (!md) throw new ToolError("firecrawl: no markdown in response");
      const title = s(asRecord(page.metadata).title);
      return `${title ? `# ${title}\n` : ""}${url}\n\n${md}`;
    },
  };
}
