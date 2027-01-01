"""'Run check again' on the newest proof of an existing preview test campaign (account A), recording the verdict
before and after and which engine loader ran. Read-only apart from the re-run: no approve/reject/delete.
usage: recheck-preview.py <app base> "<campaign name>" [query e.g. ?engine=chunk]   (ACCOUNTS_FILE = the test-account file kept outside the repo; credentials never printed)"""
import json, os, re, sys, time
from playwright.sync_api import sync_playwright
APP, NAME = sys.argv[1].rstrip("/"), sys.argv[2]
Q = sys.argv[3] if len(sys.argv) > 3 else ""
acc = dict(l.split("=", 1) for l in open(os.environ["ACCOUNTS_FILE"]).read().strip().splitlines())
EMAIL, PW = acc["A_EMAIL"].strip(), acc["A_PASSWORD"].strip()
def log(*a):
    s = " ".join(str(x) for x in a)
    for x in (EMAIL, PW): s = s.replace(x, "<redacted>")
    print(time.strftime("%H:%M:%S"), re.sub(r"\b\d{12}\b", "<12digits>", s), flush=True)
errs, eng = [], []
with sync_playwright() as pw:
    br = pw.chromium.launch(executable_path="/usr/bin/google-chrome", headless=True)
    p = br.new_context(viewport={"width": 1400, "height": 1000}).new_page()
    p.on("console", lambda m: (m.type == "error" and errs.append(m.text[:200])) or ("[proofdesk]" in m.text and eng.append(m.text)))
    p.on("requestfinished", lambda r: re.search(r"/engine/opencv-|0jmogh-5ifg7k", r.url) and eng.append("GET " + re.sub(r"^https?://[^/]+", "", r.url)))
    p.on("requestfailed", lambda r: re.search(r"/engine/opencv-", r.url) and eng.append("FAILED " + re.sub(r"^https?://[^/]+", "", r.url)))
    p.goto(f"{APP}/signin"); p.wait_for_selector("input[type=email]")
    p.fill("input[type=email]", EMAIL); p.fill("input[type=password]", PW)
    p.click("button.primary"); p.wait_for_url("**/cloud", timeout=30000)
    p.wait_for_timeout(3000)
    link = p.locator("a", has_text=NAME).first
    href = link.get_attribute("href"); cid = href.rstrip("/").split("/")[-1]
    log("campaign:", NAME, "| link found")
    p.goto(f"{APP}{href}{Q}"); p.wait_for_selector("table.q tbody tr", timeout=30000)
    p.wait_for_timeout(4000)
    rows = p.locator("table.q tbody tr")
    before = [r.replace("\n", " | ") for r in rows.all_inner_texts()]
    log("queue before:", before)
    rows.nth(0).click(); p.wait_for_timeout(1500)  # newest first
    det = p.locator("[data-testid=detail]")
    title = det.locator("h2").inner_text()
    b0 = [(b.get_attribute("data-testid"), b.inner_text()) for b in det.locator("[data-testid^=verdict-]").all()]
    log("detail:", title, "| badges before:", b0)
    det.locator("[data-testid=recheck]").click()
    t0 = time.time(); texts = set()
    while time.time() - t0 < 300:
        p.wait_for_timeout(500)
        b = p.locator("[data-testid=recheck]")
        if b.count():
            t = b.inner_text().strip(); texts.add(t)
            if t == "Run check again" and time.time() - t0 > 2: break
    log(f"recheck took {int(time.time() - t0)}s; button texts seen: {sorted(texts)}")
    p.wait_for_timeout(3000)
    after = [r.replace("\n", " | ") for r in p.locator("table.q tbody tr").all_inner_texts()]
    log("queue after:", after)
    det = p.locator("[data-testid=detail]")
    b1 = [(b.get_attribute("data-testid"), b.inner_text()) for b in det.locator("[data-testid^=verdict-]").all()]
    log("badges after:", b1, "| same as before:", b0 == b1, "| queue same:", before == after)
    log("engine:", json.dumps(p.evaluate("() => window.__proofdeskEngine || null")), "| requests:", eng)
    log("errors shown:", det.locator(".error").all_inner_texts(), "| console errors:", errs[:5])
    br.close()
