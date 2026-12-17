import { defineConfig } from "vitest/config";
import { fileURLToPath } from "node:url";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    // One CPU: run files sequentially in a single worker so opencv.js initialises once per file.
    fileParallelism: false,
    // opencv.js sets module.exports to a Promise; inline it so vitest does not treat the namespace as a thenable
    server: { deps: { inline: ["@techstark/opencv-js"] } },
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});
