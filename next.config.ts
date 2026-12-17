import type { NextConfig } from "next";

const nextConfig: NextConfig = {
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
