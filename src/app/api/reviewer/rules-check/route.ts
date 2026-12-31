/**
 * Phase 4, reviewer: POST { submissionId } -> "Check rules" for one proof (AI reading + plain-code comparison).
 * Ownership is checked with the reviewer's own token (row level security); see src/server/rules-check-route.ts.
 * GET ?submissionId= returns the saved reading only (never calls the model).
 * Phase 5: without the Bedrock integration (production) both answer 404 before touching the database.
 */
import { adminClient, userClient } from "@/server/backend";
import { readProof } from "@/server/ai-read";
import { NOT_CONNECTED, bedrockConnected, runRulesCheck, type RulesCheckDeps, type SavedCheck } from "@/server/rules-check-route";
import { readObject } from "@/server/s3";
import { MAX_IMAGE_BYTES, bearer, imageKey, isUuid } from "@/server/validate";
import { compareRules } from "@/lib/rules-check";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const SAVED_COLS = "reading, model_id, input_tokens, output_tokens, created_at";

function deps(jwt: string): RulesCheckDeps {
  const user = userClient(jwt);
  return {
    async loadProof(id) {
      const { data, error } = await user.from("submissions").select("id, campaign_id, handle, status, campaigns(owner_id, must_include)").eq("id", id).maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) return null;
      const c = (Array.isArray(data.campaigns) ? data.campaigns[0] : data.campaigns) as { owner_id: string; must_include: string[] } | null;
      if (!c) return null;
      return { id: data.id, campaignId: data.campaign_id, handle: data.handle, status: data.status, ownerId: c.owner_id, mustInclude: c.must_include ?? [] };
    },
    async loadSaved(id) {
      const { data, error } = await user.from("rule_checks").select(SAVED_COLS).eq("submission_id", id).maybeSingle();
      if (error) throw new Error(error.message);
      return (data as SavedCheck | null) ?? null;
    },
    async recordUsage(ownerId, submissionId) {
      const { error } = await adminClient().from("ai_check_usage").insert({ owner_id: ownerId, submission_id: submissionId });
      return { error };
    },
    readImage: (campaignId, id) => readObject(imageKey(campaignId, id), MAX_IMAGE_BYTES),
    read: readProof,
    async save(row) {
      const { error } = await adminClient().from("rule_checks").upsert(row, { onConflict: "submission_id", ignoreDuplicates: true });
      if (error) throw new Error(error.message);
      const { data, error: e2 } = await adminClient().from("rule_checks").select(SAVED_COLS).eq("submission_id", row.submission_id).single();
      if (e2 || !data) throw new Error(e2?.message ?? "Reading not saved");
      return data as SavedCheck;
    },
  };
}

async function body(req: Request): Promise<string | null> {
  try { const id = ((await req.json()) as { submissionId?: unknown }).submissionId; return isUuid(id) ? id : null; } catch { return null; }
}

export async function POST(req: Request) {
  if (!bedrockConnected()) return Response.json(NOT_CONNECTED, { status: 404 });
  const jwt = bearer(req.headers.get("authorization"));
  if (!jwt) return Response.json({ error: "Sign in first" }, { status: 401 });
  const id = await body(req);
  if (!id) return Response.json({ error: "Invalid request" }, { status: 400 });
  try {
    const r = await runRulesCheck(id, deps(jwt));
    return Response.json(r.body, { status: r.status, headers: r.status === 429 ? { "retry-after": "3600" } : undefined });
  } catch (e) {
    console.error("rules-check failed", (e as Error).message);
    return Response.json({ error: "The AI check failed. Please try again later." }, { status: 502 });
  }
}

export async function GET(req: Request) {
  if (!bedrockConnected()) return Response.json(NOT_CONNECTED, { status: 404 });
  const jwt = bearer(req.headers.get("authorization"));
  if (!jwt) return Response.json({ error: "Sign in first" }, { status: 401 });
  const id = new URL(req.url).searchParams.get("submissionId");
  if (!isUuid(id)) return Response.json({ error: "Invalid request" }, { status: 400 });
  const d = deps(jwt);
  try {
    const proof = await d.loadProof(id);
    if (!proof) return Response.json({ error: "Proof not found" }, { status: 404 });
    const s = await d.loadSaved(id);
    if (!s) return Response.json({ saved: false });
    return Response.json({ saved: true, cached: true, reading: s.reading, result: compareRules(s.reading, proof.handle, proof.mustInclude), modelId: s.model_id, inputTokens: s.input_tokens, outputTokens: s.output_tokens, checkedAt: s.created_at });
  } catch (e) {
    console.error("rules-check read failed", (e as Error).message);
    return Response.json({ error: "Could not load the saved check" }, { status: 502 });
  }
}
