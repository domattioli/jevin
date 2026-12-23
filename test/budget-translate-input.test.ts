import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { Budget } from "../src/judge/budget.ts";
import { parsePubmed, validateBatch } from "../src/translate/batch.ts";
import { renderMarkdown, runSpec } from "../src/translate/run.ts";
import { SpecError, validateSpec } from "../src/translate/spec.ts";
import { tmpdir } from "./helpers.ts";

const withQuestion = (q: object) => ({ text: "t", state: { a: "b" }, questions: { x: { instructions: "q", ...q } } });

test("validateSpec rejects criteria that would reach Jev as garbage", () => {
  const badText = ["it is polite", ["yes", "no"], 5, true, { true: 5 }, { true: "ok", false: ["x"] }, { yes: "ok", no: "bad" }, { true: "ok", False: "bad" }];
  for (const criteria of badText) {
    assert.throws(() => validateSpec(withQuestion({ type: "noul", criteria })), SpecError, JSON.stringify(criteria));
    assert.throws(() => validateSpec(withQuestion({ type: "noul", flip: { instructions: "not q", criteria } })), SpecError, `flip ${JSON.stringify(criteria)}`);
  }
  for (const criteria of [{ warm: 5, cold: "x" }, { warm: { text: "x" }, cold: "x" }])
    assert.throws(() => validateSpec(withQuestion({ type: "choice", criteria })), SpecError, JSON.stringify(criteria));
  for (const criteria of [undefined, null, { true: "yes" }, { true: "yes", false: null }]) validateSpec(withQuestion({ type: "noul", criteria }));
  validateSpec(withQuestion({ type: "choice", criteria: { warm: null, cold: "x" } }));
});

test("validateBatch rejects a wrong type with a spec error, and a question that is not yes/no", () => {
  const question = { instructions: "q", criteria: { true: "yes", false: "no" } };
  const batch = { pubmed_ids: ["1"], rule: "r", question, max_usd: 0.1 };
  validateBatch(batch);
  validateBatch({ ...batch, question: { type: "noul", ...question }, model: "jev-latest" });
  const bad: object[] = [
    { question: { ...question, instructions: 5 } },
    { question: { ...question, criteria: { true: 5, false: "no" } } },
    { question: { ...question, criteria: { true: "yes", false: ["no"] } } },
    { question: { ...question, type: "choice" } },
    { question: { ...question, criteria: { true: "yes", false: "no", unsure: "maybe" } } },
    { question: { ...question, flip: { instructions: "not q" } } },
    { model: 5 },
    { model: "" },
  ];
  for (const b of bad) assert.throws(() => validateBatch({ ...batch, ...b }), SpecError, JSON.stringify(b));
});

test("parsePubmed: one bad character code does not end the batch", () => {
  const xml = (id: string, t: string) => `<PubmedArticle><PMID>${id}</PMID><ArticleTitle>${t}</ArticleTitle></PubmedArticle>`;
  const out = parsePubmed(xml("1", "a&#99999999;b&#x110000;c") + xml("2", "&#8804;&#x2264;&#x10FFFF;"));
  assert.equal(out["1"]!.title, "a\uFFFDb\uFFFDc");
  assert.equal(out["2"]!.title, "≤≤\u{10FFFF}");
  const half = parsePubmed(xml("3", "a&#xD800;b&#56320;c") + xml("4", "&#xD835;&#xDC00;"));
  assert.equal(half["3"]!.title, "a\uFFFDb\uFFFDc");
  assert.equal(half["4"]!.title, "\u{1D400}", "a character written as two halves stays whole");
});

test("renderMarkdown: a carriage return does not break the table row", async () => {
  const spec = validateSpec({ ...withQuestion({ type: "noul" }), text: "one\r\ntwo\rthree\nfour" });
  const reply = { model: "m", answers: { x: { type: "noul", noul: 0.1 } }, usage: { input_tokens: 1, output_tokens: 0 } };
  const md = renderMarkdown(await runSpec({ systemOne: async () => reply }, spec, new Budget(path.join(tmpdir(), "b.json"), 10)));
  assert.equal(md.includes("\r"), false);
  assert.match(md, /\| one<br>two<br>three<br>four \|/);
});
