/** Phase 2, contributor (signed out): the public fields of a campaign for its submit page. Nothing else is returned. */
import { adminClient } from "@/server/backend";
import { isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return Response.json({ error: "Campaign not found" }, { status: 404 });
  // Phase 4: must_include only where the AI rule check is on (preview); the column comes with its migration.
  const ai = !!process.env.BEDROCK_MODEL_ID;
  const { data, error } = await adminClient().from("campaigns").select(ai ? "name, rules, ends_at, must_include" : "name, rules, ends_at").eq("id", id).maybeSingle();
  if (error) return Response.json({ error: "Could not load the campaign" }, { status: 502 });
  if (!data) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const row = data as unknown as { name: string; rules: string; ends_at: string; must_include?: string[] };
  return Response.json({ name: row.name, rules: row.rules, endsAt: row.ends_at, mustInclude: row.must_include ?? [] });
}
