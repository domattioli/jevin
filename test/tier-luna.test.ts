import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { parseEval, parseProbs, parseProbsKeys, type Tier, type TierCase } from "../src/bench/tier.ts";
import {
  checkNoLeak, chooseEffort, codexArgv, codexContextArgv, flips, isQuota, lunaCatalog, neutralPrompt, paired, parseCodexJsonl, parseNeutral,
  pendingItems, renderLunaReport, sampleSize, schedule, scorePooled, scoreRun, stopRule, type LunaRow,
} from "../src/bench/tier-luna.ts";

const real = parseEval(JSON.parse(fs.readFileSync(path.join(import.meta.dirname, "..", "examples", "patterns", "tier-eval.json"), "utf8")));
const mk = (id: string, gold: Tier, second_ok: Tier | null = null): TierCase => ({ id, task: `task ${id}`, gold, second_ok, kind: "clear" });
let seqN = 0;
const row = (arm: LunaRow["arm"], run: number, id: string, status: LunaRow["status"], pick?: Tier, extra: Partial<LunaRow> = {}): LunaRow => ({
  arm, stage: "scored", run, effort: arm === "luna" ? "low" : "default", id, at: "t", seq: seqN++, status, latencyMs: 10, ...(pick ? { pick } : {}), ...extra,
});

test("neutral prompt shows no labels and no model names", () => {
  checkNoLeak(real.tiers);
  for (const c of real.cases) {
    const p = neutralPrompt(c.task, real.tiers);
    assert.ok(!/haiku|sonnet|opus|claude|gpt|luna/i.test(p), c.id);
    assert.ok(!p.includes(c.id) && !/second_ok|gold|why|kind/.test(p.replace(c.task, "")), c.id);
    assert.ok(p.includes(c.task));
    assert.ok(p.includes("- small: ") && p.includes('{"small": p1, "medium": p2, "large": p3}'));
  }
});

test("checkNoLeak throws on a leaking definition", () => {
  assert.throws(() => checkNoLeak({ ...real.tiers, opus: "Hard work that only Opus can do." }));
  assert.throws(() => checkNoLeak({ ...real.tiers, haiku: "Ask the GPT." }));
});

test("parseNeutral is strict and maps back", () => {
  const p = parseNeutral('{"small": 0.1, "medium": 0.2, "large": 0.7}');
  assert.equal(p.pick, "opus");
  assert.deepEqual(p.probs, { haiku: 0.1, sonnet: 0.2, opus: 0.7 });
  assert.equal(p.confidence, 0.7);
  assert.equal(parseNeutral('```json\n{"small": 0.8, "medium": 0.1, "large": 0.1}\n```').pick, "haiku");
  assert.throws(() => parseNeutral('{"haiku": 0.8, "sonnet": 0.1, "opus": 0.1}'), /keys must be exactly small, medium, large/);
  assert.throws(() => parseNeutral('{"small": 0.5, "medium": 0.5, "large": 0}'), /tie/);
  assert.throws(() => parseNeutral("small"), /not a JSON object/);
});

test("parseProbs keeps its behaviour and messages", () => {
  assert.equal(parseProbs('{"haiku": 0.8, "sonnet": 0.1, "opus": 0.1}').pick, "haiku");
  assert.throws(() => parseProbs('{"small": 1, "medium": 0, "large": 0}'), /reply keys must be exactly haiku, sonnet, opus/);
  assert.throws(() => parseProbs('{"haiku": 0.5, "sonnet": 0.1, "opus": 0.1}'), /sum to/);
  assert.deepEqual(parseProbsKeys('{"a": 0.6, "b": 0.4}', ["a", "b"]), { probs: { a: 0.6, b: 0.4 }, pick: "a", confidence: 0.6 });
});

test("parseCodexJsonl: success with usage", () => {
  const out = [
    "not json",
    '{"type":"thread.started","thread_id":"x"}',
    '{"type":"item.completed","item":{"type":"reasoning","text":"hm"}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"first"}}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"last"}}',
    '{"type":"turn.completed","usage":{"input_tokens":100,"cached_input_tokens":40,"output_tokens":10,"reasoning_output_tokens":5}}',
  ].join("\n");
  assert.deepEqual(parseCodexJsonl(out), { text: "last", inputTokens: 100, cachedInputTokens: 40, outputTokens: 10, reasoningTokens: 5, failed: null });
});

test("parseCodexJsonl: sums usage, null when missing", () => {
  const out = '{"type":"turn.completed","usage":{"input_tokens":1}}\n{"type":"turn.completed","usage":{"input_tokens":2,"output_tokens":3}}';
  const r = parseCodexJsonl(out);
  assert.equal(r.inputTokens, 3);
  assert.equal(r.outputTokens, 3);
  assert.equal(r.cachedInputTokens, null);
  assert.equal(r.text, null);
});

test("parseCodexJsonl: failures", () => {
  assert.equal(parseCodexJsonl('{"type":"turn.failed","error":{"message":"You hit your usage limit"}}').failed, "You hit your usage limit");
  assert.equal(parseCodexJsonl('{"type":"error","message":"boom"}').failed, "boom");
  // Reconnect noise alone is a failure; with a completed turn it is not.
  assert.equal(parseCodexJsonl('{"type":"error","message":"Reconnecting... 1/5"}').failed, "Reconnecting... 1/5");
  const ok = [
    '{"type":"error","message":"Reconnecting... 1/5"}',
    '{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}',
    '{"type":"turn.completed","usage":{"input_tokens":1}}',
  ].join("\n");
  assert.deepEqual([parseCodexJsonl(ok).failed, parseCodexJsonl(ok).text], [null, "hi"]);
  assert.deepEqual(parseCodexJsonl("garbage\n{oops").failed, null);
});

test("schedule is deterministic, pairs arms, and depends on the seed", () => {
  const ids = real.cases.map((c) => c.id);
  const a = schedule(ids, ["haiku", "luna"], [1, 2, 3], 20261216);
  assert.deepEqual(a, schedule(ids, ["haiku", "luna"], [1, 2, 3], 20261216));
  assert.equal(a.length, 60 * 2 * 3);
  assert.deepEqual(a.map((x) => x.seq), a.map((_, i) => i));
  for (let i = 0; i < a.length; i += 2) {
    assert.equal(a[i].id, a[i + 1].id);
    assert.equal(a[i].run, a[i + 1].run);
    assert.notEqual(a[i].arm, a[i + 1].arm);
  }
  for (const run of [1, 2, 3]) assert.equal(new Set(a.filter((x) => x.run === run).map((x) => x.id)).size, 60);
  const b = schedule(ids, ["haiku", "luna"], [1, 2, 3], 1);
  assert.notDeepEqual(a.map((x) => x.id), b.map((x) => x.id));
  assert.notDeepEqual(a.filter((x) => x.run === 1).map((x) => x.id), a.filter((x) => x.run === 2).map((x) => x.id));
});

test("pendingItems retries transport, not invalid", () => {
  const items = schedule(["a", "b", "c"], ["luna"], [1], 5);
  const eff = (arm: string) => (arm === "luna" ? "low" : "default");
  const rows = [row("luna", 1, "a", "ok", "haiku"), row("luna", 1, "b", "transport"), row("luna", 1, "c", "invalid")];
  assert.deepEqual(pendingItems(items, rows, "scored", eff).map((i) => i.id), ["b"]);
  // A row from another stage or effort does not count.
  assert.equal(pendingItems(items, rows, "effort", eff).length, 3);
  assert.equal(pendingItems(items, rows, "scored", () => "medium").length, 3);
});

test("scoreRun: invalid is wrong, transport excluded, too-weak ignores second_ok", () => {
  const cases = [mk("a", "sonnet", "haiku"), mk("b", "opus"), mk("c", "haiku"), mk("d", "sonnet"), mk("e", "sonnet")];
  const rows = [
    row("luna", 1, "a", "ok", "haiku"), // right under second_ok, but too weak by rank
    row("luna", 1, "b", "invalid"),
    row("luna", 1, "c", "ok", "opus"), // too strong
    row("luna", 1, "d", "transport"),
    row("luna", 1, "d", "ok", "sonnet"), // later answer replaces the transport row
    row("luna", 1, "e", "transport"),
    row("haiku", 1, "a", "ok", "sonnet"),
  ];
  const s = scoreRun(cases, rows, "luna", 1);
  assert.deepEqual(s, { n: 4, strictRight: 1, strict: 0.25, invalid: 1, invalidIds: ["b"], transportFails: 2, tooWeak: ["a"], tooStrong: ["c"], missing: 1 });
  const rows2 = [...rows, row("luna", 2, "a", "ok", "sonnet"), row("luna", 2, "b", "invalid")];
  const pooled = scorePooled(cases, rows2, "luna", [1, 2]);
  assert.equal(pooled.n, 6);
  assert.equal(pooled.strictRight, 2);
  assert.deepEqual(pooled.invalidIds, ["b#1", "b#2"]);
  assert.deepEqual(pooled.tooWeak, ["a#1"]);
});

test("flips: only fully answered cases whose outcome changes", () => {
  const cases = [mk("a", "haiku"), mk("b", "haiku"), mk("c", "haiku"), mk("d", "haiku")];
  const rows = [
    row("luna", 1, "a", "ok", "haiku"), row("luna", 2, "a", "ok", "sonnet"),
    row("luna", 1, "b", "ok", "haiku"), row("luna", 2, "b", "ok", "haiku"),
    row("luna", 1, "c", "ok", "haiku"), row("luna", 2, "c", "invalid"),
    row("luna", 1, "d", "ok", "haiku"), row("luna", 2, "d", "transport"),
  ];
  assert.deepEqual(flips(cases, rows, "luna", [1, 2]), ["a", "c"]);
});

test("paired: small hand case", () => {
  const cases = [mk("a", "sonnet"), mk("b", "sonnet"), mk("c", "sonnet"), mk("d", "sonnet")];
  const rows = [
    // a: Luna right, Haiku wrong (too weak)
    row("luna", 1, "a", "ok", "sonnet"), row("haiku", 1, "a", "ok", "haiku"),
    // b: Haiku right, Luna wrong (too strong)
    row("luna", 1, "b", "ok", "opus"), row("haiku", 1, "b", "ok", "sonnet"),
    // c: both right
    row("luna", 1, "c", "ok", "sonnet"), row("haiku", 1, "c", "ok", "sonnet"),
    // d: Luna too weak, Haiku invalid
    row("luna", 1, "d", "ok", "haiku"), row("haiku", 1, "d", "invalid"),
  ];
  const p = paired(cases, rows, [1]);
  assert.equal(p.n, 4);
  assert.deepEqual(p.acc, { lunaOnly: 1, haikuOnly: 1, rate: 0.5 });
  assert.deepEqual(p.weak, { lunaOnly: 1, haikuOnly: 1, rate: 0.5 });
  assert.equal(p.diff, 0);
  assert.equal(p.weakDiff, 0);
  // d_i = [1, -1, 0, 0]: mean 0, sd sqrt(2/3), bound = -1.645 * sd / 2
  const sd = Math.sqrt(2 / 3);
  assert.ok(Math.abs(p.lowerBound! - -1.645 * (sd / 2)) < 1e-9);
  assert.ok(Math.abs(p.weakUpper! - 0) < 1e-9 || p.weakUpper! > 0);
  // Missing pair is dropped.
  assert.equal(paired(cases, rows.slice(0, 2), [1]).n, 1);
});

test("sampleSize, chooseEffort, stopRule", () => {
  assert.equal(sampleSize(0.12, 0.03), 825);
  assert.equal(sampleSize(0.05, 0.02), 774);
  assert.equal(chooseEffort(40, 43), "medium");
  assert.equal(chooseEffort(40, 42), "low");
  assert.equal(chooseEffort(40, 30), "low");
  assert.equal(stopRule(0.7, 0.8), true);
  assert.equal(stopRule(0.7001, 0.8), false);
  assert.equal(stopRule(0.7, 0.7999), false);
  assert.equal(stopRule(0.9, 0.8), false);
});

test("isQuota", () => {
  assert.ok(isQuota("You hit your usage limit"));
  assert.ok(isQuota("HTTP 429"));
  assert.ok(!isQuota("timed out"));
});

test("codexArgv carries the isolation flags", () => {
  const a = codexArgv({ emptyDir: "/e", effort: "low", instructionsFile: "/i.txt", catalogFile: "/c.json" });
  assert.deepEqual(a.slice(0, 12), ["exec", "--json", "--ephemeral", "--skip-git-repo-check", "-s", "read-only", "-C", "/e", "-m", "gpt-6-luna", "-c", "model_reasoning_effort=low"]);
  assert.equal(a[a.length - 1], "-");
  const cs = a.flatMap((x, i) => (a[i - 1] === "-c" ? [x] : []));
  for (const f of ["shell_tool", "unified_exec", "code_mode_host", "apps", "browser_use", "computer_use", "in_app_browser", "goals", "image_generation", "multi_agent", "plugins", "skill_search", "sleep_tool", "tool_suggest", "view_image", "memories"]) {
    assert.ok(cs.includes(`features.${f}=false`), f);
  }
  for (const x of [
    "include_permissions_instructions=false", "include_collaboration_mode_instructions=false", "skills.include_instructions=false", "project_doc_max_bytes=0",
    "include_environment_context=false", "tools.experimental_request_user_input={enabled=false}", 'web_search="disabled"', 'shell_environment_policy.inherit="none"',
    'model_instructions_file="/i.txt"', 'model_catalog_json="/c.json"',
  ]) assert.ok(cs.includes(x), x);
  const d = codexContextArgv({ instructionsFile: "/i.txt", catalogFile: "/c.json", effort: "low" }, "P");
  assert.deepEqual(d.slice(0, 4), ["debug", "prompt-input", "-c", 'model="gpt-6-luna"']);
  assert.equal(d[d.length - 1], "P");
  for (const bad of ["-m", "-s", "-C", "--json"]) assert.ok(!d.includes(bad));
});

test("lunaCatalog keeps one entry with tools off", () => {
  const cache = {
    etag: "e",
    models: [
      { slug: "other", shell_type: "x" },
      { slug: "gpt-6-luna", shell_type: "unified_exec", tool_mode: "indirect", apply_patch_tool_type: "freeform", experimental_supported_tools: ["a"], multi_agent_version: "v2", keep: 1 },
    ],
  };
  const out = lunaCatalog(cache, "gpt-6-luna") as { etag: string; models: Record<string, unknown>[] };
  assert.equal(out.etag, "e");
  assert.equal(out.models.length, 1);
  assert.deepEqual(out.models[0], { slug: "gpt-6-luna", shell_type: "disabled", tool_mode: "direct", experimental_supported_tools: [], multi_agent_version: "none", keep: 1 });
  assert.equal((cache.models[1] as Record<string, unknown>).tool_mode, "indirect");
  assert.throws(() => lunaCatalog(cache, "missing"), /not in the Codex model cache/);
});

test("report renders numbers for a tiny run", () => {
  const cases = [mk("a", "sonnet"), mk("b", "haiku")];
  const rows = [
    row("luna", 1, "a", "ok", "sonnet", { inputTokens: 100, outputTokens: 5 }), row("haiku", 1, "a", "ok", "haiku", { usd: 0.001, apiMs: 500 }),
    row("luna", 1, "b", "transport"), row("haiku", 1, "b", "ok", "haiku", { usd: 0.003 }),
  ];
  const md = renderLunaReport(cases, rows, [1]);
  assert.match(md, /list-price equivalent reported by Claude CLI/);
  assert.match(md, /unknown \(price not verified\)/);
  assert.match(md, /stop rule .*fired: no/);
  assert.match(md, /transport failures: 1/);
  assert.match(md, /Stage 2 n recomputed/);
});
