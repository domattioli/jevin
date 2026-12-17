import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Budget } from "../src/judge/budget.ts";
import { fetchPubmed, isBatch, parsePubmed, runBatch, validateBatch, type BatchSpec } from "../src/translate/batch.ts";
import { SpecError } from "../src/translate/spec.ts";
import { tmpdir } from "./helpers.ts";

const spec: BatchSpec = {
  pubmed_ids: ["1", "2", "3"],
  rule: "It is about cats.",
  question: { instructions: "Does `record` meet the rule?", criteria: { true: "yes", false: "no" } },
  max_usd: 0.1,
};
const xml = (id: string) =>
  `<PubmedArticle><PMID Version="1">${id}</PMID><ArticleTitle>Cats &amp; <i>dogs</i> ${id}</ArticleTitle>` +
  `<Abstract><AbstractText Label="AIM">A &#8804; B.</AbstractText><AbstractText>Done.</AbstractText></Abstract>` +
  `<OtherAbstract><AbstractText>No.</AbstractText></OtherAbstract></PubmedArticle>`;
const records = parsePubmed(["1", "2", "3"].map(xml).join(""));
const budget = () => new Budget(path.join(tmpdir(), "b.json"), 10);
const answer = (noul: number) => ({ model: "jev-fake", answers: { qualifies: { type: "noul", noul } }, usage: { input_tokens: 100, output_tokens: 0 } });

test("validateBatch rejects bad input", () => {
  assert.ok(isBatch(spec) && !isBatch({ text: "x" }));
  for (const bad of [{ pubmed_ids: [] }, { pubmed_ids: ["1", "1"] }, { pubmed_ids: ["x"] }, { rule: "" }, { max_usd: 5 }])
    assert.throws(() => validateBatch({ ...spec, ...bad }), SpecError);
});

test("parsePubmed reads title and main abstract only", () => {
  assert.deepEqual(records["1"], { title: "Cats & dogs 1", abstract: "A ≤ B. Done." });
});

test("fetchPubmed retries, then gives up loudly", async () => {
  let n = 0;
  const flaky = (async () => (++n === 1 ? new Response("", { status: 500 }) : new Response(xml("1")))) as typeof fetch;
  assert.ok((await fetchPubmed(["1"], flaky, 0))["1"]);
  await assert.rejects(fetchPubmed(["1"], (async () => new Response("", { status: 500 })) as typeof fetch, 0), /PubMed fetch failed/);
});

test("runBatch makes one call per record and records the cost", async () => {
  const b = budget();
  const r = await runBatch({ systemOne: async () => answer(0.4) }, spec, records, b);
  assert.deepEqual(r.probabilities, { 1: 0.4, 2: 0.4, 3: 0.4 });
  assert.equal(b.ledger.calls, 3);
  assert.equal(r.inputTokens, 300);
});

test("a failed call or missing record is reported, never scored", async () => {
  const c = { systemOne: async (q: { state: Record<string, unknown> }) => (String(q.state.record).includes("dogs 2") ? Promise.reject(new Error("boom")) : answer(0.9)) };
  const r = await runBatch(c, spec, { 1: records["1"]!, 2: records["2"]! }, budget(), { retryMs: 0 });
  assert.deepEqual(Object.keys(r.probabilities), ["1"]);
  assert.match(r.failed["2"]!, /boom/);
  assert.equal(r.failed["3"], "not returned by PubMed");
});

test("the batch limit stops the run", async () => {
  const r = await runBatch({ systemOne: async () => answer(0.9) }, { ...spec, max_usd: 1e-9 }, records, budget());
  assert.equal(r.calls, 0);
  assert.equal(Object.keys(r.failed).length, 3);
});
