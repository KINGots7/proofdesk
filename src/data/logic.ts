/**
 * Campaign / submission workflow on top of a Store. Engine-agnostic: the duplicate check is injected as a
 * `Checker`, so the rules (status transitions, one redo) are unit-tested without OpenCV.
 */
import type { Store } from "./store";
import type { Campaign, MatchRef, Submission, SubmissionStatus } from "./types";

export const MAX_REDOS = 1;

/** Runs the duplicate check of `sub` against `earlier` submissions and stores what it needs (fingerprint). */
export type Checker = (sub: Submission, earlier: Submission[], image: Blob | undefined) => Promise<MatchRef[]>;

export const newId = () =>
  (globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}`).replace(/-/g, "").slice(0, 12);

export async function createCampaign(store: Store, input: { name: string; rules: string; endsAt: string }, now = new Date()): Promise<Campaign> {
  const name = input.name.trim();
  if (!name) throw new Error("Campaign name is required");
  const c: Campaign = { id: newId(), name, rules: input.rules.trim(), endsAt: input.endsAt, createdAt: now.toISOString() };
  await store.putCampaign(c);
  return c;
}

export interface SubmissionInput {
  name: string;
  handle: string;
  proofUrl: string;
  image?: Blob;
  imageSrc?: string;
  source?: Submission["source"];
}

const statusFrom = (matches: MatchRef[]): SubmissionStatus => (matches.some((m) => m.result.isDuplicate) ? "flagged" : "pending");

export function normaliseHandle(h: string): string {
  const t = h.trim().replace(/^https?:\/\/(www\.)?(x|twitter)\.com\//i, "").replace(/^@/, "");
  return t ? `@${t}` : "";
}

export async function submitProof(store: Store, campaignId: string, input: SubmissionInput, check: Checker, now = new Date()): Promise<Submission> {
  const campaign = await store.getCampaign(campaignId);
  if (!campaign) throw new Error("Campaign not found");
  if (!input.image && !input.imageSrc) throw new Error("A screenshot is required");
  const earlier = (await store.listSubmissions(campaignId)).filter((s) => s.submittedAt <= now.toISOString());
  const sub: Submission = {
    id: newId(),
    campaignId,
    name: input.name.trim(),
    handle: normaliseHandle(input.handle),
    proofUrl: input.proofUrl.trim(),
    submittedAt: now.toISOString(),
    imageSrc: input.imageSrc,
    status: "pending",
    matches: [],
    redoCount: 0,
    source: input.source ?? "form",
  };
  if (input.image) await store.putImage(sub.id, input.image);
  sub.matches = await check(sub, earlier, input.image);
  sub.status = statusFrom(sub.matches);
  await store.putSubmission(sub);
  return sub;
}

export type ReviewAction = "approve" | "reject" | "redo";

/** Which reviewer actions are allowed from a status. Decisions can be changed; a redo can only be asked once. */
export function allowedActions(s: Submission): ReviewAction[] {
  const out: ReviewAction[] = [];
  if (s.status !== "approved") out.push("approve");
  if (s.status !== "rejected") out.push("reject");
  if (s.status !== "redo-requested" && s.redoCount < MAX_REDOS) out.push("redo");
  return out;
}

export async function review(store: Store, id: string, action: ReviewAction, reason = "", now = new Date()): Promise<Submission> {
  const s = await store.getSubmission(id);
  if (!s) throw new Error("Submission not found");
  if (!allowedActions(s).includes(action)) throw new Error(`Cannot ${action} a submission that is ${s.status}${action === "redo" && s.redoCount >= MAX_REDOS ? " (redo already used)" : ""}`);
  if (action === "reject" && !reason.trim()) throw new Error("A reason is required to reject");
  s.status = action === "approve" ? "approved" : action === "reject" ? "rejected" : "redo-requested";
  s.reason = reason.trim() || undefined;
  s.decidedAt = now.toISOString();
  await store.putSubmission(s);
  return s;
}

export function canRedo(s: Submission): boolean {
  return (s.status === "rejected" || s.status === "redo-requested") && s.redoCount < MAX_REDOS;
}

/** The contributor's one redo: replaces the proof and re-runs the duplicate check against everyone else. */
export async function submitRedo(store: Store, id: string, input: { proofUrl: string; image?: Blob }, check: Checker, now = new Date()): Promise<Submission> {
  const s = await store.getSubmission(id);
  if (!s) throw new Error("Submission not found");
  if (!canRedo(s)) throw new Error(s.redoCount >= MAX_REDOS ? "You have already used your one redo" : "A redo is only possible after a rejection or a redo request");
  if (!input.image) throw new Error("A screenshot is required");
  const others = (await store.listSubmissions(s.campaignId)).filter((o) => o.id !== s.id);
  s.proofUrl = input.proofUrl.trim() || s.proofUrl;
  s.submittedAt = now.toISOString();
  s.imageSrc = undefined;
  s.redoCount += 1;
  s.reason = undefined;
  s.decidedAt = undefined;
  await store.putImage(s.id, input.image);
  s.matches = await check(s, others, input.image);
  s.status = statusFrom(s.matches);
  await store.putSubmission(s);
  return s;
}

/** Matches involving `s` in both directions (its own, and later submissions that matched it). */
export function matchesFor(s: Submission, all: Submission[]): Array<{ other: Submission; ref: MatchRef; sIsA: boolean }> {
  const byId = new Map(all.map((x) => [x.id, x]));
  const out: Array<{ other: Submission; ref: MatchRef; sIsA: boolean }> = [];
  for (const m of s.matches) {
    const o = byId.get(m.otherId);
    if (o && m.result.isDuplicate) out.push({ other: o, ref: m, sIsA: false });
  }
  for (const o of all)
    for (const m of o.matches) if (m.otherId === s.id && m.result.isDuplicate) out.push({ other: o, ref: m, sIsA: true });
  return out;
}
