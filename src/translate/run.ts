// Run one translated spec against Jev and shape the three columns.
import type { Questions } from "@typesafe-ai/sdk";
import { Budget, JEV_USD_PER_INPUT_TOKEN } from "../judge/budget.ts";
import { callFailed, isProbability, lostTokens, reportedTokens } from "../judge/jev.ts";
import { JudgeError } from "../judge/types.ts";
import { NOUL_NO, NOUL_YES } from "../judge/questions.ts";
import { buildRequest, FLIP_SUFFIX, type TranslateSpec } from "./spec.ts";

/** The part of TypeSafeClient this needs, so tests can pass a fake. */
export interface SystemOneClient {
  systemOne(req: { state: Record<string, unknown>; questions: Questions; model?: string }): PromiseLike<{
    model: string;
    answers: Record<string, unknown>;
    usage: { input_tokens: number | null; output_tokens: number | null };
  }>;
}

export type Verdict = "yes" | "no" | "unsettled";

export interface AnswerRow {
  name: string;
  type: "noul" | "choice" | "score";
  /** One line a person can read. */
  summary: string;
  verdict?: Verdict;
  noul?: number;
  choice?: string;
  score?: number;
  probabilities?: Record<string, number>;
  flip?: { noul: number; verdict: Verdict; flipped: boolean; gap: number };
}

/** Fourth block: where the money went. Jev bills input tokens only; output is free. */
export interface CostDiagnostics {
  inputTokens: number | null;
  outputTokens: number | null;
  /** True when Jev reported no input tokens and the pre-call estimate was charged instead. */
  estimated: boolean;
  usdPerInputToken: number;
  usdPerMillionInputTokens: number;
  callCostUsd: number;
  /** Flip questions' share of the call, split by request size (an estimate; Jev reports one total). */
  flipCostUsd: number;
  flipShare: number;
  ledgerCalls: number;
  spentUsdTotal: number;
  capUsd: number;
  remainingUsd: number;
  callsLeftAtThisSize: number;
  /** Wall time of the one Jev HTTP call (main + flip questions together), in ms. */
  jevCallMs: number;
}

export interface ThreeColumns {
  words: string;
  jevInput: ReturnType<typeof buildRequest>;
  jevOutput: {
    model: string;
    answers: AnswerRow[];
    inputTokens: number | null;
    costUsd: number;
    spentUsdTotal: number;
    capUsd: number;
  };
  costs: CostDiagnostics;
}

export function verdict(p: number): Verdict {
  return p >= NOUL_YES ? "yes" : p <= NOUL_NO ? "no" : "unsettled";
}

/** Flip gap: how far p(yes) + p(flip yes) is from 1. Over this, the framing moved the answer. */
export const FLIP_GAP_WARN = 0.25;

export async function runSpec(client: SystemOneClient, spec: TranslateSpec, budget: Budget): Promise<ThreeColumns> {
  const request = buildRequest(spec);
  const estimate = Budget.estimateTokens(request);
  budget.check(estimate);
  let result;
  const t0 = performance.now();
  try {
    result = await client.systemOne(request);
  } catch (e) {
    const lost = lostTokens(e, estimate);
    if (lost) budget.record(lost);
    // A failed call is an error, never an answer.
    throw callFailed(e);
  }
  const jevCallMs = Math.round(performance.now() - t0);
  const tokens = reportedTokens(result);
  const charged = tokens ?? estimate;
  budget.record(charged);

  const rows: AnswerRow[] = [];
  for (const [name, q] of Object.entries(spec.questions)) {
    const a = result?.answers?.[name] as Record<string, unknown> | undefined;
    const none = () => new JudgeError(`Jev gave no ${q.type} answer for "${name}"`);
    if (!a || a.type !== q.type) throw none();
    if (q.type === "noul") {
      const p = a.noul;
      if (!isProbability(p)) throw none();
      const row: AnswerRow = { name, type: "noul", noul: p, verdict: verdict(p), summary: `${verdict(p)} (p=${p.toFixed(2)})` };
      if (q.flip) {
        const f = result.answers[name + FLIP_SUFFIX] as Record<string, unknown> | undefined;
        const fp = f?.type === "noul" ? f.noul : undefined;
        if (!isProbability(fp)) throw new JudgeError(`Jev gave no flip answer for "${name}"`);
        // Flip yes means original no, so compare against 1 - fp.
        const fv = verdict(1 - fp);
        const gap = Math.abs(p + fp - 1);
        const flipped = (row.verdict === "yes" && fv === "no") || (row.verdict === "no" && fv === "yes");
        row.flip = { noul: fp, verdict: fv, flipped, gap };
        if (flipped) row.summary += " | FLIP: opposite framing gives the opposite verdict";
        else if (gap > FLIP_GAP_WARN) row.summary += ` | framing moves it (gap ${gap.toFixed(2)})`;
        else row.summary += " | flip ok";
      }
      rows.push(row);
    } else if (q.type === "choice") {
      const probs = a.probabilities as Record<string, number> | undefined;
      const picked = a.choice as string;
      const p = probs?.[picked];
      if (!probs || !Object.hasOwn(q.criteria, picked) || !isProbability(p)) throw none();
      rows.push({ name, type: "choice", choice: picked, probabilities: probs, summary: `${picked} (p=${p.toFixed(2)})` });
    } else {
      const probs = a.probabilities as Record<string, number>;
      const sc = a.score;
      // The score is a weighted mean, so allow for rounding at the top level.
      if (typeof sc !== "number" || !(sc >= 0 && sc <= q.criteria.length - 1 + 1e-6)) throw none();
      const level = q.criteria[Math.round(sc)] ?? "";
      rows.push({ name, type: "score", score: sc, probabilities: probs, summary: `${sc.toFixed(2)} of ${q.criteria.length - 1}: ${level}` });
    }
  }
  const callCost = charged * JEV_USD_PER_INPUT_TOKEN;
  const flipQs = Object.entries(request.questions).filter(([k]) => k.endsWith(FLIP_SUFFIX));
  const flipShare = flipQs.length ? JSON.stringify(Object.fromEntries(flipQs)).length / JSON.stringify(request).length : 0;
  const l = budget.ledger;
  const remaining = Math.max(0, l.capUsd - l.spentUsd);
  const costs: CostDiagnostics = {
    inputTokens: tokens,
    outputTokens: result.usage?.output_tokens ?? null,
    estimated: tokens === null,
    usdPerInputToken: JEV_USD_PER_INPUT_TOKEN,
    usdPerMillionInputTokens: JEV_USD_PER_INPUT_TOKEN * 1_000_000,
    callCostUsd: callCost,
    flipCostUsd: callCost * flipShare,
    flipShare,
    ledgerCalls: l.calls,
    spentUsdTotal: l.spentUsd,
    capUsd: l.capUsd,
    remainingUsd: remaining,
    callsLeftAtThisSize: callCost > 0 ? Math.floor(remaining / callCost) : 0,
    jevCallMs,
  };
  return {
    costs,
    words: spec.text,
    jevInput: request,
    jevOutput: {
      model: result.model,
      answers: rows,
      inputTokens: tokens,
      costUsd: charged * JEV_USD_PER_INPUT_TOKEN,
      spentUsdTotal: budget.ledger.spentUsd,
      capUsd: budget.ledger.capUsd,
    },
  };
}

function cell(s: string): string {
  return s.replace(/\|/g, "\\|").replace(/\r\n?|\n/g, "<br>");
}

/** Markdown for an Actions job summary: three columns, one row per question. */
export function renderMarkdown(c: ThreeColumns): string {
  const lines = ["| Your words | Jev input | Jev output |", "|---|---|---|"];
  const stateLine = "state: " + Object.keys(c.jevInput.state).map((k) => "`" + k + "`").join(", ");
  c.jevOutput.answers.forEach((a, i) => {
    const q = c.jevInput.questions[a.name] as { instructions?: unknown; criteria?: unknown };
    const crit =
      a.type === "choice" ? " options: " + Object.keys(q.criteria as object).join(", ") : a.type === "score" ? ` levels: 0-${(q.criteria as unknown[]).length - 1}` : "";
    const input = `**${a.name}** (${a.type}): ${String(q.instructions)}${crit}` + (i === 0 ? `<br>${stateLine}` : "");
    lines.push(`| ${i === 0 ? cell(c.words) : ""} | ${cell(input)} | ${cell(a.summary)} |`);
  });
  const k = c.costs;
  lines.push(
    "",
    "| Cost | Value |",
    "|---|---|",
    `| model | ${c.jevOutput.model} |`,
    `| tokens in / out | ${k.inputTokens ?? "?"}${k.estimated ? " (estimate charged)" : ""} / ${k.outputTokens ?? "?"} (output free) |`,
    `| price | $${k.usdPerMillionInputTokens} per million input tokens |`,
    `| this call | $${k.callCostUsd.toFixed(6)} |`,
    `| flip test share | $${k.flipCostUsd.toFixed(6)} (${(k.flipShare * 100).toFixed(0)}%, estimate) |`,
    `| jevin total | $${k.spentUsdTotal.toFixed(6)} of $${k.capUsd} over ${k.ledgerCalls} calls |`,
    `| remaining | $${k.remainingUsd.toFixed(6)} (~${k.callsLeftAtThisSize} calls this size) |`,
    `| Jev call latency | ${k.jevCallMs} ms (one call, main + flip together) |`,
  );
  return lines.join("\n");
}
