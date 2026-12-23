import type { NextConfig } from "next";

/**
 * Next.js config.
 * PGlite ships WASM and must not be bundled, so it is loaded from node_modules at runtime.
 */
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["@electric-sql/pglite"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
