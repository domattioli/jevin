// Verification as a semantic linter: is each claim supported by its cited passage?
// Code rules first (empty passage, verbatim quote), then one Jev noul + its flip per claim, batched.
import { NOUL_NO, NOUL_YES } from "../judge/questions.ts";
import type { Decider, Source } from "./decider.ts";
import { chunk, flat } from "./decider.ts";

export interface ClaimItem {
  id: string;
  claim: string;
  /** The text the claim cites. */
  passage: string;
}

export type Support = "supported" | "unsupported" | "unsure" | "error";

export interface ClaimVerdict {
  id: string;
  verdict: Support;
  source: Source;
  /** p(yes) of "is the claim supported", and of the flip "is it contradicted or not backed". */
  p: number | null;
  pFlip: number | null;
  reason: string;
}

export interface VerifyOptions {
  /** Claims per Jev call. Each claim is 2 questions. Default 4. */
  batch?: number;
}

/** True when the passage has the claim as whole words. "exactly 15" is not a quote from "exactly 150" or "exactly 15.5". */
function quotes(passage: string, claim: string): boolean {
  const c = flat(claim).replace(/[.!]+$/, "");
  if (c.length < 20) return false;
  const p = flat(passage);
  for (let i = p.indexOf(c); i >= 0; i = p.indexOf(c, i + 1))
    if ((i === 0 || /[\s"'(\[“‘*_`]/.test(p[i - 1])) && /^[.,;:!"')\]”’*_`]*(\s(?!\d)|$)/.test(p.slice(i + c.length))) return true;
  return false;
}

function rule(c: ClaimItem): ClaimVerdict | undefined {
  if (!c.passage.trim()) return { id: c.id, verdict: "unsupported", source: "rule", p: null, pFlip: null, reason: "no passage cited" };
  if (quotes(c.passage, c.claim)) return { id: c.id, verdict: "supported", source: "rule", p: null, pFlip: null, reason: "claim appears word for word in the passage" };
  return undefined;
}

/** Flip test: both framings must agree, else "unsure". */
export function supportFrom(p: number, pFlip: number): { verdict: Support; reason: string } {
  if (p >= NOUL_YES && pFlip <= NOUL_NO) return { verdict: "supported", reason: `supported (p ${p.toFixed(2)}, flip ${pFlip.toFixed(2)})` };
  if (p <= NOUL_NO && pFlip >= NOUL_YES) return { verdict: "unsupported", reason: `not supported (p ${p.toFixed(2)}, flip ${pFlip.toFixed(2)})` };
  return { verdict: "unsure", reason: `framings disagree or unclear (p ${p.toFixed(2)}, flip ${pFlip.toFixed(2)})` };
}

export async function verifyClaims(decider: Decider | undefined, items: ClaimItem[], o: VerifyOptions = {}): Promise<ClaimVerdict[]> {
  // Keyed by the item, not by its id: two claims can have the same id.
  const out = new Map<ClaimItem, ClaimVerdict>();
  const todo: ClaimItem[] = [];
  for (const c of items) {
    const r = rule(c);
    if (r) out.set(c, r);
    else todo.push(c);
  }
  for (const group of chunk(todo, o.batch ?? 4)) {
    if (!decider) {
      for (const c of group) out.set(c, { id: c.id, verdict: "unsure", source: "fallback", p: null, pFlip: null, reason: "judge is off" });
      continue;
    }
    const state: Record<string, string> = {};
    const questions: Record<string, { type: "noul"; instructions: string }> = {};
    group.forEach((c, i) => {
      state[`claim_${i}`] = c.claim;
      state[`passage_${i}`] = c.passage;
      questions[`supported_${i}`] = { type: "noul", instructions: `Does passage_${i} support every part of claim_${i}?` };
      questions[`unsupported_${i}`] = { type: "noul", instructions: `Does passage_${i} contradict claim_${i}, or leave some part of claim_${i} without support?` };
    });
    try {
      const r = await decider.ask(state, questions);
      group.forEach((c, i) => {
        const a = r.answers[`supported_${i}`], b = r.answers[`unsupported_${i}`];
        if (a?.type !== "noul" || b?.type !== "noul") {
          out.set(c, { id: c.id, verdict: "error", source: "fallback", p: null, pFlip: null, reason: "Jev gave no answer" });
          return;
        }
        out.set(c, { id: c.id, source: "jev", p: a.noul, pFlip: b.noul, ...supportFrom(a.noul, b.noul) });
      });
    } catch (e) {
      // A failed call is an error, never "unsupported".
      for (const c of group) out.set(c, { id: c.id, verdict: "error", source: "fallback", p: null, pFlip: null, reason: (e as Error).message });
    }
  }
  return items.map((c) => out.get(c)!);
}
