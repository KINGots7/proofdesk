"""Diff two capture.cjs outputs: every field except timing must be identical. Usage: python3 diff30.py before.json after.json"""
import json, sys
a, b = (json.load(open(p)) for p in sys.argv[1:3])
FIELDS = ["badge", "headline", "strongest", "areas", "alsoMatched", "text"]
same = 0
assert sorted(a) == sorted(b) and len(a) == 30, (len(a), len(b))
for k in sorted(a):
    diff = [f for f in FIELDS if a[k][f] != b[k][f]]
    errs = a[k]["errors"] + b[k]["errors"]
    if not diff and not errs:
        same += 1
        print(f"{k}: identical | {a[k]['badge']} | {a[k]['areas'][0] if a[k]['areas'] else '-'} | text {len(a[k]['text'])} chars")
    else:
        print(f"{k}: DIFFERENT {diff} errors={errs}")
print(f"{same}/{len(a)} identical (fields: {', '.join(FIELDS)}; 'text' = the whole result panel with details opened, timing and upload time masked)")
sys.exit(0 if same == len(a) else 1)
