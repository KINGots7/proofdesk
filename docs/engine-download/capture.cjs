// Capture the full final /demo/fool result for every sample x preset (6 x 5 = 30), one fresh browser context each.
// Usage: node capture.cjs <base-url> <out.json> [sampleFilter] [presetFilter]
// No throttling: this is for verdict equality, not timing.
// Engine download (2027-01-01): BLOCK_GZ=1 aborts every request for the gzipped engine (/engine/opencv-*), so the
// page must fall back to the bundled chunk; each result records which loader ran (window.__proofdeskEngine) and
// the engine requests seen.
const { chromium } = require(process.env.PLAYWRIGHT_CORE || 'playwright-core');
const fs = require('fs');
const SAMPLES = ['d002', 'd006', 'd003', 'd004', 'd001', 'd017'];
const PRESETS = ['cropped', 'recompressed', 'border', 'clock', 'clock-crop'];

(async () => {
  const [U, out, sf, pf] = process.argv.slice(2);
  const b = await chromium.launch({ executablePath: process.env.CHROME || undefined, args: ['--no-sandbox'] });
  const results = {};
  for (const s of SAMPLES.filter((x) => !sf || x === sf)) for (const p of PRESETS.filter((x) => !pf || x === pf)) {
    const ctx = await b.newContext({ viewport: { width: 1280, height: 1000 } });
    const page = await ctx.newPage();
    const errs = []; page.on('pageerror', (e) => errs.push(String(e)));
    if (process.env.BLOCK_GZ) await page.route('**/engine/opencv-*', (r) => r.abort());
    if (process.env.STALL_GZ) await page.route('**/engine/opencv-*', () => {}); // never answered: the 30 s no-progress fallback
    if (process.env.NO_DS) await page.addInitScript(() => { delete window.DecompressionStream; }); // an older browser
    const engineReqs = []; page.on('requestfinished', (q) => { const u = q.url(); if (/\/engine\/opencv-|0jmogh-5ifg7k/.test(u)) engineReqs.push(u.replace(/^https?:\/\/[^/]+/, '')); });
    page.on('requestfailed', (q) => { const u = q.url(); if (/\/engine\/opencv-/.test(u)) engineReqs.push('FAILED ' + u.replace(/^https?:\/\/[^/]+/, '')); });
    await page.goto(U + '/demo/fool' + (process.env.QUERY || ''), { waitUntil: process.env.STALL_GZ ? 'load' : 'networkidle' });
    await page.click(`[data-testid="sample-${s}"]`);
    await page.locator('img[alt="Edited proof preview"]').waitFor({ timeout: 60000 });
    await page.click(`[data-testid="preset-${p}"]`);
    await page.waitForFunction(() => !document.querySelector('[data-testid="check"]').disabled, null, { timeout: 120000 });
    await page.waitForTimeout(500);
    const t0 = Date.now();
    await page.click('[data-testid="check"]');
    const r = page.locator('[data-testid="fool-result"]');
    await r.waitFor({ timeout: 600000 });
    await page.waitForFunction(() => !document.querySelector('[data-testid="check"]').disabled, null, { timeout: 600000 });
    await page.evaluate(() => document.querySelectorAll('[data-testid="fool-result"] details').forEach((d) => (d.open = true)));
    await page.waitForTimeout(300);
    const raw = await r.innerText();
    const text = raw.replace(/Checked in [\d.]+ s\./, 'Checked in X s.').replace(/(Your edited upload\nSubmitted )[^\n]*/, '$1<now>');
    const ms = Date.now() - t0;
    const headline = (text.split('\n').find((l) => /Caught|Not flagged|fooled/.test(l)) || '').trim();
    const strongest = (text.match(/strongest match is #(\d+)/) || text.match(/Closest: #(\d+)/) || text.split('\n')[0].match(/#(\d+)/) || [])[1] || null;
    const badge = text.split('\n')[0].trim();
    const areas = text.match(/matching areas?[^\n]*/gi) || [];
    const alsoMatched = (text.match(/Also matched:[^\n]*/) || [''])[0];
    const engine = await page.evaluate(() => { const e = window.__proofdeskEngine; return e ? { source: e.source, reason: e.reason || '' } : { source: 'chunk (old code)' }; });
    results[`${s}/${p}`] = { badge, headline, strongest, areas, alsoMatched, text, ms, errors: errs, engine, engineReqs };
    console.log(`${s}/${p}: ${badge} | ${headline} | strongest #${strongest} | ${areas.join('; ').slice(0, 120)} | ${(ms / 1000).toFixed(1)} s | engine ${engine.source}${engine.reason ? ' (' + engine.reason + ')' : ''} | ${engineReqs.join(' ')}${errs.length ? ' ERR ' + errs[0] : ''}`);
    await ctx.close();
  }
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  await b.close();
})().catch((e) => { console.error('FAIL', e); process.exit(1); });
