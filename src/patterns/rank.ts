// Ranking with a rubric: Jev labels each item against the query (for example same bug / related /
// unrelated). Code turns label probabilities into a score and sorts. Jev never sorts.
import type { Decider, Source } from "./decider.ts";
import { chunk } from "./decider.ts";

export interface RankItem {
  id: string;
  text: string;
}

export interface RubricLabel {
  /** Jev label: lower case, a-z 0-9 _. */
  id: string;
  description: string;
  /** Points for this label. Score = sum of probability x weight. */
  weight: number;
}

export const DUPLICATE_RUBRIC: RubricLabel[] = [
  { id: "same_bug", description: "The item reports the same problem as the query, with the same cause.", weight: 1 },
  { id: "related", description: "The item is about the same part or a nearby problem, but it is not the same problem.", weight: 0.5 },
  { id: "unrelated", description: "The item is about a different part or a different problem.", weight: 0 },
];

export interface Ranked {
  id: string;
  label: string | null;
  score: number | null;
  confidence: number | null;
  probabilities: Record<string, number> | null;
  source: Source;
  reason: string;
}

export interface RankOptions {
  rubric?: RubricLabel[];
  /** Items per Jev call (one choice question each). Default 6. */
  batch?: number;
  /** Below this confidence the label is kept but marked as a fallback (unsure). Default 0.5. */
  threshold?: number;
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();

/** Highest score first. Unscored items last. Ties keep input order. */
export function sortRanked(xs: Ranked[]): Ranked[] {
  return xs
    .map((x, i) => ({ x, i }))
    .sort((a, b) => (b.x.score ?? -1) - (a.x.score ?? -1) || a.i - b.i)
    .map((v) => v.x);
}

export async function rankAgainst(decider: Decider | undefined, query: string, items: RankItem[], o: RankOptions = {}): Promise<Ranked[]> {
  const rubric = o.rubric ?? DUPLICATE_RUBRIC;
  const weight = Object.fromEntries(rubric.map((l) => [l.id, l.weight]));
  const top = rubric.reduce((a, b) => (b.weight > a.weight ? b : a));
  const criteria = Object.fromEntries(rubric.map((l) => [l.id, l.description]));
  const out = new Map<string, Ranked>();
  const todo: RankItem[] = [];
  for (const it of items) {
    if (norm(it.text) === norm(query)) out.set(it.id, { id: it.id, label: top.id, score: top.weight, confidence: null, probabilities: null, source: "rule", reason: "same text as the query" });
    else todo.push(it);
  }
  for (const group of chunk(todo, o.batch ?? 6)) {
    if (!decider) {
      for (const it of group) out.set(it.id, { id: it.id, label: null, score: null, confidence: null, probabilities: null, source: "fallback", reason: "judge is off" });
      continue;
    }
    const state: Record<string, string> = { query };
    const questions: Record<string, { type: "choice"; instructions: string; criteria: Record<string, string> }> = {};
    group.forEach((it, i) => {
      state[`item_${i}`] = it.text;
      questions[`label_${i}`] = { type: "choice", instructions: `How does item_${i} relate to query?`, criteria };
    });
    try {
      const r = await decider.ask(state, questions);
      group.forEach((it, i) => {
        const a = r.answers[`label_${i}`];
        if (a?.type !== "choice") {
          out.set(it.id, { id: it.id, label: null, score: null, confidence: null, probabilities: null, source: "fallback", reason: "Jev gave no answer" });
          return;
        }
        const score = Object.entries(a.probabilities).reduce((s, [l, p]) => s + p * (weight[l] ?? 0), 0);
        const unsure = a.confidence < (o.threshold ?? 0.5);
        out.set(it.id, {
          id: it.id,
          label: a.choice,
          score,
          confidence: a.confidence,
          probabilities: { ...a.probabilities },
          source: unsure ? "fallback" : "jev",
          reason: unsure ? `Jev unsure (${a.confidence.toFixed(2)}); score kept, label needs a person` : `Jev: ${a.choice} at ${a.confidence.toFixed(2)}`,
        });
      });
    } catch (e) {
      for (const it of group) out.set(it.id, { id: it.id, label: null, score: null, confidence: null, probabilities: null, source: "fallback", reason: `Jev call failed: ${(e as Error).message}` });
    }
  }
  return sortRanked(items.map((it) => out.get(it.id)!));
}
