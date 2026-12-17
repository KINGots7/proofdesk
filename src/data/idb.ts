/** IndexedDB implementation of Store (browser only). Image blobs are stored in IndexedDB for now. */
import type { Store } from "./store";
import type { Campaign, StoredFingerprint, Submission } from "./types";

const DB = "proofdesk";
const VERSION = 1;

function req<T>(r: IDBRequest<T>): Promise<T> {
  return new Promise((res, rej) => {
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}

export class IdbStore implements Store {
  private db: Promise<IDBDatabase>;
  constructor() {
    this.db = new Promise((res, rej) => {
      const open = indexedDB.open(DB, VERSION);
      open.onupgradeneeded = () => {
        const db = open.result;
        db.createObjectStore("campaigns", { keyPath: "id" });
        db.createObjectStore("submissions", { keyPath: "id" }).createIndex("campaignId", "campaignId");
        db.createObjectStore("fingerprints", { keyPath: "submissionId" });
        db.createObjectStore("images");
      };
      open.onsuccess = () => res(open.result);
      open.onerror = () => rej(open.error);
    });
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
  async putFingerprint(f: StoredFingerprint) { await req((await this.os("fingerprints", "readwrite")).put(f)); }
  async getFingerprint(id: string) { return req<StoredFingerprint | undefined>((await this.os("fingerprints")).get(id)); }
  async putImage(id: string, blob: Blob) { await req((await this.os("images", "readwrite")).put(blob, id)); }
  async getImage(id: string) { return req<Blob | undefined>((await this.os("images")).get(id)); }
}

let store: IdbStore | null = null;
export function browserStore(): IdbStore {
  store ??= new IdbStore();
  return store;
}
