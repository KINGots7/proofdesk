/**
 * Shared state of the browser's opencv.js download (freeze exception, 2027-01-01), so a page can show
 * "Loading the checker… 40%". Written by src/lib/opencv-browser.ts, read by the pages. Kept on globalThis so every
 * chunk sees the same state. `window.__proofdeskEngine` is also read by the timing and capture scripts.
 */
export interface EngineLoadState {
  /** idle: nothing started; download: fetching the gzipped file; start: decompressed, starting opencv.js;
   *  fallback: loading the bundled chunk instead; ready; failed. */
  phase: "idle" | "download" | "start" | "fallback" | "ready" | "failed";
  /** Bytes of the gzipped file received so far and its size (download phase). */
  loaded: number;
  total: number;
  /** Which loader produced the engine: "gzip" (the hashed .gz file) or "chunk" (today's bundled chunk). */
  source?: "gzip" | "chunk";
  /** Why the gzipped file was not used, when the chunk was. */
  reason?: string;
}

type Holder = { state: EngineLoadState; listeners: Set<(s: EngineLoadState) => void> };
const G = globalThis as unknown as { __proofdeskEngineHolder?: Holder; __proofdeskEngine?: EngineLoadState };

function holder(): Holder {
  if (!G.__proofdeskEngineHolder) {
    G.__proofdeskEngineHolder = { state: { phase: "idle", loaded: 0, total: 0 }, listeners: new Set() };
    G.__proofdeskEngine = G.__proofdeskEngineHolder.state;
  }
  return G.__proofdeskEngineHolder;
}

export function engineLoadState(): EngineLoadState {
  return holder().state;
}

export function setEngineLoad(patch: Partial<EngineLoadState>): void {
  const h = holder();
  h.state = { ...h.state, ...patch };
  G.__proofdeskEngine = h.state;
  for (const l of h.listeners) l(h.state);
}

export function onEngineLoad(l: (s: EngineLoadState) => void): () => void {
  const h = holder();
  h.listeners.add(l);
  l(h.state);
  return () => { h.listeners.delete(l); };
}

/** The status line for a page: "Loading the checker… 40%" while the gzipped file downloads. */
export function engineLoadText(s: EngineLoadState): string {
  if (s.phase === "download" && s.total > 0) return `Loading the checker… ${Math.min(100, Math.floor((s.loaded / s.total) * 100))}%`;
  if (s.phase === "start") return "Loading the checker… 100%";
  return "Loading the checker…";
}
