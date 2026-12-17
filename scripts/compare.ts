/**
 * Compare two screenshots and print the JSON result.
 *   npm run compare -- <imgA> <imgB> [--ocr] [--points] [--fingerprints]
 * --ocr          enable the status-bar clock tie-breaker (tesseract.js; downloads the English model on first use)
 * --points       include every inlier point pair (otherwise only counts + regions)
 * --fingerprints include both fingerprints (JSON, as they would be stored)
 */
import { init, compareImages } from "../src/engine/index";
import { TesseractClockReader } from "../src/engine/clock-tesseract";
import { loadImageFile } from "../src/engine/node";

async function main() {
  const args = process.argv.slice(2);
  const files = args.filter((a) => !a.startsWith("--"));
  const flags = new Set(args.filter((a) => a.startsWith("--")));
  const [fileA, fileB] = files;
  if (!fileA || !fileB || files.length !== 2) {
    console.error("usage: npm run compare -- <imgA> <imgB> [--ocr] [--points] [--fingerprints]");
    process.exit(2);
  }
  const t0 = performance.now();
  await init();
  const [a, b] = await Promise.all([loadImageFile(fileA), loadImageFile(fileB)]);
  const reader = flags.has("--ocr") ? new TesseractClockReader({ cachePath: "node_modules/.cache/tesseract" }) : undefined;
  try {
    const { result, fingerprintA, fingerprintB } = await compareImages(a, b, { clockReader: reader });
    const out: Record<string, unknown> = {
      fileA,
      fileB,
      ...result,
      matches: flags.has("--points") ? result.matches : { count: result.matches.a.length, regions: result.matches.regions },
      ocr: reader ? (result.metrics.clockA !== undefined ? "used" : "not needed") : "off",
      elapsedMs: Math.round(performance.now() - t0),
    };
    if (flags.has("--fingerprints")) out.fingerprints = { a: fingerprintA, b: fingerprintB };
    console.log(JSON.stringify(out, null, 2));
  } finally {
    await reader?.terminate();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});
