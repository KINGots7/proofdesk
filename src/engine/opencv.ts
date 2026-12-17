/**
 * Loads opencv.js (WebAssembly) once. Works in the browser (lazy chunk) and in Node.
 * opencv.js has no useful static types for our purposes, so the module is typed loosely here
 * and kept inside the engine.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type CV = any;

let cvInstance: CV | null = null;
let loading: Promise<CV> | null = null;

async function load(): Promise<CV> {
  const { opencvExport } = await import("./opencv-module");
  const mod: CV = opencvExport;
  let cv: CV = mod?.default && !mod.Mat ? mod.default : mod;
  if (cv && typeof cv.then === "function") cv = await cv;
  if (!cv.Mat) {
    await new Promise<void>((resolve) => {
      const prev = cv.onRuntimeInitialized;
      cv.onRuntimeInitialized = () => {
        if (typeof prev === "function") prev();
        resolve();
      };
    });
  }
  return cv;
}

/** Initialise opencv.js. Safe to call many times; resolves to the same instance. */
export function init(): Promise<CV> {
  if (cvInstance) return Promise.resolve(cvInstance);
  if (!loading) {
    loading = load().then(
      (cv) => {
        cvInstance = cv;
        return cv;
      },
      (err) => {
        loading = null;
        throw err;
      },
    );
  }
  return loading;
}

/** Synchronous access after init() has resolved. */
export function getCV(): CV {
  if (!cvInstance) throw new Error("opencv.js is not initialised: await init() first");
  return cvInstance;
}

export function isReady(): boolean {
  return cvInstance !== null;
}
