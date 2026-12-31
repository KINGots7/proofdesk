/** IndexedDB implementation of Store (browser only). Image blobs are stored in IndexedDB for now. */
import type { Store } from "./store";
import type { Campaign, StoredFingerprint, Submission } from "./types";

const DB = "proofdesk";
/** 2 = Phase 1.5 ("greys" store: 585 px greyscale image per proof). */
const VERSION = 2;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export class IdbStore implements Store {
  /** Opened on first use, never in the constructor: pages that import this module are also rendered on the server, where indexedDB does not exist. */
  private opened: Promise<IDBDatabase> | null = null;
  private get db(): Promise<IDBDatabase> {
    return (this.opened ??= new Promise((res, rej) => {
      const open = indexedDB.open(DB, VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        const has = (n: string) => db.objectStoreNames.contains(n);
        if (!has("campaigns")) db.createObjectStore("campaigns", { keyPath: "id" });
        if (!has("submissions")) db.createObjectStore("submissions", { keyPath: "id" }).createIndex("campaignId", "campaignId");
        if (!has("fingerprints")) db.createObjectStore("fingerprints", { keyPath: "submissionId" });
        if (!has("images")) db.createObjectStore("images");
        if (!has("greys")) db.createObjectStore("greys");
      };
      open.onsuccess = () => res(open.result);
      open.onerror = () => rej(open.error);
    }));
  }
  private async os(name: string, mode: IDBTransactionMode = "readonly") {
    return (await this.db).transaction(name, mode).objectStore(name);
  }
  async putCampaign(c: Campaign) { await req((await this.os("campaigns", "readwrite")).put(c)); }
  async getCampaign(id: string) { return req<Campaign | undefined>((await this.os("campaigns")).get(id)); }
  async listCampaigns() { return req<Campaign[]>((await this.os("campaigns")).getAll()); }
  async putSubmission(s: Submission) { await req((await this.os("submissions", "readwrite")).put(s)); }
  async getSubmission(id: string) { return req<Submission | undefined>((await this.os("submissions")).get(id)); }
  async listSubmissions(campaignId: string) {
    return req<Submission[]>((await this.os("submissions")).index("campaignId").getAll(campaignId));
  }
  async deleteSubmission(id: string) { await req((await this.os("submissions", "readwrite")).delete(id)); }
  async putFingerprint(f: StoredFingerprint) { await req((await this.os("fingerprints", "readwrite")).put(f)); }
  async getFingerprint(id: string) { return req<StoredFingerprint | undefined>((await this.os("fingerprints")).get(id)); }
  async putImage(id: string, blob: Blob) { await req((await this.os("images", "readwrite")).put(blob, id)); }
  async getImage(id: string) { return req<Blob | undefined>((await this.os("images")).get(id)); }
  async putGrey(id: string, bytes: Uint8Array) { await req((await this.os("greys", "readwrite")).put(bytes, id)); }
  async getGrey(id: string) { return req<Uint8Array | undefined>((await this.os("greys")).get(id)); }
}

let store: IdbStore | null = null;
export function browserStore(): IdbStore {
  store ??= new IdbStore();
  return store;
}
