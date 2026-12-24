M=$1; T=$(mktemp -d); B=$T/skills/structured-gist/benchmarks; mkdir -p $B/corpus/sources
cat > $B/score_outline.py <<'P'
import argparse, json, pathlib
p = argparse.ArgumentParser()
for f in ("--source", "--outline", "--json"): p.add_argument(f)
p.add_argument("--quiet", action="store_true")
a = p.parse_args()
t = pathlib.Path(a.outline.split("=", 1)[1]).read_text().strip()
s = {"status": "UNSCORED"} if t == "none" else {"status": "SCORED", "value": float(t)}
pathlib.Path(a.json).write_text(json.dumps({"records": [{"composite": s, "axes": {"retention": s}}]}))
P
for i in 1 2 3; do echo s > $B/corpus/sources/s$i.md; mkdir -p $B/renderings/s$i; echo 0.8 > $B/renderings/s$i/kg.md; echo 0.5 > $B/renderings/s$i/direct.md; done
[ "$2" = gap ] && rm $B/renderings/s3/kg.md
cd $T; env -u TYPESAFE_API_KEY node $M/bin/jevin.js project run $M/projects/structured-gist/jevin.project.json --workdir $T --judge none --state-dir $T/s 2>&1 | grep -E "corpus|kg-|passes|nothing|run-smoke"
rm -rf $T
