/**
 * Engine download (freeze exception, 2027-01-01): the gzipped opencv.js is the original file byte for byte, the
 * browser loader reports progress, gives up after 30 s without a byte or on an HTTP error, and its fallback (today's
 * bundled chunk) gives a working opencv.js. The engine itself is not changed (src/engine still imports the package).
 */
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { gunzipSync } from "node:zlib";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
execFileSync("node", ["scripts/gzip-opencv.mjs"], { stdio: "ignore" }); // as prebuild/predev do

const { OPENCV_GZ } = await import("../src/lib/opencv-asset");
const original = readFileSync(require.resolve("@techstark/opencv-js"));
const gz = readFileSync(`public${OPENCV_GZ.url}`);

describe("engine download: the gzipped file", () => {
  it("decompresses to the original opencv.js from node_modules, byte for byte", () => {
    const raw = gunzipSync(gz);
    expect(raw.equals(original)).toBe(true);
    expect(raw.length).toBe(OPENCV_GZ.rawBytes);
    expect(gz.length).toBe(OPENCV_GZ.gzBytes);
    expect(createHash("sha256").update(original).digest("hex")).toBe(OPENCV_GZ.sha256);
  });
  it("has the content hash in its name and is about 3.75 MB", () => {
    expect(OPENCV_GZ.url).toBe(`/engine/opencv-${OPENCV_GZ.sha256.slice(0, 16)}.js.gz`);
    expect(gz.length).toBeGreaterThan(3.6e6);
    expect(gz.length).toBeLessThan(3.9e6);
  });
  it("is made from the pinned opencv version (package.json, lockfile, installed)", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    const lock = JSON.parse(readFileSync("package-lock.json", "utf8"));
    const installed = require("@techstark/opencv-js/package.json").version;
    expect(pkg.dependencies["@techstark/opencv-js"]).toBe("^5.0.0-release.1");
    expect(lock.packages["node_modules/@techstark/opencv-js"].version).toBe("5.0.0-release.1");
    expect(installed).toBe("5.0.0-release.1");
    expect(OPENCV_GZ.version).toBe(installed);
  });
  it("is the same bytes on every build (deterministic gzip)", () => {
    execFileSync("node", ["scripts/gzip-opencv.mjs"], { stdio: "ignore" });
    expect(readFileSync(`public${OPENCV_GZ.url}`).equals(gz)).toBe(true);
  });
  it("decompresses with DecompressionStream (what the browser uses)", async () => {
    const { gunzip } = await import("../src/lib/opencv-browser");
    const out = await gunzip(new Uint8Array(gz));
    expect(Buffer.from(out).equals(original)).toBe(true);
    // already decoded by the browser (a Content-Encoding response): passed through unchanged
    const plain = new Uint8Array(original.subarray(0, 1000));
    expect(await gunzip(plain)).toBe(plain);
  });
});

describe("engine download: build wiring", () => {
  const cfg = readFileSync("next.config.ts", "utf8");
  it("redirects the package in browser bundles only, by its bare name", () => {
    expect(cfg).toContain(`"@techstark/opencv-js": { browser: "./src/lib/opencv-browser.ts" }`);
    expect(readFileSync("src/lib/opencv-fallback.ts", "utf8")).toContain(`from "@techstark/opencv-js/dist/opencv.js"`);
    // the engine still imports the package itself (Node, tests and scripts get the real file)
    expect(readFileSync("src/engine/opencv-module.ts", "utf8")).toContain(`import cvExport from "@techstark/opencv-js";`);
  });
  it("serves /engine/* with a one-year immutable cache", () => {
    expect(cfg).toContain(`source: "/engine/:file"`);
    expect(cfg).toContain("public, max-age=31536000, immutable");
  });
  it("makes the file before dev and build; the .gz itself is not committed", () => {
    const pkg = JSON.parse(readFileSync("package.json", "utf8"));
    expect(pkg.scripts.prebuild).toContain("node scripts/gzip-opencv.mjs");
    expect(pkg.scripts.predev).toContain("node scripts/gzip-opencv.mjs");
    expect(readFileSync(".gitignore", "utf8")).toContain("public/engine/");
  });
  it("/demo/fool shows the download progress", () => {
    const src = readFileSync("src/app/demo/fool/FoolClient.tsx", "utf8");
    expect(src).toContain("onEngineLoad((s) => setBusy(engineLoadText(s)))");
  });
});

describe("engine download: progress text", async () => {
  const { engineLoadText } = await import("../src/lib/engine-load");
  it("reads Loading the checker… N%", () => {
    expect(engineLoadText({ phase: "download", loaded: 1_501_770, total: 3_754_423 })).toBe("Loading the checker… 40%");
    expect(engineLoadText({ phase: "download", loaded: 0, total: 3_754_423 })).toBe("Loading the checker… 0%");
    expect(engineLoadText({ phase: "start", loaded: 1, total: 1 })).toBe("Loading the checker… 100%");
    expect(engineLoadText({ phase: "fallback", loaded: 0, total: 0, source: "chunk" })).toBe("Loading the checker…");
  });
});

describe("engine download: fetch, progress and giving up", () => {
  afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
  const stream = (parts: Uint8Array[], hang = false) =>
    new ReadableStream<Uint8Array>({
      start(c) { for (const p of parts) c.enqueue(p); if (!hang) c.close(); },
    });

  it("returns every byte and reports progress up to 100%", async () => {
    const { fetchGz } = await import("../src/lib/opencv-browser");
    const { onEngineLoad } = await import("../src/lib/engine-load");
    const parts = [gz.subarray(0, 1_000_000), gz.subarray(1_000_000, 2_500_000), gz.subarray(2_500_000)].map((b) => new Uint8Array(b));
    vi.stubGlobal("fetch", vi.fn(async () => new Response(stream(parts))));
    const seen: number[] = [];
    const stop = onEngineLoad((s) => { if (s.phase === "download") seen.push(Math.floor((s.loaded / s.total) * 100)); });
    const got = await fetchGz();
    stop();
    expect(Buffer.from(got).equals(gz)).toBe(true);
    expect(seen.slice(-3)).toEqual([26, 66, 100]);
  });
  it("gives up on an HTTP error", async () => {
    const { fetchGz } = await import("../src/lib/opencv-browser");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("no", { status: 404 })));
    await expect(fetchGz()).rejects.toThrow("HTTP 404");
  });
  it("gives up after 30 s without a byte (no response at all)", async () => {
    vi.useFakeTimers();
    const { fetchGz, STALL_MS } = await import("../src/lib/opencv-browser");
    let aborted = false;
    vi.stubGlobal("fetch", vi.fn((_u: string, o: RequestInit) => new Promise<Response>((_, rej) => o.signal!.addEventListener("abort", () => { aborted = true; rej(new Error("aborted")); }))));
    const p = fetchGz();
    const check = expect(p).rejects.toThrow("no progress for 30 s");
    await vi.advanceTimersByTimeAsync(STALL_MS + 10);
    await check;
    expect(aborted).toBe(true);
  });
  it("gives up after 30 s without a byte mid-download, not while bytes keep coming", async () => {
    vi.useFakeTimers();
    const { fetchGz, STALL_MS } = await import("../src/lib/opencv-browser");
    let ctl!: ReadableStreamDefaultController<Uint8Array>;
    vi.stubGlobal("fetch", vi.fn(async () => new Response(new ReadableStream<Uint8Array>({ start(c) { ctl = c; } }))));
    const p = fetchGz();
    let failed: unknown = null;
    p.catch((e) => { failed = e; });
    for (let i = 0; i < 4; i++) { await vi.advanceTimersByTimeAsync(20_000); ctl.enqueue(new Uint8Array(1000)); } // 80 s, a byte every 20 s
    await vi.advanceTimersByTimeAsync(1);
    expect(failed).toBe(null);
    await vi.advanceTimersByTimeAsync(STALL_MS + 10);
    expect(String(failed)).toContain("no progress for 30 s");
  });
});

describe("engine download: the fallback gives a working opencv.js", () => {
  it("outside a browser page the gzip path fails and the bundled package is used", async () => {
    const info = vi.spyOn(console, "info").mockImplementation(() => {});
    const mod = await import("../src/lib/opencv-browser");
    const { engineLoadState } = await import("../src/lib/engine-load");
    const cv = await mod.default;
    info.mockRestore();
    expect(typeof cv.Mat).toBe("function");
    expect(engineLoadState().source).toBe("chunk");
    const m = new cv.Mat(2, 3, cv.CV_8UC1);
    expect([m.rows, m.cols]).toEqual([2, 3]);
    m.delete();
  }, 120_000);
});
