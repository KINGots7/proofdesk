/** ProofDesk duplicate-check engine. Framework-free; runs in the browser and in Node. */
export { init, isReady } from "./opencv";
export { DEFAULT_CONFIG, resolveConfig, type EngineConfig } from "./config";
export { fingerprint, parseFingerprint, fpSize } from "./fingerprint";
export { compare, decide, evidenceFor, matchContent, stripSpread, type CompareOptions, type DecideInput, type EvidenceInput } from "./compare";
export { compareImages, compareFingerprintsWithClock, readClockInto, toClockRead, type CompareImagesOptions } from "./analyze";
export { greyForDifference, encodeGrey, decodeGrey, differenceCheck, differenceScores, differenceLevel, differenceEvidence, applyDifference, applyRescue, rescueApplies, isRescueCandidate, estimateSimilarity, type Similarity, type DifferenceScores } from "./difference";
export { detectBorder, cropImage, fingerprintedImage } from "./border";
export { phash, dhash, hammingHex } from "./hash";
export { normaliseClock, prepareClockCrop } from "./clock";
export type * from "./types";
