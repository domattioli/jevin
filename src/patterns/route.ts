// Routing: code rules first, then Jev picks one known route, then a fallback when Jev is unsure.
// Shape taken from Sanity's company agent harness (Jev routes among 66 agents; below 0.4 confidence
// it offers the top 3 to the user) and MiniRouter Fusion (Jev label picks a list; "no label" row as fallback).
import { JudgeError } from "../judge/types.ts";
import { BudgetExceeded } from "../judge/budget.ts";
import type { Decider, Source } from "./decider.ts";

export interface RouteDef {
  /** Jev label. Lower case, a-z 0-9 _. Must not be positional (a, option_1, ...). */
  id: string;
  /** What this route handles. Jev reads this. Narrow and concrete. */
  description: string;
  /** Code rules. The first route with a matching pattern wins, and Jev is not called. */
  match?: RegExp[];
}

export interface RouteInput {
  message: string;
  /** Recent messages in the thread, oldest first. Sanity sends up to 20. */
  recent?: string[];
  /** Route that already owns the thread. Rules keep it unless a rule says otherwise. */
  current?: string;
}

export interface RouterOptions {
  routes: RouteDef[];
  /** Jev confidence below this goes to the fallback. Default 0.6. */
  threshold?: number;
  /** How many alternatives to offer when unsure. Default 3. */
  topK?: number;
  /** The existing router, used when Jev is unsure or fails. Return null for "ask the user". */
  fallback?: (input: RouteInput) => string | null | Promise<string | null>;
  /** Keep a thread with its current route (no Jev call). Default true. */
  sticky?: boolean;
  question?: string;
}

export interface RouteDecision {
  route: string | null;
  source: Source;
  confidence: number | null;
  /** Best routes by Jev probability, best first. Offer these to the user when route is null. */
  top: { id: string; p: number }[];
  reason: string;
  error?: string;
  ms: number;
}

const ID = /^[a-z][a-z0-9_]{0,48}$/;
const POSITIONAL = /^(a|b|c|d|e|option_?\d+|choice_?\d+|left|right|first|second|third|\d+)$/;

export function checkRoutes(routes: RouteDef[]): void {
  const seen = new Set<string>();
  const bad: string[] = [];
  for (const r of routes) {
    if (!ID.test(r.id) || POSITIONAL.test(r.id)) bad.push(`route id "${r.id}" must be a lower-case name that says what it is`);
    if (seen.has(r.id)) bad.push(`route id "${r.id}" is used twice`);
    seen.add(r.id);
    if (r.description.trim().length < 12) bad.push(`route "${r.id}" needs a concrete description`);
  }
  if (routes.length < 2) bad.push("give at least 2 routes");
  if (bad.length) throw new Error(bad.join("; "));
}

export async function route(decider: Decider | undefined, input: RouteInput, o: RouterOptions): Promise<RouteDecision> {
  const t0 = Date.now();
  const threshold = o.threshold ?? 0.6;
  const done = (d: Omit<RouteDecision, "ms">): RouteDecision => ({ ...d, ms: Date.now() - t0 });

  // 1. Code rules.
  for (const r of o.routes)
    // search, not test: a pattern with the g flag keeps its place between calls and would miss every second message.
    if (r.match?.some((m) => input.message.search(m) >= 0)) return done({ route: r.id, source: "rule", confidence: null, top: [], reason: `rule matched for ${r.id}` });
  if ((o.sticky ?? true) && input.current && o.routes.some((r) => r.id === input.current))
    return done({ route: input.current, source: "rule", confidence: null, top: [], reason: "thread stays with its current route" });

  const fallback = async (reason: string, top: { id: string; p: number }[], confidence: number | null, error?: string) => {
    const fb = o.fallback ? await o.fallback(input) : null;
    return done({ route: fb, source: "fallback", confidence, top, reason: fb ? `${reason}; existing router chose ${fb}` : `${reason}; ask the user`, ...(error ? { error } : {}) });
  };
  if (!decider) return fallback("judge is off", [], null);

  // 2. Jev picks among known routes only.
  const criteria = Object.fromEntries(o.routes.map((r) => [r.id, r.description]));
  const state: Record<string, unknown> = { message: input.message };
  if (input.recent?.length) state.recent_messages = input.recent.slice(-20);
  try {
    const r = await decider.ask(state, {
      route: { type: "choice", instructions: o.question ?? "Which route should handle the message?", criteria },
    });
    const a = r.answers.route;
    if (a.type !== "choice") throw new JudgeError("no choice answer");
    const top = Object.entries(a.probabilities)
      .map(([id, p]) => ({ id, p }))
      .sort((x, y) => y.p - x.p)
      .slice(0, o.topK ?? 3);
    if (!Object.hasOwn(criteria, a.choice)) return fallback(`Jev chose an unknown route "${a.choice}"`, top, a.confidence);
    // 3. Fallback when unsure.
    if (a.confidence < threshold) return fallback(`Jev unsure: ${a.choice} at ${a.confidence.toFixed(2)} < ${threshold}`, top, a.confidence);
    return done({ route: a.choice, source: "jev", confidence: a.confidence, top, reason: `Jev chose ${a.choice} at ${a.confidence.toFixed(2)}` });
  } catch (e) {
    // A failed call (error or budget stop) is never a route. It goes to the fallback and is reported.
    return fallback(e instanceof BudgetExceeded ? "budget stop" : "Jev call failed", [], null, (e as Error).message);
  }
}
