/**
 * The fallback for the browser loader (src/lib/opencv-browser.ts): today's bundled opencv.js chunk, the same file and
 * the same wrapper as src/engine/opencv-module.ts (a named, non-thenable binding). It imports the package's file by
 * its subpath, which the browser alias in next.config.ts (the bare package name only) does not redirect.
 */
import cvExport from "@techstark/opencv-js/dist/opencv.js";

export const opencvExport: unknown = cvExport;
