#!/usr/bin/env python3
"""Final decision rule and confusion numbers (synthetic + real).

Flag a pair as a copy if ANY of:
  1. content-area ORB inliers >= 220
  2. min(pHash, dHash) distance <= 4
  3. min(pHash, dHash) distance <= 8 AND content-area ORB inliers >= 170
  4. content-area ORB inliers >= 190 AND both OCR clocks were read and are equal
Content area = image minus top 13% (status bar + app header) and bottom 12% (nav bar).
"""
import csv, glob, json, os
from PIL import Image
from pipeline import compress, read_statusbar
from matching import features, pair_metrics


def final_rule(m, clock_a, clock_b):
    h = min(m["phash"], m["dhash"])
    ci = m["orb_cinl"]
    same_clock = bool(clock_a and clock_b and clock_a == clock_b)
    return ci >= 220 or h <= 4 or (h <= 8 and ci >= 170) or (ci >= 190 and same_clock)


def base_rule(m):
    h = min(m["phash"], m["dhash"])
    return m["orb_cinl"] >= 220 or h <= 4 or (h <= 8 and m["orb_cinl"] >= 170)


res = {}
S = json.load(open("data/synth_scores.json"))
for lv, rows in S.items():
    res[lv] = {}
    for lab in "abc":
        R = [r for r in rows if r["label"] == lab]
        # clock from OCR features
        res[lv][lab] = dict(n=len(R),
            hash8=sum(min(r["phash"], r["dhash"]) <= 8 for r in R),
            orb220=sum(r["orb_cinl"] >= 220 for r in R),
            base=sum(base_rule(r) for r in R),
            final=sum(final_rule(r, None, None) or (r["orb_cinl"] >= 190 and r["clock_same"]) for r in R))
    print("synth", lv, res[lv])

# real
H = json.load(open("data/real_honest_scores.json"))
for lv, rows in H.items():
    print("real honest", lv, "n", len(rows), "base", sum(base_rule(r) for r in rows),
          "final", sum(base_rule(r) or (r["orb_cinl"] >= 190 and r.get("clock_same")) for r in rows),
          "hash<=8", sum(min(r["phash"], r["dhash"]) <= 8 for r in rows))

ims = {os.path.basename(f)[:6]: Image.open(f).convert("RGB") for f in glob.glob("real/twitter/*.jpg")}
C = json.load(open("data/real_copies_scores.json"))
clock_cache = {}
def clk(key, im, lv):
    if (key, lv) not in clock_cache:
        clock_cache[(key, lv)] = read_statusbar(im if lv == "asis" else compress(im, lv), 0.05)["clock"]
    return clock_cache[(key, lv)]
real_copy = {}
for lv, rows in C.items():
    out = []
    for r in rows:
        cim = Image.open(glob.glob(f"real/derived/{r['copy']}.*")[0]).convert("RGB")
        ca = clk(r["src"], ims[r["src"]], lv)
        cb = clk(r["copy"], cim, lv)
        m = dict(phash=r["phash"], dhash=r["dhash"], orb_cinl=r["cinl"])
        out.append(dict(r, clock_src=ca, clock_copy=cb, base=base_rule(m), final=final_rule(m, ca, cb)))
    real_copy[lv] = out
    print("real copies", lv, "base", sum(x["base"] for x in out), "final", sum(x["final"] for x in out), "/", len(out),
          [x["copy"] for x in out if not x["final"]])
json.dump(dict(synth=res, real_copies=real_copy), open("data/final_eval.json", "w"), indent=1)
