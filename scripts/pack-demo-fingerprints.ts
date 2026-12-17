/**
 * Convert a fingerprints JSON map (id -> Fingerprint) into the compact demo pack (see src/data/fingerprint-pack.ts).
 *   npx tsx scripts/pack-demo-fingerprints.ts <in.json> [out.bin]     (default out: public/demo/fingerprints.bin)
 * build-demo.ts writes the pack directly; this is for converting an existing JSON file.
 */
import { readFileSync, writeFileSync } from "node:fs";
import { packFingerprints } from "../src/data/fingerprint-pack";

const [input, output = "public/demo/fingerprints.bin"] = process.argv.slice(2);
if (!input) { console.error("usage: tsx scripts/pack-demo-fingerprints.ts <in.json> [out.bin]"); process.exit(1); }
const fps = JSON.parse(readFileSync(input, "utf8"));
const bin = packFingerprints(fps);
writeFileSync(output, bin);
console.log(`${Object.keys(fps).length} fingerprints: ${readFileSync(input).length} bytes JSON -> ${bin.length} bytes pack (${output})`);
