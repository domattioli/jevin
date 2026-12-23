import { test } from "node:test";
import assert from "node:assert/strict";
import path from "node:path";
import { TypeSafeClient } from "@typesafe-ai/sdk";
import { Budget } from "../src/judge/budget.ts";
import { JudgeError } from "../src/judge/types.ts";
import { JevDecider, type SystemOneLike } from "../src/patterns/decider.ts";
import { tmpdir } from "./helpers.ts";

const KEY = "made-up-key-1234567890-for-tests";
const Q = { q: { type: "noul" as const, instructions: "Is it?" } };
const EST = Budget.estimateTokens({ state: { a: "b" }, questions: Q });

/** A real SDK client on a fake fetch, with no retries inside the SDK. */
const sdk = (send: unknown) =>
  new TypeSafeClient({ apiKey: KEY, baseURL: "http://127.0.0.1:9", fetch: send as typeof fetch, timeout: 20, retry: { maxRetries: 0 } }) as unknown as SystemOneLike;

function decider(client: SystemOneLike) {
  const budget = new Budget(path.join(tmpdir(), "b.json"), 10);
  return { budget, ask: () => new JevDecider({ budget, client }).ask({ a: "b" }, Q) };
}

test("JevDecider: a failed call is charged at the estimate when Jev may have done the work", async () => {
  const status = (n: number) => async () => new Response("{}", { status: n });
  const netError = (code: string) => () => Promise.reject(Object.assign(new TypeError("fetch failed"), { cause: { code } }));
  const slow = (_u: string, init: RequestInit) => new Promise((_, no) => init.signal!.addEventListener("abort", () => no(new Error("aborted"))));
  const cases: [string, unknown, number][] = [
    ["timeout", slow, EST],
    ["connection lost", netError("ECONNRESET"), EST],
    ["server error", status(500), EST],
    ["bad key", status(401), 0],
    ["no such host", netError("ENOTFOUND"), 0],
  ];
  for (const [name, send, tokens] of cases) {
    const { budget, ask } = decider(sdk(send));
    await assert.rejects(ask(), JudgeError, name);
    assert.equal(budget.ledger.inputTokens, tokens, name);
  }
});

test("JevDecider: a reply without usable usage is charged at the estimate", async () => {
  for (const usage of [undefined, null, {}, { input_tokens: NaN }, { input_tokens: -5 }]) {
    const { budget, ask } = decider({ systemOne: async () => ({ model: "m", answers: { q: { type: "noul", noul: 0.5 } }, usage: usage as never }) });
    assert.equal((await ask()).inputTokens, null);
    assert.equal(budget.ledger.inputTokens, EST, JSON.stringify(usage));
  }
});

test("JevDecider: the API key does not reach an error message that repeats it", async () => {
  const saved = process.env.TYPESAFE_API_KEY;
  process.env.TYPESAFE_API_KEY = KEY;
  try {
    const { ask } = decider(sdk(async () => new Response(JSON.stringify({ error: { message: `Incorrect API key provided: ${KEY}` } }), { status: 401 })));
    await assert.rejects(ask(), (e: Error) => /Jev call failed: 401 .*\[key\]/.test(e.message) && !e.message.includes(KEY.slice(0, 8)));
  } finally {
    if (saved === undefined) delete process.env.TYPESAFE_API_KEY;
    else process.env.TYPESAFE_API_KEY = saved;
  }
});
