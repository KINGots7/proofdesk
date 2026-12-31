/**
 * Storage interface. Implementations: MemoryStore (tests, demo fallback) and IdbStore (browser IndexedDB).
 * Later: Amplify Postgres (data API) for records + S3 for image blobs, behind the same interface.
 */
import type { Campaign, StoredFingerprint, Submission } from "./types";

export interface Store {
  putCampaign(c: Campaign): Promise<void>;
  getCampaign(id: string): Promise<Campaign | undefined>;
  listCampaigns(): Promise<Campaign[]>;
  putSubmission(s: Submission): Promise<void>;
  getSubmission(id: string): Promise<Submission | undefined>;
  listSubmissions(campaignId: string): Promise<Submission[]>;
  deleteSubmission(id: string): Promise<void>;
  putFingerprint(f: StoredFingerprint): Promise<void>;
  getFingerprint(submissionId: string): Promise<StoredFingerprint | undefined>;
  putImage(submissionId: string, blob: Blob): Promise<void>;
  getImage(submissionId: string): Promise<Blob | undefined>;
  /** Phase 1.5: the proof's 585 px wide greyscale image for the difference check (engine encodeGrey() bytes). */
  putGrey(submissionId: string, bytes: Uint8Array): Promise<void>;
  getGrey(submissionId: string): Promise<Uint8Array | undefined>;
}

export class MemoryStore implements Store {
  campaigns = new Map<string, Campaign>();
  submissions = new Map<string, Submission>();
  fingerprints = new Map<string, StoredFingerprint>();
  images = new Map<string, Blob>();
  greys = new Map<string, Uint8Array>();
  async putCampaign(c: Campaign) { this.campaigns.set(c.id, structuredClone(c)); }
  async getCampaign(id: string) { const c = this.campaigns.get(id); return c && structuredClone(c); }
  async listCampaigns() { return [...this.campaigns.values()].map((c) => structuredClone(c)); }
  async putSubmission(s: Submission) { this.submissions.set(s.id, structuredClone(s)); }
  async getSubmission(id: string) { const s = this.submissions.get(id); return s && structuredClone(s); }
  async listSubmissions(campaignId: string) {
    return [...this.submissions.values()].filter((s) => s.campaignId === campaignId).map((s) => structuredClone(s));
  }
  async deleteSubmission(id: string) { this.submissions.delete(id); }
  async putFingerprint(f: StoredFingerprint) { this.fingerprints.set(f.submissionId, f); }
  async getFingerprint(id: string) { return this.fingerprints.get(id); }
  async putImage(id: string, blob: Blob) { this.images.set(id, blob); }
  async getImage(id: string) { return this.images.get(id); }
  async putGrey(id: string, bytes: Uint8Array) { this.greys.set(id, bytes); }
  async getGrey(id: string) { return this.greys.get(id); }
}
