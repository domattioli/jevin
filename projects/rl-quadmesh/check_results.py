#!/usr/bin/env python3
"""Check the rl-quadmesh result contract. No metric values are judged here.

Contract: results/<mesher>.json for each mesher, each with
{"domain": "<name>", "metrics": {...}}.

Usage: check_results.py exist|domain [--dir results] [--json out.json]
  exist   every file is there, is JSON, and has "domain" (string) and "metrics" (object)
  domain  every file names the same domain
Exit 0 = pass, 1 = fail. Prints one summary line.
"""
import argparse
import json
import os
import sys

MESHERS = ["admesh-tri", "gmsh", "paving", "rl"]


def load(d):
    out, missing, bad = {}, [], []
    for m in MESHERS:
        f = os.path.join(d, f"{m}.json")
        if not os.path.isfile(f):
            missing.append(m)
            continue
        try:
            with open(f) as fh:
                j = json.load(fh)
        except (OSError, ValueError) as e:
            bad.append(f"{m}: not JSON ({e.__class__.__name__})")
            continue
        if not isinstance(j, dict) or not isinstance(j.get("domain"), str) or not isinstance(j.get("metrics"), dict):
            bad.append(f"{m}: needs domain (string) and metrics (object)")
            continue
        out[m] = j
    return out, missing, bad


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["exist", "domain"])
    ap.add_argument("--dir", default="results")
    ap.add_argument("--json")
    a = ap.parse_args()
    found, missing, bad = load(a.dir)
    domains = sorted({j["domain"] for j in found.values()})
    if a.mode == "exist":
        ok = not missing and not bad
        msg = "all 4 result files OK" if ok else "; ".join([f"missing: {', '.join(missing)}"] * bool(missing) + bad)
    else:
        ok = len(found) == len(MESHERS) and len(domains) == 1
        msg = f"same domain: {domains[0]}" if ok else f"domains differ or files missing: {domains or 'none'}"
    summary = {"ok": ok, "missing": missing, "bad": bad, "domains": domains}
    if a.json:
        with open(a.json, "w") as fh:
            json.dump(summary, fh)
    print(msg)
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
