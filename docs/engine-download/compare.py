"""Before/after median table for the engine download change.
before = the fool-fast session's production runs on 4tfcxqrfz5 (docs/fool-fast/raw/after-times.jsonl, same profile)
after  = measure.cjs runs of the new loader. Usage: python3 compare.py <before.jsonl> <after.jsonl...>
Times: seconds after the click on "Upload and check"; "engine ready" = the first "Comparing with demo proof 1 of"
status line (the engine has loaded and the upload is fingerprinted); "from open" adds the time from opening the page
to the click (pageReadyMs, which includes the scenario's editing time)."""
import json, sys, statistics as st
from collections import defaultdict

def load(paths):
    g = defaultdict(list)
    for p in paths:
        for l in open(p):
            x = json.loads(l)
            scen = "C" if x["idleMs"] >= 150000 else "B" if x["idleMs"] >= 60000 else "A"
            g[(scen, x["sample"], x["preset"])].append(x)
    return g

def med(rs, f):
    return st.median(f(r) for r in rs)

b, a = load([sys.argv[1]]), load(sys.argv[2:])
SCEN = {"A": "A: click when ready", "B": "B: 60 s editing first", "C": "C: 150 s on the page first"}
print("| Scenario | Case | Engine ready after click: before / after (s) | Engine ready from page open: before / after (s) | First match: before / after (s) | Final verdict: before / after (s) | Runs (after) | Verdict (after) |")
print("|-|-|-|-|-|-|-|-|")
for k in sorted(set(b) | set(a)):
    rb, ra = b.get(k, []), a.get(k, [])
    def cell(rs, f):
        return f"{med(rs, f):.1f}" if rs else "-"
    eng = lambda r: r["events"].get("compare-start", 0) / 1000
    opn = lambda r: (r["pageReadyMs"] + r["events"].get("compare-start", 0)) / 1000
    fm = lambda r: r["firstMatchMs"] / 1000
    fin = lambda r: r["finalMs"] / 1000
    heads = sorted({r["headline"] for r in ra}) or ["-"]
    errs = sum(len(r["errors"]) for r in ra)
    src = sorted({r.get("engineSource", "?") for r in ra})
    print(f"| {SCEN[k[0]]} | {k[1]} {k[2]} | {cell(rb, eng)} / **{cell(ra, eng)}** | {cell(rb, opn)} / **{cell(ra, opn)}** | {cell(rb, fm)} / **{cell(ra, fm)}** | {cell(rb, fin)} / **{cell(ra, fin)}** | {len(ra)} ({', '.join(src)}) | {'; '.join(heads)}{' ERR' if errs else ''} |")
