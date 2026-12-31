import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Phase 2: the backend's URL and publishable key, inlined at build for browser code (both are safe in the browser:
  // the key only grants anon or the signed-in user's role; row level security protects the data). Set by Amplify
  // Gen 3 for every deployment of an app with a backend.
  env: {
    AMPLIFY_BACKEND_URL: process.env.AMPLIFY_BACKEND_URL ?? "",
    AMPLIFY_BACKEND_PUBLISHABLE_KEY: process.env.AMPLIFY_BACKEND_PUBLISHABLE_KEY ?? "",
  },
  // sharp is only used by Node scripts/tests; keep it out of client bundles.
  serverExternalPackages: ["sharp"],
  turbopack: {
    // opencv.js has `require("fs")` / `require("path")` inside Node-only branches; stub them in the browser bundle.
    resolveAlias: {
      fs: { browser: "./src/app/empty-module.ts" },
      path: { browser: "./src/app/empty-module.ts" },
      crypto: { browser: "./src/app/empty-module.ts" },
    },
  },
};

export default nextConfig;
