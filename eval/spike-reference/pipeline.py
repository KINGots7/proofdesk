#!/usr/bin/env python3
"""Messenger-compression simulation + status-bar / post OCR.

compress(img, level) -> PIL image
read_statusbar(img) -> clock, battery
read_post_details(img) -> handles, time-ago tokens

Works on any folder of screenshots; nothing here depends on the synthetic generator.
"""
import io, re
import numpy as np
import cv2
import pytesseract
from PIL import Image

LEVELS = ["orig", "whatsapp", "telegram", "double"]


def _resize_long(im, long_edge):
    w, h = im.size
    m = max(w, h)
    if m <= long_edge:
        return im
    f = long_edge / m
    return im.resize((max(1, round(w * f)), max(1, round(h * f))), Image.LANCZOS)


def _jpeg(im, q):
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=q, subsampling=2)
    b.seek(0)
    return Image.open(b).convert("RGB")


def compress(im, level):
    im = im.convert("RGB")
    if level == "orig":
        return im
    if level == "whatsapp":  # long edge ~1600, JPEG q ~60-70
        return _jpeg(_resize_long(im, 1600), 65)
    if level == "telegram":  # ~1280, q ~80
        return _jpeg(_resize_long(im, 1280), 80)
    if level == "double":  # sent on WhatsApp, then forwarded through Telegram
        return compress(compress(im, "whatsapp"), "telegram")
    raise ValueError(level)


def _prep(crop_rgb, scale, mode):
    g = cv2.cvtColor(np.array(crop_rgb), cv2.COLOR_RGB2GRAY)
    g = cv2.resize(g, None, fx=scale, fy=scale, interpolation=cv2.INTER_CUBIC)
    if g.mean() < 127:  # dark mode: make text dark on light
        g = 255 - g
    if mode == "otsu":
        _, g = cv2.threshold(g, 0, 255, cv2.THRESH_BINARY + cv2.THRESH_OTSU)
    elif mode == "adp":
        g = cv2.adaptiveThreshold(g, 255, cv2.ADAPTIVE_THRESH_GAUSSIAN_C, cv2.THRESH_BINARY, 51, 15)
    # white border: tesseract reads edge-hugging text more reliably with a margin
    return cv2.copyMakeBorder(g, 40, 40, 40, 40, cv2.BORDER_CONSTANT, value=255)


PREPS = [(s, m) for s in (3, 4, 6) for m in ("otsu", "adp", "gray")]

CLOCK_SEP_RE = re.compile(r"(?<!\d)(\d{1,2})[:;.](\d{2})(?!\d)")
CLOCK_NOSEP_RE = re.compile(r"(?<!\d)(\d{3,4})(?!\d)")
PCT_RE = re.compile(r"(?<!\d)(\d{1,3})\s*%")


def _ocr(img, psm, whitelist=None):
    cfg = f"--psm {psm}"
    if whitelist:
        cfg += f" -c tessedit_char_whitelist={whitelist}"
    return pytesseract.image_to_string(img, config=cfg)


def _norm_clock(h, m):
    h, m = int(h), int(m)
    if 0 <= h <= 23 and 0 <= m <= 59:
        return f"{h}:{m:02d}"
    return None


def _clock_candidates(t):
    sep, nosep = [], []
    for h, m in CLOCK_SEP_RE.findall(t):
        c = _norm_clock(h, m)
        if c:
            sep.append(c)
    # colon lost ("7:11" -> "711"): only trust the first digit run on the line
    first = re.search(r"\d[\d:;.]*(?:\s?\d{2}(?!\d))?", t.strip())
    if first:
        tok = first.group(0)
        if not CLOCK_SEP_RE.search(tok):
            d = re.sub(r"\D", "", tok)
            if len(d) in (3, 4):
                c = _norm_clock(d[:-2], d[-2:])
                if c:
                    nosep.append(c)
    return sep, nosep


def _vote(cands):
    """Majority vote; ties broken by first seen. Returns (value, votes, total)."""
    if not cands:
        return None, 0, 0
    counts = {}
    for c in cands:
        counts[c] = counts.get(c, 0) + 1
    best = max(counts, key=lambda k: (counts[k], -cands.index(k)))
    return best, counts[best], len(cands)


def read_statusbar(im, frac=0.05):
    """Crop the top `frac` of the image and read the clock (left) and battery % (right).

    Runs several preprocessings (3 scales x otsu/adaptive/grayscale) and takes a majority vote.
    """
    w, h = im.size
    top = im.crop((0, 0, w, max(8, int(round(h * frac)))))
    left = top.crop((0, 0, int(w * 0.32), top.size[1]))
    right = top.crop((int(w * 0.62), 0, w, top.size[1]))
    sep, nosep, pcts, raw_clock, raw_batt = [], [], [], [], []
    for scale, mode in PREPS:
        t = _ocr(_prep(left, scale, mode), 7)
        raw_clock.append(t.strip())
        a, b = _clock_candidates(t)
        sep += a
        nosep += b
        t2 = _ocr(_prep(right, scale, mode), 7)
        raw_batt.append(t2.strip())
        pcts += [int(x) for x in PCT_RE.findall(t2) if int(x) <= 100]
    clock, cv, ct = _vote(sep if sep else nosep)
    battery, bv, bt = _vote(pcts)
    # A thin leading "1" is often dropped ("14%" -> "4%"). If a longer reading ends with the winner
    # and was seen at least twice, prefer the longer reading.
    if battery is not None:
        longer = [x for x in set(pcts) if x != battery and str(x).endswith(str(battery)) and pcts.count(x) >= 2]
        if longer:
            battery = max(longer, key=lambda x: pcts.count(x))
            bv = pcts.count(battery)
    return dict(clock=clock, battery=battery, clock_votes=cv, clock_total=ct, batt_votes=bv, batt_total=bt,
                raw_clock=raw_clock, raw_batt=raw_batt)


HANDLE_RE = re.compile(r"@\s*([A-Za-z0-9_.]{2,20})")
AGO_RE = re.compile(r"(?<![A-Za-z0-9])(\d{1,2})\s*([smhd])(?![A-Za-z0-9])")


def read_post_details(im):
    """OCR the app area under the status bar (top 4.5%..40%) and pull out @handles and 'time ago' tokens."""
    w, h = im.size
    band = im.crop((0, int(h * 0.045), w, int(h * 0.40)))
    texts = [_ocr(_prep(band, 2, m), 6) for m in ("otsu", "adp", "gray")]
    handles, agos = [], []
    for t in texts:
        for x in HANDLE_RE.findall(t):
            x = x.lower()
            if x not in handles:
                handles.append(x)
        for n, u in AGO_RE.findall(t):
            tok = f"{int(n)}{u}"
            if tok not in agos:
                agos.append(tok)
    return dict(handles=handles, agos=agos, text=texts[0])
