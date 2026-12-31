/** Phase 2, contributor (signed out): the public fields of a campaign for its submit page. Nothing else is returned. */
import { adminClient } from "@/server/backend";
import { isUuid } from "@/server/validate";

export const dynamic = "force-dynamic";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params;
  if (!isUuid(id)) return Response.json({ error: "Campaign not found" }, { status: 404 });
  const { data, error } = await adminClient().from("campaigns").select("name, rules, ends_at").eq("id", id).maybeSingle();
  if (error) return Response.json({ error: "Could not load the campaign" }, { status: 502 });
  if (!data) return Response.json({ error: "Campaign not found" }, { status: 404 });
  return Response.json({ name: data.name, rules: data.rules, endsAt: data.ends_at });
}
