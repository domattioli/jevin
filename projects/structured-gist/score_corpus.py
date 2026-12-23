#!/usr/bin/env python3
"""Score every corpus source against two stored renderings with structured-gist's own scorer.

Run from the structured-gist repo root. Writes one JSON summary. Exit 0 when every score ran.
Deterministic: no model calls. jevin's checks read numbers from the JSON; code decides pass/fail.
"""
import argparse
import json
import pathlib
import statistics
import subprocess
import sys
import tempfile

SKILL = pathlib.Path("skills/structured-gist")


def score(source: pathlib.Path, outline: pathlib.Path) -> dict:
    with tempfile.TemporaryDirectory() as tmp:
        out = pathlib.Path(tmp) / "s.json"
        subprocess.run(
            [sys.executable, str(SKILL / "benchmarks/score_outline.py"), "--source", str(source),
             "--outline", f"x={outline}", "--json", str(out), "--quiet"],
            check=True, capture_output=True, text=True,
        )
        rec = json.loads(out.read_text())["records"][0]
    comp = rec["composite"]
    ret = rec["axes"]["retention"]
    return {
        "composite": comp.get("value") if comp.get("status") == "SCORED" else None,
        "retention": ret.get("value") if ret.get("status") == "SCORED" else None,
    }


def mean(xs):
    xs = [x for x in xs if x is not None]
    return round(statistics.fmean(xs), 4) if xs else None


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--rendering", default="kg", help="rendering label to score (file <label>.md)")
    ap.add_argument("--compare", default="direct", help="second rendering label, for the difference")
    ap.add_argument("--json", required=True)
    a = ap.parse_args()
    rows, gaps = [], []
    for src in sorted((SKILL / "benchmarks/corpus/sources").glob("*.md")):
        d = SKILL / "benchmarks/renderings" / src.stem
        main_f, cmp_f = d / f"{a.rendering}.md", d / f"{a.compare}.md"
        if not (main_f.exists() and cmp_f.exists()):
            gaps.append(f"{src.stem}: no {' or '.join(f.name for f in (main_f, cmp_f) if not f.exists())}")
            continue
        m, c = score(src, main_f), score(src, cmp_f)
        rows.append({"source": src.stem, a.rendering: m, a.compare: c})
        gaps += [f"{src.stem}: {k} of {name} was not scored" for name, r in ((a.rendering, m), (a.compare, c)) for k, v in r.items() if v is None]
    comp_main = [r[a.rendering]["composite"] for r in rows]
    comp_cmp = [r[a.compare]["composite"] for r in rows]
    summary = {
        "n": len(rows),
        "rendering": a.rendering,
        "compare": a.compare,
        "mean_composite": mean(comp_main),
        "min_composite": min((x for x in comp_main if x is not None), default=None),
        "mean_retention": mean([r[a.rendering]["retention"] for r in rows]),
        "mean_composite_compare": mean(comp_cmp),
        "wins": sum(1 for x, y in zip(comp_main, comp_cmp) if x is not None and y is not None and x > y),
        "gaps": gaps,
        "rows": rows,
    }
    # Only sources with both scores, or the margin would compare different sources.
    pairs = [(x, y) for x, y in zip(comp_main, comp_cmp) if x is not None and y is not None]
    if pairs:
        summary["margin"] = round(mean([x for x, _ in pairs]) - mean([y for _, y in pairs]), 4)
    pathlib.Path(a.json).write_text(json.dumps(summary, indent=2))
    print(json.dumps({k: v for k, v in summary.items() if k != "rows"}))
    for g in gaps:
        print(g, file=sys.stderr)
    return 0 if rows and not gaps else 1


if __name__ == "__main__":
    sys.exit(main())
