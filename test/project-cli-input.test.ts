import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "./helpers.ts";
import { projectMain } from "../src/cli/project.ts";

// No key in this process, so no code path here can reach Jev.
delete process.env.TYPESAFE_API_KEY;
delete process.env.JEVIN_BUDGET_USD;

const GATE = { id: "g", question: "Does the text greet the reader?", flip: "Does the text leave the reader without a greeting?", state: { text: "hello" }, needs: ["ok"] };
const OK = { id: "ok", run: "true", pass: { exit: 0 } };

async function run(cfg: { checks: unknown[]; gates: unknown[] }, argv: string[]): Promise<{ code: number; out: string }> {
  const dir = tmpdir();
  const file = path.join(dir, "jevin.project.json");
  fs.writeFileSync(file, JSON.stringify({ name: "demo", workdir: ".", budget: { maxSeconds: 60, maxUsd: 0.01 }, ...cfg }));
  const lines: string[] = [];
  const code = await projectMain([argv[0], file, ...argv.slice(1)], { cwd: dir, log: (s) => lines.push(s) });
  return { code, out: lines.join("\n") };
}

test("project cli: a spend cap that is not a number of zero or more is an error, never 'no cap'", async () => {
  for (const bad of ["abc", "", " ", "NaN", "Infinity", "5 USD"]) {
    const r = await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "jev", `--cap-usd=${bad}`]);
    assert.equal(r.code, 2, `cap "${bad}": ${r.out}`);
    assert.match(r.out, /--cap-usd must be a number of US dollars, zero or more/);
  }
  assert.equal((await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "jev", "--cap-usd=-1"])).code, 2);
  process.env.JEVIN_BUDGET_USD = "ten";
  try {
    const r = await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "jev"]);
    assert.equal(r.code, 2);
    assert.match(r.out, /JEVIN_BUDGET_USD must be a number/);
  } finally {
    delete process.env.JEVIN_BUDGET_USD;
  }
  // Good values still work, and nothing passes $10.
  assert.match((await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "jev", "--cap-usd", "0.5"])).out, /of \$0\.5$/m);
  assert.match((await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "jev", "--cap-usd", "99"])).out, /of \$10$/m);
});

test("project cli: a typo in --judge is an error, it does not turn the gates off", async () => {
  const r = await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "Jev"]);
  assert.equal(r.code, 2);
  assert.match(r.out, /--judge must be jev or none \(got "Jev"\)/);
  assert.equal((await run({ checks: [OK], gates: [GATE] }, ["run", "--judge", "none"])).code, 0);
});

test("project cli: a run that tested nothing does not exit 0", async () => {
  const empty = await run({ checks: [], gates: [GATE].map((g) => ({ ...g, needs: [] })) }, ["run", "--judge", "none"]);
  assert.equal(empty.code, 1);
  assert.match(empty.out, /nothing was tested/);
  assert.equal((await run({ checks: [{ ...OK, enabled: false }], gates: [] }, ["run"])).code, 1);
});

test("project cli: gates with the judge off is an error, even when the needed checks pass", async () => {
  const r = await run({ checks: [OK], gates: [GATE] }, ["gates"]);
  assert.equal(r.code, 2);
  assert.match(r.out, /gates needs the judge/);
});

test("patterns demo: bad cap, unknown pattern and failed Jev calls do not exit 0", () => {
  const demo = (args: string[], env: Record<string, string> = {}) =>
    spawnSync(process.execPath, ["--experimental-strip-types", "--no-warnings", path.join(import.meta.dirname, "..", "scripts", "patterns-demo.ts"), ...args], {
      cwd: tmpdir(),
      encoding: "utf8",
      env: { PATH: process.env.PATH, ...env },
    });
  const cap = demo(["route"], { JEVIN_BUDGET_USD: "ten" });
  assert.equal(cap.status, 2);
  assert.match(cap.stderr, /JEVIN_BUDGET_USD must be a number/);
  const typo = demo(["rout"]);
  assert.equal(typo.status, 2);
  assert.match(typo.stderr, /unknown pattern "rout"/);
  // No key: every call fails before the network. "sg" is the folder, "route" is the pattern.
  const noKey = demo(["--sg", "sg", "route"]);
  assert.match(noKey.stdout, /## Routing/);
  assert.match(noKey.stdout, /ERROR: no Jev answer for 11 item\(s\)/);
  assert.equal(noKey.status, 1);
});
