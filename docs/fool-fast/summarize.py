"""Median table from measure.cjs .jsonl files. Usage: python3 summarize.py <files...>"""
import json, sys, statistics as st
from collections import defaultdict
g = defaultdict(list)
for p in sys.argv[1:]:
    for l in open(p):
        x = json.loads(l)
        g[(x["label"], x["preset"], x["sample"])].append(x)
print("| Code | Scenario | Case | Runs | First match shown (median, s) | Final verdict (median, s) | Engine ready after click (median, s) | Runs (first / final, s) | Result |")
print("|-|-|-|-|-|-|-|-|-|")
for (label, preset, sample), rs in sorted(g.items()):
    f = [r["firstMatchMs"] / 1000 for r in rs]; F = [r["finalMs"] / 1000 for r in rs]
    e = [r["events"].get("compare-start", 0) / 1000 for r in rs]
    code, scen = ("before" if label.startswith("before") else "after"), ("C: engine loaded first (150 s on the page)" if rs[0].get("idleMs", 1000) >= 150000 else "B: 60 s editing first" if rs[0].get("idleMs", 1000) >= 60000 else "A: click when ready")
    runs = ", ".join(f"{a:.1f}/{b:.1f}" for a, b in zip(f, F))
    heads = sorted({r["headline"] for r in rs}); errs = sum(len(r["errors"]) for r in rs)
    print(f"| {code} | {scen} | {sample} {preset} | {len(rs)} | {st.median(f):.1f} | {st.median(F):.1f} | {st.median(e):.1f} | {runs} | {'; '.join(heads)}{' ERR' if errs else ''} |")
