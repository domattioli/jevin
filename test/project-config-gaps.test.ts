import { test } from "node:test";
import assert from "node:assert/strict";
import { ConfigError, validateProject } from "../src/project/schema.ts";

const check = (more: object = {}) => ({ id: "a", run: "true", pass: { exit: 0 }, ...more });
const gate = (more: object = {}) => ({ id: "g", question: "Does it keep every claim?", flip: "Does it drop a claim?", state: { text: "x" }, ...more });
const config = (more: object = {}) => ({ name: "demo", workdir: ".", checks: [check()], gates: [gate()], budget: { maxSeconds: 60, maxUsd: 0.01 }, ...more });

/** All problems the validator reports, or "" when it accepts the config. */
function problems(raw: unknown): string {
  try {
    validateProject(raw);
    return "";
  } catch (e) {
    assert.ok(e instanceof ConfigError);
    return e.problems.join("\n");
  }
}

test("config: values that would switch a limit or an off switch around are refused", () => {
  const cases: [object, RegExp][] = [
    [{ checks: [check({ enabled: "false" })] }, /checks\[0\]\.enabled must be true or false/],
    [{ gates: [gate({ enabled: "false" })] }, /gates\[0\]\.enabled must be true or false/],
    [{ gates: [gate({ maxChars: -1 })] }, /maxChars must be a whole number/],
    [{ gates: [gate({ maxChars: "9" })] }, /maxChars must be a whole number/],
    [{ budget: JSON.parse('{"maxSeconds": 1e999, "maxUsd": 0}') }, /maxSeconds must be a positive number/],
    [{ checks: [check({ timeoutSec: NaN })] }, /timeoutSec must be a positive number/],
    [{ plot: { title: 5 } }, /plot\.title must be text/],
  ];
  for (const [more, want] of cases) assert.match(problems(config(more)), want);
});

test("config: typos inside score, state and criteria are refused", () => {
  const cases: [object, RegExp][] = [
    [{ checks: [check({ score: { from: "stdout-regex", regex: "(\\d+)", flags: "i" } })] }, /score\.flags is not a known key/],
    [{ gates: [gate({ state: { x: { check: "a", strem: "stderr" } } })] }, /state\.x\.strem is not a known key/],
    [{ gates: [gate({ state: { x: { file: "f", check: "a" } } })] }, /state\.x\.check is not a known key/],
    [{ gates: [gate({ controls: [{ id: "c", expect: "no", state: { text: { check: "a", strem: "stderr" } } }] })] }, /controls\[0\]\.state\.text\.strem is not a known key/],
    [{ gates: [gate({ criteria: "every claim" })] }, /criteria must be an object/],
    [{ gates: [gate({ flipCriteria: { yes: "a claim is gone" } })] }, /flipCriteria\.yes is not a known key/],
  ];
  for (const [more, want] of cases) assert.match(problems(config(more)), want);
});

test("config: a gate that runs cannot use a check that is off", () => {
  const checks = [check({ enabled: false })];
  assert.match(problems(config({ checks, gates: [gate({ needs: ["a"] })] })), /needs names check "a", which is not enabled/);
  assert.match(problems(config({ checks, gates: [gate({ state: { x: { check: "a" } } })] })), /state\.x names check "a", which is not enabled/);
  // Both off is fine: rl-quadmesh ships this way.
  assert.equal(problems(config({ checks, gates: [gate({ needs: ["a"], enabled: false })] })), "");
  // Every valid form still passes.
  const full = gate({ enabled: true, maxChars: 1, criteria: { true: "t", false: "f" }, flipCriteria: { true: "t" }, needs: ["a"], state: { x: { check: "a", stream: "stderr" }, y: { file: "f" } } });
  assert.equal(problems(config({ checks: [check({ enabled: true, score: { from: "json-file", file: "f", path: "p" } })], gates: [full], plot: { title: "T", baseline: "first" } })), "");
});
