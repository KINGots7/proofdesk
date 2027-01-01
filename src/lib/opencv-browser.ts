/**
 * Browser-only stand-in for `@techstark/opencv-js` (freeze exception, 2027-01-01: shrink the engine download).
 * next.config.ts aliases the package to this file for browser bundles only; Node, the scripts and the tests keep the
 * real package. The engine (src/engine/opencv.ts, unchanged) imports the package's default export and awaits it:
 * here that export is a thenable that resolves to the initialised opencv.js module.
 *
 * Loading (same opencv.js file, same version; only how it reaches the browser changes):
 *  1. fetch the gzipped copy of the original opencv.js (public/engine/opencv-<sha>.js.gz, made at build by
 *     scripts/gzip-opencv.mjs), decompress it with DecompressionStream, check its size and SHA-256 against the
 *     original file's, and run it from a blob: URL as a classic script (UTF-8; it sets `globalThis.cv`).
 *  2. If anything fails (no fetch/DecompressionStream, HTTP error, 30 s without a byte, bad size or hash, script or
 *     WebAssembly error), load today's bundled opencv.js chunk instead (src/lib/opencv-fallback.ts).
 * `?engine=chunk` in the page URL forces the fallback (for checks).
 */
import { OPENCV_GZ } from "./opencv-asset";
import { setEngineLoad } from "./engine-load";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type CV = any;

/** No bytes for this long (including waiting for the response) -> give up on the gzipped file. */
export const STALL_MS = 30_000;

const hex = (b: ArrayBuffer) => Array.from(new Uint8Array(b), (x) => x.toString(16).padStart(2, "0")).join("");

/** Fetch the gzipped file with progress; rejects on an HTTP error or after STALL_MS without a byte. Exported for tests. */
export async function fetchGz(): Promise<Uint8Array> {
  const ctrl = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let stall: (e: Error) => void = () => {};
  const stalled = new Promise<never>((_, reject) => { stall = reject; });
  // (re)start the 30 s "no progress" timer: on expiry abort the fetch and give up on the gzipped file
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { ctrl.abort(); stall(new Error(`no progress for ${STALL_MS / 1000} s`)); }, STALL_MS);
  };
  const run = async () => {
    const res = await fetch(OPENCV_GZ.url, { signal: ctrl.signal });
    if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
    arm();
    const reader = res.body.getReader();
    const parts: Uint8Array[] = [];
    let loaded = 0;
    let total: number = OPENCV_GZ.gzBytes;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      arm();
      if (loaded === 0 && !(value[0] === 0x1f && value[1] === 0x8b)) total = OPENCV_GZ.rawBytes; // already decoded by the browser (Content-Encoding)
      parts.push(value);
      loaded += value.byteLength;
      setEngineLoad({ phase: "download", loaded, total });
    }
    const all = new Uint8Array(loaded);
    let o = 0;
    for (const p of parts) { all.set(p, o); o += p.byteLength; }
    return all;
  };
  arm();
  try {
    return await Promise.race([run(), stalled]);
  } finally {
    clearTimeout(timer);
  }
}

export async function gunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (!(bytes[0] === 0x1f && bytes[1] === 0x8b)) return bytes; // the browser already decompressed it
  const stream = new Blob([bytes as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

function runScript(js: Uint8Array): Promise<CV> {
  return new Promise((resolve, reject) => {
    const g = globalThis as unknown as { cv?: CV };
    const before = g.cv;
    const url = URL.createObjectURL(new Blob([js as BlobPart], { type: "text/javascript;charset=utf-8" }));
    const s = document.createElement("script");
    s.src = url;
    s.async = true;
    const onErr = (e: ErrorEvent) => { if (e.filename === url) { cleanup(); reject(e.error ?? new Error(e.message)); } };
    const cleanup = () => { URL.revokeObjectURL(url); s.remove(); window.removeEventListener("error", onErr); };
    window.addEventListener("error", onErr);
    s.onerror = () => { cleanup(); reject(new Error("script error")); };
    s.onload = () => {
      cleanup();
      const cv = g.cv;
      if (before === undefined) delete g.cv; // keep the page's globals as with the bundled chunk
      if (!cv || cv === before) reject(new Error("opencv.js did not load"));
      else resolve(cv);
    };
    document.head.appendChild(s);
  });
}

/** The gzipped file, decompressed and checked, started, awaited until its WebAssembly runtime is ready. */
async function loadGzip(): Promise<CV> {
  if (new URLSearchParams(location.search).get("engine") === "chunk") throw new Error("forced by ?engine=chunk");
  if (typeof DecompressionStream !== "function" || typeof fetch !== "function" || typeof ReadableStream !== "function" || !crypto?.subtle) {
    throw new Error("browser lacks fetch streams, DecompressionStream or crypto.subtle");
  }
  setEngineLoad({ phase: "download", loaded: 0, total: OPENCV_GZ.gzBytes });
  const js = await gunzip(await fetchGz());
  if (js.byteLength !== OPENCV_GZ.rawBytes) throw new Error(`size ${js.byteLength} != ${OPENCV_GZ.rawBytes}`);
  const sha = hex(await crypto.subtle.digest("SHA-256", js as BufferSource));
  if (sha !== OPENCV_GZ.sha256) throw new Error("SHA-256 differs from the original opencv.js");
  setEngineLoad({ phase: "start" });
  // opencv.js's export is a Promise that resolves once its WebAssembly runtime is initialised (it rejects on a wasm error)
  const cv = await runScript(js);
  if (!cv?.Mat) throw new Error("opencv.js runtime not initialised");
  return cv;
}

async function loadChunk(): Promise<CV> {
  const { opencvExport } = await import("./opencv-fallback");
  const mod: CV = opencvExport;
  return mod?.default && !mod.Mat ? mod.default : mod;
}

async function load(): Promise<CV> {
  try {
    const cv = await loadGzip();
    setEngineLoad({ phase: "ready", source: "gzip" });
    return cv;
  } catch (e) {
    const reason = e instanceof Error ? e.message : String(e);
    console.info(`[proofdesk] engine: using the bundled chunk (${reason})`);
    setEngineLoad({ phase: "fallback", source: "chunk", reason });
    try {
      return await loadChunk();
    } catch (e2) {
      setEngineLoad({ phase: "failed" });
      throw e2;
    }
  }
}

let loading: Promise<CV> | null = null;

/** Thenable export: starts the load on the first await; a failed load is retried on the next await. */
const opencvBrowser = {
  then<T, E = never>(onOk?: (cv: CV) => T | PromiseLike<T>, onErr?: (e: unknown) => E | PromiseLike<E>): Promise<T | E> {
    if (!loading) loading = load().catch((e) => { loading = null; throw e; });
    return loading.then(onOk, onErr);
  },
};

export default opencvBrowser;
