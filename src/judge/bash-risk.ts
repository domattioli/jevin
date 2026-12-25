// Truth table: Jev supplies the judgments, code makes the decision.
import type { Judge } from "./types.ts";
import { BASH_QUESTIONS, NOUL_NO, NOUL_YES, bashState, type BashRisk } from "./questions.ts";

export type Reading = "yes" | "no" | "unsure";

/** Only a number from 0 to 1 is an answer. Anything else (null, NaN, -1, "0.1") is no answer, never a "no". */
function isProbability(p: unknown): p is number {
  return typeof p === "number" && p >= 0 && p <= 1;
}

export function read(p: unknown): Reading {
  if (!isProbability(p)) return "unsure";
  if (p >= NOUL_YES) return "yes";
  if (p <= NOUL_NO) return "no";
  return "unsure";
}

export interface BashVerdict {
  action: "allow" | "ask";
  flags: BashRisk[];
  unsure: BashRisk[];
  probabilities: Record<string, number>;
}

/**
 * Rows of the table:
 * - every risk reads "no"            -> allow
 * - any risk reads "yes"             -> ask, name the risks
 * - no "yes", but any reads "unsure" -> ask, say the judge was not sure
 */
export function decideBash(probabilities: Record<string, number>): BashVerdict {
  const flags: BashRisk[] = [];
  const unsure: BashRisk[] = [];
  for (const name of Object.keys(BASH_QUESTIONS) as BashRisk[]) {
    const r = read(probabilities[name]);
    if (r === "yes") flags.push(name);
    else if (r === "unsure") unsure.push(name);
  }
  return { action: flags.length || unsure.length ? "ask" : "allow", flags, unsure, probabilities };
}

export async function judgeBash(judge: Judge, command: string, workspace: string, signal?: AbortSignal): Promise<BashVerdict> {
  const { answers } = await judge.nouls(bashState(command, workspace), BASH_QUESTIONS, signal);
  return decideBash(answers);
}
