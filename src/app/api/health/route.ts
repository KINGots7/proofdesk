/**
 * Phase 3A health check: one small database read (one campaign id, never returned) through the server's backend
 * client. 200 {"ok":true,"db":"ok"} or 503 {"ok":false,"db":"error"}. Called daily by .github/workflows/health.yml.
 */
import { adminClient } from "@/server/backend";

export const dynamic = "force-dynamic";

export async function GET() {
  const t = Date.now();
  try {
    const { error } = await adminClient().from("campaigns").select("id").limit(1);
    if (error) throw new Error(error.code ?? "db error");
    return Response.json({ ok: true, db: "ok", ms: Date.now() - t }, { headers: { "cache-control": "no-store" } });
  } catch (e) {
    console.error(JSON.stringify({ event: "health_failed", reason: e instanceof Error ? e.message : String(e) }));
    return Response.json({ ok: false, db: "error" }, { status: 503, headers: { "cache-control": "no-store" } });
  }
}
