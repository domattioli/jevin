// Natural language -> Jev request. The person's words are turned into a TranslateSpec
// (by the chat assistant, or any LLM). Code checks the spec, builds the exact Jev request,
// runs it once through the Budget, and returns three columns: words, Jev input, Jev output.
import type { Questions, Question } from "@typesafe-ai/sdk";

export type SpecQuestion =
  | { type: "noul"; instructions: string; criteria?: { true?: string; false?: string }; flip?: FlipNoul }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };

/** Opposite framing of a noul. Its yes should mean the original's no. */
export interface FlipNoul {
  instructions: string;
  criteria?: { true?: string; false?: string };
}

export interface TranslateSpec {
  /** The person's own words, unchanged. Column 1. Never sent to Jev unless also put in state. */
  text: string;
  /** What Jev reads. Named fields, only what a person would need to judge. */
  state: Record<string, unknown>;
  questions: Record<string, SpecQuestion>;
  model?: string;
}

export class SpecError extends Error {}

const NAME = /^[a-z][a-z0-9_]{0,48}$/;
const POSITIONAL = /^(a|b|c|d|e|option_?\d+|choice_?\d+|left|right|first|second|third|\d+)$/;
export const MAX_QUESTIONS = 8;
export const MAX_STATE_CHARS = 12_000;
export const FLIP_SUFFIX = "__flip";

/** Text, or null for a side or label left undescribed. A string or list of criteria would be spread into keys "0", "1" and sent. */
function isCriteria(c: unknown): boolean {
  return !!c && typeof c === "object" && !Array.isArray(c) && Object.values(c).every((v) => v === null || typeof v === "string");
}

/** A yes/no question has two sides. Any other key, such as "yes" or "True", would be sent and mean nothing. */
function onlyYesNo(c: object): boolean {
  return Object.keys(c).every((k) => k === "true" || k === "false");
}

export function validateSpec(raw: unknown): TranslateSpec {
  if (!raw || typeof raw !== "object") throw new SpecError("spec must be a JSON object");
  const s = raw as Partial<TranslateSpec>;
  if (typeof s.text !== "string" || !s.text.trim()) throw new SpecError("spec.text (the person's words) is required");
  if (!s.state || typeof s.state !== "object" || Array.isArray(s.state) || Object.keys(s.state).length === 0)
    throw new SpecError("spec.state must be a non-empty object with named fields");
  if (JSON.stringify(s.state).length > MAX_STATE_CHARS) throw new SpecError(`spec.state is over ${MAX_STATE_CHARS} chars`);
  if (!s.questions || typeof s.questions !== "object") throw new SpecError("spec.questions is required");
  const names = Object.keys(s.questions);
  if (names.length === 0) throw new SpecError("spec.questions is empty");
  if (names.length > MAX_QUESTIONS) throw new SpecError(`at most ${MAX_QUESTIONS} questions per call`);
  for (const name of names) {
    if (!NAME.test(name) || name.endsWith(FLIP_SUFFIX)) throw new SpecError(`bad question name "${name}"`);
    const q = s.questions[name] as SpecQuestion;
    if (!q || typeof q.instructions !== "string" || !q.instructions.trim())
      throw new SpecError(`question "${name}" needs instructions`);
    if (q.type === "noul") {
      if (q.flip && (typeof q.flip.instructions !== "string" || !q.flip.instructions.trim()))
        throw new SpecError(`question "${name}" flip needs instructions`);
      for (const c of [q.criteria, q.flip?.criteria]) {
        if (c != null && !(isCriteria(c) && onlyYesNo(c)))
          throw new SpecError(`question "${name}" criteria must be an object with text for "true" and "false", and no other key`);
      }
    } else if (q.type === "choice") {
      const labels = Object.keys(q.criteria ?? {});
      if (labels.length < 2) throw new SpecError(`choice "${name}" needs at least 2 options`);
      if (!isCriteria(q.criteria)) throw new SpecError(`choice "${name}" needs an object with a text for each option`);
      for (const l of labels) {
        if (POSITIONAL.test(l.toLowerCase())) throw new SpecError(`choice "${name}" option "${l}" is positional; name it by its content`);
      }
    } else if (q.type === "score") {
      if (!Array.isArray(q.criteria) || q.criteria.length < 2 || q.criteria.some((c) => typeof c !== "string" || !c.trim()))
        throw new SpecError(`score "${name}" needs at least 2 described levels`);
    } else {
      throw new SpecError(`question "${name}" type must be noul, choice or score`);
    }
  }
  if (s.model !== undefined && (typeof s.model !== "string" || !s.model)) throw new SpecError("spec.model must be a string");
  return s as TranslateSpec;
}

/** The exact Jev request. Flip questions ride in the same call, so state is paid once. */
export function buildRequest(spec: TranslateSpec): { state: Record<string, unknown>; questions: Questions; model?: string } {
  const questions: Questions = {};
  for (const [name, q] of Object.entries(spec.questions)) {
    let out: Question;
    if (q.type === "noul") {
      out = { type: "noul", instructions: q.instructions, ...(q.criteria ? { criteria: { ...q.criteria } } : {}) };
      if (q.flip) {
        questions[name + FLIP_SUFFIX] = {
          type: "noul",
          instructions: q.flip.instructions,
          ...(q.flip.criteria ? { criteria: { ...q.flip.criteria } } : {}),
        };
      }
    } else if (q.type === "choice") {
      out = { type: "choice", instructions: q.instructions, criteria: { ...q.criteria } };
    } else {
      out = { type: "score", instructions: q.instructions, criteria: [...q.criteria] as [string, string, ...string[]] };
    }
    questions[name] = out;
  }
  return { state: spec.state, questions, ...(spec.model ? { model: spec.model } : {}) };
}
