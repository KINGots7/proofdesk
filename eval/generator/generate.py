#!/usr/bin/env python3
"""Generate the ProofDesk synthetic proof dataset (100 fake X-post screenshots with known copies).

Adapted from eval/spike-reference/generate.py. Everything shown is obviously fake demo data
(FAKEX app, demo_viewer_NN viewers, fake project names, sample_user replies).

Composition (fixed seed, deterministic):
  40 originals  10 posts x 4 viewers. Each viewer is a persona (username, avatar, device iOS/Android,
                carrier, theme); each screenshot has its own clock, battery, signal, scroll offset,
                time since posting (so engagement counts and "ago" differ), reply order and feed item above.
  35 copyA      "same image": crop, JPEG re-save, resize, WhatsApp/Telegram-style recompression,
                small screenshot-of-screenshot border, and combinations, applied to the original file.
  25 copyB      "same screen details": re-rendered from the same state (same clock, viewer, scroll),
                with a small difference: notification badge, scroll by a few px, engagement counts,
                or a different device scale.

Output: eval/synthetic/images/*.jpg (JPEG q90) and eval/synthetic/labels.json.

Usage (Playwright + Pillow; Chrome at /usr/bin/google-chrome):
  /workspace/proofdesk-spike/.venv/bin/python eval/generator/generate.py
  /workspace/proofdesk-spike/.venv/bin/python eval/generator/generate.py --samepost   # Phase 1 same-post test set
  /workspace/proofdesk-spike/.venv/bin/python eval/generator/generate.py --samepost2  # Phase 1.5 fresh same-post test set

--samepost writes eval/samepost/ instead (see main_samepost): the hardest honest case, many people screenshotting
the SAME post on similar phones at about the same time, with a few copies mixed in. It never touches eval/synthetic.
"""
import hashlib
import sys
import io
import json
import random
import shutil
from pathlib import Path

from PIL import Image
from playwright.sync_api import sync_playwright

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
OUT_DIR = REPO / "eval" / "synthetic"
IMG_DIR = OUT_DIR / "images"
TPL = (HERE / "template.html").read_text()
SEED = 20261217
JPEG_Q = 90
DSF = 2  # device scale factor for originals

DEVICES = {
    "ios": dict(platform="ios", vw=390, vh=844),
    "android": dict(platform="android", vw=360, vh=800),
    "android-l": dict(platform="android", vw=412, vh=915),
}
CARRIERS = ["FakeTel", "DemoMobile", "TestNet 4G", "Sample Cell"]
NOTI_COLORS = ["#1d9bf0", "#25d366", "#f91880", "#ffad1f", "#7856ff", "#ff6b00"]
AV_COLORS = ["#e0245e", "#17bf63", "#794bc4", "#f45d22", "#1da1f2", "#8899a6", "#ffad1f", "#0f766e"]

# 10 fake posts. Text says outright that it is demo content.
POSTS = [
    dict(name="Fakechain Labs", handle="fakechain_demo", media=True,
         text="[DEMO POST] The Fakechain test vault is live.\nReply with a sample group link and tell us what you are pretending to build this week."),
    dict(name="Example DAO", handle="example_dao_test", media=False,
         text="[DEMO POST] Example DAO proposal #000 passed in this made-up vote. Thanks to every imaginary member who took part."),
    dict(name="Placeholder Swap", handle="placeholder_swap", media=True,
         text="[DEMO POST] Weekly placeholder recap: volume went up, then sideways, then up again. None of these numbers are real."),
    dict(name="Mock Protocol", handle="mock_protocol_xyz", media=False,
         text="[DEMO POST] Mock testnet challenge results: 1,234 pretend submissions and 56 pretend winners. Congrats to all the test builders!"),
    dict(name="Sample Network", handle="sample_net_demo", media=True,
         text="[DEMO POST] Sample Network workshop this Saturday in Testville. Bring a laptop, we will build a fake payment app together."),
    dict(name="Dummy Robotics", handle="dummy_robotics", media=False,
         text="[DEMO POST] The Dummy Robotics sim challenge opens Monday. No hardware needed, no robots harmed, nothing here is real."),
    dict(name="Lorem Finance", handle="lorem_ipsum_fi", media=True,
         text="[DEMO POST] Lorem ipsum dolor sit amet: five lessons from three imaginary campaigns we ran this year. Thread below."),
    dict(name="Test Notes", handle="test_notes_demo", media=False,
         text="[DEMO POST] Reminder: good test notes answer three questions. What changed, who it affects, and what to do next."),
    dict(name="Fictional Radio", handle="fictional_radio", media=True,
         text="[DEMO POST] Live space tonight at 8pm in a fictional time zone: demo creators talk payouts and burnout. Set a reminder."),
    dict(name="Pretend Code Club", handle="pretend_codeclub", media=False,
         text="[DEMO POST] Open source Sunday (pretend edition): pick one issue labelled good-first-issue and open a sample PR."),
]

REPLIES_PER_POST = 8
_OPEN = ["Sample reply:", "Test comment:", "Demo question:", "Placeholder:", "Fake reply:", "Example:", "Mock reply:",
         "Test reply:", "Pretend comment:", "Dummy reply:", "Lorem reply:", "Not a real reply:"]
_BODY = ["this is great, joining now", "looks good to me", "is there a recording", "count me in for next week",
         "bookmarked for later", "where do I sign up", "first time seeing this", "my imaginary team is in",
         "can we get the slides", "how many spots are left", "shared with my test group", "what time zone is that",
         "the demo link works for me", "sending this to my mock DAO", "any rewards for this", "is this on mainnet"]
_TAIL = ["", "!", " 🙌", " (demo)", " lol", " 🔥", "?", " — test", " 👀", " thanks!"]


def post_replies(post_idx):
    """Each post has its own replies and reply authors (as on a real feed). Own RNG, so the main stream is unchanged."""
    r = random.Random(SEED + 500 + post_idx)
    out = []
    for k in range(REPLIES_PER_POST):
        num = r.randint(10, 999)
        out.append((f"Sample User {num}", f"sample_user_{num}", f"{r.choice(_OPEN)} {r.choice(_BODY)}{r.choice(_TAIL)}"))
    return out


# Phase 1.5 fresh same-post test set: 5 NEW fake posts (indices 10-14), never used by the main set, the Phase 1 same-post
# set, tuning or the reviewer's prototype. Appended in a separate list so main() (which loops over POSTS) is unchanged.
NEW_POSTS = [
    dict(name="Imaginary Bridge", handle="imaginary_bridge", media=False,
         text="[DEMO POST] Imaginary Bridge test week: move pretend tokens between two made-up chains and tell us what broke."),
    dict(name="Specimen Wallet", handle="specimen_wallet", media=True,
         text="[DEMO POST] Specimen Wallet 0.0.1 is out for testing. New: a fake address book and a dark mode nobody asked for."),
    dict(name="Stand-in Games", handle="standin_games_demo", media=False,
         text="[DEMO POST] Stand-in Games tournament sign-ups close Friday. Prizes are imaginary, bragging rights are real."),
    dict(name="Draft Oracle", handle="draft_oracle_xyz", media=True,
         text="[DEMO POST] Draft Oracle price feed demo: 12 sample feeds, 3 test networks, 0 real prices. Questions below."),
    dict(name="Mockup Guild", handle="mockup_guild", media=False,
         text="[DEMO POST] Mockup Guild AMA tomorrow: ask our fictional core team anything about the pretend roadmap."),
]
# Phase 1.6 new same-post test set: 5 more NEW fake posts (indices 15-19), never rendered before (not in eval/synthetic,
# eval/samepost, eval/samepost2, the demo set or the reviewer's prototype runs). Appended after NEW_POSTS so every
# earlier post index (and its replies, own RNG per index) is unchanged.
NEW_POSTS_16 = [
    dict(name="Placeholder DAO", handle="placeholder_dao", media=True,
         text="[DEMO POST] Placeholder DAO vote #7 is open: should the pretend treasury buy more imaginary snacks? Vote below."),
    dict(name="Testnet Kitchen", handle="testnet_kitchen", media=False,
         text="[DEMO POST] Testnet Kitchen cook-off: bake a fake smart contract in 30 minutes. Judges are sample accounts."),
    dict(name="Ghost Ledger", handle="ghost_ledger_demo", media=False,
         text="[DEMO POST] Ghost Ledger explorer beta: search 4 made-up blocks and 0 real transactions. Feedback welcome."),
    dict(name="Fauxswap", handle="fauxswap_xyz", media=True,
         text="[DEMO POST] Fauxswap pools reopen at noon. Swap pretend coins, earn pretend points, report real bugs."),
    dict(name="Sandbox Quest", handle="sandbox_quest", media=False,
         text="[DEMO POST] Sandbox Quest season 2 map is live. Find the three hidden test chests and post a screenshot."),
]
# Phase 3C crop test set (pre-registered in docs/phase3c-pass-marks.md before it was generated): 5 more NEW fake posts
# (indices 20-24), all with a LARGE BLURRY image (the case that hid the real phone crop: matches only above and below it).
NEW_POSTS_3C = [
    dict(name="Blurcam Labs", handle="blurcam_labs", media=True,
         text="[DEMO POST] Blurcam Labs sneak peek: our pretend camera module, photographed badly on purpose. Thoughts?"),
    dict(name="Fogchain", handle="fogchain_demo", media=True,
         text="[DEMO POST] Fogchain mainnet (fake) launches when the fog lifts. Here is the very official teaser photo."),
    dict(name="Soft Focus DAO", handle="softfocus_dao", media=True,
         text="[DEMO POST] Soft Focus DAO meetup recap: 12 sample members, 1 out-of-focus group photo, 0 real tokens."),
    dict(name="Mistnet", handle="mistnet_xyz", media=True,
         text="[DEMO POST] Mistnet testnet faucet is back. Screenshot this post with the banner to join the fake raffle."),
    dict(name="Haze Wallet", handle="haze_wallet", media=True,
         text="[DEMO POST] Haze Wallet v0.0.1 (pretend) adds dark mode and a blurry mascot. Retweet to vote for the name."),
]
# Phase 3D gated crop set (pre-registered in docs/phase3d-pass-marks.md before it was generated): 5 more NEW fake posts
# (indices 25-29), never rendered before, all with a LARGE BLURRY image, like the Phase 3C crop set.
NEW_POSTS_3D = [
    dict(name="Smudge Protocol", handle="smudge_protocol", media=True,
         text="[DEMO POST] Smudge Protocol v0 (pretend) is live on a made-up testnet. The launch photo came out smudged."),
    dict(name="Lowres Labs", handle="lowres_labs_demo", media=True,
         text="[DEMO POST] Lowres Labs hackathon (fictional) starts Monday. Teaser image below, resolution not included."),
    dict(name="Murkswap", handle="murkswap_xyz", media=True,
         text="[DEMO POST] Murkswap pools are open for testing. Swap sample coins, earn sample points, report real bugs."),
    dict(name="Dimlight DAO", handle="dimlight_dao", media=True,
         text="[DEMO POST] Dimlight DAO proposal #3: buy the pretend community a better camera. Vote with demo tokens."),
    dict(name="Grainy Wallet", handle="grainy_wallet", media=True,
         text="[DEMO POST] Grainy Wallet 0.0.2 (not real) adds a fake portfolio chart. Screenshot the post to enter the raffle."),
]
ALL_POSTS = POSTS + NEW_POSTS + NEW_POSTS_16 + NEW_POSTS_3C + NEW_POSTS_3D
POST_REPLIES = [post_replies(i) for i in range(len(ALL_POSTS))]

FILLERS = [
    ("Demo Weather Bot", "demo_weather", "Fake forecast for Testville: sunny with a chance of sample data."),
    ("Sample News", "sample_news_x", "Not real news: local test team ships a placeholder feature."),
    ("Mock Memes", "mock_memes", "Imagine a funny picture here. This is a demo feed item."),
    ("Example Jobs", "example_jobs", "Hiring (not really): pretend engineer for an imaginary startup."),
    ("Lorem Daily", "lorem_daily", "Lorem ipsum dolor sit amet, consectetur demo elit."),
    ("Test Sports", "test_sports_fc", "Fake FC 2 - 1 Sample United in a match that never happened."),
]

# 12 viewer personas (contributors). Each has a fixed username, avatar, device, carrier and theme.
PERSONAS = []
_prng = random.Random(SEED + 1)
for i in range(12):
    dev = ["ios", "android", "android-l", "ios"][i % 4]
    PERSONAS.append(dict(
        viewer_id=f"v{i + 1:02d}",
        username=f"demo_viewer_{i + 1:02d}",
        vcolor=AV_COLORS[i % len(AV_COLORS)],
        device=dev,
        dark=(i // 2) % 2 == 0,
        carrier=_prng.choice(CARRIERS),
        battery_pct_shown=_prng.random() < 0.6,
    ))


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


def fmt_k(n):
    return f"{n / 1000:.1f}K" if n >= 1000 else str(n)


def ago_text(minutes):
    return f"{minutes}m" if minutes < 60 else f"{minutes // 60}h"


def render_html(s):
    ios = s["platform"] == "ios"
    dark = s["dark"]
    p = s.get("post") or ALL_POSTS[s["post_idx"]]
    sbh = 54 if ios else 30
    vals = dict(
        FONT='"Inter", "DejaVu Sans", sans-serif' if ios else '"Roboto", "DejaVu Sans", sans-serif',
        BG="#000000" if dark else "#ffffff",
        FG="#e7e9ea" if dark else "#0f1419",
        MUT="#71767b",
        LINE="#2f3336" if dark else "#eff3f4",
        SBH=str(sbh), SBPAD="30" if ios else "14", SBF="17" if ios else "14",
        CLOCK=s["clock"],
        ISLAND='<div class="island"></div>' if ios else "",
        HOME='<div class="home"></div>' if ios else "",
        NAVH="78" if ios else "60",
        MEDIAH=str(s["media_h"]),
        SCROLLTOP=str(sbh + 52 + 50),
        SCROLL=str(s["scroll"]),
        SIGNAL=bars(s["signal"]),
        WIFI=svg_wifi(s["wifi"]),
        VCOLOR=s["vcolor"], VINITIAL=s["username"][-2:], VIEWER=s["username"],
        AVCOLOR=s["avcolor"], NAME=p["name"], HANDLE=p["handle"], AGO=ago_text(s["minutes"]), TEXT=p["text"],
        POSTTIME=s["post_time"], DATE=s["date"], VIEWS=fmt_k(s["views"]),
        REPOSTS=str(s["reposts"]), QUOTES=str(s["quotes"]), LIKES=fmt_k(s["likes"]), BKM=str(s["bookmarks"]),
        BADGE=f'<span class="badge">{s["badge"]}</span>' if s["badge"] else "",
    )
    if ios:
        vals["NOTI"] = ""
        vals["CARRIER"] = ""
        vals["BATT"] = (f'<span class="batt"><span>{s["battery"]}{"%" if s["battery_pct_shown"] else ""}</span>'
                        f'<span class="baticon"><b style="width:{s["battery"]}%"></b></span></span>') if s["battery_pct_shown"] else \
            f'<span class="batt"><span class="baticon"><b style="width:{s["battery"]}%"></b></span></span>'
    else:
        vals["NOTI"] = "".join(f'<span style="background:{c}"></span>' for c in s["noti"])
        vals["CARRIER"] = f'<span class="carrier">{s["carrier"]}</span>'
        vals["BATT"] = f'<span class="batt"><span>{s["battery"]}%</span></span>'
    if p["media"] and s.get("media_blur"):
        # Phase 3C: a large, blurry photo-like image (few ORB features inside it)
        c1, c2 = s["media_colors"]
        blobs = "".join(f'<div style="position:absolute;left:{x}%;top:{y}%;width:{w}%;height:{w}%;border-radius:50%;background:{c}"></div>'
                        for x, y, w, c in s["media_blur"])
        vals["MEDIA"] = (f'<div class="media" style="background:linear-gradient(160deg,{c1},{c2})">'
                         f'<div style="position:absolute;inset:-40px;filter:blur(28px)">{blobs}</div></div>')
    elif p["media"]:
        c1, c2 = s["media_colors"]
        vals["MEDIA"] = (f'<div class="media" style="background:linear-gradient(135deg,{c1},{c2})">'
                         f'<div style="position:absolute;left:18px;bottom:16px;color:#fff;font-weight:700;font-size:20px">DEMO IMAGE · {p["name"]}</div></div>')
    else:
        vals["MEDIA"] = ""
    fn, fh, ft = FILLERS[s["filler"]]
    vals["FILLER"] = (f'<div class="filler"><span class="av" style="background:{AV_COLORS[s["filler"] % len(AV_COLORS)]}"></span>'
                      f'<div class="body"><div><span class="name">{fn}</span> <span class="handle">@{fh} · {s["filler_ago"]}</span></div>'
                      f'<div class="rtext">{ft}</div></div></div>')
    rep = ""
    for k, ri in enumerate(s["replies"]):
        rname, rhandle, rtext = (s.get("reply_list") or POST_REPLIES[s["post_idx"]])[ri]
        rep += (f'<div class="reply"><span class="av" style="background:{AV_COLORS[(ri + 3) % len(AV_COLORS)]}"></span>'
                f'<div><div><span class="name" style="font-size:15px">{rname}</span> '
                f'<span class="handle" style="font-size:14px">@{rhandle} · {ago_text(max(1, s["minutes"] - 1 - 7 * k - ri))}</span></div>'
                f'<div class="rtext">{rtext}</div></div></div>')
    vals["REPLIES"] = rep
    html = TPL
    for k, v in vals.items():
        html = html.replace(f"__{k}__", v)
    return html


def make_state(rng, post_idx, persona, used_clocks):
    pr = random.Random(SEED + 100 + post_idx)  # post-level fields: same for everyone who sees the post
    dev = DEVICES[persona["device"]]
    while True:
        clock = f"{rng.randint(1, 12)}:{rng.randint(0, 59):02d}"
        if clock not in used_clocks:
            break
    used_clocks.add(clock)
    base_views, base_likes = pr.randint(3000, 40000), pr.randint(50, 900)
    base_reposts, base_quotes, base_bkm = pr.randint(10, 200), pr.randint(1, 40), pr.randint(1, 80)
    minutes = rng.randint(6, 900)  # when this viewer took the screenshot, minutes after posting
    g = 1 + minutes / 240
    s = dict(
        post_idx=post_idx, viewer_id=persona["viewer_id"], username=persona["username"], vcolor=persona["vcolor"],
        device=persona["device"], platform=dev["platform"], vw=dev["vw"], vh=dev["vh"], dsf=DSF,
        dark=persona["dark"], carrier=persona["carrier"], battery_pct_shown=persona["battery_pct_shown"],
        clock=clock, battery=rng.randint(5, 100), signal=rng.randint(1, 4), wifi=rng.randint(1, 3),
        noti=rng.sample(NOTI_COLORS, rng.randint(0, 3)) if dev["platform"] == "android" else [],
        badge=rng.choice([0, 0, 1, 2, 3, 5]),
        scroll=rng.randint(20, 200),
        filler=rng.randrange(len(FILLERS)), filler_ago=f"{rng.randint(1, 23)}h",
        replies=rng.sample(range(REPLIES_PER_POST), 4),
        minutes=minutes,
        avcolor=pr.choice(AV_COLORS),
        post_time=f"{pr.randint(1, 12)}:{pr.randint(0, 59):02d} {pr.choice(['AM', 'PM'])}",
        date=pr.choice(["Dec 14, 2026", "Dec 15, 2026", "Dec 16, 2026"]),
        media_colors=pr.sample(["#1d3b8b", "#6b21a8", "#0f766e", "#b45309", "#be123c", "#1e40af", "#065f46"], 2),
        media_h=210,
        views=int(base_views * g), likes=int(base_likes * g), reposts=int(base_reposts * g),
        quotes=int(base_quotes * g), bookmarks=int(base_bkm * g),
    )
    return s


class Renderer:
    def __init__(self, pw):
        self.browser = pw.chromium.launch(executable_path="/usr/bin/google-chrome", args=["--no-sandbox"])
        self.pages = {}

    def shot(self, s):
        key = (s["vw"], s["vh"], s["dsf"])
        if key not in self.pages:
            self.pages[key] = self.browser.new_page(viewport={"width": s["vw"], "height": s["vh"]}, device_scale_factor=s["dsf"])
        pg = self.pages[key]
        pg.set_content(render_html(s), wait_until="load")
        return Image.open(io.BytesIO(pg.screenshot(type="png"))).convert("RGB")

    def close(self):
        self.browser.close()


# ---------------- copyA transforms (operate on the original file as delivered) ----------------
def jpeg_roundtrip(im, q):
    b = io.BytesIO()
    im.convert("RGB").save(b, "JPEG", quality=q)
    b.seek(0)
    return Image.open(b).convert("RGB")


def long_edge(im, n):
    w, h = im.size
    f = n / max(w, h)
    return im if f >= 1 else im.resize((round(w * f), round(h * f)), Image.LANCZOS)


def t_crop(im, r):
    w, h = im.size
    frac = r.uniform(0.05, 0.20)
    top = int(h * frac * r.uniform(0.0, 0.25))
    bottom = int(h * frac) - top
    side = int(w * frac * r.uniform(0.2, 0.6))
    left = int(side * r.uniform(0.3, 0.7))
    return im.crop((left, top, w - (side - left), h - bottom)), f"crop{round(frac * 100)}"


def t_jpeg(im, r):
    q = r.randint(50, 85)
    return jpeg_roundtrip(im, q), f"jpeg{q}"


def t_resize(im, r):
    f = r.choice([0.5, 0.6, 0.75, 1.25])
    w, h = im.size
    return im.resize((round(w * f), round(h * f)), Image.LANCZOS), f"resize{f}"


def t_whatsapp(im, r):
    return jpeg_roundtrip(long_edge(im, 1600), 65), "whatsapp"


def t_telegram(im, r):
    return jpeg_roundtrip(long_edge(im, 1280), 80), "telegram"


def t_sos(im, r):
    """Screenshot of the screenshot viewed in a photo viewer: slightly smaller, small border."""
    scale = r.uniform(0.85, 0.95)
    w, h = im.size
    small = im.resize((round(w * scale), round(h * scale)), Image.LANCZOS)
    bw = round(w * (1 - scale) / 2)
    bt = round(h * r.uniform(0.02, 0.05))
    bb = round(h * r.uniform(0.02, 0.05))
    bg = r.choice([(0, 0, 0), (18, 18, 18), (242, 242, 242)])
    canvas = Image.new("RGB", (small.size[0] + 2 * bw, small.size[1] + bt + bb), bg)
    canvas.paste(small, (bw, bt))
    out_w = r.choice([720, 780, 828])
    f = out_w / canvas.size[0]
    return canvas.resize((out_w, round(canvas.size[1] * f)), Image.LANCZOS), f"screenshot-border{scale:.2f}"


COPYA_RECIPES = [
    [t_crop], [t_jpeg], [t_resize], [t_whatsapp], [t_telegram], [t_sos],
    [t_crop, t_whatsapp], [t_resize, t_telegram], [t_crop, t_jpeg], [t_sos, t_whatsapp],
    [t_whatsapp, t_telegram], [t_crop, t_resize],
]

# ---------------- copyB variants (re-render the same screen state) ----------------
COPYB_VARIANTS = ["badge", "scroll", "counts", "scale", "counts+scroll", "badge+scale"]


def copyb_state(s, kind, r):
    v = dict(s)
    desc = []
    for part in kind.split("+"):
        if part == "badge":
            v["badge"] = (s["badge"] + r.randint(1, 4)) if r.random() < 0.7 or not s["badge"] else 0
            if v["platform"] == "android":
                v["noti"] = r.sample(NOTI_COLORS, r.randint(1, 3))
            desc.append(f"badge {s['badge']}->{v['badge']}")
        elif part == "scroll":
            d = r.choice([-6, -4, -3, -2, 2, 3, 4, 6])
            v["scroll"] = s["scroll"] + d
            desc.append(f"scroll {d:+d}px")
        elif part == "counts":
            v["likes"] = s["likes"] + r.randint(1, 9)
            v["views"] = s["views"] + r.randint(100, 900)
            v["bookmarks"] = s["bookmarks"] + r.randint(0, 2)
            desc.append("counts")
        elif part == "scale":
            v["dsf"] = r.choice([1.5, 2.5])
            desc.append(f"scale {v['dsf']}x")
    return v, ", ".join(desc)


def save_jpeg(im, path):
    im.convert("RGB").save(path, "JPEG", quality=JPEG_Q)


def main():
    rng = random.Random(SEED)
    if IMG_DIR.exists():
        shutil.rmtree(IMG_DIR)
    IMG_DIR.mkdir(parents=True)
    labels = []
    states = {}
    originals = {}
    with sync_playwright() as pw:
        R = Renderer(pw)
        # 40 originals
        for pi in range(len(POSTS)):
            personas = rng.sample(PERSONAS, 4)
            used_clocks = set()
            for persona in personas:
                s = make_state(rng, pi, persona, used_clocks)
                oid = f"p{pi:02d}{persona['viewer_id']}"
                im = R.shot(s)
                save_jpeg(im, IMG_DIR / f"{oid}.jpg")
                originals[oid] = Image.open(IMG_DIR / f"{oid}.jpg").convert("RGB")  # copies start from the delivered file
                states[oid] = s
                labels.append(dict(id=oid, file=f"images/{oid}.jpg", kind="original", post=f"p{pi:02d}", viewer=persona["viewer_id"],
                                   source=None, transform=None, device=s["device"], theme="dark" if s["dark"] else "light",
                                   clock=s["clock"], scroll=s["scroll"], dsf=s["dsf"], size=list(im.size)))
        oids = list(originals)
        # 35 copyA of distinct originals
        for k, oid in enumerate(rng.sample(oids, 35)):
            recipe = COPYA_RECIPES[k % len(COPYA_RECIPES)]
            im, parts = originals[oid], []
            for fn in recipe:
                im, d = fn(im, rng)
                parts.append(d)
            cid = f"{oid}_a"
            save_jpeg(im, IMG_DIR / f"{cid}.jpg")
            s = states[oid]
            labels.append(dict(id=cid, file=f"images/{cid}.jpg", kind="copyA", post=f"p{s['post_idx']:02d}", viewer=s["viewer_id"],
                               source=oid, transform="+".join(parts), device=s["device"], theme="dark" if s["dark"] else "light",
                               clock=s["clock"], scroll=s["scroll"], dsf=s["dsf"], size=list(im.size)))
        # 25 copyB of distinct originals
        for k, oid in enumerate(rng.sample(oids, 25)):
            v, desc = copyb_state(states[oid], COPYB_VARIANTS[k % len(COPYB_VARIANTS)], rng)
            im = R.shot(v)
            cid = f"{oid}_b"
            save_jpeg(im, IMG_DIR / f"{cid}.jpg")
            labels.append(dict(id=cid, file=f"images/{cid}.jpg", kind="copyB", post=f"p{v['post_idx']:02d}", viewer=v["viewer_id"],
                               source=oid, transform=f"re-render: {desc}", device=v["device"], theme="dark" if v["dark"] else "light",
                               clock=v["clock"], scroll=v["scroll"], dsf=v["dsf"], size=list(im.size)))
        R.close()

    meta = dict(
        description="ProofDesk synthetic proof screenshots. All content is fake demo data generated by eval/generator/generate.py.",
        seed=SEED, jpegQuality=JPEG_Q,
        counts={k: sum(1 for l in labels if l["kind"] == k) for k in ("original", "copyA", "copyB")},
        personas=[{k: p[k] for k in ("viewer_id", "username", "device", "dark", "carrier")} for p in PERSONAS],
        images=labels,
    )
    (OUT_DIR / "labels.json").write_text(json.dumps(meta, indent=1) + "\n")
    total = sum(f.stat().st_size for f in IMG_DIR.glob("*.jpg"))
    print(f"images: {len(labels)} {meta['counts']}  total {total / 1e6:.1f} MB")


# ---------------- Phase 1 same-post set ----------------
SP_SEED = 20261230
SP_DIR = REPO / "eval" / "samepost"
SP_POSTS = [0, 3, 4, 7, 8]          # indices into POSTS (media and text-only posts)
SP_DEVICE = ["ios", "ios", "android", "ios", "android-l"]  # one phone model per post: "similar phones"
SP_PEOPLE = 40                      # honest people per post
SP_COPYA = 4                        # copyA per post (file transforms of an original)
SP_COPYB = ["badge", "scroll", "counts", "scale"]  # re-rendered copies per post
SP_CLOCK_EDITS = 2                  # re-rendered copies with ONLY the status-bar clock changed (edited clock)


def make_sp_state(rng, post_idx, k, device, base_min):
    """One honest person screenshotting post `post_idx` within a 20-minute window, similar battery and scroll."""
    pr = random.Random(SEED + 100 + post_idx)  # post-level fields, identical to the main set's post
    dev = DEVICES[device]
    t = base_min + rng.randint(0, 19)          # minutes after 1:00; clocks collide often (realistic)
    clock = f"{(t // 60 - 1) % 12 + 1}:{t % 60:02d}"
    base_views, base_likes = pr.randint(3000, 40000), pr.randint(50, 900)
    base_reposts, base_quotes, base_bkm = pr.randint(10, 200), pr.randint(1, 40), pr.randint(1, 80)
    minutes = rng.randint(12, 32)              # everyone screenshots soon after posting: similar counts
    g = 1 + minutes / 240
    same_top = rng.random() < 0.7              # most people see the same top replies in the same order
    return dict(
        post_idx=post_idx, viewer_id=f"u{k + 1:02d}", username=f"demo_sp_{post_idx}{k + 1:02d}",
        vcolor=rng.choice(AV_COLORS), device=device, platform=dev["platform"], vw=dev["vw"], vh=dev["vh"], dsf=DSF,
        dark=rng.random() < 0.75, carrier=rng.choice(CARRIERS), battery_pct_shown=rng.random() < 0.6,
        clock=clock, battery=rng.randint(60, 80), signal=rng.randint(3, 4), wifi=rng.randint(2, 3),
        noti=rng.sample(NOTI_COLORS, rng.randint(0, 2)) if dev["platform"] == "android" else [],
        badge=rng.choice([0, 0, 0, 1, 2]),
        scroll=rng.randint(40, 120),
        filler=rng.randrange(len(FILLERS)), filler_ago=f"{rng.randint(1, 23)}h",
        replies=[0, 1, 2, 3] if same_top else rng.sample(range(REPLIES_PER_POST), 4),
        minutes=minutes,
        avcolor=pr.choice(AV_COLORS),
        post_time=f"{pr.randint(1, 12)}:{pr.randint(0, 59):02d} {pr.choice(['AM', 'PM'])}",
        date=pr.choice(["Dec 14, 2026", "Dec 15, 2026", "Dec 16, 2026"]),
        media_colors=pr.sample(["#1d3b8b", "#6b21a8", "#0f766e", "#b45309", "#be123c", "#1e40af", "#065f46"], 2),
        media_h=210,
        views=int(base_views * g), likes=int(base_likes * g), reposts=int(base_reposts * g),
        quotes=int(base_quotes * g), bookmarks=int(base_bkm * g),
    )


# Phase 1.5 fresh same-post test set (pre-registered in docs/phase15-pass-marks.md before it was generated):
# new seed, the 5 new posts above, same composition as the Phase 1 set (40 people per post, 4 copyA, 4 copyB, 2 clock edits).
SP2_SEED = 20261231
SP2_DIR = REPO / "eval" / "samepost2"
SP2_POSTS = [10, 11, 12, 13, 14]
SP2_DEVICE = ["android", "ios", "ios", "android-l", "ios"]


# Phase 1.6 new same-post test set (pre-registered in docs/phase16-pass-marks.md before it was generated):
# new seed, the 5 Phase 1.6 posts above, same composition as the Phase 1 / 1.5 sets.
SP3_SEED = 20261233
SP3_DIR = REPO / "eval" / "samepost3"
SP3_POSTS = [15, 16, 17, 18, 19]
SP3_DEVICE = ["ios", "android", "android-l", "ios", "android"]


def main_samepost(seed=SP_SEED, sp_dir=SP_DIR, sp_posts=SP_POSTS, sp_device=SP_DEVICE, title="Phase 1 same-post test set", flag="--samepost"):
    rng = random.Random(seed)
    SP_DIR, SP_POSTS, SP_DEVICE = sp_dir, sp_posts, sp_device
    img_dir = SP_DIR / "images"
    if img_dir.exists():
        shutil.rmtree(img_dir)
    img_dir.mkdir(parents=True)
    labels = []

    def label(id_, kind, s, source, transform, im):
        labels.append(dict(id=id_, file=f"images/{id_}.jpg", kind=kind, post=f"s{s['post_idx']:02d}", viewer=s["viewer_id"],
                           source=source, transform=transform, device=s["device"], theme="dark" if s["dark"] else "light",
                           clock=s["clock"], battery=s["battery"], scroll=s["scroll"], dsf=s["dsf"], size=list(im.size)))

    with sync_playwright() as pw:
        R = Renderer(pw)
        for n, (pi, device) in enumerate(zip(SP_POSTS, SP_DEVICE)):
            base_min = 60 + rng.randint(0, 11) * 60 + rng.randint(0, 39)
            states, originals = {}, {}
            for k in range(SP_PEOPLE):
                s = make_sp_state(rng, pi, k, device, base_min)
                oid = f"s{pi:02d}{s['viewer_id']}"
                im = R.shot(s)
                save_jpeg(im, img_dir / f"{oid}.jpg")
                originals[oid] = Image.open(img_dir / f"{oid}.jpg").convert("RGB")
                states[oid] = s
                label(oid, "original", s, None, None, im)
            oids = list(originals)
            picks = rng.sample(oids, SP_COPYA + len(SP_COPYB) + SP_CLOCK_EDITS)
            for k, oid in enumerate(picks[:SP_COPYA]):
                recipe = COPYA_RECIPES[(k + n * SP_COPYA) % len(COPYA_RECIPES)]
                im, parts = originals[oid], []
                for fn in recipe:
                    im, d = fn(im, rng)
                    parts.append(d)
                save_jpeg(im, img_dir / f"{oid}_a.jpg")
                label(f"{oid}_a", "copyA", states[oid], oid, "+".join(parts), im)
            for k, oid in enumerate(picks[SP_COPYA:SP_COPYA + len(SP_COPYB)]):
                v, desc = copyb_state(states[oid], SP_COPYB[k], rng)
                im = R.shot(v)
                save_jpeg(im, img_dir / f"{oid}_b.jpg")
                label(f"{oid}_b", "copyB", v, oid, f"re-render: {desc}", im)
            for oid in picks[SP_COPYA + len(SP_COPYB):]:
                s = states[oid]
                h, m = map(int, s["clock"].split(":"))
                t = (h % 12) * 60 + m + rng.randint(25, 300)
                v = dict(s, clock=f"{(t // 60 - 1) % 12 + 1}:{t % 60:02d}")
                im = R.shot(v)
                save_jpeg(im, img_dir / f"{oid}_c.jpg")
                label(f"{oid}_c", "copyB", v, oid, f"re-render: clock edited {s['clock']}->{v['clock']}", im)
        R.close()
    meta = dict(
        description=f"ProofDesk {title}: many fake people screenshotting the same fake post on similar phones "
                    f"within ~20 minutes, plus copies. Generated by eval/generator/generate.py {flag}. Test set only, never used for tuning.",
        seed=seed, jpegQuality=JPEG_Q,
        counts={k: sum(1 for l in labels if l["kind"] == k) for k in ("original", "copyA", "copyB")},
        images=labels,
    )
    (SP_DIR / "labels.json").write_text(json.dumps(meta, indent=1) + "\n")
    # images are not committed (about 30 MB); this manifest lets a regenerated set be checked against the evaluated one
    manifest = "".join(f"{hashlib.sha256((img_dir / f'{l['id']}.jpg').read_bytes()).hexdigest()}  images/{l['id']}.jpg\n" for l in labels)
    (SP_DIR / "SHA256SUMS").write_text(manifest)
    total = sum(f.stat().st_size for f in img_dir.glob("*.jpg"))
    print(f"same-post set: {len(labels)} images {meta['counts']}  total {total / 1e6:.1f} MB")


# ---------------- Phase 1.5 demo campaign set ----------------
# The "Try the demo" campaign: 100 submissions. Composition fixed before generating (docs/eval-results.md, Phase 1.5):
# 90 honest contributors, each screenshotting THEIR OWN post about the fake launch (own name, own text, own replies, own
# phone / theme / clock), plus 10 copies of 10 different honest proofs: 4 file edits (copyA), 4 re-renders (copyB) and
# 2 re-renders with only the status-bar clock edited. Nothing is chosen by how the engine scores it.
DEMO_SEED = 20261232
DEMO_DIR = REPO / "eval" / "demoset"
DEMO_HONEST = 90
DEMO_COPYA = [[t_crop, t_whatsapp], [t_jpeg], [t_sos], [t_resize, t_telegram]]
DEMO_COPYB = ["badge", "scroll", "counts", "scale"]
DEMO_CLOCK_EDITS = 2
_D_FIRST = ["Ada", "Ben", "Chi", "Dana", "Eli", "Fola", "Gita", "Hugo", "Ivo", "Jae", "Kemi", "Lior", "Mei", "Nia", "Omar",
            "Pia", "Quinn", "Rui", "Sade", "Tomi", "Uma", "Vik", "Wren", "Xia", "Yusuf", "Zara"]
_D_OPEN = ["Just tried the Fakechain test vault", "Spent my morning poking at the Fakechain test vault",
           "Finally got into the Fakechain test vault", "Quick thread on the Fakechain test vault launch",
           "Day one with the Fakechain test vault", "Hot take on the new Fakechain test vault",
           "Set up a pretend wallet for the Fakechain test vault", "Tested the Fakechain test vault on my phone"]
_D_MID = ["deposits took {n} seconds on the demo network", "the fake APY widget says {n}% which is obviously not real",
          "I moved {n} pretend tokens in and out without issues", "the onboarding has {n} steps and they all make sense",
          "dark mode looks great, the charts less so", "the sample faucet gave me {n} test coins",
          "withdrawals were instant on the test chain", "the docs are short but cover the basics",
          "I found {n} tiny UI bugs and reported them", "the vault dashboard loads fast even on mobile data"]
_D_END = ["Would try again.", "Not financial advice, it is all fake anyway.", "Curious what they ship next.",
          "Recommended for testers.", "Feedback sent to the team.", "Screenshots in the replies.", "More notes tomorrow.",
          "Solid first version.", ""]


def make_demo_state(rng, k):
    """One honest contributor and the screenshot of their own post."""
    first = _D_FIRST[k % len(_D_FIRST)]
    handle = f"demo_{first.lower()}{k + 1:02d}"
    device = rng.choice(["ios", "ios", "android", "android-l"])
    dev = DEVICES[device]
    text = f"[DEMO POST] {rng.choice(_D_OPEN)}: {rng.choice(_D_MID).format(n=rng.randint(2, 95))}"
    if rng.random() < 0.6:
        text += f", and {rng.choice(_D_MID).format(n=rng.randint(2, 95))}"
    text += f". {rng.choice(_D_END)}"
    replies = []
    for _ in range(REPLIES_PER_POST):
        num = rng.randint(10, 999)
        replies.append((f"Sample User {num}", f"sample_user_{num}", f"{rng.choice(_OPEN)} {rng.choice(_BODY)}{rng.choice(_TAIL)}"))
    minutes = rng.randint(5, 1400)
    g = 1 + minutes / 240
    return dict(
        post_idx=0, viewer_id=f"d{k + 1:03d}", username=handle, vcolor=rng.choice(AV_COLORS),
        post=dict(name=f"Demo {first}", handle=handle, media=rng.random() < 0.45, text=text), reply_list=replies,
        device=device, platform=dev["platform"], vw=dev["vw"], vh=dev["vh"], dsf=DSF,
        dark=rng.random() < 0.55, carrier=rng.choice(CARRIERS), battery_pct_shown=rng.random() < 0.5,
        clock=f"{rng.randint(1, 12)}:{rng.randint(0, 59):02d}", battery=rng.randint(5, 100), signal=rng.randint(1, 4), wifi=rng.randint(1, 3),
        noti=rng.sample(NOTI_COLORS, rng.randint(0, 3)) if dev["platform"] == "android" else [],
        badge=rng.choice([0, 0, 1, 2, 3, 5]), scroll=rng.randint(0, 220),
        filler=rng.randrange(len(FILLERS)), filler_ago=f"{rng.randint(1, 23)}h",
        replies=rng.sample(range(REPLIES_PER_POST), 4), minutes=minutes, avcolor=rng.choice(AV_COLORS),
        post_time=f"{rng.randint(1, 12)}:{rng.randint(0, 59):02d} {rng.choice(['AM', 'PM'])}",
        date=rng.choice(["Dec 14, 2026", "Dec 15, 2026", "Dec 16, 2026"]),
        media_colors=rng.sample(["#1d3b8b", "#6b21a8", "#0f766e", "#b45309", "#be123c", "#1e40af", "#065f46"], 2),
        media_h=rng.choice([180, 210, 240, 280]),
        views=int(rng.randint(100, 9000) * g), likes=int(rng.randint(1, 300) * g), reposts=int(rng.randint(0, 60) * g),
        quotes=int(rng.randint(0, 15) * g), bookmarks=int(rng.randint(0, 30) * g),
    )


def main_demo():
    rng = random.Random(DEMO_SEED)
    img_dir = DEMO_DIR / "images"
    if img_dir.exists():
        shutil.rmtree(img_dir)
    img_dir.mkdir(parents=True)
    labels, states, originals = [], {}, {}

    def label(id_, kind, s, source, transform, im):
        labels.append(dict(id=id_, file=f"images/{id_}.jpg", kind=kind, post=f"own-{s['viewer_id']}", viewer=s["viewer_id"],
                           name=s["post"]["name"], handle=s["username"], source=source, transform=transform, device=s["device"],
                           theme="dark" if s["dark"] else "light", clock=s["clock"], scroll=s["scroll"], dsf=s["dsf"], size=list(im.size)))

    with sync_playwright() as pw:
        R = Renderer(pw)
        for k in range(DEMO_HONEST):
            s = make_demo_state(rng, k)
            oid = s["viewer_id"]
            im = R.shot(s)
            save_jpeg(im, img_dir / f"{oid}.jpg")
            originals[oid] = Image.open(img_dir / f"{oid}.jpg").convert("RGB")
            states[oid] = s
            label(oid, "original", s, None, None, im)
        picks = rng.sample(list(originals), len(DEMO_COPYA) + len(DEMO_COPYB) + DEMO_CLOCK_EDITS)
        for k, oid in enumerate(picks[:len(DEMO_COPYA)]):
            im, parts = originals[oid], []
            for fn in DEMO_COPYA[k]:
                im, d = fn(im, rng)
                parts.append(d)
            save_jpeg(im, img_dir / f"{oid}_a.jpg")
            label(f"{oid}_a", "copyA", states[oid], oid, "+".join(parts), im)
        for k, oid in enumerate(picks[len(DEMO_COPYA):len(DEMO_COPYA) + len(DEMO_COPYB)]):
            v, desc = copyb_state(states[oid], DEMO_COPYB[k], rng)
            im = R.shot(v)
            save_jpeg(im, img_dir / f"{oid}_b.jpg")
            label(f"{oid}_b", "copyB", v, oid, f"re-render: {desc}", im)
        for oid in picks[len(DEMO_COPYA) + len(DEMO_COPYB):]:
            s = states[oid]
            h, m = map(int, s["clock"].split(":"))
            t = (h % 12) * 60 + m + rng.randint(25, 300)
            v = dict(s, clock=f"{(t // 60 - 1) % 12 + 1}:{t % 60:02d}")
            im = R.shot(v)
            save_jpeg(im, img_dir / f"{oid}_c.jpg")
            label(f"{oid}_c", "copyB", v, oid, f"re-render: clock edited {s['clock']}->{v['clock']}", im)
        R.close()
    meta = dict(
        description="ProofDesk demo campaign set (Phase 1.5): 90 fake contributors each screenshotting their own fake post, plus 10 "
                    "copies. Generated by eval/generator/generate.py --demo. Used only for the 'Try the demo' campaign.",
        seed=DEMO_SEED, jpegQuality=JPEG_Q,
        counts={k: sum(1 for l in labels if l["kind"] == k) for k in ("original", "copyA", "copyB")},
        images=labels,
    )
    (DEMO_DIR / "labels.json").write_text(json.dumps(meta, indent=1) + "\n")
    total = sum(f.stat().st_size for f in img_dir.glob("*.jpg"))
    print(f"demo set: {len(labels)} images {meta['counts']}  total {total / 1e6:.1f} MB")


# ---------------- Phase 3C crop test set ----------------
# Pre-registered in docs/phase3c-pass-marks.md before it was generated. 5 new posts with a large blurry image, 30 honest
# people per post (similar phones, same 20-minute window, as the same-post sets), and per post 6 crops of an original
# (10-30% of the height removed: 2 from the top, 2 from the bottom, 2 from both; width kept, like a phone's crop tool;
# JPEG re-save) plus 2 re-rendered copies (badge, scroll).
SP4_SEED = 20261234
SP4_DIR = REPO / "eval" / "samepost4"
SP4_POSTS = [20, 21, 22, 23, 24]
SP4_DEVICE = ["ios", "android", "ios", "android-l", "ios"]
SP4_PEOPLE = 30
SP4_CROPS = ["top", "top", "bottom", "bottom", "both", "both"]
SP4_COPYB = ["badge", "scroll"]


def t_crop_tb(im, r, where):
    w, h = im.size
    frac = r.uniform(0.10, 0.30)
    cut = int(h * frac)
    top = cut if where == "top" else 0 if where == "bottom" else int(cut * r.uniform(0.3, 0.7))
    bottom = cut - top
    return im.crop((0, top, w, h - bottom)), f"crop-{where}{round(frac * 100)}"


def main_samepost4(seed=SP4_SEED, sp_dir=SP4_DIR, sp_posts=SP4_POSTS, sp_device=SP4_DEVICE, name="samepost4", title="Phase 3C crop test set"):
    SP4_SEED, SP4_DIR, SP4_POSTS, SP4_DEVICE = seed, sp_dir, sp_posts, sp_device
    rng = random.Random(SP4_SEED)
    img_dir = SP4_DIR / "images"
    if img_dir.exists():
        shutil.rmtree(img_dir)
    img_dir.mkdir(parents=True)
    labels = []

    def label(id_, kind, s, source, transform, im):
        labels.append(dict(id=id_, file=f"images/{id_}.jpg", kind=kind, post=f"s{s['post_idx']:02d}", viewer=s["viewer_id"],
                           source=source, transform=transform, device=s["device"], theme="dark" if s["dark"] else "light",
                           clock=s["clock"], battery=s["battery"], scroll=s["scroll"], dsf=s["dsf"], size=list(im.size)))

    with sync_playwright() as pw:
        R = Renderer(pw)
        for pi, device in zip(SP4_POSTS, SP4_DEVICE):
            pr = random.Random(SP4_SEED + pi)  # post-level image: same for everyone screenshotting this post
            media_h = pr.choice([420, 460, 500])
            blur = [(pr.randint(-10, 80), pr.randint(-10, 70), pr.randint(25, 60), pr.choice(["#f59e0b", "#e5e7eb", "#22d3ee", "#a3e635", "#f472b6", "#111827"]))
                    for _ in range(6)]
            base_min = 60 + rng.randint(0, 11) * 60 + rng.randint(0, 39)
            states, originals = {}, {}
            for k in range(SP4_PEOPLE):
                s = make_sp_state(rng, pi, k, device, base_min)
                s.update(media_h=media_h, media_blur=blur)
                oid = f"s{pi:02d}{s['viewer_id']}"
                im = R.shot(s)
                save_jpeg(im, img_dir / f"{oid}.jpg")
                originals[oid] = Image.open(img_dir / f"{oid}.jpg").convert("RGB")
                states[oid] = s
                label(oid, "original", s, None, None, im)
            picks = rng.sample(list(originals), len(SP4_CROPS) + len(SP4_COPYB))
            for where, oid in zip(SP4_CROPS, picks):
                im, d = t_crop_tb(originals[oid], rng, where)
                save_jpeg(im, img_dir / f"{oid}_a.jpg")
                label(f"{oid}_a", "copyA", states[oid], oid, d, im)
            for kind, oid in zip(SP4_COPYB, picks[len(SP4_CROPS):]):
                v, desc = copyb_state(states[oid], kind, rng)
                im = R.shot(v)
                save_jpeg(im, img_dir / f"{oid}_b.jpg")
                label(f"{oid}_b", "copyB", v, oid, f"re-render: {desc}", im)
        R.close()
    meta = dict(
        description=f"ProofDesk {title}: fake people screenshotting fake posts with a large blurry image, "
                    f"plus crops of 10-30% from the top / bottom. Generated by eval/generator/generate.py --{name}. Test set only.",
        seed=SP4_SEED, jpegQuality=JPEG_Q,
        counts={k: sum(1 for l in labels if l["kind"] == k) for k in ("original", "copyA", "copyB")},
        images=labels,
    )
    (SP4_DIR / "labels.json").write_text(json.dumps(meta, indent=1) + "\n")
    manifest = "".join(f"{hashlib.sha256((img_dir / f'{l['id']}.jpg').read_bytes()).hexdigest()}  images/{l['id']}.jpg\n" for l in labels)
    (SP4_DIR / "SHA256SUMS").write_text(manifest)
    print(f"{name} set: {len(labels)} images {meta['counts']}")


# Phase 3D gated crop set (docs/phase3d-pass-marks.md, committed before it was generated): new seed, the 5 Phase 3D posts,
# same composition and code as samepost4 (30 people per post, 2 top / 2 bottom / 2 both crops of 10-30%, 2 re-renders).
SP5_SEED = 20261235
SP5_DIR = REPO / "eval" / "samepost5"
SP5_POSTS = [25, 26, 27, 28, 29]
SP5_DEVICE = ["android", "ios", "ios", "android-l", "ios"]


if __name__ == "__main__":
    if "--samepost5" in sys.argv:
        main_samepost4(SP5_SEED, SP5_DIR, SP5_POSTS, SP5_DEVICE, "samepost5", "Phase 3D gated crop test set")
        sys.exit(0)
    if "--samepost4" in sys.argv:
        main_samepost4()
        sys.exit(0)
    if "--demo" in sys.argv:
        main_demo()
        sys.exit(0)
    if "--samepost3" in sys.argv:
        main_samepost(SP3_SEED, SP3_DIR, SP3_POSTS, SP3_DEVICE, "Phase 1.6 new same-post test set", "--samepost3")
    elif "--samepost2" in sys.argv:
        main_samepost(SP2_SEED, SP2_DIR, SP2_POSTS, SP2_DEVICE, "Phase 1.5 fresh same-post test set", "--samepost2")
    elif "--samepost" in sys.argv:
        main_samepost()
    else:
        main()
