import type { NextConfig } from "next";

/**
 * Next.js config.
 * PGlite ships WASM and pg has an optional native module; neither is bundled, both load from node_modules at runtime.
 */
const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["@electric-sql/pglite", "pg"],
  experimental: {
    // "Add PDFs" sends a PDF's text (UPLOAD.maxChars) in one server action; Vercel allows 4.5 MB.
    serverActions: { bodySizeLimit: "3mb" },
  },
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
