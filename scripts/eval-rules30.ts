/**
 * Phase 4: run "Check rules" on the 30-proof test set (eval/rules30, docs/phase4-pass-marks.md) with the app's own
 * reader (src/server/ai-read.ts) and comparison (src/lib/rules-check.ts). Each image is sent to Bedrock at most once
 * (cache in eval/out/ai-cache). Writes eval/out/rules30-report.json and prints the pass-mark numbers.
 *
 *   BEDROCK_REGION=eu-north-1 BEDROCK_MODEL_ID=amazon.nova-lite-v1:0 npx tsx scripts/eval-rules30.ts [--no-call]
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { compareRules, handleKey } from "../src/lib/rules-check";
import { costUsd } from "../src/server/ai-read";
import { readCached } from "./ai-read";

interface Label { id: string; file: string; category: string; submittedHandle: string; truthAuthor: string | null; mustInclude: string[]; expected: string }

/** Pre-registered: the author handle is read exactly when it equals the truth ignoring case only (null = null). */
export const authorExact = (truth: string | null, read: string | null) => (truth === null ? read === null : read !== null && handleKey(read) === handleKey(truth));

const dir = join(process.cwd(), "eval/rules30");
const meta = JSON.parse(readFileSync(join(dir, "labels.json"), "utf8")) as { labels: Label[] };
const allow = !process.argv.includes("--no-call");
const rows: Array<{ id: string; category: string; expected: string; got: string; truthAuthor: string | null; readAuthor: string | null; authorExact: boolean; wrongMismatch: boolean; inputTokens: number; outputTokens: number; [k: string]: unknown }> = [];
for (const l of meta.labels) {
  const r = await readCached(join(dir, l.file), allow);
  const result = compareRules(r.reading, l.submittedHandle, l.mustInclude);
  rows.push({
    id: l.id, category: l.category, expected: l.expected, got: result.overall, truthAuthor: l.truthAuthor, readAuthor: r.reading.postAuthorHandle,
    authorExact: authorExact(l.truthAuthor, r.reading.postAuthorHandle), wrongMismatch: result.overall === "Doesn't match" && l.expected !== "Doesn't match",
    reading: r.reading, lines: result.lines, inputTokens: r.inputTokens, outputTokens: r.outputTokens, costUsd: costUsd(r.inputTokens, r.outputTokens),
  });
  if (!r.cached) await new Promise((res) => setTimeout(res, 7000)); // quota: 10 requests per minute
}
const exact = rows.filter((r) => r.authorExact).length;
const wrong = rows.filter((r) => r.wrongMismatch).length;
const inTok = rows.reduce((a, r) => a + r.inputTokens, 0);
const outTok = rows.reduce((a, r) => a + r.outputTokens, 0);
const summary = {
  n: rows.length, authorExact: exact, wrongDoesntMatch: wrong,
  P4_1: exact >= 27 ? "met" : "missed", P4_2: wrong <= 1 ? "met" : "missed",
  outcomeAgrees: rows.filter((r) => r.got === r.expected).length,
  byCategory: Object.fromEntries([...new Set(rows.map((r) => r.category))].map((c) => {
    const rs = rows.filter((r) => r.category === c);
    return [c, { n: rs.length, authorExact: rs.filter((r) => r.authorExact).length, outcomeAgrees: rs.filter((r) => r.got === r.expected).length }];
  })),
  tokens: { input: inTok, output: outTok, meanInput: inTok / rows.length, meanOutput: outTok / rows.length },
  costUsd: { total: costUsd(inTok, outTok), perCheck: costUsd(inTok, outTok) / rows.length },
  misses: rows.filter((r) => !r.authorExact || r.got !== r.expected).map((r) => ({ id: r.id, category: r.category, expected: r.expected, got: r.got, truthAuthor: r.truthAuthor, readAuthor: r.readAuthor })),
};
mkdirSync(join(process.cwd(), "eval/out"), { recursive: true });
writeFileSync(join(process.cwd(), "eval/out/rules30-report.json"), JSON.stringify({ summary, rows }, null, 2));
console.log(JSON.stringify(summary, null, 2));
