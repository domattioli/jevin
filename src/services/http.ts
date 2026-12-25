// Shared HTTP helper for outside services. Keys go only in auth headers and are scrubbed from errors.
import { ToolError } from "../tools/types.ts";

export type FetchFn = typeof fetch;

export interface ServiceConfig {
  apiKey: string;
  fetch?: FetchFn;
  baseUrl?: string;
  timeoutMs?: number;
}

export function scrub(text: string, secret: string): string {
  const key = secret.trim(); // fetch sends header values without outer whitespace
  return key ? text.split(key).join("[key]") : text;
}

const REDIRECTS = [301, 302, 303, 307, 308];
const MAX_REDIRECTS = 20;

/**
 * fetch that follows redirects only within one origin. fetch itself takes Authorization off a request to another
 * origin, but no other header, so a key in X-API-Key and the body would go along.
 */
async function fetchSameOrigin(f: FetchFn, url: string, init: RequestInit & { headers: Record<string, string> }): Promise<Response> {
  for (let hops = 0; hops <= MAX_REDIRECTS; hops++) {
    const res = await f(url, { ...init, redirect: "manual" });
    const location = REDIRECTS.includes(res.status) ? res.headers.get("location") : null;
    if (location === null) return res;
    await res.body?.cancel();
    const to = new URL(location, url);
    if (to.origin !== new URL(url).origin) throw new Error(`the service redirects to another origin, ${to.origin}; the request was not sent there`);
    url = to.href;
    // As fetch does: these ask for a plain GET of the new address. 307 and 308 repeat the request.
    if (init.method === "POST" && [301, 302, 303].includes(res.status)) {
      const { "content-type": _, ...headers } = init.headers;
      init = { ...init, method: "GET", body: undefined, headers };
    }
  }
  throw new Error(`more than ${MAX_REDIRECTS} redirects`);
}

export async function callJson(
  service: string,
  cfg: ServiceConfig,
  url: string,
  init: { method: "GET" | "POST"; headers: Record<string, string>; body?: unknown; signal?: AbortSignal },
): Promise<unknown> {
  const f = cfg.fetch ?? fetch;
  const timeout = AbortSignal.timeout(cfg.timeoutMs ?? 30_000);
  const signal = init.signal ? AbortSignal.any([init.signal, timeout]) : timeout;
  let res: Response;
  let text: string;
  try {
    res = await fetchSameOrigin(f, url, {
      method: init.method,
      headers: { ...(init.body !== undefined ? { "content-type": "application/json" } : {}), ...init.headers },
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    });
    text = await res.text();
  } catch (e) {
    throw new ToolError(scrub(`${service}: request failed: ${(e as Error).message}`, cfg.apiKey));
  }
  // Scrub before the cut: a key across the cut would leave its first part.
  if (!res.ok) throw new ToolError(`${service}: HTTP ${res.status}: ${scrub(text, cfg.apiKey).slice(0, 300)}`);
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new ToolError(`${service}: response was not JSON`);
  }
}

export function asRecord(v: unknown): Record<string, unknown> {
  return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
}

export function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : [];
}

export function s(v: unknown): string {
  return typeof v === "string" ? v : "";
}
