// Extraction from messy text: code finds candidates, Jev picks one (or none), code maps the label back.
// Also maps a free value onto a fixed schema enum. Jev never writes the value; it only chooses.
import type { Decider, Source } from "./decider.ts";
import { flat, labelFor } from "./decider.ts";

export interface Extracted {
  value: string | null;
  source: Source;
  confidence: number | null;
  candidates: string[];
  reason: string;
  error?: string;
}

export interface ExtractInput {
  /** Field name, for example "due_date". */
  field: string;
  /** What the field means, in plain words. Jev reads this. */
  description: string;
  text: string;
  /** Candidates. If not given, `pattern` finds them in the text. */
  candidates?: string[];
  pattern?: RegExp;
}

export interface ExtractOptions {
  /** Jev confidence below this gives null (ask a person). Default 0.6. */
  threshold?: number;
}

const NONE = "none_of_these";

/** Ask Jev to choose one of the labeled values. Returns null on none, unsure or error. */
async function pick(
  decider: Decider | undefined,
  state: Record<string, unknown>,
  question: string,
  options: Map<string, { value: string; description: string }>,
  noneText: string,
  threshold: number,
  candidates: string[],
): Promise<Extracted> {
  if (!decider) return { value: null, source: "fallback", confidence: null, candidates, reason: "judge is off" };
  const criteria: Record<string, string> = { [NONE]: noneText };
  for (const [label, o] of options) criteria[label] = o.description;
  try {
    const r = await decider.ask(state, { pick: { type: "choice", instructions: question, criteria } });
    const a = r.answers.pick;
    if (a.type !== "choice") throw new Error("no choice answer");
    if (a.confidence < threshold) return { value: null, source: "fallback", confidence: a.confidence, candidates, reason: `Jev unsure (${a.confidence.toFixed(2)} < ${threshold})` };
    if (a.choice === NONE) return { value: null, source: "jev", confidence: a.confidence, candidates, reason: "Jev: none of the candidates fits" };
    const o = options.get(a.choice);
    if (!o) return { value: null, source: "fallback", confidence: a.confidence, candidates, reason: `Jev chose an unknown label "${a.choice}"` };
    return { value: o.value, source: "jev", confidence: a.confidence, candidates, reason: `Jev chose it at ${a.confidence.toFixed(2)}` };
  } catch (e) {
    return { value: null, source: "fallback", confidence: null, candidates, reason: "Jev call failed", error: (e as Error).message };
  }
}

export async function extractOne(decider: Decider | undefined, input: ExtractInput, o: ExtractOptions = {}): Promise<Extracted> {
  const found = input.candidates ?? (input.pattern ? [...input.text.matchAll(new RegExp(input.pattern.source, input.pattern.flags.includes("g") ? input.pattern.flags : input.pattern.flags + "g"))].map((m) => m[0]) : []);
  const candidates = [...new Set(found.map((c) => c.trim()).filter(Boolean))];
  if (candidates.length === 0) return { value: null, source: "rule", confidence: null, candidates, reason: "no candidate in the text" };
  if (candidates.length === 1) return { value: candidates[0], source: "rule", confidence: null, candidates, reason: "only one candidate" };
  const taken = new Set<string>([NONE]);
  const options = new Map(candidates.map((c) => [labelFor(c, taken), { value: c, description: c }]));
  return pick(
    decider,
    { field: input.field, field_meaning: input.description, text: input.text },
    `Which candidate in text is the value of the field?`,
    options,
    "None of these candidates is the value of the field.",
    o.threshold ?? 0.6,
    candidates,
  );
}

/** Map a free value onto one of the allowed enum values. Exact match (case, and separators inside words, ignored) is a rule. */
export async function mapToEnum(
  decider: Decider | undefined,
  input: { field: string; value: string; allowed: Record<string, string>; context?: string },
  o: ExtractOptions = {},
): Promise<Extracted> {
  const keys = Object.keys(input.allowed);
  // A separator next to a letter on one side and a word character on the other is spelling: "In Progress", "in_progress".
  // Any other sign has a meaning: "-1" is not "1", and "A-" is not "A".
  const norm = (s: string) => flat(s).replace(/(?<=\p{L})[\s_-]+(?=[\p{L}\d])|(?<=\d)[\s_-]+(?=\p{L})/gu, "");
  const exact = keys.find((k) => k === input.value.trim()) ?? keys.find((k) => norm(k) === norm(input.value));
  if (exact) return { value: exact, source: "rule", confidence: null, candidates: keys, reason: "exact match" };
  const taken = new Set<string>([NONE]);
  const options = new Map(keys.map((k) => [labelFor(k, taken, "v"), { value: k, description: `${k}: ${input.allowed[k]}` }]));
  const state: Record<string, unknown> = { field: input.field, value: input.value };
  if (input.context) state.context = input.context;
  return pick(decider, state, "Which allowed option means the same as value?", options, "No allowed option means the same as value.", o.threshold ?? 0.6, keys);
}
