import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Phase 2: the backend's URL and publishable key, inlined at build for browser code (both are safe in the browser:
  // the key only grants anon or the signed-in user's role; row level security protects the data). Set by Amplify
  // Gen 3 for every deployment of an app with a backend.
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL ?? "",
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "",
    // Phase 4 (preview only): "1" when the Bedrock integration is connected to the environment being built (its
    // variables are present at build). Without it (production) Check rules, Must include and the demo's saved AI
    // results are not shown. Not a secret: only whether the feature is on.
    AI_RULES_ENABLED: process.env.BEDROCK_MODEL_ID ? "1" : "",
  },
  // sharp: Node scripts/tests and (Phase 4) the server-side downscale before the AI reading; keep it out of client bundles.
  serverExternalPackages: ["sharp"],
  // The gzipped opencv.js has its content hash in its name: cache it for a year.
  async headers() {
    return [{ source: "/engine/:file", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }];
  },
  turbopack: {
    // opencv.js has `require("fs")` / `require("path")` inside Node-only branches; stub them in the browser bundle.
    resolveAlias: {
      fs: { browser: "./src/app/empty-module.ts" },
      path: { browser: "./src/app/empty-module.ts" },
      crypto: { browser: "./src/app/empty-module.ts" },
      // Engine download (2027-01-01): in the browser only, the engine's `import "@techstark/opencv-js"` gets the loader
      // that fetches the gzipped original file (public/engine, made by scripts/gzip-opencv.mjs) and falls back to the
      // bundled chunk. Only the bare name is redirected; the fallback imports the file by its subpath.
      "@techstark/opencv-js": { browser: "./src/lib/opencv-browser.ts" },
    },
  },
};

export default nextConfig;
