import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* config options here */
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    // harfbuzzjs (PDF text shaping) has a Node-only branch that imports "module"; it never
    // runs in the browser, but the bundler still has to resolve the import.
    resolveAlias: {
      module: { browser: "./src/lib/empty-node-module.ts" },
    },
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
