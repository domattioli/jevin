// Labeled eval set for any pattern. Shadow mode: run the new decision next to the existing one,
// change nothing, and count misses, fallbacks, errors and latency.

export interface EvalCase<I, T> {
  id: string;
  input: I;
  /** The right answer. */
  gold: T;
}

export interface Decided<T> {
  value: T | null;
  source: "rule" | "jev" | "fallback";
  error?: string;
}

export interface EvalReport {
  n: number;
  /** Right / decided (rule or Jev). Fallbacks are not counted here. */
  accuracy: number | null;
  /** Wrong decided answers: misroutes for a router. */
  wrong: number;
  /** Share that went to the fallback (unsure or failed). */
  fallbackRate: number;
  /** Share decided by code rules alone (no Jev call). */
  ruleRate: number;
  errors: number;
  /** Right answers counting the fallback's answer too (what users would see). */
  endToEndAccuracy: number | null;
  latencyMs: { p50: number; p95: number; max: number };
  /** Existing system on the same cases, when given. */
  baseline?: { accuracy: number; agreeWithNew: number };
  misses: { id: string; gold: unknown; got: unknown; source: string }[];
}

function pct(xs: number[], q: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(q * s.length))];
}

export async function evaluate<I, T>(
  cases: EvalCase<I, T>[],
  run: (input: I) => Promise<Decided<T>>,
  o: { baseline?: (input: I) => T | null | Promise<T | null>; same?: (a: T, b: T) => boolean; now?: () => number } = {},
): Promise<EvalReport> {
  const same = o.same ?? ((a: T, b: T) => a === b);
  const now = o.now ?? (() => performance.now());
  let right = 0, decided = 0, wrong = 0, fallback = 0, rule = 0, errors = 0, e2e = 0, baseRight = 0, agree = 0;
  const lat: number[] = [];
  const misses: EvalReport["misses"] = [];
  for (const c of cases) {
    const t = now();
    const d = await run(c.input);
    lat.push(now() - t);
    if (d.error) errors++;
    if (d.source === "rule") rule++;
    if (d.source === "fallback") fallback++;
    else {
      decided++;
      if (d.value !== null && same(d.value, c.gold)) right++;
      else wrong++;
    }
    const ok = d.value !== null && same(d.value, c.gold);
    if (ok) e2e++;
    else misses.push({ id: c.id, gold: c.gold, got: d.value, source: d.source });
    if (o.baseline) {
      const b = await o.baseline(c.input);
      if (b !== null && same(b, c.gold)) baseRight++;
      if (b !== null && d.value !== null && same(b, d.value)) agree++;
    }
  }
  const n = cases.length;
  return {
    n,
    accuracy: decided ? right / decided : null,
    wrong,
    fallbackRate: n ? fallback / n : 0,
    ruleRate: n ? rule / n : 0,
    errors,
    endToEndAccuracy: n ? e2e / n : null,
    latencyMs: { p50: pct(lat, 0.5), p95: pct(lat, 0.95), max: lat.length ? Math.max(...lat) : 0 },
    ...(o.baseline ? { baseline: { accuracy: n ? baseRight / n : 0, agreeWithNew: n ? agree / n : 0 } } : {}),
    misses,
  };
}
