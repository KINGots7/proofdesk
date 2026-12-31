/**
 * Phase 4: read proof screenshots with the same code the app uses (src/server/ai-read.ts), from this machine's AWS
 * credentials. Each image's result is cached in eval/out/ai-cache/<sha256>.json (git-ignored), so an image is sent to
 * Bedrock at most once; --no-call refuses to call and only prints cached results.
 *
 *   BEDROCK_REGION=eu-north-1 BEDROCK_MODEL_ID=amazon.nova-lite-v1:0 npx tsx scripts/ai-read.ts img1.jpg [img2.png ...]
 */
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { readProof, type AiReadResult } from "../src/server/ai-read";

const CACHE = join(process.cwd(), "eval/out/ai-cache");

export async function readCached(path: string, allowCall = true): Promise<AiReadResult & { cached: boolean }> {
  const bytes = readFileSync(path);
  const sha = createHash("sha256").update(bytes).digest("hex");
  const file = join(CACHE, `${sha}.json`);
  if (existsSync(file)) return { ...(JSON.parse(readFileSync(file, "utf8")) as AiReadResult), cached: true };
  if (!allowCall) throw new Error(`not cached: ${path}`);
  const r = await readProof(new Uint8Array(bytes));
  mkdirSync(CACHE, { recursive: true });
  writeFileSync(file, JSON.stringify({ ...r, at: new Date().toISOString() }, null, 2));
  return { ...r, cached: false };
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

if (process.argv[1]?.endsWith("ai-read.ts")) {
  const args = process.argv.slice(2);
  const allow = !args.includes("--no-call");
  for (const p of args.filter((a) => !a.startsWith("--"))) {
    const r = await readCached(p, allow);
    console.log(JSON.stringify({ file: p, ...r }, null, 2));
    if (!r.cached) await sleep(7000); // quota: 10 requests per minute
  }
}
