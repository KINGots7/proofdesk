#!/usr/bin/env python3
"""Generate the synthetic ProofDesk test set.

Renders X-post-style mobile screenshots with an HTML status bar in headless
Chrome, then derives class (a) copies and class (b) re-renders.

Output:
  data/originals/*.png   images before messenger compression
  data/meta.json         per-image ground truth (clock, battery, viewer, time-ago, class, parent)
  data/pairs.csv         labelled pairs: a / b / c

Usage:
  python generate.py            # regenerate everything
"""
import io, json, os, random, shutil
from pathlib import Path
from PIL import Image, ImageDraw, ImageEnhance
from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parent
OUT = ROOT / "data" / "originals"
TPL = (ROOT / "template.html").read_text()
SEED = 20261217
rng = random.Random(SEED)

IOS = dict(platform="ios", vw=390, vh=844, dsf=3)
AND = dict(platform="android", vw=360, vh=800, dsf=3)

CARRIERS_IOS = ["MTN", "Airtel", "Glo", "9mobile"]
CARRIERS_AND = ["MTN NG", "Airtel NG", "Glo NG", "9mobile"]
NOTI_COLORS = ["#1d9bf0", "#25d366", "#f91880", "#ffad1f", "#7856ff", "#ffffff", "#ff6b00"]
AV_COLORS = ["#e0245e", "#17bf63", "#794bc4", "#f45d22", "#1da1f2", "#8899a6", "#ffad1f"]

POSTS = [
    dict(name="DeBox Official", handle="DeBox_Social", text="Builders, the new community vault is live.\nDrop your group link below and tell us what you're building this week. Best replies get featured.", media=True,
         replies=[("Tunde", "tunde_web3", "Just moved our contributor chat into DeBox. The tipping feature is smooth."), ("Amaka", "amaka_eth", "Featured groups when?")]),
    dict(name="June AI", handle="askjuneai", text="We shipped voice replies today. Ask June anything out loud and get an answer you can share as a clip.", media=False,
         replies=[("Seyi", "seyiwrites", "Tried it on my commute, surprisingly accurate with accents."), ("Kelechi", "kaycee_ai", "Does it support Pidgin?")]),
    dict(name="Bitbase", handle="Bitbase_Ex", text="Weekly market recap: BTC held the range, alt volume rotated into AI tokens. Full thread below.", media=True,
         replies=[("Chidi", "chidi_trades", "The rotation chart is the useful part."), ("Zainab", "zee_crypto", "Thanks for the clean summary")]),
    dict(name="Rialo", handle="rialo_hq", text="Testnet challenge results are out. 1,240 submissions, 38 winners. Congratulations to every builder who shipped.", media=False,
         replies=[("Femi", "femi_builds", "Proud of everyone who submitted, win or not."), ("Ngozi", "ngozi_dev", "Where can we see the winning demos?")]),
    dict(name="Stellar Nigeria", handle="stellar_ng", text="Campus workshop this Saturday in Abuja. Free entry, bring a laptop. We'll build a payment app together.", media=True,
         replies=[("Ibrahim", "ibr_codes", "Registered! See you there."), ("Bola", "bola_ux", "Will there be a recording?")]),
    dict(name="Axis Robotics", handle="AxisRobotics", text="Our community robotics challenge opens Monday. No hardware needed, simulations only. Details in the thread.", media=False,
         replies=[("Emeka", "emeka_robot", "Sim only is great for us without kits."), ("Halima", "halima_eng", "Team size limit?")]),
    dict(name="Temp3st", handle="0xTemp3st", text="Wrote a thread on how small communities grow on-chain social apps. Five lessons from three campaigns I ran this year.", media=True,
         replies=[("Dami", "dami_kol", "Lesson 3 is underrated."), ("Uche", "uche_growth", "Bookmarked for our next campaign.")]),
    dict(name="Launch Notes", handle="launchnotes", text="Reminder: good release notes answer three questions. What changed, who it affects, and what to do next.", media=False,
         replies=[("Ada", "ada_pm", "Saving this for my team."), ("Yusuf", "yusuf_docs", "The third one is always skipped.")]),
    dict(name="Onchain Radio", handle="onchainradio", text="Live space tonight at 8pm WAT: creators talk payouts, consistency and burnout. Set a reminder.", media=True,
         replies=[("Kemi", "kemi_creates", "Will the replay be posted?"), ("Musa", "musa_fm", "Adding to calendar")]),
    dict(name="Code Circle", handle="codecircle", text="Open source Sunday: pick one issue labelled good first issue and open a PR. Share your link below.", media=False,
         replies=[("Tolu", "tolu_oss", "First PR merged today!"), ("Aisha", "aisha_py", "Any Python repos to recommend?")]),
]

post_rng = {i: random.Random(SEED + 100 + i) for i in range(len(POSTS))}

FIRST = ["chinedu", "fatima", "olamide", "grace", "emeka", "hauwa", "kofi", "blessing", "samuel", "aisha", "david", "maryam", "victor", "esther", "ibrahim", "ruth", "daniel", "joy", "peter", "faith"]
AGO = ["2m", "8m", "17m", "34m", "1h", "2h", "3h", "5h", "7h", "11h", "16h", "22h"]
DATES = ["Dec 14, 2026", "Dec 15, 2026", "Dec 16, 2026"]


def svg_wifi(level):
    op = [1 if i < level else 0.3 for i in range(3)]
    return (f'<svg width="18" height="14" viewBox="0 0 18 14" fill="currentColor">'
            f'<path d="M9 13.2 6.6 10.4a3.6 3.6 0 0 1 4.8 0z" opacity="{op[0]}"/>'
            f'<path d="M9 8.3c-1.4 0-2.7.5-3.7 1.4L3.8 8.1A7.6 7.6 0 0 1 9 6.1c2 0 3.8.7 5.2 2l-1.5 1.6A5.4 5.4 0 0 0 9 8.3z" opacity="{op[1]}"/>'
            f'<path d="M9 3.2C6.4 3.2 4 4.2 2.2 5.9L.7 4.3A11.8 11.8 0 0 1 9 .9c3.2 0 6.1 1.3 8.3 3.4l-1.5 1.6A9.6 9.6 0 0 0 9 3.2z" opacity="{op[2]}"/></svg>')


def bars(level):
    hs = [5, 8, 11, 14]
    return '<span class="bars">' + "".join(
        f'<i class="{"" if i < level else "off"}" style="height:{h}px"></i>' for i, h in enumerate(hs)) + "</span>"


def render_html(s):
    ios = s["platform"] == "ios"
    dark = s["dark"]
    vals = dict(
        FONT='"DM Sans", "DejaVu Sans", sans-serif' if ios else '"Droid Sans", "DejaVu Sans", sans-serif',
        BG="#000000" if dark else "#ffffff",
        FG="#e7e9ea" if dark else "#0f1419",
        MUT="#71767b",
        LINE="#2f3336" if dark else "#eff3f4",
        SBH="54" if ios else "30",
        SBPAD="30" if ios else "14",
        SBF="17" if ios else "14",
        NI="13" if not ios else "0",
        CLOCK=s["clock"],
        ISLAND='<div class="island"></div>' if ios else "",
        HOME='<div class="home"></div>' if ios else "",
        NAVH="78" if ios else "60",
        MEDIAH=str(s.get("media_h", 210)),
    )
    if ios:
        vals["CARRIERLEFT"] = ""
        vals["NOTI"] = ""
        vals["CARRIERRIGHT"] = ""
        vals["SIGNAL"] = bars(s["signal"])
        vals["WIFI"] = svg_wifi(s["wifi"])
        vals["BATT"] = (f'<span class="batt"><span class="pct">{s["battery"]}{"%" if s["battery_pct_shown"] else ""}</span>'
                        f'<span class="baticon"><b style="width:{s["battery"]}%"></b></span></span>')
    else:
        noti = "".join(f'<span style="background:{c}"></span>' for c in s["noti"]) if s["noti"] else ""
        left_noti = s.get("clock_right", False)
        vals["NOTI"] = noti
        vals["CARRIERLEFT"] = ""
        vals["CARRIERRIGHT"] = f'<span class="carrier" style="font-size:12px">{s["carrier"]}</span>'
        vals["SIGNAL"] = bars(s["signal"])
        vals["WIFI"] = svg_wifi(s["wifi"])
        vals["BATT"] = f'<span class="batt"><span class="pct">{s["battery"]}%</span></span>'
    vals["VCOLOR"] = s["vcolor"]
    vals["VIEWER"] = s["viewer"]
    p = s["post"]
    vals.update(AVCOLOR=s["avcolor"], NAME=p["name"], HANDLE=p["handle"], AGO=s["ago"], TEXT=p["text"])
    if p["media"]:
        c1, c2 = s["media_colors"]
        vals["MEDIA"] = (f'<div class="media" style="background:linear-gradient(135deg,{c1},{c2})">'
                         f'<div style="position:absolute;left:18px;bottom:16px;color:#fff;font-weight:700;font-size:20px">{p["name"]}</div></div>')
    else:
        vals["MEDIA"] = ""
    vals.update(CLOCKTIME=s["post_time"], DATE=s["date"], VIEWS=s["views"], REPOSTS=str(s["reposts"]),
                QUOTES=str(s["quotes"]), LIKES=str(s["likes"]), BKM=str(s["bookmarks"]))
    rep = ""
    for i, (n, h, t) in enumerate(p["replies"]):
        rep += (f'<div class="reply"><span class="av" style="background:{AV_COLORS[(i + s["rep_shift"]) % len(AV_COLORS)]}"></span>'
                f'<div><div><span class="name" style="font-size:15px">{n}</span> <span class="handle" style="font-size:14px">@{h} · {s["reply_agos"][i]}</span></div>'
                f'<div class="rtext">{t}</div></div></div>')
    vals["REPLIES"] = rep
    html = TPL
    for k, v in vals.items():
        html = html.replace(f"__{k}__", v)
    return html


def rand_clock():
    h = rng.randint(1, 12)
    m = rng.randint(0, 59)
    return f"{h}:{m:02d}"


def make_state(post_idx, platform, dark):
    p = POSTS[post_idx]
    dev = IOS if platform == "ios" else AND
    s = dict(dev)
    pr = random.Random(SEED + 100 + post_idx)  # reset per screenshot: post-level fields are the same whoever screenshots the post
    s.update(
        post_idx=post_idx, post=p, dark=dark,
        clock=rand_clock(),
        battery=rng.randint(5, 100),
        battery_pct_shown=True,
        carrier=rng.choice(CARRIERS_IOS if platform == "ios" else CARRIERS_AND),
        signal=rng.randint(1, 4), wifi=rng.randint(1, 3),
        noti=rng.sample(NOTI_COLORS, rng.randint(0, 3)) if platform == "android" else [],
        viewer=rng.choice(FIRST) + rng.choice(["", "_", "."]) + rng.choice(["xo", "01", "eth", "22", "hq", "ng", "dev", "7"]) + str(rng.randint(0, 9)),
        vcolor=rng.choice(AV_COLORS), avcolor=pr.choice(AV_COLORS),
        ago=rng.choice(AGO),
        post_time=f"{pr.randint(1, 12)}:{pr.randint(0, 59):02d} {pr.choice(['AM', 'PM'])}",
        date=pr.choice(DATES),
        views=f"{pr.randint(3, 90)}.{pr.randint(0, 9)}K",
        reposts=pr.randint(10, 400), quotes=pr.randint(1, 60), likes=pr.randint(50, 3000), bookmarks=pr.randint(1, 200),
        media_colors=pr.sample(["#1d3b8b", "#6b21a8", "#0f766e", "#b45309", "#be123c", "#1e40af", "#065f46"], 2),
        rep_shift=pr.randint(0, 6),
        reply_agos=[pr.choice(AGO), pr.choice(AGO)],
    )
    return s


class Renderer:
    def __init__(self, pw):
        self.browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        self.pages = {}

    def page(self, dev):
        key = (dev["vw"], dev["vh"], dev["dsf"])
        if key not in self.pages:
            self.pages[key] = self.browser.new_page(viewport={"width": dev["vw"], "height": dev["vh"]}, device_scale_factor=dev["dsf"])
        return self.pages[key]

    def shot(self, state, path):
        pg = self.page(state)
        pg.set_content(render_html(state), wait_until="load")
        pg.screenshot(path=str(path))

    def close(self):
        self.browser.close()


# ---------------- class (a) transforms ----------------
def t_crop(im, r):
    w, h = im.size
    frac = r.uniform(0.05, 0.20)
    # crop mostly from bottom and sides, sometimes a little from the top
    top = int(h * frac * r.uniform(0.0, 0.25))
    bottom = int(h * frac) - top
    side = int(w * frac * r.uniform(0.2, 0.6))
    left = int(side * r.uniform(0.3, 0.7))
    right = side - left
    return im.crop((left, top, w - right, h - bottom)), f"crop {frac:.0%}"


def t_jpeg(im, r):
    q = r.randint(50, 85)
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=q)
    b.seek(0)
    return Image.open(b).convert("RGB"), f"jpeg q{q}"


def t_resize(im, r):
    f = r.choice([0.5, 0.6, 0.75, 1.25])
    w, h = im.size
    return im.resize((int(w * f), int(h * f)), Image.LANCZOS), f"resize x{f}"


def t_screenshot_of_screenshot(im, r):
    # The image is viewed on another phone/screen: scaled down, with a border (letterbox / viewer background)
    scale = r.uniform(0.55, 0.8)
    w, h = im.size
    small = im.resize((int(w * scale), int(h * scale)), Image.LANCZOS)
    bw = int(small.size[0] * r.uniform(0.03, 0.08))
    bh_top = int(small.size[1] * r.uniform(0.02, 0.06))
    bh_bot = int(small.size[1] * r.uniform(0.02, 0.08))
    bg = r.choice([(20, 20, 20), (240, 240, 240), (0, 0, 0)])
    canvas = Image.new("RGB", (small.size[0] + 2 * bw, small.size[1] + bh_top + bh_bot), bg)
    canvas.paste(small, (bw, bh_top))
    # re-captured at a different device resolution
    out_w = r.choice([1080, 1170, 1284])
    f = out_w / canvas.size[0]
    canvas = canvas.resize((out_w, int(canvas.size[1] * f)), Image.LANCZOS)
    return canvas, f"screenshot-of-screenshot scale {scale:.2f}"


def t_overlay(im, r):
    im = im.convert("RGB").copy()
    d = ImageDraw.Draw(im, "RGBA")
    w, h = im.size
    kind = r.choice(["circle", "arrow", "sticker"])
    if kind == "circle":  # annotation circle around part of the post
        cx, cy = r.randint(int(w * .3), int(w * .8)), r.randint(int(h * .3), int(h * .6))
        rr = int(w * r.uniform(0.12, 0.2))
        d.ellipse((cx - rr, cy - rr // 2, cx + rr, cy + rr // 2), outline=(255, 40, 40, 230), width=max(4, w // 150))
    elif kind == "arrow":
        x1, y1 = int(w * .8), int(h * .55)
        x2, y2 = int(w * .55), int(h * .42)
        d.line((x1, y1, x2, y2), fill=(255, 200, 0, 235), width=max(6, w // 120))
        d.polygon([(x2, y2), (x2 + 40, y2 + 5), (x2 + 10, y2 + 40)], fill=(255, 200, 0, 235))
    else:  # small sticker / emoji-like blob
        cx, cy = r.randint(int(w * .6), int(w * .85)), r.randint(int(h * .6), int(h * .8))
        rr = int(w * 0.06)
        d.ellipse((cx - rr, cy - rr, cx + rr, cy + rr), fill=(255, 210, 60, 240))
        d.ellipse((cx - rr // 2, cy - rr // 3, cx - rr // 4, cy), fill=(60, 40, 0, 255))
        d.ellipse((cx + rr // 4, cy - rr // 3, cx + rr // 2, cy), fill=(60, 40, 0, 255))
    return im, f"overlay {kind}"


TRANSFORMS = [t_crop, t_jpeg, t_resize, t_screenshot_of_screenshot, t_overlay]


def class_b_variant(s, r):
    """Same screen details (clock, battery, carrier, icons, viewer, time-ago) but re-rendered with slight differences."""
    v = dict(s)
    kind = r.choice(["brightness_theme_same", "counts_tick", "reply_ago_tick", "media_shift"])
    if kind == "brightness_theme_same":
        v["likes"] = s["likes"] + 1
        kind = "counts_tick+1"
    if kind == "counts_tick":  # engagement numbers moved on between captures
        v["likes"] = s["likes"] + r.randint(1, 9)
        v["views"] = s["views"]
    elif kind == "reply_ago_tick":
        v["reply_agos"] = [a if a.endswith("h") else f"{min(59, int(a[:-1]) + r.randint(1, 3))}m" for a in s["reply_agos"]]
    elif kind == "media_shift":
        v["media_h"] = 210 + r.choice([-6, -3, 3, 6])
    # brightness_theme_same: identical render; the difference comes from compression later
    return v, kind


def main():
    if OUT.exists():
        shutil.rmtree(OUT)
    OUT.mkdir(parents=True)
    meta = {}
    pairs = []
    with sync_playwright() as pw:
        R = Renderer(pw)
        bases = []
        # 10 posts x 4 viewers = 40 honest base screenshots
        for pi in range(len(POSTS)):
            for vi in range(4):
                platform = "ios" if (pi + vi) % 2 == 0 else "android"
                dark = ((pi * 4 + vi) // 2) % 2 == 0
                s = make_state(pi, platform, dark)
                # honest viewers of the same post must differ in clock, battery, viewer and time-ago
                while any(b["post_idx"] == pi and (b["clock"] == s["clock"] or b["battery"] == s["battery"] or b["viewer"] == s["viewer"] or b["ago"] == s["ago"]) for _, b in bases):
                    s = make_state(pi, platform, dark)
                name = f"base_p{pi:02d}_v{vi}"
                R.shot(s, OUT / f"{name}.png")
                meta[name] = dict(kind="base", cls="base", post=pi, platform=platform, dark=dark, clock=s["clock"],
                                  battery=s["battery"], carrier=s["carrier"], viewer=s["viewer"], ago=s["ago"],
                                  handle=s["post"]["handle"], state=serializable(s))
                bases.append((name, s))
        # class (c): honest pairs = different viewers of the same post (same platform so layout matches; different status bar & viewer)
        for pi in range(len(POSTS)):
            names = [n for n, s in bases if s["post_idx"] == pi]
            for i in range(len(names)):
                for j in range(i + 1, len(names)):
                    pairs.append(dict(a=names[i], b=names[j], label="c"))
        # class (a): copies of 40 bases, each with one transform (8 per transform type)
        order = list(range(len(bases)))
        rng.shuffle(order)
        for k, bi in enumerate(order):
            name, s = bases[bi]
            fn = TRANSFORMS[k % len(TRANSFORMS)]
            im = Image.open(OUT / f"{name}.png").convert("RGB")
            out, desc = fn(im, rng)
            cname = f"copyA_{name}"
            out.save(OUT / f"{cname}.png")
            meta[cname] = dict(kind="copy_a", cls="a", parent=name, transform=desc, post=s["post_idx"], platform=s["platform"],
                               dark=s["dark"], clock=s["clock"], battery=s["battery"], viewer=s["viewer"], ago=s["ago"],
                               handle=s["post"]["handle"])
            pairs.append(dict(a=name, b=cname, label="a"))
        # class (b): re-render 30 bases with the same status bar and details, slight differences
        chosen = rng.sample(range(len(bases)), 30)
        for bi in chosen:
            name, s = bases[bi]
            v, kind = class_b_variant(s, rng)
            bname = f"copyB_{name}"
            R.shot(v, OUT / f"{bname}.png")
            meta[bname] = dict(kind="copy_b", cls="b", parent=name, transform=f"re-render ({kind})", post=s["post_idx"],
                               platform=s["platform"], dark=s["dark"], clock=s["clock"], battery=s["battery"],
                               viewer=s["viewer"], ago=s["ago"], handle=s["post"]["handle"])
            pairs.append(dict(a=name, b=bname, label="b"))
        R.close()

    (ROOT / "data" / "meta.json").write_text(json.dumps(meta, indent=1))
    with open(ROOT / "data" / "pairs.csv", "w") as f:
        f.write("a,b,label\n")
        for p in pairs:
            f.write(f"{p['a']},{p['b']},{p['label']}\n")
    from collections import Counter
    print("images:", len(meta), Counter(m["kind"] for m in meta.values()))
    print("pairs:", Counter(p["label"] for p in pairs))


def serializable(s):
    return {k: v for k, v in s.items() if k != "post"} | {"post_idx": s["post_idx"]}


if __name__ == "__main__":
    main()
