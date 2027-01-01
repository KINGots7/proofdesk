// Time /demo/fool on a mid-range phone profile: Moto G4 viewport (360x640, DPR 3, mobile UA), 4x CPU throttle
// (CDP Emulation.setCPUThrottlingRate) and Lighthouse "Slow 4G" network (150 ms RTT, 1.6 Mbps down, 750 kbps up).
// Each run: fresh browser context (cold cache), open the page, wait until the Check button is ready, click it.
// Records (ms after the click): first match shown, final verdict shown, and when each status line first appeared.
// Scenario A: IDLE_MS unset (click 1 s after the button is ready). Scenario B: IDLE_MS=60000 (a minute of editing first).
// Usage: node measure.cjs <base-url> <label> <runs> <sample> <preset> <out.jsonl>
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const fs = require('fs');
const UA = 'Mozilla/5.0 (Linux; Android 7.0; Moto G (4)) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36';
const NET = { offline: false, latency: 150, downloadThroughput: (1.6 * 1024 * 1024) / 8, uploadThroughput: (750 * 1024) / 8 };

(async () => {
  const [U, label, runs, sample, preset, out] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  for (let i = 0; i < Number(runs); i++) {
    const ctx = await b.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, userAgent: UA });
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Network.enable');
    await cdp.send('Network.emulateNetworkConditions', NET);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    // engine download: the largest response (opencv chunk or gzipped file), bytes on the wire and headers
    const reqs = new Map(); const big = [];
    cdp.on('Network.responseReceived', (e) => reqs.set(e.requestId, { url: e.response.url, status: e.response.status, headers: e.response.headers }));
    cdp.on('Network.loadingFinished', (e) => { const r = reqs.get(e.requestId); if (r && e.encodedDataLength > 1e6) big.push({ url: r.url.replace(/^https?:\/\/[^/]+/, ''), status: r.status, wireBytes: e.encodedDataLength, enc: r.headers['content-encoding'] || r.headers['Content-Encoding'] || '', cc: r.headers['cache-control'] || '' }); });
    const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
    const tOpen = Date.now();
    await page.goto(U + '/demo/fool', { waitUntil: 'load', timeout: 300000 });
    await page.click(`[data-testid="sample-${sample}"]`);
    await page.locator('img[alt="Edited proof preview"]').waitFor({ timeout: 300000 });
    await page.click(`[data-testid="preset-${preset}"]`);
    await page.waitForFunction(() => !document.querySelector('[data-testid="check"]').disabled, null, { timeout: 300000 });
    await page.waitForLoadState('networkidle', { timeout: 300000 }).catch(() => {});
    await page.waitForTimeout(Number(process.env.IDLE_MS || 1000)); // IDLE_MS: time the visitor spends editing before the click
    const pageReady = Date.now() - tOpen;
    // in-page observer: timestamps (performance.now()) of status lines, first match shown, final result
    await page.evaluate(() => {
      const w = window; w.__t = { events: [] }; const seen = new Set();
      const tick = () => {
        const now = performance.now();
        for (const p of document.querySelectorAll('p.muted')) {
          const t = p.textContent || '';
          const k = /^Comparing with demo proof 1 of/.test(t) ? 'compare-start' : /^Loading the (engine|checker)/.test(t) ? 'engine' : /^Saving/.test(t) ? 'saving' : null;
          if (k && !seen.has(k)) { seen.add(k); w.__t.events.push([k, now]); }
          const m = /^Loading the checker… (\d+)%/.exec(t); // progress text (new loader): first time each value is shown
          if (m && !seen.has('p' + m[1])) { seen.add('p' + m[1]); (w.__t.progress = w.__t.progress || []).push([Number(m[1]), now]); }
        }
        if (!w.__t.first && (document.querySelector('[data-testid="fool-early"]') || document.querySelector('[data-testid="fool-result"]'))) w.__t.first = now;
        if (!w.__t.final && document.querySelector('[data-testid="fool-result"]')) w.__t.final = now;
        if (!w.__t.final) requestAnimationFrame(tick);
      };
      w.__tick = tick;
    });
    await page.evaluate(() => { window.__t.click = performance.now(); window.__tick(); });
    await page.click('[data-testid="check"]');
    await page.locator('[data-testid="fool-result"]').waitFor({ timeout: 900000 });
    const t = await page.evaluate(() => window.__t);
    const headline = (await page.locator('[data-testid="fool-result"]').innerText()).split('\n')[0];
    const rec = {
      label, run: i + 1, idleMs: Number(process.env.IDLE_MS || 1000), sample, preset, pageReadyMs: pageReady,
      firstMatchMs: Math.round(t.first - t.click), finalMs: Math.round(t.final - t.click),
      events: Object.fromEntries(t.events.map(([k, v]) => [k, Math.round(v - t.click)])), headline, errors: errs,
      progress: (t.progress || []).map(([v, ms]) => [v, Math.round(ms - t.click)]),
      engineSource: await page.evaluate(() => (window.__proofdeskEngine || {}).source || 'chunk (old code)'), big,
    };
    console.log(JSON.stringify(rec));
    fs.appendFileSync(out, JSON.stringify(rec) + '\n');
    await ctx.close();
  }
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
