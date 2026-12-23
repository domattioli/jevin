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
    res = await f(url, {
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
