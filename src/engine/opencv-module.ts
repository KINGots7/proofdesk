/**
 * Re-exports opencv.js's CommonJS export under a named, non-thenable binding.
 * opencv.js sets `module.exports` to a Promise; some bundlers (Turbopack) copy its `then` onto the
 * ES module namespace, which makes `await import("@techstark/opencv-js")` throw in the browser.
 * Loading this wrapper with import() instead keeps the namespace a plain object.
 */
import cvExport from "@techstark/opencv-js";

export const opencvExport: unknown = cvExport;
