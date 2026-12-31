import { afterEach, describe, expect, it, vi } from "vitest";

/** /c/demo 502 (2026-12-31): IdbStore opened IndexedDB in its constructor, which also runs during server rendering. */
describe("IdbStore without indexedDB (server rendering)", () => {
  afterEach(() => { vi.resetModules(); });

  it("creating it does not throw and leaves no rejected promise", async () => {
    expect(typeof (globalThis as { indexedDB?: unknown }).indexedDB).toBe("undefined");
    const rejections: unknown[] = [];
    const onRej = (e: unknown) => rejections.push(e);
    process.on("unhandledRejection", onRej);
    try {
      const { IdbStore, browserStore } = await import("../src/data/idb");
      expect(() => new IdbStore()).not.toThrow();
      expect(() => browserStore()).not.toThrow();
      await new Promise((r) => setTimeout(r, 20));
      expect(rejections).toEqual([]);
    } finally {
      process.off("unhandledRejection", onRej);
    }
  });

  it("opens IndexedDB only on first use, and only once", async () => {
    const open = vi.fn(() => { throw new Error("no IndexedDB here"); });
    vi.stubGlobal("indexedDB", { open });
    try {
      const { IdbStore } = await import("../src/data/idb");
      const s = new IdbStore();
      expect(open).not.toHaveBeenCalled();
      await expect(s.getCampaign("x")).rejects.toThrow("no IndexedDB here");
      await expect(s.listCampaigns()).rejects.toThrow("no IndexedDB here");
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
