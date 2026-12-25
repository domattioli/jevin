import type { JsonSchema, ToolSpec } from "../core/types.ts";

export interface ToolContext {
  cwd: string;
  signal?: AbortSignal;
}

export interface Tool {
  spec: ToolSpec;
  /** True when the tool never changes files or runs commands. */
  readOnly: boolean;
  /** True when the tool talks to an outside service. Writes to a service ask first in workspace-write mode. */
  network?: boolean;
  /** The string the permission rules match against (a path or a command). */
  target(input: Record<string, unknown>): string;
  run(input: Record<string, unknown>, ctx: ToolContext): Promise<string>;
}

/** Error the model should see as a failed tool result. */
export class ToolError extends Error {}

/** Small schema check: required keys and primitive types. Model output is untrusted. */
export function validateInput(schema: JsonSchema, input: unknown): string | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return "input must be an object";
  const obj = input as Record<string, unknown>;
  for (const key of schema.required ?? []) {
    // Own fields only: every object inherits names like "constructor".
    if (!Object.hasOwn(obj, key) || obj[key] === undefined || obj[key] === null) return `missing required field "${key}"`;
  }
  for (const [key, value] of Object.entries(obj)) {
    const prop = Object.hasOwn(schema.properties, key) ? schema.properties[key] : undefined;
    if (!prop) {
      if (schema.additionalProperties === false) return `unknown field "${key}"`;
      continue;
    }
    if (value === undefined || value === null) continue;
    const t = prop.type;
    const ok =
      (t === "string" && typeof value === "string") ||
      (t === "number" && Number.isFinite(value)) ||
      (t === "integer" && Number.isInteger(value)) ||
      (t === "boolean" && typeof value === "boolean") ||
      (t === "array" && Array.isArray(value)) ||
      (t === "object" && typeof value === "object" && !Array.isArray(value));
    if (!ok) return `field "${key}" must be ${t}`;
  }
  return null;
}

export function str(input: Record<string, unknown>, key: string): string {
  const v = input[key];
  return typeof v === "string" ? v : "";
}

export function num(input: Record<string, unknown>, key: string): number | undefined {
  const v = input[key];
  return typeof v === "number" ? v : undefined;
}
