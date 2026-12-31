/**
 * Phase 4: saved AI results for the demo (public/demo/ai-readings.json), shown as "saved AI result"; the public demo
 * makes no live AI calls. Reads each proof once with the app's reader (cache: eval/out/ai-cache).
 *
 *   BEDROCK_REGION=eu-north-1 BEDROCK_MODEL_ID=amazon.nova-lite-v1:0 npx tsx scripts/build-demo-ai.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { compareRules } from "../src/lib/rules-check";
import { costUsd } from "../src/server/ai-read";
import { readCached } from "./ai-read";

// #100 (submitted @demo_oren_94, post by @demo_ben28), two other flagged copies, two honest proofs and one copy of one of them
const IDS = ["d028_b", "d005_a", "d011_c", "d074", "d020", "d020_a"];
const demo = JSON.parse(readFileSync("public/demo/demo.json", "utf8")) as { submissions: { id: string; handle: string; imageSrc: string }[] };
const results: Record<string, unknown> = {};
for (const id of IDS) {
  const s = demo.submissions.find((x) => x.id === id)!;
  const r = await readCached(`public${s.imageSrc}`);
  const at = (r as { at?: string }).at ?? new Date().toISOString();
  results[id] = { reading: r.reading, modelId: r.modelId, inputTokens: r.inputTokens, outputTokens: r.outputTokens, checkedAt: at };
  console.log(id, s.handle, "->", r.reading.postAuthorHandle, compareRules(r.reading, s.handle, []).overall, r.inputTokens, r.outputTokens, costUsd(r.inputTokens, r.outputTokens).toFixed(6), r.cached ? "(cached)" : "");
  if (!r.cached) await new Promise((res) => setTimeout(res, 7000));
}
writeFileSync("public/demo/ai-readings.json", JSON.stringify({ label: "saved AI result", model: "amazon.nova-lite-v1:0 (eu-north-1)", mustInclude: [], results }, null, 1) + "\n");
