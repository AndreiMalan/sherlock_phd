import { defineConfig } from "vitest/config";

/** Vitest config: Node environment, native tsconfig path aliases (@/...). */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: { environment: "node", include: ["src/**/*.test.ts"], testTimeout: 30000 },
});
