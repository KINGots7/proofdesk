/**
 * Phase 2: Store backed by the Amplify Gen 3 backend (Postgres, RLS: a reviewer sees only their own campaigns) and the
 * private S3 bucket (images through short-lived GET links from /api/reviewer/images). Used by the signed-in reviewer's
 * dashboard. Contributors never use it: they upload through /api/public/submissions.
 * Grey images (second stage) are recomputed from the image in the browser and kept in memory only.
 */
import type { Store } from "./store";
import type { Campaign, StoredFingerprint, Submission, SubmissionStatus } from "./types";
import type { Fingerprint } from "@/engine/types";
import { accessToken, backend } from "@/lib/backend";
import { GET_URL_REFRESH_MS } from "@/server/validate";

/** A reviewer's GET link is reused only while younger than GET_URL_REFRESH_MS (links expire after 300 s). */
export const isFreshLink = (l: { at: number } | undefined, now: number) => !!l && now - l.at < GET_URL_REFRESH_MS;

interface CampaignRow { id: string; name: string; rules: string; ends_at: string; created_at: string; must_include?: string[] | null }
interface SubmissionRow {
  id: string; campaign_id: string; name: string; handle: string; proof_url: string; submitted_at: string; status: SubmissionStatus | "uploading";
  checked: boolean; matches: Submission["matches"]; reason: string | null; decided_at: string | null; redo_count: number; source: string;
}

const toCampaign = (r: CampaignRow): Campaign => ({ id: r.id, name: r.name, rules: r.rules, endsAt: r.ends_at, createdAt: r.created_at, mustInclude: r.must_include ?? [] });
/** Phase 4: must_include is read and written only in builds with the AI rule check (the column comes with its migration). */
const AI = process.env.AI_RULES_ENABLED === "1";
const CAMPAIGN_COLS = `id, name, rules, ends_at, created_at${AI ? ", must_include" : ""}`;
const mustCol = (m: string[] | undefined) => (AI ? { must_include: m ?? [] } : {});
const toSubmission = (r: SubmissionRow): Submission => ({
  id: r.id, campaignId: r.campaign_id, name: r.name, handle: r.handle, proofUrl: r.proof_url, submittedAt: new Date(r.submitted_at).toISOString(),
  status: r.status === "uploading" ? "pending" : r.status, matches: r.matches ?? [], reason: r.reason ?? undefined, decidedAt: r.decided_at ?? undefined,
  redoCount: r.redo_count, source: "form", checked: r.checked,
});
const SUB_COLS = "id, campaign_id, name, handle, proof_url, submitted_at, status, checked, matches, reason, decided_at, redo_count, source";

function fail(what: string, e: { code?: string; message?: string } | null): never {
  throw new Error(`${what}: ${e?.message ?? "unknown error"}${e?.code ? ` (${e.code})` : ""}`);
}

export class CloudStore implements Store {
  private images = new Map<string, Promise<Blob | undefined>>();
  private greys = new Map<string, Uint8Array>();
  private urls = new Map<string, { url: string; at: number }>();
  constructor(private fetchFn: typeof fetch = (...a) => fetch(...a), private now: () => number = Date.now) {}
  private fps = new Map<string, Fingerprint>();

  async putCampaign(c: Campaign) {
    const { error } = await backend().from("campaigns").update({ name: c.name, rules: c.rules, ends_at: c.endsAt, ...mustCol(c.mustInclude) }).eq("id", c.id);
    if (error) fail("Could not save the campaign", error);
  }
  /** New campaign owned by the signed-in reviewer (owner_id is set by the database). */
  async createCampaign(input: { name: string; rules: string; endsAt: string; mustInclude?: string[] }): Promise<Campaign> {
    const { data, error } = await backend().from("campaigns").insert({ name: input.name, rules: input.rules, ends_at: input.endsAt, ...mustCol(input.mustInclude) }).select(CAMPAIGN_COLS).single();
    if (error && (error.code === "PT429" || (error as { status?: number }).status === 429)) throw new Error(error.message || "You have reached the campaign limit (20).");
    if (error || !data) fail("Could not create the campaign", error);
    return toCampaign(data as unknown as CampaignRow);
  }
  async getCampaign(id: string) {
    const { data, error } = await backend().from("campaigns").select(CAMPAIGN_COLS).eq("id", id).maybeSingle();
    if (error) fail("Could not load the campaign", error);
    return data ? toCampaign(data as unknown as CampaignRow) : undefined;
  }
  async listCampaigns() {
    const { data, error } = await backend().from("campaigns").select(CAMPAIGN_COLS).order("created_at", { ascending: false });
    if (error) fail("Could not load your campaigns", error);
    return (data as unknown as CampaignRow[]).map(toCampaign);
  }
  /** Reviewer writes: only the review columns (the table grants nothing else). */
  async putSubmission(s: Submission) {
    const { error } = await backend().from("submissions").update({ status: s.status, reason: s.reason ?? null, decided_at: s.decidedAt ?? null, checked: !!s.checked, matches: s.matches }).eq("id", s.id);
    if (error) fail("Could not save the submission", error);
  }
  async getSubmission(id: string) {
    const { data, error } = await backend().from("submissions").select(SUB_COLS).eq("id", id).maybeSingle();
    if (error) fail("Could not load the submission", error);
    return data && (data as SubmissionRow).status !== "uploading" ? toSubmission(data as SubmissionRow) : undefined;
  }
  async listSubmissions(campaignId: string) {
    const { data, error } = await backend().from("submissions").select(SUB_COLS).eq("campaign_id", campaignId).neq("status", "uploading").order("submitted_at", { ascending: true });
    if (error) fail("Could not load the submissions", error);
    return (data as SubmissionRow[]).map(toSubmission);
  }
  async deleteSubmission(id: string) {
    const { error } = await backend().from("submissions").delete().eq("id", id);
    if (error) fail("Could not delete the submission", error);
  }
  async putFingerprint(f: StoredFingerprint) {
    const s = await this.getSubmission(f.submissionId);
    if (!s) throw new Error("Submission not found");
    const { error } = await backend().from("fingerprints").upsert({ submission_id: f.submissionId, campaign_id: s.campaignId, fp: f.fp }, { onConflict: "submission_id" });
    if (error) fail("Could not save the fingerprint", error);
    this.fps.set(f.submissionId, f.fp);
  }
  async getFingerprint(submissionId: string) {
    const hit = this.fps.get(submissionId);
    if (hit) return { submissionId, fp: hit };
    const { data, error } = await backend().from("fingerprints").select("fp").eq("submission_id", submissionId).maybeSingle();
    if (error) fail("Could not load the fingerprint", error);
    if (!data) return undefined;
    this.fps.set(submissionId, (data as { fp: Fingerprint }).fp);
    return { submissionId, fp: (data as { fp: Fingerprint }).fp };
  }
  async putImage(): Promise<void> {
    throw new Error("Contributors upload their screenshot through the campaign's submission link");
  }
  /**
   * Short-lived GET links for many proofs at once (only the ones this reviewer may see). Links last 300 s; a link
   * older than GET_URL_REFRESH_MS (240 s) is fetched again before use, so a link is never used after it expired.
   */
  async imageUrls(ids: string[]): Promise<Record<string, string>> {
    const now = this.now();
    const need = ids.filter((id) => !isFreshLink(this.urls.get(id), now));
    for (let i = 0; i < need.length; i += 100) {
      const jwt = await accessToken();
      if (!jwt) throw new Error("Sign in first");
      const r = await this.fetchFn("/api/reviewer/images", { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${jwt}` }, body: JSON.stringify({ ids: need.slice(i, i + 100) }) });
      if (!r.ok) throw new Error(`Could not get image links (${r.status})`);
      const at = this.now();
      for (const [id, url] of Object.entries(((await r.json()) as { urls: Record<string, string> }).urls)) this.urls.set(id, { url, at });
    }
    return Object.fromEntries(ids.filter((id) => this.urls.has(id)).map((id) => [id, this.urls.get(id)!.url]));
  }
  /** Download a proof; if the download fails, get a new link and try once more. */
  getImage(id: string): Promise<Blob | undefined> {
    let p = this.images.get(id);
    if (!p) {
      p = (async () => {
        for (let attempt = 0; attempt < 2; attempt++) {
          const url = (await this.imageUrls([id]))[id];
          if (!url) return undefined;
          const r = await this.fetchFn(url).catch(() => null);
          if (r?.ok) return r.blob();
          this.urls.delete(id);
          if (attempt === 1) throw new Error(`Could not download the proof image (${r ? r.status : "network error"})`);
        }
        return undefined;
      })();
      p.catch(() => this.images.delete(id));
      this.images.set(id, p);
    }
    return p;
  }
  async putGrey(id: string, bytes: Uint8Array) { this.greys.set(id, bytes); }
  async getGrey(id: string) { return this.greys.get(id); }
}
