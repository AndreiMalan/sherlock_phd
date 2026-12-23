import { defineConfig } from "@playwright/test";

/** Playwright config: starts the dev server and runs e2e tests against it. */
export default defineConfig({
  testDir: "./e2e",
  use: { baseURL: "http://localhost:3000" },
  webServer: { command: "npm run dev", url: "http://localhost:3000", reuseExistingServer: true, timeout: 120_000 },
});
