// One yes/no question asked about many PubMed records. One Jev call per record.
// The spec carries PubMed IDs only; titles and abstracts are fetched from PubMed at run time.
import type { Questions } from "@typesafe-ai/sdk";
import { Budget, BudgetExceeded, JEV_USD_PER_INPUT_TOKEN } from "../judge/budget.ts";
import { callFailed, isProbability, lostTokens, reportedTokens } from "../judge/jev.ts";
import { JudgeError } from "../judge/types.ts";
import { SpecError } from "./spec.ts";
import type { SystemOneClient } from "./run.ts";

export interface BatchSpec {
  pubmed_ids: string[];
  /** The written rule Jev reads with every record. */
  rule: string;
  question: { instructions: string; criteria: { true: string; false: string } };
  /** Spend limit for this batch alone, on top of the shared cap. */
  max_usd: number;
  model?: string;
}

export interface BatchRecord {
  title: string;
  abstract: string;
}

export interface BatchResult {
  model: string;
  /** Probability of yes, by PubMed ID. */
  probabilities: Record<string, number>;
  /** Records with no answer, with the reason. Never read as "no". */
  failed: Record<string, string>;
  no_abstract: string[];
  calls: number;
  inputTokens: number;
  costUsd: number;
  spentUsdTotal: number;
}

export const MAX_BATCH = 5000;

export function isBatch(raw: unknown): boolean {
  return !!raw && typeof raw === "object" && "pubmed_ids" in raw;
}

export function validateBatch(raw: unknown): BatchSpec {
  const s = raw as Partial<BatchSpec>;
  const ids = s.pubmed_ids;
  if (!Array.isArray(ids) || ids.length === 0 || ids.length > MAX_BATCH) throw new SpecError(`pubmed_ids needs 1 to ${MAX_BATCH} entries`);
  if (ids.some((i) => typeof i !== "string" || !/^\d{1,9}$/.test(i))) throw new SpecError("pubmed_ids must be strings of digits");
  if (new Set(ids).size !== ids.length) throw new SpecError("pubmed_ids has duplicates");
  if (typeof s.rule !== "string" || !s.rule.trim()) throw new SpecError("rule is required");
  const q = s.question as (BatchSpec["question"] & { type?: unknown }) | undefined;
  const isText = (t: unknown) => typeof t === "string" && !!t.trim();
  if (!q || !isText(q.instructions) || !isText(q.criteria?.true) || !isText(q.criteria?.false))
    throw new SpecError("question needs instructions and both criteria, as text");
  if (q.type !== undefined && q.type !== "noul") throw new SpecError("a batch question is always yes/no: leave type out, or set it to noul");
  if (s.model !== undefined && !isText(s.model)) throw new SpecError("model must be a string");
  if (typeof s.max_usd !== "number" || !(s.max_usd > 0 && s.max_usd <= 1)) throw new SpecError("max_usd must be over 0 and at most 1");
  return s as BatchSpec;
}

/** One bad code in one record must not end the batch: String.fromCodePoint throws over 0x10FFFF. */
function char(code: number): string {
  return code <= 0x10ffff ? String.fromCodePoint(code) : "\uFFFD";
}

function clean(s: string): string {
  const named: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
  return s
    .replace(/<[^>]+>/g, "")
    .replace(/&(?:#(\d+)|#x([0-9a-f]+)|(lt|gt|quot|apos|amp));/gi, (_, d, h, n) =>
      d ? char(Number(d)) : h ? char(parseInt(h, 16)) : (named[String(n).toLowerCase()] ?? ""),
    )
    .replace(/\s+/g, " ")
    .trim();
}

export function parsePubmed(xml: string): Record<string, BatchRecord> {
  const out: Record<string, BatchRecord> = {};
  for (const [a] of xml.matchAll(/<PubmedArticle>[\s\S]*?<\/PubmedArticle>/g)) {
    const id = /<PMID[^>]*>(\d+)<\/PMID>/.exec(a)?.[1];
    if (!id) continue;
    const title = clean(/<ArticleTitle[^>]*>([\s\S]*?)<\/ArticleTitle>/.exec(a)?.[1] ?? "");
    const main = /<Abstract>([\s\S]*?)<\/Abstract>/.exec(a)?.[1] ?? "";
    const abstract = [...main.matchAll(/<AbstractText[^>]*>([\s\S]*?)<\/AbstractText>/g)].map((m) => clean(m[1] ?? "")).join(" ").trim();
    out[id] = { title, abstract };
  }
  return out;
}

export async function fetchPubmed(ids: string[], get: typeof fetch = fetch, pauseMs = 400): Promise<Record<string, BatchRecord>> {
  const out: Record<string, BatchRecord> = {};
  for (let i = 0; i < ids.length; i += 200) {
    const body = new URLSearchParams({ db: "pubmed", retmode: "xml", id: ids.slice(i, i + 200).join(",") });
    for (let t = 1; ; t++) {
      const r = await get("https://eutils.ncbi.nlm.nih.gov/entrez/eutils/efetch.fcgi", { method: "POST", body }).catch(() => undefined);
      if (r?.ok) {
        Object.assign(out, parsePubmed(await r.text()));
        break;
      }
      if (t === 4) throw new Error(`PubMed fetch failed (${r?.status ?? "no reply"})`);
      await new Promise((f) => setTimeout(f, pauseMs * 5 * t));
    }
    await new Promise((f) => setTimeout(f, pauseMs));
  }
  return out;
}

export async function runBatch(
  client: SystemOneClient,
  spec: BatchSpec,
  records: Record<string, BatchRecord>,
  budget: Budget,
  opts: { workers?: number; retryMs?: number } = {},
): Promise<BatchResult> {
  const res: BatchResult = { model: "", probabilities: {}, failed: {}, no_abstract: [], calls: 0, inputTokens: 0, costUsd: 0, spentUsdTotal: 0 };
  const queue = [...spec.pubmed_ids];
  let stop: string | undefined;
  /** Estimated tokens of the calls in flight. They are not in the ledger yet, so the checks have to add them. */
  let held = 0;
  let waiting: (() => void)[] = [];
  const charge = (tokens: number) => {
    res.inputTokens += tokens;
    res.costUsd += tokens * JEV_USD_PER_INPUT_TOKEN;
    budget.record(tokens);
  };
  /** One paid call. Waits while the calls in flight could use up the room; throws BudgetExceeded when there is none. */
  const ask = async (request: Parameters<SystemOneClient["systemOne"]>[0], est: number) => {
    for (;;) {
      if (stop) throw new BudgetExceeded(stop);
      try {
        budget.check(held + est);
        if (res.costUsd + (held + est) * JEV_USD_PER_INPUT_TOKEN > spec.max_usd) throw new BudgetExceeded("batch limit reached");
        break;
      } catch (e) {
        if (!held || !(e instanceof BudgetExceeded)) throw e;
        await new Promise<void>((wake) => waiting.push(wake));
      }
    }
    held += est;
    try {
      let r;
      try {
        r = await client.systemOne(request);
      } catch (e) {
        const lost = lostTokens(e, est);
        if (lost) charge(lost);
        throw callFailed(e);
      }
      charge(reportedTokens(r) ?? est);
      return r;
    } finally {
      held -= est;
      for (const wake of waiting) wake();
      waiting = [];
    }
  };
  const work = async () => {
    for (let id = queue.shift(); id !== undefined; id = queue.shift()) {
      const rec = records[id];
      if (stop || !rec?.title) {
        res.failed[id] = stop ?? "not returned by PubMed";
        continue;
      }
      if (!rec.abstract) res.no_abstract.push(id);
      const questions: Questions = { qualifies: { type: "noul", ...spec.question } };
      const request = {
        state: { rule: spec.rule, record: `Title: ${rec.title} Abstract: ${rec.abstract || "(none)"}` },
        questions,
        ...(spec.model ? { model: spec.model } : {}),
      };
      const est = Budget.estimateTokens(request);
      for (let t = 1; ; t++) {
        try {
          const r = await ask(request, est);
          res.calls++;
          res.model = r?.model ?? res.model;
          const a = r?.answers?.qualifies as { type?: string; noul?: unknown } | undefined;
          if (a?.type === "noul" && isProbability(a.noul)) res.probabilities[id] = a.noul;
          else res.failed[id] = "no yes/no answer";
          break;
        } catch (e) {
          // Only a failed call is worth another try. A budget or ledger error stops the batch.
          const fatal = !(e instanceof JudgeError);
          if (fatal) stop = (e as Error).message;
          if (fatal || t === 4) {
            res.failed[id] = (e as Error).message.slice(0, 200);
            break;
          }
          await new Promise((f) => setTimeout(f, (opts.retryMs ?? 1500) * t));
        }
      }
    }
  };
  await Promise.all(Array.from({ length: opts.workers ?? 8 }, work));
  res.spentUsdTotal = budget.ledger.spentUsd;
  return res;
}
