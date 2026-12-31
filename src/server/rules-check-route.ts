/**
 * Phase 4: the "Check rules" flow for one proof, with its dependencies passed in so it is unit-tested.
 *  1. The proof and its campaign are read with the reviewer's own token (row level security): a reviewer who does not
 *     own the proof gets 404 and nothing is called.
 *  2. A saved reading is returned as is (no AI call, no limit used).
 *  3. Otherwise one usage row is inserted as service_role; Postgres enforces the limits (PT429 -> 429).
 *  4. The image is read from the private bucket, downscaled and read by the model; the reading is saved.
 * The comparison is plain code (compareRules) and is recomputed on every view, so a changed Must include list costs
 * nothing. A proof's status is never changed here.
 */
import { compareRules, type AiReading, type RulesResult } from "@/lib/rules-check";
import { isLimitError } from "./limits";

export interface SavedCheck { reading: AiReading; model_id: string; input_tokens: number; output_tokens: number; created_at: string }

export interface RulesCheckDeps {
  /** As the reviewer (RLS): the proof with its campaign's owner and Must include list, or null when not visible. */
  loadProof(submissionId: string): Promise<{ id: string; campaignId: string; handle: string; status: string; ownerId: string; mustInclude: string[] } | null>;
  /** As the reviewer (RLS): the saved reading, if any. */
  loadSaved(submissionId: string): Promise<SavedCheck | null>;
  /** As service_role: one usage row (the database raises PT429 over a limit). */
  recordUsage(ownerId: string, submissionId: string): Promise<{ error: { code?: string; status?: number; message?: string } | null }>;
  readImage(campaignId: string, submissionId: string): Promise<Uint8Array>;
  read(bytes: Uint8Array): Promise<{ reading: AiReading; modelId: string; inputTokens: number; outputTokens: number }>;
  /** As service_role: save the reading (one per proof); returns the row that is stored (an earlier one wins a race). */
  save(row: { submission_id: string; campaign_id: string; reading: AiReading; model_id: string; input_tokens: number; output_tokens: number }): Promise<SavedCheck>;
}

export interface RulesCheckBody {
  saved: true;
  cached: boolean;
  reading: AiReading;
  result: RulesResult;
  modelId: string;
  inputTokens: number;
  outputTokens: number;
  checkedAt: string;
}

/**
 * Phase 5: Bedrock is connected only when the integration's variables are present at runtime (preview). Without them
 * (production) the rules-check route answers 404 before it reads the request, signs anything in or touches the database.
 */
export function bedrockConnected(env: Record<string, string | undefined> = process.env): boolean {
  return !!env.BEDROCK_MODEL_ID && !!env.BEDROCK_REGION;
}

export const NOT_CONNECTED = { error: "Not found" } as const;

export async function runRulesCheck(submissionId: string, deps: RulesCheckDeps): Promise<{ status: number; body: RulesCheckBody | { error: string } }> {
  const proof = await deps.loadProof(submissionId);
  if (!proof || proof.status === "uploading") return { status: 404, body: { error: "Proof not found" } };
  const answer = (s: SavedCheck, cached: boolean) => ({
    status: 200,
    body: {
      saved: true as const, cached, reading: s.reading, result: compareRules(s.reading, proof.handle, proof.mustInclude),
      modelId: s.model_id, inputTokens: s.input_tokens, outputTokens: s.output_tokens, checkedAt: s.created_at,
    },
  });
  const saved = await deps.loadSaved(submissionId);
  if (saved) return answer(saved, true);
  const { error } = await deps.recordUsage(proof.ownerId, proof.id);
  if (error) return isLimitError(error) ? { status: 429, body: { error: error.message || "AI check limit reached" } } : { status: 502, body: { error: "Could not start the check" } };
  const bytes = await deps.readImage(proof.campaignId, proof.id);
  const r = await deps.read(bytes);
  const row = await deps.save({ submission_id: proof.id, campaign_id: proof.campaignId, reading: r.reading, model_id: r.modelId, input_tokens: r.inputTokens, output_tokens: r.outputTokens });
  return answer(row, false);
}
