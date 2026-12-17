import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // sharp is only used by Node scripts/tests; keep it out of client bundles.
  serverExternalPackages: ["sharp"],
};

export default nextConfig;
