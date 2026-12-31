/** ProofDesk data model. Plain JSON-serialisable records (images are separate blobs keyed by submission id). */
import type { CompareResult, Fingerprint } from "@/engine/types";

export interface Campaign {
  id: string;
  name: string;
  /** Free-text task rules shown to contributors. */
  rules: string;
  /** ISO date (end of campaign). */
  endsAt: string;
  createdAt: string;
  demo?: boolean;
  /** Phase 4: optional "Must include" list ("@handle" / "#hashtag"), compared with the AI reading by plain code. */
  mustInclude?: string[];
  /** Version of the static demo data this copy was loaded from (demo campaign only). */
  demoVersion?: number;
}

export type SubmissionStatus = "pending" | "flagged" | "approved" | "rejected" | "redo-requested";

export interface MatchRef {
  /** The other (earlier) submission this one matches. Never implies who owns the original. */
  otherId: string;
  result: CompareResult;
}

export interface Submission {
  id: string;
  campaignId: string;
  name: string;
  handle: string;
  proofUrl: string;
  /** ISO submit time (replaced when a redo is submitted). */
  submittedAt: string;
  /** Image URL for static (demo) images; otherwise the blob is in the store under this submission id. */
  imageSrc?: string;
  status: SubmissionStatus;
  /** Duplicate-check matches against earlier submissions of the campaign. */
  matches: MatchRef[];
  /** Reviewer reason (required for reject, optional for redo). */
  reason?: string;
  decidedAt?: string;
  /** Number of redos used (max 1). */
  redoCount: number;
  source?: "form" | "batch" | "demo";
  /** Phase 2 (cloud campaigns): the duplicate check has run (in a reviewer's browser, from the stored image). */
  checked?: boolean;
}

export interface StoredFingerprint {
  submissionId: string;
  fp: Fingerprint;
}
