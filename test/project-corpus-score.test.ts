import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { tmpdir } from "./helpers.ts";

const SCRIPT = path.join(import.meta.dirname, "..", "projects", "structured-gist", "score_corpus.py");
/** Stands in for structured-gist's scorer: the outline file holds the score, or "none". */
const SCORER = `import argparse, json, pathlib
p = argparse.ArgumentParser()
for f in ("--source", "--outline", "--json"): p.add_argument(f)
p.add_argument("--quiet", action="store_true")
a = p.parse_args()
t = pathlib.Path(a.outline.split("=", 1)[1]).read_text().strip()
s = {"status": "UNSCORED"} if t == "none" else {"status": "SCORED", "value": float(t)}
pathlib.Path(a.json).write_text(json.dumps({"records": [{"composite": s, "axes": {"retention": s}}]}))
`;

/** Score a small corpus: source name to its kg and direct outlines. */
function score(corpus: Record<string, { kg?: string; direct?: string }>) {
  const dir = tmpdir();
  const bench = path.join(dir, "skills", "structured-gist", "benchmarks");
  fs.mkdirSync(path.join(bench, "corpus", "sources"), { recursive: true });
  fs.writeFileSync(path.join(bench, "score_outline.py"), SCORER);
  for (const [name, outlines] of Object.entries(corpus)) {
    fs.writeFileSync(path.join(bench, "corpus", "sources", `${name}.md`), "source");
    fs.mkdirSync(path.join(bench, "renderings", name), { recursive: true });
    for (const [label, text] of Object.entries(outlines)) fs.writeFileSync(path.join(bench, "renderings", name, `${label}.md`), text);
  }
  const r = spawnSync("python3", [SCRIPT, "--json", "out.json"], { cwd: dir, encoding: "utf8" });
  return { code: r.status, stderr: r.stderr, json: JSON.parse(fs.readFileSync(path.join(dir, "out.json"), "utf8")) };
}

test("corpus score: exit 0 only when every source has both scores", () => {
  const all = score({ a: { kg: "0.8", direct: "0.5" }, b: { kg: "0.6", direct: "0.5" } });
  assert.deepEqual([all.code, all.json.n, all.json.margin, all.json.wins], [0, 2, 0.2, 2]);
  const missing = score({ a: { kg: "0.8", direct: "0.5" }, b: { direct: "0.5" } });
  assert.equal(missing.code, 1);
  assert.match(missing.stderr, /b: no kg\.md/);
  const unscored = score({ a: { kg: "0.8", direct: "0.5" }, b: { kg: "none", direct: "0.5" } });
  assert.equal(unscored.code, 1);
  assert.match(unscored.stderr, /b: composite of kg was not scored/);
});

test("corpus score: the margin compares the same sources", () => {
  // kg loses on the one source that both have. Means over different sources would say that it wins.
  const r = score({ a: { kg: "0.4", direct: "0.5" }, b: { kg: "0.9", direct: "none" }, c: { kg: "none", direct: "0.1" } });
  assert.equal(r.json.margin, -0.1);
});
