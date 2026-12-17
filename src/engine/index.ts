/** ProofDesk duplicate-check engine. Framework-free; runs in the browser and in Node. */
export { init, isReady } from "./opencv";
export { DEFAULT_CONFIG, resolveConfig, type EngineConfig } from "./config";
export { fingerprint, parseFingerprint } from "./fingerprint";
export { compare, decide, matchContent, stripSpread, type CompareOptions } from "./compare";
export { compareImages, compareFingerprintsWithClock, type CompareImagesOptions } from "./analyze";
export { phash, dhash, hammingHex } from "./hash";
export { normaliseClock, prepareClockCrop } from "./clock";
export type * from "./types";
