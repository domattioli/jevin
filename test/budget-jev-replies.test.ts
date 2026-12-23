import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { TypeSafeClient } from "@typesafe-ai/sdk";
import { Budget, JEV_USD_PER_INPUT_TOKEN } from "../src/judge/budget.ts";
import { JevJudge } from "../src/judge/jev.ts";
import { JudgeError } from "../src/judge/types.ts";
import { runBatch, type BatchSpec } from "../src/translate/batch.ts";
import { runSpec, type SystemOneClient } from "../src/translate/run.ts";
import type { TranslateSpec } from "../src/translate/spec.ts";
import { tmpdir } from "./helpers.ts";

const newBudget = (cap = 10) => new Budget(path.join(tmpdir(), "b.json"), cap);
const NOT_AN_ANSWER = [null, undefined, NaN, Infinity, -0.1, 1.1, 5, "0.1", true, {}];
const KEY = "made-up-key-1234567890-for-tests";

/** A real SDK client on a fake fetch. No retries inside the SDK, so each test sees one attempt per call. */
const sdk = (reply: () => Promise<Response>, apiKey = KEY) =>
  new TypeSafeClient({ apiKey, baseURL: "http://127.0.0.1:9", fetch: reply as typeof fetch, timeout: 20, retry: { maxRetries: 0 } });
const judge = (client: unknown, budget: Budget, logFile?: string) => new JevJudge({ budget, client: client as TypeSafeClient, ...(logFile ? { logFile } : {}) });
const reply = (answers: unknown, tokens: unknown = 100) => ({ model: "jev-fake", answers, usage: { input_tokens: tokens, output_tokens: 0 } }) as never;

async function withKey(key: string, run: () => Promise<void>): Promise<void> {
  const saved = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = key;
  try {
    await run();
  } finally {
    if (saved === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = saved;
  }
}

test("jev judge: only a number from 0 to 1 is an answer", async () => {
  const ask = (noul: unknown) => judge({ systemOne: async () => reply({ q: { type: "noul", noul } }) }, newBudget()).nouls({ a: "b" }, { q: { instructions: "x" } });
  for (const bad of NOT_AN_ANSWER) await assert.rejects(ask(bad), JudgeError, String(bad));
  for (const good of [0, 0.5, 1]) assert.equal((await ask(good)).answers.q, good);
});

test("runSpec: a malformed answer is an error, not a verdict or a crash", async () => {
  const spec: TranslateSpec = {
    text: "t",
    state: { a: "b" },
    questions: {
      yes: { type: "noul", instructions: "q", flip: { instructions: "not q" } },
      tone: { type: "choice", instructions: "q", criteria: { formal: "1", warm: "2" } },
      fit: { type: "score", instructions: "q", criteria: ["low", "mid", "high"] },
    },
  };
  const good = {
    yes: { type: "noul", noul: 0.9 },
    yes__flip: { type: "noul", noul: 0.1 },
    tone: { type: "choice", choice: "warm", probabilities: { formal: 0.2, warm: 0.8 } },
    fit: { type: "score", score: 2.0000000000000004, probabilities: { 0: 0, 1: 0, 2: 1 } },
  };
  const ask = (answers: unknown) => runSpec({ systemOne: async () => reply(answers) }, spec, newBudget());
  assert.deepEqual((await ask(good)).jevOutput.answers.map((a) => a.summary), ["yes (p=0.90) | flip ok", "warm (p=0.80)", "2.00 of 2: high"]);
  const bad = [
    ...NOT_AN_ANSWER.map((noul) => ({ yes: { type: "noul", noul } })),
    ...NOT_AN_ANSWER.map((noul) => ({ yes__flip: { type: "noul", noul } })),
    { tone: { type: "choice", choice: "warm" } },
    { tone: { type: "choice", choice: "warm", probabilities: { formal: 1 } } },
    { tone: { type: "choice", choice: "cold", probabilities: { cold: 1 } } },
    { tone: { type: "choice", choice: "constructor", probabilities: { formal: 1 } } },
    ...[null, NaN, -1, 2.5, 7, "1"].map((score) => ({ fit: { type: "score", score, probabilities: {} } })),
  ];
  for (const b of bad) await assert.rejects(ask({ ...good, ...b }), JudgeError, JSON.stringify(b));
  for (const none of [undefined, null]) await assert.rejects(ask(none), JudgeError);
});

test("a reply without usable usage is charged at the estimate, in the judge and in runSpec", async () => {
  for (const usage of [undefined, null, {}, { input_tokens: NaN }, { input_tokens: -5 }, { input_tokens: "400" }]) {
    const client = { systemOne: async () => ({ model: "m", answers: { q: { type: "noul", noul: 0.5 } }, usage }) as never };
    const a = newBudget();
    await judge(client, a).nouls({ a: "b" }, { q: { instructions: "x" } });
    const b = newBudget();
    const spec: TranslateSpec = { text: "t", state: { a: "b" }, questions: { q: { type: "noul", instructions: "x" } } };
    assert.equal((await runSpec(client, spec, b)).costs.estimated, true);
    for (const l of [a.ledger, b.ledger]) assert.ok(l.inputTokens > 20 && l.inputTokens < 200 && l.calls === 1, JSON.stringify({ usage, l }));
  }
});

test("a failed call is charged at the estimate when Jev may have done the work, and is free when it cannot have", async () => {
  const status = (n: number) => async () => new Response("{}", { status: n });
  const netError = (code: string) => async () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code } }));
  const slow = (_u: string, init: RequestInit) => new Promise<Response>((_, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))));
  const cases: [string, () => Promise<Response>, number][] = [
    ["timeout", slow as never, 1],
    ["connection lost", netError("ECONNRESET"), 1],
    ["server error", status(500), 1],
    ["bad key", status(401), 0],
    ["rate limit", status(429), 0],
    ["no such host", netError("ENOTFOUND"), 0],
    ["nothing listens", netError("ECONNREFUSED"), 0],
  ];
  const spec: TranslateSpec = { text: "t", state: { a: "b" }, questions: { q: { type: "noul", instructions: "x" } } };
  for (const [name, send, calls] of cases) {
    const a = newBudget();
    await assert.rejects(judge(sdk(send), a).nouls({ a: "b" }, { q: { instructions: "x" } }), JudgeError, name);
    assert.equal(a.ledger.calls, calls, `judge: ${name}`);
    assert.equal(a.ledger.inputTokens > 0, calls > 0, `judge: ${name}`);
    const b = newBudget();
    await assert.rejects(runSpec(sdk(send) as unknown as SystemOneClient, spec, b), JudgeError, name);
    assert.equal(b.ledger.calls, calls, `runSpec: ${name}`);
  }
});

test("the API key never reaches an error message, even when the server or fetch repeats it", async () => {
  const echo = (body: string) => async () => new Response(body, { status: 401 });
  const spec: TranslateSpec = { text: "t", state: { a: "b" }, questions: { q: { type: "noul", instructions: "x" } } };
  const clients: [string, TypeSafeClient, string][] = [
    ["error field", sdk(echo(JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }))), KEY],
    ["cut off by the SDK at 200 characters", sdk(echo(JSON.stringify({ note: "x".repeat(170) + KEY }))), KEY],
    // The real fetch refuses this header before it opens a connection, and quotes it.
    ["line break inside the key", new TypeSafeClient({ apiKey: `${KEY}\nx`, baseURL: "http://127.0.0.1:9", retry: { maxRetries: 0 } }), `${KEY}\nx`],
  ];
  for (const [name, client, key] of clients)
    await withKey(key, async () => {
      const leak = (e: Error) => e instanceof JudgeError && /call failed/.test(e.message) && !e.message.includes(KEY.slice(0, 8));
      await assert.rejects(judge(client, newBudget()).nouls({ a: "b" }, { q: { instructions: "x" } }), leak, name);
      await assert.rejects(runSpec(client as unknown as SystemOneClient, spec, newBudget()), leak, name);
      const r = await runBatch(client as unknown as SystemOneClient, batchSpec(1), records(1), newBudget(), { retryMs: 0 });
      assert.match(r.failed["1"]!, /call failed/);
      assert.equal(r.failed["1"]!.includes(KEY.slice(0, 8)), false, name);
    });
});

test("a call that fails with something other than an Error is still a failed call", async () => {
  const spec: TranslateSpec = { text: "t", state: { a: "b" }, questions: { q: { type: "noul", instructions: "x" } } };
  for (const thrown of [null, undefined, "boom", { code: 5 }, Object.create(null)]) {
    const client = { systemOne: async () => Promise.reject(thrown) } as unknown as SystemOneClient;
    const failed = (e: Error) => e instanceof JudgeError && /^Jev call failed: ./.test(e.message);
    await assert.rejects(judge(client, newBudget()).nouls({ a: "b" }, { q: { instructions: "x" } }), failed, String(typeof thrown));
    await assert.rejects(runSpec(client, spec, newBudget()), failed);
    const r = await runBatch(client, batchSpec(2), records(2), newBudget(), { retryMs: 0 });
    assert.deepEqual(Object.keys(r.failed), ["1", "2"]);
  }
});

// --- batch ---

const batchSpec = (n: number, max_usd = 1): BatchSpec => ({
  pubmed_ids: Array.from({ length: n }, (_, i) => String(i + 1)),
  rule: "It is about cats.",
  question: { instructions: "Does `record` meet the rule?", criteria: { true: "yes", false: "no" } },
  max_usd,
});
const records = (n: number) => Object.fromEntries(Array.from({ length: n }, (_, i) => [String(i + 1), { title: "Cats", abstract: "About cats." }]));
/** Estimated tokens of one call on these records. */
const EST = Budget.estimateTokens({
  state: { rule: "It is about cats.", record: "Title: Cats Abstract: About cats." },
  questions: { qualifies: { type: "noul", instructions: "Does `record` meet the rule?", criteria: { true: "yes", false: "no" } } },
});
const yes = (tokens: unknown = EST) => reply({ qualifies: { type: "noul", noul: 0.9 } }, tokens);
const tick = () => new Promise((f) => setTimeout(f, 2));

test("runBatch: only a number from 0 to 1 is an answer, and a paid reply is not asked again", async () => {
  for (const noul of NOT_AN_ANSWER) {
    const b = newBudget();
    const r = await runBatch({ systemOne: async () => reply({ qualifies: { type: "noul", noul } }) }, batchSpec(1), records(1), b, { retryMs: 0 });
    assert.deepEqual(r.probabilities, {}, String(noul));
    assert.equal(r.failed["1"], "no yes/no answer");
    assert.equal(b.ledger.calls, 1);
  }
  let calls = 0;
  for (const body of [undefined, {}, { model: "m", answers: { qualifies: { type: "noul", noul: 0.9 } } }]) {
    const b = newBudget();
    calls = 0;
    await runBatch({ systemOne: async () => (calls++, body as never) }, batchSpec(1), records(1), b, { retryMs: 0 });
    assert.equal(calls, 1, "a reply came back, so asking again pays twice");
    assert.equal(b.ledger.inputTokens, EST);
  }
});

test("runBatch: calls in flight count against both limits", async () => {
  const room = 3.5 * EST * JEV_USD_PER_INPUT_TOKEN;
  for (const [max, cap] of [[room, 10], [1, room]] as const) {
    let calls = 0;
    const b = newBudget(cap);
    const r = await runBatch({ systemOne: async () => (calls++, await tick(), yes()) }, batchSpec(20, max), records(20), b);
    assert.equal(calls, 3);
    assert.equal(b.ledger.calls, 3);
    assert.ok(r.costUsd <= room && b.ledger.spentUsd <= room);
    assert.equal(Object.keys(r.probabilities).length, 3);
    assert.equal(Object.keys(r.failed).length, 17);
  }
});

test("runBatch: a call waits for room instead of ending a batch that fits", async () => {
  // Real use is a third of the estimate, so 20 calls fit although 8 estimates at once do not.
  const max = 9 * EST * JEV_USD_PER_INPUT_TOKEN;
  let now = 0;
  let most = 0;
  const client = {
    systemOne: async () => {
      most = Math.max(most, ++now);
      await tick();
      now--;
      return yes(EST / 3);
    },
  };
  const r = await runBatch(client, batchSpec(20, max), records(20), newBudget());
  assert.deepEqual(r.failed, {});
  assert.equal(Object.keys(r.probabilities).length, 20);
  assert.ok(most > 1, "workers still run side by side");
});

test("runBatch: lost attempts are charged and cannot pass the batch limit", async () => {
  const max = 2.5 * EST * JEV_USD_PER_INPUT_TOKEN;
  let calls = 0;
  const b = newBudget();
  const r = await runBatch({ systemOne: async () => (calls++, Promise.reject(new Error("reply lost"))) }, batchSpec(1, max), records(1), b, { retryMs: 0 });
  assert.equal(calls, 2);
  assert.equal(b.ledger.inputTokens, 2 * EST);
  assert.ok(r.costUsd <= max);
  assert.match(r.failed["1"]!, /batch limit/);
});

test("runBatch: a ledger that cannot be written stops the batch instead of paying four times per record", async () => {
  const dir = path.join(tmpdir(), "state");
  const b = new Budget(path.join(dir, "b.json"), 10);
  let calls = 0;
  const client = {
    systemOne: async () => {
      calls++;
      // The ledger folder turns into a file while the first call is out.
      fs.rmSync(dir, { recursive: true, force: true });
      fs.writeFileSync(dir, "");
      return yes();
    },
  };
  const r = await runBatch(client, batchSpec(5), records(5), b, { workers: 1, retryMs: 0 });
  assert.equal(calls, 1);
  assert.equal(Object.keys(r.failed).length, 5);
});
