/**
 * Campaign / submission workflow on top of a Store. Engine-agnostic: the duplicate check is injected as a
 * `Checker`, so the rules (status transitions, one redo) are unit-tested without OpenCV.
 */
import type { CompareResult, Verdict } from "@/engine/types";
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

/** Verdict of a stored comparison. Results stored before Phase 1 have no verdict: any old flag becomes "needs-a-look". */
export function verdictOf(r: CompareResult): Verdict {
  return r.verdict ?? (r.isDuplicate ? "needs-a-look" : "not-flagged");
}
/** Strength order of verdicts (Phase 1.6: "same-post" sits between a flag and no match). */
export const VERDICT_RANK: Record<Verdict, number> = { "likely-copy": 3, "needs-a-look": 2, "same-post": 1, "not-flagged": 0 };
const RANK = VERDICT_RANK;

/** The two flag levels. "same-post" (Same post, different screenshot) is NOT a flag: it is shown, but does not flag. */
export const isFlagVerdict = (v: Verdict) => v === "likely-copy" || v === "needs-a-look";

/**
 * "flagged" covers both verdict levels ("Likely copy" and "Needs a look"): neither is cleared automatically, a reviewer
 * decides. A submission is flagged only by its OWN matches against earlier submissions, never by later ones.
 * Matches that are only "same-post" leave it pending (shown in their own filter, never hidden).
 */
const statusFrom = (matches: MatchRef[]): SubmissionStatus => (matches.some((m) => isFlagVerdict(verdictOf(m.result))) ? "flagged" : "pending");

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
  sub.checked = !!input.image; // the checker needs the image; a link-only proof is not checked
  sub.status = statusFrom(sub.matches);
  await store.putSubmission(sub);
  return sub;
}

/**
 * Phase 3C: a proof counts as checked only once the duplicate check really ran on it (`checked` true). Cloud proofs
 * start unchecked (`checked` false) until a reviewer's browser checked them. Demo proofs (precomputed matches, no
 * `checked` field) are checked.
 */
export const isChecked = (s: Submission): boolean => s.checked !== false;

/**
 * Phase 2: the duplicate check of a submission that is already stored (cloud campaigns: the contributor uploaded the
 * image; the reviewer's browser fingerprints it and compares it with every EARLIER submission). Sets the matches,
 * the status (only while it is still undecided) and `checked`, and saves them. Run in submit order, so the earlier
 * submissions' fingerprints exist.
 */
export async function checkStoredSubmission(store: Store, sub: Submission, all: Submission[], check: Checker): Promise<Submission> {
  const earlier = all.filter((o) => o.id !== sub.id && (o.submittedAt < sub.submittedAt || (o.submittedAt === sub.submittedAt && o.id < sub.id)));
  const image = await store.getImage(sub.id);
  if (!image) throw new Error("The proof image is not available");
  const s = { ...sub, matches: await check(sub, earlier, image), checked: true };
  if (s.status === "pending" || s.status === "flagged") s.status = statusFrom(s.matches);
  await store.putSubmission(s);
  return s;
}

/**
 * Phase 3C "Run check again": re-checks ONE stored proof against the earlier ones with the current engine and saves the
 * new matches (status only while undecided). Every other proof keeps the result it has.
 */
export async function recheckSubmission(store: Store, id: string, check: Checker): Promise<Submission> {
  const sub = await store.getSubmission(id);
  if (!sub) throw new Error("Submission not found");
  return checkStoredSubmission(store, sub, await store.listSubmissions(sub.campaignId), check);
}

/** Phase 2: submissions still waiting for their duplicate check, oldest first. */
export function uncheckedInOrder(all: Submission[]): Submission[] {
  return all.filter((s) => s.checked === false).sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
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

/**
 * The contributor's one redo: replaces the proof and re-runs the duplicate check against everyone else. The redo gets
 * the current time as its submit time, so it is the latest submission and only it can be flagged by these matches.
 */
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
  // Matches that later submissions made against the replaced image no longer apply (the image is gone): drop them,
  // and a submission flagged only by such a match goes back to pending. Decisions already taken are kept.
  for (const o of others) {
    if (!o.matches.some((m) => m.otherId === s.id)) continue;
    o.matches = o.matches.filter((m) => m.otherId !== s.id);
    if (o.status === "flagged") o.status = statusFrom(o.matches);
    await store.putSubmission(o);
  }
  s.matches = await check(s, others, input.image);
  s.status = statusFrom(s.matches);
  await store.putSubmission(s);
  return s;
}

export interface MatchView {
  other: Submission;
  ref: MatchRef;
  verdict: Verdict;
}

/**
 * How strong a match is, for ordering (Phase 1.6 fallback: "Needs a look" sorted by strongest match). Compared in
 * order: share of differing content areas in the difference check (lower = stronger; not lined up / not run = weakest),
 * then share of differing status-bar areas, then first-stage matching features (more = stronger).
 */
export function compareMatchStrength(a: CompareResult, b: CompareResult): number {
  const frac = (r: CompareResult, part: "body" | "bar") => {
    const d = r.difference;
    if (!d || !d.aligned || !d[part].tiles) return 2;
    return d[part].differ / d[part].tiles;
  };
  return frac(a, "body") - frac(b, "body") || frac(a, "bar") - frac(b, "bar") || (b.metrics?.contentInliers ?? 0) - (a.metrics?.contentInliers ?? 0);
}

const byStrength = (x: MatchView, y: MatchView) => RANK[y.verdict] - RANK[x.verdict] || compareMatchStrength(x.ref.result, y.ref.result);

/**
 * Queue order for the "Needs a look" filter: strongest match first (compareMatchStrength of each submission's
 * strongest own match), so the closest pairs are reviewed first.
 */
export function sortByStrongestMatch(subs: Submission[], all: Submission[]): Submission[] {
  const top = new Map(subs.map((s) => [s.id, ownMatches(s, all)[0]]));
  return [...subs].sort((a, b) => {
    const ta = top.get(a.id), tb = top.get(b.id);
    if (!ta || !tb) return ta ? -1 : tb ? 1 : 0;
    return compareMatchStrength(ta.ref.result, tb.ref.result) || b.submittedAt.localeCompare(a.submittedAt);
  });
}

/**
 * The submission's own matches against EARLIER submissions (the only ones that flag it), strongest first.
 * The earlier (matched) submission is never flagged by this match; see laterMatches().
 */
export function ownMatches(s: Submission, all: Submission[]): MatchView[] {
  const byId = new Map(all.map((x) => [x.id, x]));
  const out: MatchView[] = [];
  for (const m of s.matches) {
    const o = byId.get(m.otherId);
    const verdict = verdictOf(m.result);
    if (o && verdict !== "not-flagged") out.push({ other: o, ref: m, verdict });
  }
  return out.sort(byStrength);
}

/** Later submissions that matched `s` (information for the reviewer only; they do not flag `s`). */
export function laterMatches(s: Submission, all: Submission[]): MatchView[] {
  const out: MatchView[] = [];
  for (const o of all)
    for (const m of o.matches) {
      const verdict = verdictOf(m.result);
      if (m.otherId === s.id && verdict !== "not-flagged") out.push({ other: o, ref: m, verdict });
    }
  return out.sort(byStrength);
}

/** Strongest verdict among the submission's own matches (against earlier submissions). */
export function submissionVerdict(s: Submission): Verdict {
  let v: Verdict = "not-flagged";
  for (const m of s.matches) if (RANK[verdictOf(m.result)] > RANK[v]) v = verdictOf(m.result);
  return v;
}

/** Submission numbers in the campaign: oldest = #1 (by submit time, then id). */
export function submissionNumbers(all: Submission[]): Map<string, number> {
  const sorted = [...all].sort((a, b) => a.submittedAt.localeCompare(b.submittedAt) || a.id.localeCompare(b.id));
  return new Map(sorted.map((s, i) => [s.id, i + 1]));
}

/**
 * Reviewer-facing label: "Likely copy of #3", "Needs a look: possible copy of #3",
 * "Same post, different screenshot (#3)" (Phase 1.6, not flagged), "Not flagged".
 */
export function verdictLabel(v: Verdict, otherNumber?: number): string {
  if (v === "likely-copy") return otherNumber ? `Likely copy of #${otherNumber}` : "Likely copy";
  if (v === "needs-a-look") return otherNumber ? `Needs a look: possible copy of #${otherNumber}` : "Needs a look";
  if (v === "same-post") return otherNumber ? `Same post, different screenshot (#${otherNumber})` : "Same post, different screenshot";
  return "Not flagged";
}

const SHORT: Record<Exclude<Verdict, "not-flagged">, string> = { "likely-copy": "Likely copy", "needs-a-look": "Needs a look", "same-post": "Same post" };

/** Compact form for narrow places (queue status column): "Likely copy · #3", "Needs a look · #3", "Same post · #3", "Not flagged". */
export function shortVerdictLabel(v: Verdict, otherNumber?: number): string {
  if (v === "not-flagged") return "Not flagged";
  return otherNumber ? `${SHORT[v]} · #${otherNumber}` : SHORT[v];
}

/** Lower-case form for match buttons: "likely copy", "needs a look", "same post". */
export const verdictWord = (v: Verdict) => (v === "not-flagged" ? "not flagged" : SHORT[v].toLowerCase());

/** What a contributor may see: flags ("Likely copy" and "Needs a look") are internal, so "flagged" shows as pending. */
export function contributorStatus(s: Submission): SubmissionStatus {
  return s.status === "flagged" ? "pending" : s.status;
}

/**
 * Review-queue filters. "likely-copy" / "needs-a-look" = flagged submissions awaiting a decision, by verdict level.
 * "same-post" (Phase 1.6) = submissions whose strongest own match is "Same post, different screenshot", whatever their
 * decision: not flagged, but always reachable from their own filter (and in "All").
 */
export const QUEUE_FILTERS = ["all", "likely-copy", "needs-a-look", "pending", "approved", "rejected", "redo-requested", "same-post"] as const;
export type QueueFilter = (typeof QUEUE_FILTERS)[number];
export function inQueueFilter(s: Submission, f: QueueFilter): boolean {
  if (f === "all") return true;
  if (f === "likely-copy" || f === "needs-a-look") return s.status === "flagged" && submissionVerdict(s) === f;
  if (f === "same-post") return submissionVerdict(s) === "same-post";
  return s.status === f;
}

/**
 * Redo fix (cloud campaigns): what a contributor's status page offers. On real campaigns a redo arrives as a NEW
 * submission through the campaign link, so a "Redo requested" proof gets a "Submit a new proof" link while the
 * campaign is open ("submit-new"), or a note that the campaign has ended ("ended"). Any other status: nothing.
 */
export function cloudRedoOffer(status: string, campaignEnded: boolean): "submit-new" | "ended" | null {
  if (status !== "redo-requested") return null;
  return campaignEnded ? "ended" : "submit-new";
}

/** Handles compared the way they are stored ("@name"), ignoring case: X handles are case-insensitive. */
export const sameHandle = (a: string, b: string) => {
  const x = normaliseHandle(a).toLowerCase();
  return !!x && x === normaliseHandle(b).toLowerCase();
};

/**
 * Redo fix: the strongest FLAG match (Likely copy / Needs a look) of `s` against an earlier proof from the same handle,
 * e.g. a contributor's new proof after a redo request flagged against their own first proof. The reviewer sees
 * "Same handle as #N". "Same post" matches are not flags and are ignored.
 */
export function sameHandleFlagMatch(s: Submission, all: Submission[]): MatchView | undefined {
  return ownMatches(s, all).find((m) => isFlagVerdict(m.verdict) && sameHandle(m.other.handle, s.handle));
}

export const sameHandleLabel = (otherNumber?: number) => (otherNumber ? `Same handle as #${otherNumber}` : "Same handle");
